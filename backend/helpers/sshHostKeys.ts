/**
 * The host keys a storage target trusts an SSH server by: what an administrator may type for one, how
 * a server is named in it, and what is said when a server presents another.
 *
 * Shared by the git target, which hands them to the `ssh` binary as a `known_hosts` file, and the SFTP
 * one, which compares them itself. Where they are kept is `storage.trustedHostKeys`.
 */

import crypto from 'node:crypto'

/** The kinds of key a server may be recognized by, in the order they are preferred. */
const KEY_TYPES = [
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'ssh-rsa'
]

/** The SSH server a target connects to, as it was configured rather than the address it leads to. */
export interface SshEndpoint {
  /** Lower case, without brackets. */
  host: string
  port: number
}

export interface SshHostKey {
  type: string
  /** The public key, base64-encoded. */
  key: string
}

/** A line of a `known_hosts` file. */
interface KnownHostsEntry extends SshHostKey {
  /** The hosts the line is for, or null for a key given on its own. */
  names: string[] | null
}

/** What a target trusts a server by, and who said so. */
export interface TrustedHostKeys {
  /**
   * `configured` is the Known Host Keys field, `learned` the key presented on first connection, and
   * `any` a target told to accept every key, which has none listed.
   */
  source: 'configured' | 'learned' | 'any'
  keys: SshHostKey[]
}

/**
 * The server a target connects to.
 *
 * @throws For a name that could not be written into a `known_hosts` file as the one name it is
 */
export function sshEndpoint(host: string, port: number): SshEndpoint {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (!/^[\p{L}\p{N}._:%-]+$/u.test(bare)) {
    throw new Error(`"${host}" is not a valid host name.`)
  }
  return { host: bare, port }
}

/** How `known_hosts` names a server: the host, with the port when it is not the usual one. */
export function sshHostLabel({ host, port }: SshEndpoint): string {
  return port === 22 ? host : `[${host}]:${port}`
}

/** A key's fingerprint, as `ssh` and `ssh-keygen -l` write it. */
export function sshFingerprint({ key }: SshHostKey): string {
  const digest = crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64')
  return `SHA256:${digest.replace(/=+$/, '')}`
}

/**
 * A public key as it goes over the wire, or null when it is not one: the blob opens with its own type,
 * length first, and that has to be a type a server may be recognized by.
 */
export function sshHostKeyFrom(blob: Buffer): SshHostKey | null {
  if (blob.length < 4) {
    return null
  }
  const end = 4 + blob.readUInt32BE(0)
  const type = blob.subarray(4, end).toString('latin1')
  return blob.length > end && KEY_TYPES.includes(type)
    ? { type, key: blob.toString('base64') }
    : null
}

/**
 * Read host keys in the format of a `known_hosts` file, which is also what `ssh-keyscan` prints and
 * what git hosts publish. A key on its own, without the host in front, is taken as well: a target has
 * one server, so there is no doubt what it is for.
 *
 * Patterns (`*.example.com`) and markers (`@cert-authority`, `@revoked`) are refused rather than
 * ignored, since a line somebody wrote to be enforced must not be one that silently is not.
 *
 * @throws With the line that cannot be read
 */
export function parseKnownHosts(text: string): KnownHostsEntry[] {
  const entries: KnownHostsEntry[] = []
  for (const [idx, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    const fields = line.split(/\s+/)
    if (fields[0].startsWith('@')) {
      throw new Error(`line ${idx + 1} has a ${fields[0]} marker, which is not supported`)
    }
    const alone = KEY_TYPES.includes(fields[0])
    const [type, encoded] = alone ? fields : fields.slice(1)
    const key = encoded ? sshHostKeyFrom(Buffer.from(encoded, 'base64')) : null
    if (!key || key.type !== type) {
      throw new Error(
        `line ${idx + 1} is not a host key. Each line is a host, a key type and a public key, as printed by ssh-keyscan`
      )
    }
    if (!alone && !fields[0].startsWith('|') && /[*?!]/.test(fields[0])) {
      throw new Error(`line ${idx + 1} names its host by a pattern, which is not supported`)
    }
    entries.push({ ...key, names: alone ? null : fields[0].split(',') })
  }
  return entries
}

/** Whether a name in a `known_hosts` line, plain or hashed (`|1|salt|hash`), is this one. */
function isNamed(name: string, candidate: string): boolean {
  const hashed = /^\|1\|([^|]+)\|([^|]+)$/.exec(name)
  if (!hashed) {
    return name.toLowerCase() === candidate
  }
  const salt = Buffer.from(hashed[1], 'base64')
  return crypto.createHmac('sha1', salt).update(candidate).digest('base64') === hashed[2]
}

/**
 * The keys a `known_hosts` text gives for a server. As `ssh` does, a line naming the host without a
 * port counts for the server on any port of it.
 */
export function knownHostKeysFor(text: string, endpoint: SshEndpoint): SshHostKey[] {
  const candidates = [endpoint.host, `[${endpoint.host}]:${endpoint.port}`]
  return parseKnownHosts(text)
    .filter(
      ({ names }) =>
        !names || names.some((name) => candidates.some((candidate) => isNamed(name, candidate)))
    )
    .map(({ type, key }) => ({ type, key }))
}

/** A `known_hosts` file holding these keys for one server. */
export function formatKnownHosts(endpoint: SshEndpoint, keys: SshHostKey[]): string {
  return keys.map(({ type, key }) => `${sshHostLabel(endpoint)} ${type} ${key}\n`).join('')
}

/**
 * The host key algorithms to offer a server, those of the keys it is already known by first.
 *
 * A server has a key of each kind and presents the one the client prefers, so a client that did not
 * prefer the kind it knows would be shown a genuine key it has never seen. `ssh` does the same with
 * its `known_hosts`.
 */
export function hostKeyAlgorithms(known: SshHostKey[]): string[] {
  const types = new Set([
    ...KEY_TYPES.filter((type) => known.some((key) => key.type === type)),
    ...KEY_TYPES
  ])
  // -> An RSA key is one key signing with any of three algorithms
  return [...types].flatMap((type) =>
    type === 'ssh-rsa' ? ['rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa'] : [type]
  )
}

/**
 * What an administrator is told when a server is not the one a target trusts.
 *
 * @param trusted Null when it is the wiki server's own `known_hosts` that refused it
 * @param presented The fingerprint of the key it presented, or null when that is not known
 */
export function hostKeyRefusal(
  endpoint: SshEndpoint,
  trusted: TrustedHostKeys | null,
  presented: string | null
): string {
  const label = sshHostLabel(endpoint)
  const known = trusted?.keys.map((key) => `${sshFingerprint(key)} (${key.type})`).join(', ')
  const remedy = !trusted
    ? "correct the known_hosts file of the wiki's user on this server"
    : trusted.source === 'configured'
      ? 'put it in Known Host Keys'
      : 'run Forget Host Key, and the key presented on the next connection is trusted instead'
  return [
    `The SSH server at ${label} did not present the host key this target trusts, so nothing was sent to it.`,
    presented ? `It presented ${presented}.` : '',
    known ? `Trusted: ${known}.` : '',
    `Either its key was replaced, or something between this server and it is answering in its place. Compare the fingerprint with one obtained from whoever runs the server; if it is genuine, ${remedy}.`
  ]
    .filter(Boolean)
    .join(' ')
}
