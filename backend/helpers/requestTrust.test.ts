/**
 * Which proxies are believed about a request, through Fastify itself where that is what decides, and
 * which hostnames a request may name.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import fastify from 'fastify'

import {
  cleanForwardedHeaders,
  isServedHostname,
  isTrustedHop,
  proxyTrustRefusal,
  seenUnder
} from './requestTrust.ts'
import type { ProxyTrust } from './requestTrust.ts'

globalThis.WIKI = { config: { cloudflare: { ranges: [], updatedAt: null } } } as any

const trusting = (mode: string, rest: Partial<ProxyTrust> = {}): ProxyTrust => ({
  mode,
  addresses: [],
  hops: 1,
  cloudflare: false,
  ...rest
})

const CLIENT = '198.51.100.7'
const FORGED = '1.2.3.4'
const PROXY = '10.0.0.5'
const OUTER_PROXY = '10.0.0.6'

/** What Fastify makes of a request set up the way `index.ts` does it, and what `seenUnder` says it will. */
async function read(
  trust: ProxyTrust,
  { from, headers = {} }: { from: string; headers?: Record<string, string> },
  trustForwardedHost = false
) {
  const app = fastify({ trustProxy: (address, hop) => isTrustedHop(address, hop, trust) })
  app.addHook('onRequest', async (req) => cleanForwardedHeaders(req.headers, trustForwardedHost))
  app.get('/', async (req) => {
    const seen = seenUnder(req, trust, trustForwardedHost)
    assert.equal(seen.clientAddress, req.ip)
    assert.equal(seen.hostname, req.hostname)
    return { ip: req.ip, hostname: req.hostname }
  })
  const response = await app.inject({
    url: '/',
    remoteAddress: from,
    headers: { host: 'wiki.test:3000', ...headers }
  })
  assert.equal(response.statusCode, 200, response.body)
  return response.json()
}

const ipOf = async (...args: Parameters<typeof read>) => (await read(...args)).ip

describe('the client address', () => {
  const throughOne = { from: PROXY, headers: { 'x-forwarded-for': `${FORGED}, ${CLIENT}` } }
  const throughTwo = {
    from: PROXY,
    headers: { 'x-forwarded-for': `${FORGED}, ${CLIENT}, ${OUTER_PROXY}` }
  }
  const direct = { from: CLIENT, headers: { 'x-forwarded-for': FORGED } }

  test('is the connection when no proxy is trusted', async () => {
    assert.equal(await ipOf(trusting('NONE'), throughOne), PROXY)
    assert.equal(await ipOf(trusting('something else'), throughOne), PROXY)
  })

  test('is the first address that is not a listed proxy', async () => {
    const trust = trusting('ADDRESSES', { addresses: ['10.0.0.0/24'] })
    assert.equal(await ipOf(trust, throughOne), CLIENT)
    assert.equal(await ipOf(trust, throughTwo), CLIENT)
    assert.equal(await ipOf(trust, direct), CLIENT)
  })

  test('matches a listed IPv4 proxy as a dual-stack listener reports it', async () => {
    const trust = trusting('ADDRESSES', { addresses: [PROXY] })
    assert.equal(await ipOf(trust, { ...throughOne, from: `::ffff:${PROXY}` }), CLIENT)
  })

  test('is not forged through an empty list of proxies', async () => {
    assert.equal(await ipOf(trusting('ADDRESSES'), direct), CLIENT)
  })

  test('is found behind Cloudflare, alone or in front of a listed proxy', async () => {
    const edge = '172.70.1.1'
    const behindCloudflare = { from: edge, headers: { 'x-forwarded-for': `${FORGED}, ${CLIENT}` } }
    const behindBoth = {
      from: PROXY,
      headers: { 'x-forwarded-for': `${FORGED}, ${CLIENT}, ${edge}` }
    }
    const cloudflare = trusting('ADDRESSES', { cloudflare: true })
    const both = trusting('ADDRESSES', { cloudflare: true, addresses: [PROXY] })
    assert.equal(await ipOf(cloudflare, behindCloudflare), CLIENT)
    assert.equal(await ipOf(cloudflare, direct), CLIENT)
    assert.equal(await ipOf(both, behindBoth), CLIENT)
    assert.equal(await ipOf(trusting('ADDRESSES', { addresses: [PROXY] }), behindBoth), edge)

    // -> A downloaded list replaces the shipped one, whichever way it differs
    WIKI.config.cloudflare.ranges = [`${OUTER_PROXY}/32`]
    try {
      assert.equal(await ipOf(cloudflare, behindCloudflare), edge)
      assert.equal(await ipOf(cloudflare, { ...behindCloudflare, from: OUTER_PROXY }), CLIENT)
    } finally {
      WIKI.config.cloudflare.ranges = []
    }
  })

  test('is found behind a number of proxies', async () => {
    assert.equal(await ipOf(trusting('HOPS', { hops: 1 }), throughOne), CLIENT)
    assert.equal(await ipOf(trusting('HOPS', { hops: 2 }), throughTwo), CLIENT)
  })

  test('is the first entry when everything is trusted', async () => {
    assert.equal(await ipOf(trusting('ALL'), throughOne), FORGED)
  })

  test('loses the port a proxy adds', async () => {
    const trust = trusting('HOPS')
    for (const [sent, ip] of [
      [`${CLIENT}:5123`, CLIENT],
      ['[2001:db8::1]:5123', '2001:db8::1'],
      ['[2001:db8::1]', '2001:db8::1'],
      ['2001:db8::1', '2001:db8::1'],
      ['unknown', 'unknown']
    ]) {
      assert.equal(await ipOf(trust, { from: PROXY, headers: { 'x-forwarded-for': sent } }), ip)
    }
  })
})

