import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as Y from 'yjs'
import { applyTextEdits, placesOf, replacementEdit, textChangeEdits } from '../models/dataRooms.ts'
import type { DataRoomTextChange } from '../models/dataRooms.ts'

const updatedAt = new Date('2026-12-27T10:00:00.123Z')

function changed(text: string, change: DataRoomTextChange): string {
  return applyTextEdits(text, textChangeEdits(text, updatedAt, change))
}

/** As `changed`, through a shared document, which refuses to split a surrogate pair. */
function changedInDocument(from: string, to: string): string {
  const doc = new Y.Doc()
  const text = doc.getText('content')
  text.insert(0, from)
  for (const edit of replacementEdit(from, to)) {
    text.delete(edit.index, edit.length)
    text.insert(edit.index, edit.insert)
  }
  return text.toString()
}

describe('textChangeEdits', () => {
  it('makes every edit against the text as it was, in any order', () => {
    const edits = [
      { oldText: 'three', newText: 'one' },
      { oldText: 'one', newText: 'three' }
    ]
    assert.equal(changed('one two three', { edits }), 'three two one')
  })

  it('touches only what differs', () => {
    const edits = [{ oldText: 'the red fox', newText: 'the blue fox' }]
    assert.deepEqual(textChangeEdits('see the red fox', updatedAt, { edits }), [
      { index: 8, length: 3, insert: 'blue' }
    ])
  })

  it('refuses a passage that is missing, repeated or shared by two edits', () => {
    const attempt = (...oldTexts: string[]) =>
      changed('a b a cde', { edits: oldTexts.map((oldText) => ({ oldText, newText: 'x' })) })
    assert.throws(() => attempt('z'), { name: 'dataRoomEditNotFound' })
    assert.throws(() => attempt('a'), { name: 'dataRoomEditAmbiguous' })
    assert.throws(() => attempt('cd', 'de'), { name: 'dataRoomEditsOverlap' })
  })

  it('replaces the whole text only of the version that was read', () => {
    const expectedUpdatedAt = updatedAt.toISOString()
    assert.equal(changed('old', { content: 'new', expectedUpdatedAt }), 'new')
    assert.equal(changed('old', { content: '', expectedUpdatedAt }), '')
    assert.throws(
      () => changed('old', { content: 'new', expectedUpdatedAt: '2026-12-27T09:00:00.000Z' }),
      { name: 'dataRoomFileChanged' }
    )
  })
})

describe('placesOf', () => {
  it('finds what indexOf does', () => {
    // -> Every text of up to eight letters and every passage of up to four, of an alphabet of two
    const words = (length: number) =>
      Array.from({ length: 2 ** length }, (_, bits) =>
        bits.toString(2).padStart(length, '0').slice(-length)
      )
    for (const text of [3, 5, 8].flatMap(words)) {
      for (const passage of [1, 2, 3, 4].flatMap(words)) {
        const first = text.indexOf(passage)
        const second = first < 0 ? -1 : text.indexOf(passage, first + 1)
        assert.deepEqual(
          placesOf(text, passage),
          [first, second].filter((index) => index >= 0)
        )
      }
    }
  })

  it('takes no longer for a passage meant to take long', () => {
    // -> `indexOf` needs some ten seconds for this one
    const passage = `${'a'.repeat(50000)}b${'a'.repeat(49999)}`
    const start = performance.now()
    assert.deepEqual(placesOf('a'.repeat(1024 * 1024), passage), [])
    assert.ok(performance.now() - start < 2000)
  })
})

describe('replacementEdit', () => {
  it('never splits a surrogate pair', () => {
    // -> The first two share their first half, and the last two their second
    for (const [from, to] of [
      ['a😀b', 'a😁b'],
      ['a\u{1F600}b', 'a\u{1FA00}b'],
      ['😀', '😀😀'],
      ['😀😀', '😀'],
      ['x\u{1F600}', '\u{1FA00}']
    ] as const) {
      assert.equal(changedInDocument(from, to), to)
    }
  })
})
