/**
 * Integer parsing and formatting in any base from 2 to 36, for the base converter (`ToolBase.vue`).
 *
 * BigInt throughout, so a 128-bit identifier converts as exactly as a byte does. `Number.parseInt`
 * would quietly round anything past 2^53 and stop at the first bad digit instead of refusing it.
 */

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'

/** The prefix a base may be written with, which is accepted and ignored. */
const PREFIXES = { 2: '0b', 8: '0o', 16: '0x' }

/**
 * An integer from what was typed, in `base`. Underscores and spaces are ignored, a sign and the
 * base's own prefix are accepted.
 *
 * @returns {{ value: bigint } | { error: 'empty' } | { error: 'digit', char: string }}
 */
export function parseInteger(input, base) {
  let str = input.replace(/[\s_]/g, '').toLowerCase()
  let negative = false
  if (str.startsWith('-') || str.startsWith('+')) {
    negative = str.startsWith('-')
    str = str.slice(1)
  }
  const prefix = PREFIXES[base]
  if (prefix && str.startsWith(prefix)) {
    str = str.slice(prefix.length)
  }
  if (!str) {
    return { error: 'empty' }
  }

  const big = BigInt(base)
  let value = 0n
  for (const char of str) {
    const digit = DIGITS.indexOf(char)
    if (digit < 0 || digit >= base) {
      return { error: 'digit', char }
    }
    value = value * big + BigInt(digit)
  }
  return { value: negative ? -value : value }
}

/**
 * An integer written in `base`.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.upper] Letters as capitals.
 * @param {number} [opts.group] Split the digits into groups of this many from the right.
 * @param {boolean} [opts.pad] Pad the first group with zeros to a full one -- nibbles for binary,
 *        bytes for hexadecimal. Off for thousands, which nobody writes as `001 000`.
 */
export function formatInteger(value, base, { upper = false, group = 0, pad = true } = {}) {
  const negative = value < 0n
  let digits = (negative ? -value : value).toString(base)
  if (upper) {
    digits = digits.toUpperCase()
  }
  if (group > 0) {
    if (pad) {
      digits = digits.padStart(Math.ceil(digits.length / group) * group, '0')
    }
    digits = digits.replace(new RegExp(`\\B(?=(?:.{${group}})+$)`, 'g'), ' ')
  }
  return negative ? `-${digits}` : digits
}
