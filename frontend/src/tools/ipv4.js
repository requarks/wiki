/**
 * IPv4 arithmetic for the Network tools: the subnet calculator (`ToolIpv4Subnet.vue`), the address
 * converter (`ToolIpv4Convert.vue`) and the range expander (`ToolIpv4Range.vue`).
 *
 * An address is an unsigned 32-bit integer held in a plain Number. Bitwise operators work on SIGNED
 * 32-bit values, so every result that may set the top bit is brought back with `>>> 0`. Counts are
 * Numbers too: 2^32 is far inside what a double holds exactly.
 */

const MAX = 0xffffffff

const DECIMAL_OCTET = /^\d{1,3}$/

// ADDRESSES

export function fromOctets([a, b, c, d]) {
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0
}

export function toOctets(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
}

export function toDotted(n) {
  return toOctets(n).join('.')
}

/** Eight bits per octet, between dots. */
export function toBinary(n) {
  return toOctets(n)
    .map((octet) => octet.toString(2).padStart(8, '0'))
    .join('.')
}

/**
 * An address in dotted decimal, or null.
 *
 * Exactly four parts. A leading zero is read as decimal (`010` is ten), the way an address padded to
 * three digits is meant, rather than as octal the way `inet_aton` reads it.
 */
export function parseDotted(str) {
  const parts = str.trim().split('.')
  if (parts.length !== 4 || !parts.every((part) => DECIMAL_OCTET.test(part))) {
    return null
  }
  const octets = parts.map((part) => Number.parseInt(part, 10))
  return octets.some((octet) => octet > 255) ? null : fromOctets(octets)
}

// MASKS AND SUBNETS

export function prefixToMask(prefix) {
  // -> A shift by 32 is a shift by 0 in JavaScript, so /0 cannot come out of the shift
  return prefix === 0 ? 0 : (MAX << (32 - prefix)) >>> 0
}

/** The prefix length of a netmask, or null when its ones do not run unbroken from the left. */
export function maskToPrefix(mask) {
  const hostBits = ~mask >>> 0
  // -> Contiguous host bits are a run of ones from the right, which adding one clears entirely
  if ((hostBits & (hostBits + 1)) !== 0) {
    return null
  }
  return Math.clz32(hostBits)
}

/** What follows the slash: a length (`24`) or a netmask (`255.255.255.0`). Null when neither. */
export function parsePrefix(str) {
  const trimmed = str.trim()
  if (/^\d{1,2}$/.test(trimmed)) {
    const prefix = Number.parseInt(trimmed, 10)
    return prefix <= 32 ? prefix : null
  }
  const mask = parseDotted(trimmed)
  return mask === null ? null : maskToPrefix(mask)
}

/**
 * The subnet `address` sits in at `prefix`.
 *
 * A /31 has no network or broadcast address, both of its addresses being hosts (RFC 3021), and a /32
 * is the one host; `broadcast` is null for both.
 */
export function subnetOf(address, prefix) {
  const mask = prefixToMask(prefix)
  const network = (address & mask) >>> 0
  const size = 2 ** (32 - prefix)
  const end = network + size - 1
  const pointToPoint = prefix >= 31
  return {
    prefix,
    mask,
    wildcard: ~mask >>> 0,
    network,
    broadcast: pointToPoint ? null : end,
    first: pointToPoint ? network : network + 1,
    last: pointToPoint ? end : end - 1,
    hosts: pointToPoint ? size : size - 2,
    size,
    end
  }
}

