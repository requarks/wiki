/**
 * IPv6 arithmetic for the IPv6 tool (`ToolIpv6.vue`): parsing, the RFC 5952 text form, prefixes,
 * address types and modified EUI-64.
 *
 * An address is a 128-bit BigInt. Nothing here touches a Number past 32 bits, so a /0 counts its
 * 2^128 addresses as exactly as a /127 counts its two.
 */

import { parseDotted, toDotted } from './ipv4'

const ALL = (1n << 128n) - 1n

const GROUP = /^[0-9a-f]{1,4}$/i

// ADDRESSES

/** Eight 16-bit groups, most significant first. */
export function toGroups(n) {
  return Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(112 - i * 16)) & 0xffffn))
}

export function fromGroups(groups) {
  return groups.reduce((acc, group) => (acc << 16n) | BigInt(group), 0n)
}

/**
 * An address in any RFC 4291 text form, or null: at most one `::`, standing for at least one group;
 * one to four hex digits per group; an IPv4 address in dotted decimal allowed as the last 32 bits.
 */
export function parseIpv6(input) {
  const str = input.trim()
  if (!str || /[^0-9a-f:.]/i.test(str)) {
    return null
  }

  // -> The dotted tail becomes the two groups it stands for
  let text = str
  let tail = []
  const lastColon = text.lastIndexOf(':')
  if (text.includes('.')) {
    const v4 = parseDotted(text.slice(lastColon + 1))
    if (v4 === null) {
      return null
    }
    tail = [v4 >>> 16, v4 & 0xffff]
    text = text.slice(0, lastColon + 1)
    // -> `::1.2.3.4` leaves `::`; `1:2:3:4:5:6:1.2.3.4` leaves `1:2:3:4:5:6:`, whose colon was the separator
    if (!text.endsWith('::')) {
      text = text.slice(0, -1)
    }
  }

  const readGroups = (part) => {
    if (part === '') {
      return []
    }
    const groups = part.split(':')
    return groups.every((group) => GROUP.test(group))
      ? groups.map((group) => Number.parseInt(group, 16))
      : null
  }

  const gap = text.indexOf('::')
  if (gap < 0) {
    const groups = readGroups(text)
    if (!groups || groups.length + tail.length !== 8) {
      return null
    }
    return fromGroups([...groups, ...tail])
  }
  if (text.indexOf('::', gap + 1) >= 0) {
    return null
  }
  const head = readGroups(text.slice(0, gap))
  const rest = readGroups(text.slice(gap + 2))
  if (!head || !rest) {
    return null
  }
  const known = head.length + rest.length + tail.length
  if (known > 7) {
    return null
  }
  return fromGroups([...head, ...Array(8 - known).fill(0), ...rest, ...tail])
}

/** Every group, four digits each. */
export function toExpanded(n) {
  return toGroups(n)
    .map((group) => group.toString(16).padStart(4, '0'))
    .join(':')
}

/**
 * The RFC 5952 form: lowercase, no leading zeros, the longest run of two or more zero groups (the
 * first, on a tie) as `::`, and an IPv4-mapped address with its last 32 bits dotted (§5).
 */
export function toCanonical(n) {
  if (n >> 32n === 0xffffn) {
    return `::ffff:${toDotted(Number(n & 0xffffffffn))}`
  }
  const groups = toGroups(n)
  let best = { start: -1, length: 0 }
  for (let i = 0; i < 8; i++) {
    if (groups[i] !== 0) {
      continue
    }
    let end = i
    while (end < 8 && groups[end] === 0) {
      end++
    }
    if (end - i > best.length) {
      best = { start: i, length: end - i }
    }
    i = end
  }
  const hex = groups.map((group) => group.toString(16))
  if (best.length < 2) {
    return hex.join(':')
  }
  return `${hex.slice(0, best.start).join(':')}::${hex.slice(best.start + best.length).join(':')}`
}

/** Sixteen bits per group, between colons. */
export function toBinary(n) {
  return toGroups(n)
    .map((group) => group.toString(2).padStart(16, '0'))
    .join(':')
}

/** The nibble-reversed name under `ip6.arpa`. */
export function toReverse(n) {
  return `${[...n.toString(16).padStart(32, '0')].reverse().join('.')}.ip6.arpa`
}

// PREFIXES

export function prefixToMask(prefix) {
  return ALL ^ ((1n << BigInt(128 - prefix)) - 1n)
}

/** A prefix length after the slash, 0 to 128, or null. */
export function parsePrefix(str) {
  const trimmed = str.trim()
  if (!/^\d{1,3}$/.test(trimmed)) {
    return null
  }
  const prefix = Number.parseInt(trimmed, 10)
  return prefix <= 128 ? prefix : null
}

/** The block `address` sits in at `prefix`. IPv6 has no broadcast, so every address is counted. */
export function subnetOf(address, prefix) {
  const mask = prefixToMask(prefix)
  const network = address & mask
  const size = 1n << BigInt(128 - prefix)
  return {
    prefix,
    network,
    last: network + size - 1n,
    size,
    // -> How many /64s, the size of one LAN, a block of this prefix holds
    slash64s: prefix <= 64 ? 1n << BigInt(64 - prefix) : null
  }
}

// ADDRESS TYPES

/** The 32 bits at `shift` from the right, as an IPv4 address. */
const ipv4At = (n, shift) => Number((n >> BigInt(shift)) & 0xffffffffn)

