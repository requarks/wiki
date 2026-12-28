/**
 * Renaming and removing one tag among a page's others.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { replaceTag } from './tags.ts'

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
