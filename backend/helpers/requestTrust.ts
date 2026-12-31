/**
 * What a request may say about itself: which proxies are believed about the client's address, and
 * which hostnames the wiki answers to.
 *
 * Both are settings in the `security` blob (`proxyTrust`, `trustForwardedHost`,
 * `refuseUnknownHostnames`) and both are read per request, by `index.ts`. See
 * `.claude/rules/request-trust.md`.
 */

import net from 'node:net'

import { cloudflareRanges } from './cloudflare.ts'
import { matchesIpRanges, parseIpRange } from './network.ts'
import type { FastifyRequest } from 'fastify'

/**
 * - `NONE` — no proxy: the client is whoever is connected, and every forwarded header is ignored.
 * - `ADDRESSES` — the proxies are the listed addresses, and Cloudflare's when it is trusted. The chain is walked from the connection
 *   outwards, and the first address that is not listed is the client.
 * - `HOPS` — this many proxies, regardless of their addresses.
 * - `ALL` — every hop is believed, so the client is the first entry of `X-Forwarded-For`, which it can
 *   write itself. What the setting used to be, kept for an installation that was upgraded with it on:
 *   it can be left and not chosen (`security.validate`).
 */
export const PROXY_TRUST_MODES = ['NONE', 'ADDRESSES', 'HOPS', 'ALL'] as const

/** The most proxies `HOPS` can be set to. More than anybody has in front of a wiki. */
export const MAX_PROXY_HOPS = 10

export interface ProxyTrust {
  mode: string
  /** For `ADDRESSES`: single addresses or CIDR subnets. */
  addresses: string[]
  /** For `HOPS`. */
  hops: number
  /** For `ADDRESSES`: whether Cloudflare is a proxy too, at the addresses it publishes. */
  cloudflare: boolean
}

/**
 * Whether one hop of a request's chain is a proxy to believe.
 *
 * @param address Who made that hop. Absent for a connection over a unix socket
 * @param hop How far out it is: 0 is whoever is connected to this server
 */
export function isTrustedHop(
  address: string | undefined,
  hop: number,
  trust: ProxyTrust | undefined
): boolean {
  switch (trust?.mode) {
    case 'ADDRESSES':
      // -> `matchesIpRanges` reads an empty list as no restriction, which here would be everybody
      return (
        (trust.addresses.length > 0 && matchesIpRanges(address, trust.addresses)) ||
        (trust.cloudflare && matchesIpRanges(address, cloudflareRanges()))
      )
    case 'HOPS':
      return hop < trust.hops
    case 'ALL':
      return true
    default:
      return false
  }
}

/** Why a proxy setting cannot be saved, or null when it can. */
export function proxyTrustRefusal(trust: ProxyTrust): string | null {
  if (!(PROXY_TRUST_MODES as readonly string[]).includes(trust.mode)) {
    return `"${trust.mode}" is not a valid proxy mode.`
  }
  for (const entry of trust.addresses) {
    const range = parseIpRange(entry)
    if (!range) {
      return `'${entry}' is not an IP address or CIDR range, e.g. 10.0.0.5 or 10.0.0.0/24.`
    }
    if (range.prefix === 0) {
      return `'${entry}' is every address there is, so anybody could choose the address the wiki sees them at. List your proxies only.`
    }
  }
  if (trust.mode === 'ADDRESSES' && trust.addresses.length < 1 && !trust.cloudflare) {
    return 'Trusting proxies by address needs at least one address.'
  }
  if (
    trust.mode === 'HOPS' &&
    !(Number.isInteger(trust.hops) && trust.hops >= 1 && trust.hops <= MAX_PROXY_HOPS)
  ) {
    return `The number of proxies must be between 1 and ${MAX_PROXY_HOPS}.`
  }
  return null
}

/**
 * An `X-Forwarded-For` entry without the port some proxies add to it (`203.0.113.4:5123`,
 * `[2001:db8::1]:5123`). Left on, every connection of one client is an address of its own, and gets a
 * rate limit of its own.
 */
function withoutPort(entry: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(entry)
  if (bracketed && net.isIPv6(bracketed[1])) {
    return bracketed[1]
  }
  const ported = /^([\d.]+):\d+$/.exec(entry)
  return ported && net.isIPv4(ported[1]) ? ported[1] : entry
}

