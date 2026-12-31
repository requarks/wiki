/**
 * The common ways a wiki is reached, as Admin → Security → Reverse Proxy offers them. A preset is a way
 * of WRITING the `proxyTrust` setting and is not stored: which one is in use is read back from the
 * setting itself (`proxyPresetOf`), so each one stands for a setting no other does.
 */

import { parseIpv6 } from '@/tools/ipv6'

/**
 * Where Cloudflare connects from, as it publishes it: https://www.cloudflare.com/ips-v4 and /ips-v6. A
 * setting saved before a change to this list reads back as proxies listed by address, still in force.
 */
export const CLOUDFLARE_RANGES = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32'
]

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

export function withoutCloudflare(addresses) {
  return addresses.filter((address) => !CLOUDFLARE_RANGES.includes(address))
}

/** Which preset a `proxyTrust` setting is. */
export function proxyPresetOf({ mode, addresses, hops }) {
  if (mode === 'NONE') {
    return 'none'
  }
  if (mode === 'HOPS' && hops === 1) {
    return 'container'
  }
  if (mode !== 'ADDRESSES') {
    return 'custom'
  }
  if (addresses.every((address) => LOOPBACK_ADDRESSES.includes(address))) {
    return 'local'
  }
  if (CLOUDFLARE_RANGES.every((range) => addresses.includes(range))) {
    return withoutCloudflare(addresses).length > 0 ? 'cloudflareProxy' : 'cloudflare'
  }
  return 'remote'
}

/**
 * The `proxyTrust` setting a preset stands for.
 *
 * @param {object} fields What the screen has fields for: `addresses` is read by the presets that ask
 *   for the proxy's own address, `mode` and `hops` by `custom` alone
 */
export function proxyTrustOf(preset, { addresses, mode, hops }) {
  const byAddress = (list) => ({ mode: 'ADDRESSES', addresses: list, hops: 1 })
  switch (preset) {
    case 'local':
      return byAddress(LOOPBACK_ADDRESSES)
    case 'container':
      return { mode: 'HOPS', addresses: [], hops: 1 }
    case 'remote':
      return byAddress(addresses)
    case 'cloudflare':
      return byAddress(CLOUDFLARE_RANGES)
    case 'cloudflareProxy':
      return byAddress([...CLOUDFLARE_RANGES, ...addresses])
    case 'custom':
      return mode === 'ADDRESSES'
        ? byAddress(addresses)
        : { mode, addresses: [], hops: mode === 'HOPS' ? hops : 1 }
    default:
      return { mode: 'NONE', addresses: [], hops: 1 }
  }
}

/** An address as a 128-bit integer, an IPv4 one as its IPv4-mapped form. Null when it is neither. */
function toBits(address) {
  return parseIpv6(address.includes(':') ? address : `::ffff:${address}`)
}

export function isCloudflareAddress(address) {
  const bits = toBits(address)
  return (
    bits !== null &&
    CLOUDFLARE_RANGES.some((range) => {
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
export function matchingPresets({ connectionAddress, forwardedFor }) {
  const forwarded = parseAddresses(forwardedFor)
  const connection = plainAddress(connectionAddress)
  if (forwarded.length < 1) {
    return []
  }
  if (isCloudflareAddress(connection)) {
    return ['cloudflare']
  }
  if (isCloudflareAddress(forwarded.at(-1))) {
    return ['cloudflareProxy']
  }
  if (forwarded.length > 1) {
    return []
  }
  return LOOPBACK_ADDRESSES.includes(connection) ? ['local'] : ['container', 'remote']
}