/*
  The special-purpose blocks of the IANA registry worth naming, most specific first: the limited
  broadcast address sits inside 240.0.0.0/4 and has to be found before it.
*/
const SPECIAL_BLOCKS = [
  ['255.255.255.255', 32, 'broadcast'],
  ['0.0.0.0', 8, 'thisNetwork'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'shared'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'linkLocal'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'ietf'],
  ['192.0.2.0', 24, 'documentation'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'benchmarking'],
  ['198.51.100.0', 24, 'documentation'],
  ['203.0.113.0', 24, 'documentation'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved']
].map(([address, prefix, kind]) => ({
  network: parseDotted(address),
  mask: prefixToMask(prefix),
  kind
}))

/** Which kind of address this is: `public`, or one of the special blocks' kinds above. */
export function addressKind(address) {
  return (
    SPECIAL_BLOCKS.find((block) => (address & block.mask) >>> 0 === block.network)?.kind ?? 'public'
  )
}

/** The pre-CIDR class, from the first octet. */
export function addressClass(address) {
  const first = address >>> 24
  if (first < 128) return 'A'
  if (first < 192) return 'B'
  if (first < 224) return 'C'
  if (first < 240) return 'D'
  return 'E'
}

// NOTATIONS

/**
 * An address from any of the notations the converter writes out, telling which one it was read as.
 *
 * Every form is unambiguous on its own: hexadecimal needs its `0x` (or a letter, dotted), binary
 * needs its `0b` or all 32 bits, and dotted decimal is four parts no larger than 255.
 *
 * @returns {{ value: number, format: string } | { error: 'empty' | 'invalid' }}
 */
export function parseAnyAddress(input) {
  const str = input.trim().toLowerCase()
  if (!str) {
    return { error: 'empty' }
  }
  const read = (value, format) => (value === null ? { error: 'invalid' } : { value, format })
  let match

  // -> A reverse lookup name, the octets backwards
  if ((match = /^(.+)\.in-addr\.arpa\.?$/.exec(str))) {
    const parts = match[1].split('.')
    return read(parts.length === 4 ? parseDotted(parts.reverse().join('.')) : null, 'reverse')
  }

  // -> IPv4-mapped IPv6, the last 32 bits either dotted or as two hextets
  if ((match = /^(?:::|(?:0{1,4}:){5})ffff:(.+)$/.exec(str))) {
    const hextets = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(match[1])
    const value = hextets
      ? Number.parseInt(hextets[1], 16) * 65536 + Number.parseInt(hextets[2], 16)
      : parseDotted(match[1])
    return read(value, 'mapped')
  }

  // -> Four bytes of bits, between dots or spaces
  if (/^[01]{8}(?:[.\s]+[01]{8}){3}$/.test(str)) {
    return read(
      fromOctets(str.split(/[.\s]+/).map((part) => Number.parseInt(part, 2))),
      'binaryDotted'
    )
  }

  if (str.includes('.')) {
    const parts = str.split('.')
    // -> Dotted hexadecimal: each part prefixed, or at least one of them holding a letter
    const prefixed = parts.every((part) => /^0x[0-9a-f]{1,2}$/.test(part))
    const lettered =
      parts.every((part) => /^[0-9a-f]{1,2}$/.test(part)) &&
      parts.some((part) => /[a-f]/.test(part))
    if (parts.length === 4 && (prefixed || lettered)) {
      return read(
        fromOctets(parts.map((part) => Number.parseInt(part.replace(/^0x/, ''), 16))),
        'hexDotted'
      )
    }
    return read(parseDotted(str), 'dotted')
  }

  if ((match = /^0x([0-9a-f]{1,8})$/.exec(str))) {
    return read(Number.parseInt(match[1], 16), 'hex')
  }

  const bits = str.replace(/[\s_]/g, '')
  if ((match = /^0b([01]{1,32})$/.exec(bits) ?? /^([01]{32})$/.exec(bits))) {
    return read(Number.parseInt(match[1], 2), 'binary')
  }

  if (/^\d+$/.test(str)) {
    const value = Number(str)
    return read(value <= MAX ? value : null, 'integer')
  }

  return { error: 'invalid' }
}

/** Every notation the converter writes an address in. */
export function notationsOf(n) {
  const octets = toOctets(n)
  return {
    dotted: toDotted(n),
    integer: String(n),
    hex: `0x${n.toString(16).padStart(8, '0')}`,
    hexDotted: octets.map((octet) => octet.toString(16).padStart(2, '0')).join('.'),
    // -> Each part led by a zero, so that `inet_aton` and the URL parsers built on it read it as octal
    octalDotted: octets.map((octet) => `0${octet.toString(8).padStart(3, '0')}`).join('.'),
    binaryDotted: toBinary(n),
    mapped: `::ffff:${toDotted(n)}`,
    mappedHex: `::ffff:${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`,
    reverse: `${[...octets].reverse().join('.')}.in-addr.arpa`
  }
}

// RANGES

/** The most intervals one line of the range expander may come to, before it is refused. */
export const INTERVAL_LIMIT = 65536

/** Sorted by start, overlapping and touching intervals joined. A new array. */
export function mergeIntervals(intervals) {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0])
  const merged = []
  for (const [start, end] of sorted) {
    const last = merged.at(-1)
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end)
    } else {
      merged.push([start, end])
    }
  }
  return merged
}

