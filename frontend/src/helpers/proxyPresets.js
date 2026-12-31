/**
 * The common ways a wiki is reached, as Admin → Security → Reverse Proxy offers them. A preset is a way
 * of WRITING the `proxyTrust` setting and is not stored: which one is in use is read back from the
 * setting itself (`proxyPresetOf`), so each one stands for a setting no other does.
 */

import { parseIpv6 } from '@/tools/ipv6'

export const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1']

/**
 * The presets in the order they are offered, each with the way a request takes to the wiki. Stops in
 * the same inner list are on one machine.
 */
export const PROXY_PRESETS = [
  { key: 'none', path: [['visitor'], ['wiki']] },
  { key: 'local', path: [['visitor'], ['proxy', 'wiki']] },
  { key: 'container', path: [['visitor'], ['ingress'], ['wiki']] },
  { key: 'remote', path: [['visitor'], ['proxy'], ['wiki']] },
  { key: 'cloudflare', path: [['visitor'], ['cloudflare'], ['wiki']] },
  { key: 'cloudflareProxy', path: [['visitor'], ['cloudflare'], ['proxy'], ['wiki']] },
  { key: 'custom', path: [['visitor'], ['custom'], ['wiki']] }
]

/** Entries typed one per line, or separated by commas or spaces. */
export function parseAddresses(text) {
  return text.split(/[\n,\s]+/).filter(Boolean)
}

/** Which preset a `proxyTrust` setting is. */
export function proxyPresetOf({ mode, addresses, hops, cloudflare }) {
  if (mode === 'NONE') {
    return 'none'
  }
  if (mode === 'HOPS' && hops === 1) {
    return 'container'
  }
  if (mode !== 'ADDRESSES') {
    return 'custom'
  }
  if (cloudflare) {
    return addresses.length > 0 ? 'cloudflareProxy' : 'cloudflare'
  }
  return addresses.every((address) => LOOPBACK_ADDRESSES.includes(address)) ? 'local' : 'remote'
}

/**
 * The `proxyTrust` setting a preset stands for.
 *
 * @param {object} fields What the screen has fields for: `addresses` is read by the presets that ask
 *   for the proxy's own address, `mode` and `hops` by `custom` alone
 */
export function proxyTrustOf(preset, { addresses, mode, hops }) {
  const byAddress = (list, cloudflare = false) => ({
    mode: 'ADDRESSES',
    addresses: list,
    hops: 1,
    cloudflare
  })
  switch (preset) {
    case 'local':
      return byAddress(LOOPBACK_ADDRESSES)
    case 'container':
      return { mode: 'HOPS', addresses: [], hops: 1, cloudflare: false }
    case 'remote':
      return byAddress(addresses)
    case 'cloudflare':
      return byAddress([], true)
    case 'cloudflareProxy':
      return byAddress(addresses, true)
    case 'custom':
      return mode === 'ADDRESSES'
        ? byAddress(addresses)
        : { mode, addresses: [], hops: mode === 'HOPS' ? hops : 1, cloudflare: false }
    default:
      return { mode: 'NONE', addresses: [], hops: 1, cloudflare: false }
  }
}

/** An address as a 128-bit integer, an IPv4 one as its IPv4-mapped form. Null when it is neither. */
function toBits(address) {
  return parseIpv6(address.includes(':') ? address : `::ffff:${address}`)
}

/** @param {string[]} ranges Where Cloudflare connects from, as the server has it */
export function isCloudflareAddress(address, ranges) {
  const bits = toBits(address)
  return (
    bits !== null &&
    ranges.some((range) => {
      const [base, prefix] = range.split('/')
      const hostBits = BigInt((base.includes(':') ? 128 : 32) - Number(prefix))
      return bits >> hostBits === toBits(base) >> hostBits
    })
  )
}

/** An address as somebody would write it: a dual-stack listener reports IPv4 as `::ffff:10.0.0.5`. */
export function plainAddress(address) {
  return address.replace(/^::ffff:(?=\d+\.)/i, '')
}

/**
 * The presets that fit a request the server received, from who was connected and what it forwarded.
 * Empty when the request does not tell: nothing was forwarded, which a proxy that sends no header
 * looks like as well, or there were several proxies and nothing says whose they are.
 */
export function matchingPresets({ connectionAddress, forwardedFor }, cloudflareRanges) {
  const forwarded = parseAddresses(forwardedFor)
  const connection = plainAddress(connectionAddress)
  if (forwarded.length < 1) {
    return []
  }
  if (isCloudflareAddress(connection, cloudflareRanges)) {
    return ['cloudflare']
  }
  if (isCloudflareAddress(forwarded.at(-1), cloudflareRanges)) {
    return ['cloudflareProxy']
  }
  if (forwarded.length > 1) {
    return []
  }
  return LOOPBACK_ADDRESSES.includes(connection) ? ['local'] : ['container', 'remote']
}