describe('the hostname', () => {
  const request = { from: PROXY, headers: { 'x-forwarded-host': 'evil.test, other.test:80' } }
  const trust = trusting('ADDRESSES', { addresses: [PROXY] })

  test('is the Host header, a trusted proxy or not', async () => {
    assert.equal((await read(trust, request)).hostname, 'wiki.test')
    assert.equal((await read(trusting('ALL'), request)).hostname, 'wiki.test')
  })

  test('is the forwarded one only from a trusted proxy, and only when that is trusted too', async () => {
    assert.equal((await read(trust, request, true)).hostname, 'other.test')
    assert.equal((await read(trust, { ...request, from: CLIENT }, true)).hostname, 'wiki.test')
    assert.equal((await read(trusting('NONE'), request, true)).hostname, 'wiki.test')
  })

  test('is served by the site that has it, or by a catch-all', () => {
    assert.equal(isServedHostname('wiki.test', ['wiki.test']), true)
    assert.equal(isServedHostname('evil.test', ['wiki.test']), false)
    assert.equal(isServedHostname('constructor', ['wiki.test']), false)
    assert.equal(isServedHostname('evil.test', ['wiki.test', '*']), true)
  })
})

describe('proxyTrustRefusal', () => {
  test('takes a setting that says which proxies', () => {
    assert.equal(proxyTrustRefusal(trusting('NONE')), null)
    assert.equal(proxyTrustRefusal(trusting('ADDRESSES', { addresses: [PROXY, 'fd00::/8'] })), null)
    assert.equal(proxyTrustRefusal(trusting('ADDRESSES', { cloudflare: true })), null)
    assert.equal(proxyTrustRefusal(trusting('HOPS', { hops: 10 })), null)
  })

  test('refuses one that does not', () => {
    for (const trust of [
      trusting('SOME'),
      trusting('ADDRESSES'),
      trusting('ADDRESSES', { addresses: ['proxy.local'] }),
      trusting('ADDRESSES', { addresses: ['0.0.0.0/0'] }),
      trusting('ADDRESSES', { addresses: ['::/0'] }),
      trusting('HOPS', { hops: 0 }),
      trusting('HOPS', { hops: 11 }),
      trusting('HOPS', { hops: 1.5 }),
      trusting('HOPS', { hops: Number.NaN })
    ]) {
      assert.equal(typeof proxyTrustRefusal(trust), 'string', JSON.stringify(trust))
    }
  })
})