/** One octet of the per-octet form: numbers, `a-b` runs and `*`, separated by commas. */
function parseOctetPattern(part) {
  const runs = []
  for (const item of part.split(',')) {
    const trimmed = item.trim()
    const match = /^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/.exec(trimmed)
    if (trimmed === '*') {
      runs.push([0, 255])
    } else if (match) {
      const start = Number.parseInt(match[1], 10)
      const end = match[2] === undefined ? start : Number.parseInt(match[2], 10)
      if (end > 255 || end < start) {
        return null
      }
      runs.push([start, end])
    } else {
      return null
    }
  }
  return mergeIntervals(runs)
}

/**
 * One line of the range expander as intervals of addresses, ascending:
 *
 * - a CIDR block, `10.0.0.0/29` or `10.0.0.0/255.255.255.248` -- without its network and broadcast
 *   addresses when `hostsOnly`, where it has them
 * - two addresses, `10.0.0.1-10.0.0.20` (spaces and an en dash allowed)
 * - a pattern per octet, nmap's way: `192.168.1-3.*`, `10.0.0.1,5,9-12`, `10.0.0.1-20` -- a single
 *   address being the simplest pattern of all
 *
 * @returns {{ intervals: Array<[number, number]> } | { error: 'invalid' | 'reversed' | 'tooComplex' }}
 */
export function parseRangeLine(line, { hostsOnly = false } = {}) {
  const str = line.trim()

  let match = /^([^/\s]+)\s*\/\s*(\S+)$/.exec(str)
  if (match) {
    const address = parseDotted(match[1])
    const prefix = parsePrefix(match[2])
    if (address === null || prefix === null) {
      return { error: 'invalid' }
    }
    const subnet = subnetOf(address, prefix)
    return {
      intervals: [hostsOnly ? [subnet.first, subnet.last] : [subnet.network, subnet.end]]
    }
  }

  match = /^(\S+)\s*[-–]\s*(\S+)$/.exec(str)
  if (match) {
    const start = parseDotted(match[1])
    const end = parseDotted(match[2])
    if (start !== null && end !== null) {
      return end < start ? { error: 'reversed' } : { intervals: [[start, end]] }
    }
    // -> Not two addresses: `10.0.0.1-20` is the per-octet form, read below
  }

  const parts = str.split('.')
  if (parts.length !== 4) {
    return { error: 'invalid' }
  }
  const octets = parts.map(parseOctetPattern)
  if (octets.some((runs) => runs === null)) {
    return { error: 'invalid' }
  }
  const [first, second, third, fourth] = octets
  const values = (runs) =>
    runs.flatMap(([start, end]) => Array.from({ length: end - start + 1 }, (_, i) => start + i))
  const prefixCount = [first, second, third].reduce(
    (product, runs) => product * values(runs).length,
    1
  )
  if (prefixCount * fourth.length > INTERVAL_LIMIT) {
    return { error: 'tooComplex' }
  }
  const intervals = []
  for (const a of values(first)) {
    for (const b of values(second)) {
      for (const c of values(third)) {
        const base = fromOctets([a, b, c, 0])
        for (const [start, end] of fourth) {
          intervals.push([base + start, base + end])
        }
      }
    }
  }
  return { intervals }
}

/** The fewest CIDR blocks covering exactly `start` to `end`, as `[network, prefix]` pairs. */
export function rangeToCidrs(start, end) {
  const blocks = []
  let cursor = start
  while (cursor <= end) {
    // -> The largest block aligned on the cursor -- its lowest set bit -- shrunk to what is left
    let size = cursor === 0 ? 2 ** 32 : (cursor & -cursor) >>> 0
    while (size > end - cursor + 1) {
      size /= 2
    }
    blocks.push([cursor, 32 - Math.log2(size)])
    cursor += size
  }
  return blocks
}
