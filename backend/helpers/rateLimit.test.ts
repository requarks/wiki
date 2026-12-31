import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { security } from '../models/security.ts'
import { RATE_LIMIT_NAMES, consumeRateLimit } from './rateLimit.ts'
import type { RateLimitPolicy } from '../models/rateLimits.ts'

const limit = { isEnabled: true, max: 10, window: '2m', ban: '1h' }

describe('the configured rate limits', () => {
  const previous = (globalThis as any).WIKI
  let consumed: { key: string; policy: RateLimitPolicy }[]

  beforeEach(() => {
    consumed = []
    ;(globalThis as any).WIKI = {
      config: {
        security: {
          corsMode: 'OFF',
          csp: { mode: 'OFF', directives: {} },
          framing: { mode: 'NONE', origins: [] },
          proxyTrust: { mode: 'NONE', addresses: [], hops: 1 },
          rateLimits: Object.fromEntries(RATE_LIMIT_NAMES.map((name) => [name, { ...limit }]))
        }
      },
      models: {
        rateLimits: {
          consume: async (key: string, policy: RateLimitPolicy) => {
            consumed.push({ key, policy })
            return { allowed: false, hits: 11, retryAfter: 60 }
          }
        }
      }
    }
  })

  afterEach(() => {
    ;(globalThis as any).WIKI = previous
  })

  it('counts against the numbers that are set', async () => {
    const verdict = await consumeRateLimit('suggestion', 'suggestion:x')
    assert.equal(verdict.allowed, false)
    assert.deepEqual(consumed, [
      { key: 'suggestion:x', policy: { max: 10, windowSeconds: 120, banSeconds: 3600 } }
    ])
  })

  it('counts nothing for a limit that is turned off, and leaves the others on', async () => {
    WIKI.config.security.rateLimits.suggestion.isEnabled = false
    assert.equal((await consumeRateLimit('suggestion', 'suggestion:x')).allowed, true)
    assert.equal(consumed.length, 0)
    assert.equal((await consumeRateLimit('auth', 'auth:x')).allowed, false)
  })

  it('keeps the limits an update leaves out, and drops names that are no limit', () => {
    const { rateLimits } = security.pickFields({
      rateLimits: { auth: { ...limit, max: 3, window: ' 5m ' }, bogus: limit }
    })
    assert.deepEqual(Object.keys(rateLimits), RATE_LIMIT_NAMES)
    assert.deepEqual(rateLimits.auth, { ...limit, max: 3, window: '5m' })
    assert.deepEqual(rateLimits.pageRender, limit)
  })

  it('refuses a limit that could not be applied, unless it is turned off', () => {
    const check = (change: object) =>
      security.validate(
        security.pickFields({ rateLimits: { pageRender: { ...limit, ...change } } })
      )
    assert.equal(check({}), null)
    for (const change of [
      { max: 0 },
      { window: '' },
      { window: 'soon' },
      { window: '0m' },
      { ban: '2y' }
    ]) {
      assert.match(check(change) ?? '', /page render requests/)
      assert.equal(check({ ...change, isEnabled: false }), null)
    }
  })
})
