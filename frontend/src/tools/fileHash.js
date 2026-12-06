/**
 * The file mode of the Hash tool (`ToolHash.vue`): a file hashed a slice at a time, and a published
 * checksum read in any of the forms projects publish it in, then compared against every digest.
 *
 * A file is fed to the hashers in `CHUNK_SIZE` slices, so a multi-gigabyte image costs a few
 * megabytes of memory rather than its whole size -- `Blob.slice()` reads nothing until its own
 * `arrayBuffer()` is awaited. Nothing is uploaded: the file is read where it is.
 */

import { decode } from './baseEncoding'

/** Large enough that the per-slice overhead vanishes, small enough to report progress often. */
export const CHUNK_SIZE = 4 * 1024 * 1024

/**
 * Every hasher fed the whole of `blob`, slice by slice, and each one's digest.
 *
 * @param {Blob} blob
 * @param {Array<{ id: string, hasher: { update: Function, digest: Function } }>} hashers Initialised.
 * @param {object} [opts]
 * @param {number} [opts.chunkSize]
 * @param {(bytesRead: number) => void} [opts.onProgress] After every slice.
 * @param {AbortSignal} [opts.signal] Aborting stops at the next slice, rejecting with an AbortError.
 * @returns {Promise<Record<string, Uint8Array>>}
 */
export async function hashBlob(blob, hashers, { chunkSize = CHUNK_SIZE, onProgress, signal } = {}) {
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Hashing was cancelled', 'AbortError')
    }
  }
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    throwIfAborted()
    const chunk = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
    for (const { hasher } of hashers) {
      hasher.update(chunk)
    }
    onProgress?.(Math.min(offset + chunkSize, blob.size))
  }
  throwIfAborted()
  return Object.fromEntries(hashers.map(({ id, hasher }) => [id, hasher.digest('binary')]))
}

// PUBLISHED CHECKSUMS

/**
 * The bytes a published digest can stand for. Hexadecimal and Base64 overlap -- `deadbeef` is both
 * -- so every reading that decodes is returned, and a match against any of them counts. Four bytes,
 * a CRC32's, is the shortest: anything shorter is a word, not a digest.
 */
export function digestCandidates(digest) {
  const candidates = []
  const compact = digest.replace(/:/g, '')
  if (/^[0-9a-f]+$/i.test(compact) && compact.length % 2 === 0 && compact.length >= 8) {
    candidates.push(Uint8Array.from(compact.match(/../g), (pair) => Number.parseInt(pair, 16)))
  }
  for (const scheme of ['base64', 'base64url']) {
    const result = decode(digest, scheme)
    if (result.bytes?.length >= 4 && result.canonical) {
      candidates.push(result.bytes)
    }
  }
  return candidates
}

/**
 * Every checksum in a pasted text, one per line, in any of:
 *
 * - a bare digest, hexadecimal or Base64;
 * - coreutils' `sha256sum` / `shasum` form, `<digest>  <name>` (a `*` before the name marks binary
 *   mode, a leading backslash an escaped name);
 * - the BSD tag form, `SHA256 (<name>) = <digest>`, which `shasum --tag` and `cksum` write.
 *
 * A line whose digest decodes as neither hexadecimal nor Base64 is not a checksum and is skipped, as
 * are blank lines and `#` comments -- so a whole `SHA256SUMS` file can be pasted.
 *
 * @returns {Array<{ digest: string, name: string | null, label: string | null }>}
 */
export function parseChecksums(text) {
  const entries = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    let entry = null
    let match = /^([A-Za-z0-9/-]+)\s*\((.*)\)\s*=\s*(\S+)$/.exec(line)
    if (match) {
      entry = { digest: match[3], name: match[2], label: match[1] }
    } else if ((match = /^\\?(\S+)\s+\*?(.+)$/.exec(line))) {
      entry = { digest: match[1], name: match[2].trim(), label: null }
    } else if (/^\S+$/.test(line)) {
      entry = { digest: line, name: null, label: null }
    }
    if (entry && digestCandidates(entry.digest).length > 0) {
      entries.push(entry)
    }
  }
  return entries
}

/** A listed name reduced to the file name it means: no `./`, no directory. */
function baseName(name) {
  return name.replace(/\\/g, '/').split('/').pop()
}

/**
 * The one checksum to compare: the only one pasted, or -- from a list -- the one naming `fileName`.
 *
 * @returns {{ entry: object } | { error: 'none' | 'ambiguous' | 'notListed' }}
 */
export function pickChecksum(entries, fileName) {
  if (entries.length === 0) {
    return { error: 'none' }
  }
  if (entries.length === 1) {
    return { entry: entries[0] }
  }
  if (!fileName) {
    return { error: 'ambiguous' }
  }
  const named = entries.find((entry) => entry.name && baseName(entry.name) === fileName)
  return named ? { entry: named } : { error: 'notListed' }
}

function sameBytes(a, b) {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}

/**
 * The ids of every digest the published checksum equals -- usually one, since no two of the tool's
 * algorithms share an output for the same input.
 *
 * @param {string} digest As published.
 * @param {Record<string, Uint8Array>} digests
 */
export function matchingAlgorithms(digest, digests) {
  const candidates = digestCandidates(digest)
  return Object.keys(digests).filter((id) =>
    candidates.some((candidate) => sameBytes(candidate, digests[id]))
  )
}

/** A byte count in the largest decimal unit that fits, in the reader's language. */
export function formatSize(bytes, locale) {
  const units = [
    ['gigabyte', 1e9],
    ['megabyte', 1e6],
    ['kilobyte', 1e3]
  ]
  const [unit, size] = units.find(([, threshold]) => bytes >= threshold) ?? ['byte', 1]
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: unit === 'byte' ? 0 : 1
  }).format(bytes / size)
}
