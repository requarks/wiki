/**
 * How git reads the two values a git storage target is configured with that it puts on a command
 * line of its own: the remote's address and the branch.
 */

/** `<transport>::<address>`, which git hands to a remote helper (`ext::` runs a command). */
const REMOTE_HELPER = /^[A-Za-z][A-Za-z0-9+.-]*::/

/** `<scheme>://`, the URL form. */
const URL_SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//

/** The schemes that reach another machine and nothing else. `file` is this one. */
const NETWORK_SCHEMES = ['http', 'https', 'ssh', 'git']

/**
 * What git makes of a remote address, once `gitRemoteUrl` has made its one guess.
 *
 * - `network`: another machine, over HTTP(S), SSH or the git protocol.
 * - `local`: a repository on this machine — a path, absolute or relative, or a `file://` URL. Git
 *   runs `upload-pack` and `receive-pack` IN that repository, which reads its `config`, so pushing to
 *   a folder whose files somebody else laid out runs whatever command that config names.
 * - `other`: anything else git would accept: a remote helper (`ext::`, `fd::`), another URL scheme,
 *   or something it would not parse at all.
 */
export type GitRemoteKind = 'network' | 'local' | 'other'

/** `host:path`, which git reads as SSH: a colon, and no slash before it. */
function isScpLike(value: string): boolean {
  const colon = value.indexOf(':')
  const slash = value.indexOf('/')
  return colon > 0 && (slash < 0 || colon < slash)
}

/**
 * A remote address as git is to be given it.
 *
 * Passed through untouched in every form git reads unambiguously: a URL, `user@host:path`, a remote
 * helper's `transport::address`, and a path that says it is one by starting with `/`, `.` or `~`.
 * What is left is a bare `server.com/org/repo.git`, which git would take as a folder relative to the
 * working copy and which is always somebody leaving out the scheme, so it becomes HTTPS.
 *
 * The same answer whatever the target authenticates with, and it has to be: the guess decides whether
 * the value is a path on this server, and a reading that changed with `authType` would turn an
 * address accepted as a remote into a folder by switching a field next to it.
 */
export function gitRemoteUrl(value: string): string {
  if (
    value.length < 1 ||
    URL_SCHEME.test(value) ||
    REMOTE_HELPER.test(value) ||
    isScpLike(value) ||
    /^[/.~\\]/.test(value)
  ) {
    return value
  }
  return `https://${value}`
}

/** What git makes of a remote address. See `GitRemoteKind`. */
export function gitRemoteKind(value: string): GitRemoteKind {
  const url = gitRemoteUrl(value)
  if (REMOTE_HELPER.test(url)) {
    return 'other'
  }
  const scheme = URL_SCHEME.exec(url)?.[1].toLowerCase()
  if (scheme) {
    if (scheme === 'file') {
      return 'local'
    }
    if (!NETWORK_SCHEMES.includes(scheme)) {
      return 'other'
    }
    try {
      const parsed = new URL(url)
      // -> A host or user starting with a dash is an option to ssh. Git refuses both itself, and
      //    this says so before anything runs
      return parsed.hostname.length > 0 &&
        !parsed.hostname.startsWith('-') &&
        !decodeURIComponent(parsed.username).startsWith('-')
        ? 'network'
        : 'other'
    } catch {
      return 'other'
    }
  }
  // -> `C:\repo` and `C:/repo` are a drive on Windows, where git reads them as a path
  if (/^[A-Za-z]:([\\/]|$)/.test(url)) {
    return 'local'
  }
  if (isScpLike(url)) {
    const host = url.slice(0, url.indexOf(':'))
    const parts = host.split('@')
    return parts.every((part) => part.length > 0 && !part.startsWith('-')) && parts.length <= 2
      ? 'network'
      : 'other'
  }
  return 'local'
}

/**
 * Whether git reaches this remote over SSH: an `ssh://` URL (or git's `git+ssh://` / `ssh+git://`
 * spellings of it) or `host:path`. Read the way `gitRemoteUrl` hands it to git.
 */
export function isSshRemote(value: string): boolean {
  const url = gitRemoteUrl(value)
  if (REMOTE_HELPER.test(url)) {
    return false
  }
  const scheme = URL_SCHEME.exec(url)?.[1].toLowerCase()
  if (scheme) {
    return ['ssh', 'git+ssh', 'ssh+git'].includes(scheme)
  }
  return isScpLike(url) && !/^[A-Za-z]:([\\/]|$)/.test(url)
}

/**
 * Whether git accepts this as the name of a branch: `git check-ref-format --branch`'s rules.
 *
 * Checked rather than left to git because the name goes onto command lines where one starting with
 * a dash is an option, and onto ones that do not validate it at all (`symbolic-ref`, `push`).
 *
 * Stricter than that command on `@` alone, which it takes as shorthand for the branch checked out
 * rather than as a name: `refs/heads/@` is not a valid ref.
 */
export function isValidBranchName(name: string): boolean {
  if (name.length < 1 || name.startsWith('-') || name === 'HEAD' || name === '@') {
    return false
  }
  if ([...name].some((char) => char.charCodeAt(0) <= 0x20 || char.charCodeAt(0) === 0x7f)) {
    return false
  }
  if (/[~^:?*[\\]/.test(name) || /\.\.|@\{|\/\//.test(name)) {
    return false
  }
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.')) {
    return false
  }
  return name.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'))
}
