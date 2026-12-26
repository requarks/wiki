/**
 * The window a tool answers with: where it is cut, and that following `nextOffset` gives back the
 * whole text.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

import { windowOf } from './content.ts'

const CAP = 1000

before(() => {
  Object.assign(globalThis, {
    WIKI: { models: { mcp: { getConfig: () => ({ maxResultChars: CAP }) } } }
  })
})

/** Every window of a text, following `nextOffset` as an agent does. */
function pageThrough(text: string, length?: number): string[] {
  const windows: string[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const window = windowOf(text, { offset, length })
    assert.ok(window.nextOffset === null || window.nextOffset > offset, 'paging must advance')
    windows.push(window.text)
    offset = window.nextOffset
  }
  return windows
}

describe('windowOf', () => {
  // -> The emoji is at 99-100, across the end of a 100 character window
  const text = `${'a'.repeat(99)}😀${'b'.repeat(200)}`

  test('ends before an emoji it cannot hold whole', () => {
    const window = windowOf(text, { length: 100 })
    assert.equal(window.text, 'a'.repeat(99))
    assert.equal(window.nextOffset, 99)
  })

  test('starts before an emoji the offset falls inside', () => {
    const window = windowOf(text, { offset: 100, length: 100 })
    assert.equal(window.offset, 99)
    assert.equal(window.text, `😀${'b'.repeat(98)}`)
    assert.equal(window.nextOffset, 199)
  })

  test('cuts at the exact length where no emoji is in the way', () => {
    const window = windowOf(text, { length: 101 })
    assert.equal(window.text, `${'a'.repeat(99)}😀`)
    assert.equal(window.nextOffset, 101)
  })

  test('pages through emoji whole, whether cut by length or by the cap', () => {
    const emoji = `a${'😀'.repeat(1500)}`
    for (const length of [100, 101, undefined]) {
      const windows = pageThrough(emoji, length)
      assert.ok(windows.every((window) => window.isWellFormed() && window.length <= CAP))
      assert.equal(windows.join(''), emoji)
    }
  })
})
