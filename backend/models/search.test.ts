/**
 * Which dictionary a page is indexed and searched with. The built-in mapping is keyed by language, and
 * one keyed by a code no locale uses is never found: Norwegian was mapped as `no` alone, so pages in
 * `nb-NO` and `nn-NO` were searched without a stemmer.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { search } from './search.ts'

const AVAILABLE = ['simple', 'english', 'norwegian', 'portuguese']

describe('the dictionary of a locale', () => {
  const previous = globalThis.WIKI
  let dictOverrides: Record<string, string>

  beforeEach(() => {
    dictOverrides = {}
    globalThis.WIKI = {
      config: { search: { termHighlighting: true, dictOverrides } },
      logger: { warn() {} }
    } as any
  })

  afterEach(() => {
    globalThis.WIKI = previous
  })

  test('is the built-in one of its language, Norwegian included', () => {
    for (const locale of ['nb-NO', 'nn-NO', 'nb', 'nn', 'no']) {
      assert.equal(search.dictionaryForLocale(locale, AVAILABLE), 'norwegian', locale)
    }
    assert.equal(search.dictionaryForLocale('pt-BR', AVAILABLE), 'portuguese')
  })

  test('is the override when there is one, the locale before its language', () => {
    dictOverrides.nb = 'simple'
    dictOverrides.pt = 'simple'
    dictOverrides['pt-BR'] = 'english'
    assert.equal(search.dictionaryForLocale('nb-NO', AVAILABLE), 'simple')
    assert.equal(search.dictionaryForLocale('nn-NO', AVAILABLE), 'norwegian')
    assert.equal(search.dictionaryForLocale('pt-PT', AVAILABLE), 'simple')
    assert.equal(search.dictionaryForLocale('pt-BR', AVAILABLE), 'english')
  })

  test('is the fallback for an unknown language, or a dictionary the database lacks', () => {
    assert.equal(search.dictionaryForLocale('ja-JP', AVAILABLE), 'simple')
    assert.equal(search.dictionaryForLocale('et-EE', AVAILABLE), 'simple')
  })
})
