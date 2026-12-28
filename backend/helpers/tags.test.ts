/**
 * Renaming and removing one tag among a page's others, and matching a page by its tags.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { carriesAllTags, replaceTag } from './tags.ts'

describe('replaceTag', () => {
  test('renames a tag where it stands', () => {
    assert.deepEqual(replaceTag(['a', 'b', 'c'], 'b', 'x'), ['a', 'x', 'c'])
  })

  test('merges into a tag the page already carries, on either side of it', () => {
    assert.deepEqual(replaceTag(['a', 'b', 'c'], 'c', 'a'), ['a', 'b'])
    assert.deepEqual(replaceTag(['a', 'b', 'c'], 'a', 'c'), ['c', 'b'])
  })

  test('removes a tag', () => {
    assert.deepEqual(replaceTag(['a', 'b'], 'a', null), ['b'])
    assert.deepEqual(replaceTag(['a'], 'a', null), [])
  })

  test('compares case exactly', () => {
    assert.deepEqual(replaceTag(['API', 'api'], 'API', 'rest'), ['rest', 'api'])
    assert.deepEqual(replaceTag(['API', 'api'], 'API', 'api'), ['api'])
  })
})

describe('carriesAllTags', () => {
  test('needs every tag, regardless of what else the page carries', () => {
    assert.equal(carriesAllTags(['a', 'b', 'c'], ['c', 'a']), true)
    assert.equal(carriesAllTags(['a', 'c'], ['a', 'b']), false)
    assert.equal(carriesAllTags([], ['a']), false)
  })

  test('ignores case', () => {
    assert.equal(carriesAllTags(['API'], ['api']), true)
    assert.equal(carriesAllTags(['api'], ['API']), true)
  })

  test('matches nothing without a tag to look for', () => {
    assert.equal(carriesAllTags(['a'], []), false)
  })
})
