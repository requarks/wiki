/**
 * Cutting a text without leaving half an emoji on either side of the cut.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { cutPoint, splitsPair, withoutControls } from './text.ts'

describe('cutPoint', () => {
  const text = 'a😀😀b'

  test('moves back out of a surrogate pair, and leaves any other position alone', () => {
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 6].map((at) => cutPoint(text, at)),
      [0, 1, 1, 3, 3, 5, 6]
    )
  })

  test('takes a lone surrogate for a character of its own', () => {
    assert.equal(splitsPair('a\ud83db', 2), false)
    assert.equal(splitsPair('a\ude00b', 1), false)
  })
})

describe('withoutControls', () => {
  test('puts a space for each control character, and leaves everything else alone', () => {
    assert.equal(withoutControls('a\fb\r\nc\u0000d\u0085e'), 'a b  c d e')
    assert.equal(withoutControls("Zoë O'Neil 😀"), "Zoë O'Neil 😀")
  })
})
