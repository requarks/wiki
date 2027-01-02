/**
 * An analytics or comments provider that needs a number, such as the ID of an account, serves nothing
 * until it has one: the 0 such a field starts at is not one.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'

import { analytics } from './analytics.ts'
import { comments } from './comments.ts'

describe('a provider with a required number', () => {
  const previous = (globalThis as any).WIKI

  before(async () => {
    const quiet = () => {}
    ;(globalThis as any).WIKI = {
      SERVERPATH: path.join(import.meta.dirname, '..'),
      sites: {},
      logger: { debug: quiet, info: quiet, warn: quiet, error: quiet }
    }
    await analytics.refreshFromDisk()
    await comments.refreshFromDisk()
  })

  after(() => {
    analytics.definitions = []
    comments.moduleDefinitions = []
    ;(globalThis as any).WIKI = previous
  })

  function configure(config: Record<string, unknown>) {
    ;(globalThis as any).WIKI.sites.site = { config }
  }

  for (const [key, prop, others] of [
    ['contentsquare', 'siteId', {}],
    ['statcounter', 'projectId', { securityToken: 'abc' }],
    ['yandex', 'tagNumber', {}]
  ] as const) {
    test(`adds no ${key} tag until it is filled in`, () => {
      const serves = (config: Record<string, unknown>) => {
        const providers = { [key]: { isEnabled: true, config: { ...others, ...config } } }
        configure({ analytics: { providers } })
        return analytics.servesTags('site')
      }
      assert.equal(serves({}), false)
      assert.equal(serves({ [prop]: 0 }), false)
      assert.equal(serves({ [prop]: 1234 }), true)
    })
  }

  test('shows no hyvortalk widget until it is filled in', () => {
    const served = (config: Record<string, unknown>) => {
      const providers = { hyvortalk: { config } }
      configure({
        features: { comments: true },
        comments: { provider: 'hyvortalk', providers }
      })
      return comments.publicConfigFor('site').provider
    }
    assert.equal(served({}), '')
    assert.equal(served({ websiteId: 0 }), '')
    assert.equal(served({ websiteId: 1234 }), 'hyvortalk')
  })
})