/**
 * Put a request's forwarded headers in the state everything after may read them in. The first
 * `onRequest` hook, since Fastify reads them whenever `req.ip` or `req.host` is asked for.
 *
 * `X-Forwarded-Host` goes unless it is trusted by a setting of its own: a proxy worth believing about
 * the client's address commonly passes this header through from the client untouched, and it decides
 * which site a request is for.
 */
export function cleanForwardedHeaders(
  headers: Record<string, string | string[] | undefined>,
  trustForwardedHost: boolean
): void {
  if (!trustForwardedHost) {
    delete headers['x-forwarded-host']
  }
  const forwardedFor = headers['x-forwarded-for']
  if (typeof forwardedFor === 'string') {
    headers['x-forwarded-for'] = forwardedFor
      .split(',')
      .map((entry) => withoutPort(entry.trim()))
      .join(', ')
  }
}

/** A `Host` value without its port, read as Fastify reads `req.hostname`. */
function hostnameOf(host: string): string {
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':', 1)[0]
}

/** A request as it reached the server, and what a proxy setting makes of it. */
export interface RequestSeen {
  /** Who is connected to this server: the client itself, or the proxy nearest to the wiki. */
  connectionAddress: string
  /** The headers as they were sent, empty when absent. */
  forwardedFor: string
  forwardedHost: string
  host: string
  /** The address and hostname the wiki would act on. */
  clientAddress: string
  hostname: string
}

/**
 * What a request looks like under a proxy setting that is not necessarily the one in force, so that
 * an administrator can see the effect of a change before saving it, and so that a save that would
 * shut them out can be refused.
 *
 * Read off the raw headers: by the time a route runs, `cleanForwardedHeaders` has been through the
 * others with the setting that is in force.
 */
export function seenUnder(
  req: FastifyRequest,
  trust: ProxyTrust,
  trustForwardedHost: boolean
): RequestSeen {
  const sent = (name: string) => {
    const values: string[] = []
    const raw = req.raw.rawHeaders
    for (let i = 0; i < raw.length; i += 2) {
      if (raw[i].toLowerCase() === name) {
        values.push(raw[i + 1])
      }
    }
    return values.join(', ')
  }
  const connectionAddress = req.raw.socket.remoteAddress ?? ''
  const forwardedFor = sent('x-forwarded-for')
  const forwardedHost = sent('x-forwarded-host')
  const host = req.headers.host ?? ''

  const chain = [
    connectionAddress,
    ...forwardedFor
      .split(',')
      .map((entry) => withoutPort(entry.trim()))
      .filter(Boolean)
      .toReversed()
  ]
  const client = chain.findIndex((address, hop) => !isTrustedHop(address, hop, trust))
  const believed =
    trustForwardedHost && forwardedHost && isTrustedHop(connectionAddress, 0, trust)
      ? forwardedHost.split(',').at(-1)!.trim()
      : host
  return {
    connectionAddress,
    forwardedFor,
    forwardedHost,
    host,
    // -> Every hop trusted: the outermost, which is what `proxy-addr` answers too
    clientAddress: chain.at(client)!,
    hostname: hostnameOf(believed)
  }
}

/** Whether one of these site hostnames answers a request for this one, a catch-all site included. */
export function isServedHostname(hostname: string, hostnames: readonly string[]): boolean {
  return hostnames.includes('*') || hostnames.includes(hostname)
}

/**
 * Why a change to the sites' hostnames would shut out the administrator making it, or null.
 *
 * Moving a site to another hostname is allowed to stop the old one working: that is what it is for,
 * and the administrator carries on at the new one. What this catches is a proxy that does not pass
 * the browser's hostname on — the browser is at `wiki.example.com` and the wiki is asked for
 * `wiki:3000` — behind which a site given its proper hostname can no longer be reached at all while
 * unknown hostnames are refused, from the setting that refuses them included.
 *
 * @param hostnames Every site's hostname, as they will be after the change
 */
export function hostnameChangeRefusal(
  req: FastifyRequest,
  hostnames: readonly string[]
): string | null {
  if (
    WIKI.config.security?.refuseUnknownHostnames !== true ||
    req.apiKey ||
    isServedHostname(req.hostname, hostnames)
  ) {
    return null
  }
  const origin = req.headers.origin
  if (!origin || !URL.canParse(origin) || new URL(origin).hostname === req.hostname) {
    return null
  }
  return `Your reverse proxy asks the wiki for "${req.hostname}" rather than "${new URL(origin).hostname}", so after this change the wiki would refuse every request. Have the proxy pass the original Host header on, or turn off "Refuse Unknown Hostnames" under Admin → Security first.`
}
