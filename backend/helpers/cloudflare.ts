/**
 * Where Cloudflare connects from, for a wiki that trusts it as a proxy (`security.proxyTrust.cloudflare`).
 *
 * The list is Cloudflare's to change, so it is kept as a setting of its own (`cloudflare`) and brought
 * up to date by `security.refreshCloudflareRanges`. See `.claude/rules/request-trust.md`.
 */

import { isPublicAddress, parseIpRange } from './network.ts'

/** Cloudflare's own list, as JSON. The same one as at https://www.cloudflare.com/ips/. */
const CLOUDFLARE_RANGES_URL = 'https://api.cloudflare.com/client/v4/ips'

const FETCH_TIMEOUT_MS = 10_000

/**
 * The list as of 2026-12-31, in use until one has been downloaded. Not a default in `base.yml`: those
 * are merged with the stored value by position, which would bring back a range Cloudflare has given up.
 */
const SHIPPED_RANGES: readonly string[] = [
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

/** The ranges in force on this instance. */
export function cloudflareRanges(): readonly string[] {
  const { ranges } = WIKI.config.cloudflare
  return ranges.length > 0 ? ranges : SHIPPED_RANGES
}

/**
 * The ranges in an answer from Cloudflare.
 *
 * Whoever is at one of these can choose the address the wiki sees them at, so an answer is taken whole
 * or not at all: both families there, and every entry a public network of a plausible size.
 *
 * @throws When the answer is anything else
 */
export function parseCloudflareRanges(answer: any): string[] {
  const { ipv4_cidrs: ipv4, ipv6_cidrs: ipv6 } = answer?.result ?? {}
  for (const [entries, family, widest] of [
    [ipv4, 'ipv4', 8],
    [ipv6, 'ipv6', 16]
  ] as const) {
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 200) {
      throw new Error('Cloudflare did not answer with the list of its addresses.')
    }
    for (const entry of entries) {
      const range = parseIpRange(String(entry))
      if (
        range?.family !== family ||
        range.prefix === undefined ||
        range.prefix < widest ||
        !isPublicAddress(range.address)
      ) {
        throw new Error(`Cloudflare answered with an unexpected address range: ${entry}`)
      }
    }
  }
  return [...ipv4, ...ipv6]
}

/** @throws When Cloudflare cannot be reached, or does not answer with a list that can be used */
export async function fetchCloudflareRanges(): Promise<string[]> {
  const resp = await fetch(CLOUDFLARE_RANGES_URL, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })
  if (!resp.ok) {
    throw new Error(`Cloudflare answered with HTTP ${resp.status}.`)
  }
  return parseCloudflareRanges(await resp.json())
}
