import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import fastify from 'fastify'
import fastifyCors from '@fastify/cors'
import { security } from '../models/security.ts'
import { RATE_LIMIT_NAMES } from './rateLimit.ts'
import { corsOrigin, corsWhitelistOrigin } from './security.ts'

describe('corsWhitelistOrigin', () => {
  it('reads a hostname alone as HTTPS', () => {
    assert.equal(corsWhitelistOrigin('app.example.com'), 'https://app.example.com')
    assert.equal(corsWhitelistOrigin('app.example.com:8443'), 'https://app.example.com:8443')
    assert.equal(corsWhitelistOrigin('localhost'), 'https://localhost')
  })

  it('writes an origin the way a browser does', () => {
    assert.equal(corsWhitelistOrigin('https://App.Example.com/'), 'https://app.example.com')
    assert.equal(corsWhitelistOrigin('https://app.example.com:443'), 'https://app.example.com')
    assert.equal(corsWhitelistOrigin('http://localhost:8080'), 'http://localhost:8080')
    assert.equal(corsWhitelistOrigin('bücher.example'), 'https://xn--bcher-kva.example')
  })

  it('leaves what is not a web address as it is', () => {
    for (const entry of ['*', 'null', 'capacitor://localhost', 'chrome-extension://abcdef']) {
      assert.equal(corsWhitelistOrigin(entry), entry)
    }
  })

  it('refuses what can never match', () => {
    for (const entry of [
      'https://app.example.com/path',
      'app.example.com/path',
      'app.example.com?a=b',
      '*.example.com',
      'https://*.example.com',
      'https://user@app.example.com',
      'app example.com',
      'https://'
    ]) {
      assert.equal(corsWhitelistOrigin(entry), null, entry)
    }
  })
})

describe('the CORS whitelist', () => {
  const previous = (globalThis as any).WIKI
  let warnings: string[]

  beforeEach(() => {
    warnings = []
    ;(globalThis as any).WIKI = {
      logger: { warn: (message: string) => warnings.push(message) },
      config: {
        security: {
          corsMode: 'OFF',
          corsConfig: '',
          csp: { mode: 'OFF', directives: {} },
          framing: { mode: 'NONE', origins: [] },
          proxyTrust: { mode: 'NONE', addresses: [], hops: 1 },
          rateLimits: Object.fromEntries(
            RATE_LIMIT_NAMES.map((name) => [
              name,
              { isEnabled: true, max: 10, window: '2m', ban: '1h' }
            ])
          )
        }
      }
    }
  })

  afterEach(() => {
    ;(globalThis as any).WIKI = previous
  })

  it('answers the origins it lists and no other', async () => {
    const app = fastify()
    app.register(fastifyCors, {
      origin: corsOrigin({
        corsMode: 'HOSTNAMES',
        corsConfig: 'app.example.com\nhttp://localhost:8080, *.example.org'
      })
    })
    app.get('/', async () => 'ok')
    const allowed = async (origin: string) =>
      (await app.inject({ url: '/', headers: { origin } })).headers['access-control-allow-origin']

    for (const origin of ['https://app.example.com', 'http://localhost:8080']) {
      assert.equal(await allowed(origin), origin)
    }
    for (const origin of [
      'http://app.example.com',
      'https://app.example.com:8443',
      'https://app.example.com.evil.net',
      'https://sub.app.example.com',
      'https://localhost:8080',
      'https://a.example.org'
    ]) {
      assert.equal(await allowed(origin), undefined, origin)
    }
    assert.equal(warnings.length, 1)
    await app.close()
  })

  it('refuses an entry that can never match, only when the whitelist is changed', () => {
    const corsMode = 'HOSTNAMES'
    const refusal = security.validate({ corsMode, corsConfig: 'app.example.com\n*.example.org' })
    assert.match(refusal ?? '', /^'\*\.example\.org' is not a hostname/)

    assert.equal(security.validate({ corsMode, corsConfig: 'app.example.com' }), null)

    Object.assign((globalThis as any).WIKI.config.security, {
      corsMode,
      corsConfig: '*.example.org'
    })
    assert.equal(security.validate({ corsMode, corsConfig: '*.example.org' }), null)
  })
})
