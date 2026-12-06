/**
 * The RFC 4648 encodings, for the Base Decoding/Encoding tool (`ToolBaseEncoding.vue`): Base16, Base32,
 * Base32hex, Base64 and Base64url, in both directions.
 *
 * One bit-packing routine serves all five, since each is the same thing at a different width: a
 * character carries `bits` bits, and a full group of `group` characters is a whole number of bytes,
 * which is what padding fills the last group out to.
 */

const SCHEMES = {
  base16: { alphabet: '0123456789ABCDEF', bits: 4, group: 2, caseless: true, padded: false },
  base32: {
    alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
    bits: 5,
    group: 8,
    caseless: true,
    padded: true
  },
  base32hex: {
    alphabet: '0123456789ABCDEFGHIJKLMNOPQRSTUV',
    bits: 5,
    group: 8,
    caseless: true,
    padded: true
  },
  base64: {
    alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',
    bits: 6,
    group: 4,
    caseless: false,
    padded: true
  },
  base64url: {
    alphabet: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',
    bits: 6,
    group: 4,
    caseless: false,
    padded: true
  }
}

/** In the order the tool shows them. */
export const SCHEME_IDS = Object.keys(SCHEMES)

/** Whether the scheme has padding at all -- Base16's groups are always whole. */
export function isPadded(scheme) {
  return SCHEMES[scheme].padded
}

/**
 * Bytes in `scheme`, padded with `=` to a whole group unless `pad` is off.
 *
 * @param {Uint8Array} bytes
 */
export function encode(bytes, scheme, { pad = true } = {}) {
  const { alphabet, bits, group } = SCHEMES[scheme]
  const mask = (1 << bits) - 1
  let out = ''
  let buffer = 0
  let count = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    count += 8
    while (count >= bits) {
      count -= bits
      out += alphabet[(buffer >> count) & mask]
    }
    // -> Only the bits not yet written are kept, so the buffer never outgrows 32 bits
    buffer &= (1 << count) - 1
  }
  if (count > 0) {
    out += alphabet[(buffer << (bits - count)) & mask]
  }
  if (pad) {
    while (out.length % group !== 0) {
      out += '='
    }
  }
  return out
}

/**
 * Whether a last group of `chars` characters can be the end of an encoding: it has to carry at least
 * one bit of a byte no earlier character finished. A lone Base64 character carries six bits and
 * finishes nothing, so it cannot.
 */
function isValidRemainder(chars, bits) {
  const total = chars * bits
  return total - Math.floor(total / 8) * 8 < bits
}

/**
 * Text in `scheme` back to bytes. White space is skipped; Base16 and both Base32 alphabets are read
 * regardless of case, as most decoders do, while Base64's two cases are different digits. Padding may
 * be left off, but where it is present it has to be exactly what the last group needs.
 *
 * `canonical` is false where the unused bits of the last character are not zero -- an encoder would
 * never write that (RFC 4648 section 3.5), and two such strings decode to the same bytes.
 *
 * @returns {{ bytes: Uint8Array, canonical: boolean }
 *   | { error: 'char' | 'afterPadding', char: string, position: number }
 *   | { error: 'length' | 'padding' }}
 */
export function decode(input, scheme) {
  const { alphabet, bits, group, caseless, padded } = SCHEMES[scheme]
  const lookup = new Map(Array.from(alphabet, (char, index) => [char, index]))
  const values = []
  let padding = 0

  // -> By code point, so that a position names the character a reader sees
  const chars = Array.from(input)
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index]
    if (/\s/.test(char)) {
      continue
    }
    if (char === '=' && padded) {
      padding++
      continue
    }
    if (padding > 0) {
      return { error: 'afterPadding', char, position: index + 1 }
    }
    const value = lookup.get(caseless ? char.toUpperCase() : char)
    if (value === undefined) {
      return { error: 'char', char, position: index + 1 }
    }
    values.push(value)
  }

  const remainder = values.length % group
  if (!isValidRemainder(remainder, bits)) {
    return { error: 'length' }
  }
  if (padding > 0 && padding !== (group - remainder) % group) {
    return { error: 'padding' }
  }
  if (padding > 0 && remainder === 0) {
    return { error: 'padding' }
  }

  const bytes = []
  let buffer = 0
  let count = 0
  for (const value of values) {
    buffer = (buffer << bits) | value
    count += bits
    if (count >= 8) {
      count -= 8
      bytes.push((buffer >> count) & 255)
      buffer &= (1 << count) - 1
    }
  }
  return { bytes: Uint8Array.from(bytes), canonical: buffer === 0 }
}

/**
 * Bytes written as hexadecimal: pairs of digits, with white space and colons between them allowed
 * and a leading `0x` ignored.
 *
 * @returns {{ bytes: Uint8Array } | { error: 'char', char: string, position: number } | { error: 'odd' }}
 */
export function parseHex(input) {
  const digits = []
  const chars = Array.from(input)
  const start = /^\s*0x/i.test(input) ? input.toLowerCase().indexOf('0x') + 2 : 0
  for (let index = start; index < chars.length; index++) {
    const char = chars[index]
    if (/[\s:]/.test(char)) {
      continue
    }
    if (!/^[0-9a-f]$/i.test(char)) {
      return { error: 'char', char, position: index + 1 }
    }
    digits.push(char)
  }
  if (digits.length % 2 !== 0) {
    return { error: 'odd' }
  }
  const bytes = new Uint8Array(digits.length / 2)
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(digits[index * 2] + digits[index * 2 + 1], 16)
  }
  return { bytes }
}

/** Bytes as lowercase hexadecimal pairs, a space between them. */
export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ')
}

/**
 * Bytes as UTF-8 text, or null where they are not valid UTF-8. A byte order mark is kept, so that it
 * shows rather than vanishing.
 */
export function utf8Text(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}
