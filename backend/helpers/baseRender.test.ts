/**
 * The render of a base is one document for all of its readers, so it may not say where a page named in
 * a cell is — neither in the link nor by the order a sort puts the rows in.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { renderBaseTable } from './baseRender.ts'
import { normalizeViewConfig, type FieldDef } from './records/index.ts'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const GONE = '00000000-0000-4000-8000-00000000000c'

const FIELDS = [
  { id: 'name', name: 'Name', type: 'text', options: {} },
  { id: 'doc', name: 'Doc', type: 'page', options: {} },
  { id: 'who', name: 'Who', type: 'user', options: {} }
] as FieldDef[]

function table(records: Record<string, unknown>[], sortBy?: string, dir = 'asc') {
  return {
    name: 'Deals',
    primaryFieldId: 'name',
    fields: FIELDS,
    views: [
      {
        config: normalizeViewConfig({ sorts: sortBy ? [{ fieldId: sortBy, dir }] : [] }, FIELDS)
      }
    ],
    records: records.map((cells, i) => ({ id: `r${i}`, position: `a${i + 1}`, cells }))
  }
}

const context = {
  locale: 'en',
  userNames: { u1: 'Zoe', u2: 'Adam' },
  pageIds: new Set([A, B])
}

const order = (html: string) => [...html.matchAll(/<tr><td>([^<]*)<\/td>/g)].map((m) => m[1])

describe('renderBaseTable', () => {
  test('a page is linked by id and never named', () => {
    const html = renderBaseTable(table([{ name: 'one', doc: A }]), context)
    assert.match(html, new RegExp(`<td><a href="/i/${A}">Page</a></td>`))
  })

  test('every page of a multiple field is linked, and one that is gone is left out', () => {
    const html = renderBaseTable(table([{ name: 'one', doc: [A, GONE, B] }]), context)
    assert.match(
      html,
      new RegExp(`<td><a href="/i/${A}">Page</a>, <a href="/i/${B}">Page</a></td>`)
    )
    assert.ok(!html.includes(GONE))
  })

  test('sorting by a page field leaves the records in the order of the table, either way', () => {
    for (const dir of ['asc', 'desc']) {
      for (const [first, second] of [
        [A, B],
        [B, A]
      ]) {
        const html = renderBaseTable(
          table(
            [
              { name: 'one', doc: first },
              { name: 'two', doc: second }
            ],
            'doc',
            dir
          ),
          context
        )
        assert.deepEqual(order(html), ['one', 'two'])
      }
    }
  })

  test('users are still named, and sorted by name', () => {
    const html = renderBaseTable(
      table(
        [
          { name: 'one', who: 'u1' },
          { name: 'two', who: 'u2' }
        ],
        'who'
      ),
      context
    )
    assert.deepEqual(order(html), ['two', 'one'])
    assert.ok(html.includes('<td>Zoe</td>'))
  })

  test('values are escaped', () => {
    const html = renderBaseTable(table([{ name: '<img src=x>' }]), context)
    assert.ok(!html.includes('<img'))
  })
})
