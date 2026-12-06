/**
 * Autonomous System numbers for the AS number converter (`ToolAsn.vue`): the three text forms of
 * RFC 5396 and the IANA registry's special-purpose ranges.
 */

const MAX = 4294967295

/**
 * An AS number from asplain (`65551`) or asdot / asdot+ (`1.15`, `0.64512`), an `AS` before it
 * allowed. Read as which form it was written in.
 *
 * @returns {{ value: number, form: 'asplain' | 'asdot' } | { error: 'invalid' | 'range' }}
 */
export function parseAsn(input) {
  const str = input.trim().replace(/^as\s*/i, '')
  let match
  if ((match = /^(\d{1,10})$/.exec(str))) {
    const value = Number(match[1])
    return value <= MAX ? { value, form: 'asplain' } : { error: 'range' }
  }
  if ((match = /^(\d{1,5})\.(\d{1,5})$/.exec(str))) {
    const high = Number(match[1])
    const low = Number(match[2])
    return high > 65535 || low > 65535
      ? { error: 'range' }
      : { value: high * 65536 + low, form: 'asdot' }
  }
  return { error: 'invalid' }
}

/** asplain, asdot+ (always dotted), and asdot (dotted only past 65535). */
export function asnForms(value) {
  const dotted = `${Math.floor(value / 65536)}.${value % 65536}`
  return {
    asplain: String(value),
    asdotPlus: dotted,
    asdot: value < 65536 ? String(value) : dotted
  }
}

/*
  The special-purpose ranges, each with the RFC that set it aside. Anything else is for an RIR to
  hand out, and is called `public`.
*/
const RANGES = [
  [0, 0, 'reserved', 'RFC 7607'],
  [23456, 23456, 'asTrans', 'RFC 6793'],
  [64496, 64511, 'documentation', 'RFC 5398'],
  [64512, 65534, 'private', 'RFC 6996'],
  [65535, 65535, 'reserved', 'RFC 7300'],
  [65536, 65551, 'documentation', 'RFC 5398'],
  [65552, 131071, 'reserved', 'IANA'],
  [4200000000, 4294967294, 'private', 'RFC 6996'],
  [4294967295, 4294967295, 'reserved', 'RFC 7300']
]

/** @returns {{ kind: string, source: string | null, bits: 16 | 32 }} */
export function asnKind(value) {
  const range = RANGES.find(([start, end]) => value >= start && value <= end)
  return {
    kind: range?.[2] ?? 'public',
    source: range?.[3] ?? null,
    bits: value < 65536 ? 16 : 32
  }
}