/** Multicast scopes by the low nibble of the second byte (RFC 7346). */
const MULTICAST_SCOPES = {
  1: 'interfaceLocal',
  2: 'linkLocal',
  3: 'realmLocal',
  4: 'adminLocal',
  5: 'siteLocal',
  8: 'organizationLocal',
  14: 'global'
}

/*
  The blocks worth naming, most specific first -- ::1 and :: before the IPv4-compatible ::/96 they
  sit in, the documentation 3fff::/20 before the global unicast 2000::/3. `ipv4` says where an
  embedded IPv4 address sits, as a shift from the right.
*/
const BLOCKS = [
  ['::', 128, 'unspecified'],
  ['::1', 128, 'loopback'],
  ['::ffff:0:0', 96, 'ipv4Mapped', { ipv4: 0 }],
  ['64:ff9b::', 96, 'nat64', { ipv4: 0 }],
  ['64:ff9b:1::', 48, 'nat64Local'],
  ['::', 96, 'ipv4Compatible', { ipv4: 0 }],
  ['100::', 64, 'discard'],
  ['2001::', 32, 'teredo'],
  ['2001:db8::', 32, 'documentation'],
  ['3fff::', 20, 'documentation'],
  ['2002::', 16, '6to4', { ipv4: 80 }],
  ['fe80::', 10, 'linkLocal'],
  ['fc00::', 7, 'uniqueLocal'],
  ['ff00::', 8, 'multicast'],
  ['2000::', 3, 'globalUnicast']
].map(([address, prefix, kind, extra]) => ({
  network: parseIpv6(address),
  mask: prefixToMask(prefix),
  kind,
  ...extra
}))

/**
 * What kind of address this is, with what it carries: the embedded IPv4 address of the transition
 * forms, a Teredo server and its client (stored inverted, RFC 4380), a multicast scope. An address
 * in no named block is `reserved`.
 *
 * @returns {{ kind: string, ipv4?: string, teredoServer?: string, teredoClient?: string, scope?: string }}
 */
export function addressKind(n) {
  const block = BLOCKS.find((b) => (n & b.mask) === b.network)
  if (!block) {
    return { kind: 'reserved' }
  }
  const out = { kind: block.kind }
  if (block.ipv4 !== undefined) {
    out.ipv4 = toDotted(ipv4At(n, block.ipv4))
  }
  if (block.kind === 'teredo') {
    out.teredoServer = toDotted(ipv4At(n, 64))
    out.teredoClient = toDotted((ipv4At(n, 0) ^ 0xffffffff) >>> 0)
  }
  if (block.kind === 'multicast') {
    out.scope = MULTICAST_SCOPES[Number((n >> 112n) & 0xfn)] ?? 'reserved'
  }
  return out
}

// MODIFIED EUI-64

/** A MAC address as six bytes -- `aa:bb:cc:dd:ee:ff`, `aa-bb-cc-dd-ee-ff`, `aabb.ccdd.eeff` or bare. */
export function parseMac(input) {
  const str = input.trim().toLowerCase()
  let hex = null
  if (/^[0-9a-f]{2}([:-])[0-9a-f]{2}(\1[0-9a-f]{2}){4}$/.test(str)) {
    hex = str.replace(/[:-]/g, '')
  } else if (/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/.test(str) || /^[0-9a-f]{12}$/.test(str)) {
    hex = str.replace(/\./g, '')
  }
  return hex
    ? Array.from({ length: 6 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16))
    : null
}

export function formatMac(bytes) {
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(':')
}

/**
 * The modified EUI-64 interface identifier of a MAC address (RFC 4291 appendix A): `ff:fe` in the
 * middle and the universal/local bit flipped. A 64-bit BigInt.
 */
export function macToInterfaceId(mac) {
  const bytes = [mac[0] ^ 0x02, mac[1], mac[2], 0xff, 0xfe, mac[3], mac[4], mac[5]]
  return bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n)
}

/** An interface identifier as four groups, as it is written after a /64. */
export function formatInterfaceId(iid) {
  return toGroups(iid)
    .slice(4)
    .map((group) => group.toString(16).padStart(4, '0'))
    .join(':')
}

/** The link-local address built on an interface identifier. */
export function linkLocalFor(iid) {
  return parseIpv6('fe80::') | iid
}

/**
 * An interface identifier from what was typed: a whole address (its last 64 bits) or the four groups
 * alone. Null when it is neither.
 */
export function parseInterfaceId(input) {
  const address = parseIpv6(input)
  if (address !== null) {
    return address & ((1n << 64n) - 1n)
  }
  const groups = input.trim().split(':')
  if (groups.length !== 4 || !groups.every((group) => GROUP.test(group))) {
    return null
  }
  return fromGroups(groups.map((group) => Number.parseInt(group, 16)))
}

/** The MAC address a modified EUI-64 identifier was built from, or null when it has no `ff:fe`. */
export function interfaceIdToMac(iid) {
  const bytes = Array.from({ length: 8 }, (_, i) => Number((iid >> BigInt(56 - i * 8)) & 0xffn))
  if (bytes[3] !== 0xff || bytes[4] !== 0xfe) {
    return null
  }
  return [bytes[0] ^ 0x02, bytes[1], bytes[2], bytes[5], bytes[6], bytes[7]]
}
