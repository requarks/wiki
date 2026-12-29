import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { comparePositioned, normalizeViewConfig } from '../helpers/records/index.ts'
import {
  cellsFrom,
  choicesFrom,
  conditionsFrom,
  fitRecords,
  lostInConversion,
  namesFrom,
  optionsFrom,
  pick,
  positionsAfter,
  recordTo,
  viewConfigFrom,
  viewTo
} from './bases.ts'
import { ToolError } from './tool.ts'
import type { FieldType } from '../helpers/records/index.ts'
import type { BaseField, ResolvedReferences } from '../models/bases.ts'
import type { ReferenceLookup } from './bases.ts'

const ME = '00000000-0000-4000-8000-000000000001'
const ANA = '00000000-0000-4000-8000-000000000002'
const PAGE = '00000000-0000-4000-8000-000000000003'
const HIDDEN = '00000000-0000-4000-8000-000000000004'

function field(id: string, name: string, type: FieldType, options = {}): BaseField {
  return { id, name, type, options, position: `a${id}` }
}

const status = field('2', 'Status', 'singleSelect', {
  choices: [
    { id: 'aaa', name: 'To Do', color: 'grey' },
    { id: 'bbb', name: 'Done', color: 'green' }
  ]
})
const fields = [
  field('1', 'Name', 'text'),
  status,
  field('3', 'Due', 'date', { includeTime: false }),
  field('4', 'Owner', 'user', { multiple: false }),
  field('5', 'Docs', 'page', { multiple: true }),
  field('6', 'Hours', 'number', { format: 'decimal' }),
  field('7', 'Added', 'createdTime')
]
const table = { fields, primaryFieldId: '1' }

const refs: ReferenceLookup = {
  me: ME,
  user: async (name) => {
    assert.equal(name, 'Ana')
    return ANA
  },
  page: async (path) => {
    assert.equal(path, 'guides/setup')
    return PAGE
  }
}
const references: ResolvedReferences = {
  users: { [ANA]: { name: 'Ana', hasAvatar: false, isActive: true } },
  pages: {
    [PAGE]: { status: 'ok', title: 'Setup', path: 'guides/setup', locale: 'en', icon: null },
    [HIDDEN]: { status: 'restricted' }
  }
}
const urlOf = (locale: string, path: string) => `https://wiki/${locale}/${path}`

describe('pick', () => {
  const tables = [
    { id: 'x', name: 'Tasks' },
    { id: 'y', name: 'tasks' },
    { id: 'z', name: 'People' }
  ]
  it('takes an id, an exact name, or a name in another case', () => {
    assert.equal(pick(tables, 'z', 'table').id, 'z')
    assert.equal(pick(tables, 'tasks', 'table').id, 'y')
    assert.equal(pick(tables, ' people ', 'table').id, 'z')
  })
  it('refuses a name that fits several, or none', () => {
    assert.throws(() => pick(tables, 'TASKS', 'table'), /by its id: x, y/)
    assert.throws(() => pick(tables, 'Bugs', 'table'), /"Tasks", "tasks", "People"/)
  })
})

describe('cells', () => {
  it('are taken by name and stored by id', async () => {
    assert.deepEqual(
      await cellsFrom(
        fields,
        { name: ' One ', Status: 'done', Owner: 'me', Docs: ['guides/setup', HIDDEN], Hours: null },
        refs
      ),
      { 1: 'One', 2: 'bbb', 4: ME, 5: [PAGE, HIDDEN], 6: null }
    )
  })

  it('survive being read and sent back, naming no page the reader may not read', async () => {
    const cells = { 1: 'One', 2: 'aaa', 3: '2026-12-29', 4: ANA, 5: [PAGE, HIDDEN], 6: 2.5 }
    const shown = recordTo(fields, { id: 'r', cells }, references, urlOf)
    assert.deepEqual(shown.cells, {
      Name: 'One',
      Status: 'To Do',
      Due: '2026-12-29',
      Owner: { id: ANA, name: 'Ana' },
      Docs: [
        { id: PAGE, title: 'Setup', url: 'https://wiki/en/guides/setup' },
        { id: HIDDEN, status: 'restricted' }
      ],
      Hours: 2.5
    })
    assert.deepEqual(await cellsFrom(fields, shown.cells, refs), cells)
  })

  it('are refused with what is wrong with them', async () => {
    for (const [cells, message] of [
      [{ Status: 'Blocked' }, /"To Do", "Done"/],
      [{ Due: 'tomorrow' }, /YYYY-MM-DD/],
      [{ Hours: '3' }, /expected a number/],
      [{ Added: '2026-01-01' }, /filled in automatically/],
      [{ Nope: 1 }, /no field "Nope"/],
      [{ Name: 'a', name: 'b' }, /given twice/]
    ] as const) {
      await assert.rejects(cellsFrom(fields, cells, refs), (err: Error) => {
        assert.ok(err instanceof ToolError)
        assert.match(err.message, message)
        return true
      })
    }
  })
})

describe('fitRecords', () => {
  const record = (id: string, text: string) => ({ id, cells: { Name: text } })

  it('returns only whole records, as JSON', () => {
    const { text, count } = fitRecords(
      ['a', 'b', 'c'].map((id) => record(id, 'x'.repeat(100))),
      320
    )
    assert.equal(count, 2)
    assert.equal(JSON.parse(text).length, 2)
    assert.ok(text.length <= 320)
  })

  it('cuts a text too long on its own into something that cannot be stored back', async () => {
    const { text, count } = fitRecords([record('a', 'x'.repeat(5000)), record('b', 'y')], 1000)
    const [shown] = JSON.parse(text)
    assert.equal(count, 2)
    assert.ok(text.length <= 1000)
    assert.equal(shown.cells.Name.totalChars, 5000)
    await assert.rejects(cellsFrom(fields, shown.cells, refs), /expected text/)
  })

  it('answers with an empty list for none', () => {
    assert.deepEqual(JSON.parse(fitRecords([], 1000).text), [])
  })
})

describe('options', () => {
  it('keep the ids of the choices named, so that no record loses its value', () => {
    const choices = choicesFrom(
      ['done', { id: 'aaa', name: 'Later' }, { name: 'New', color: 'red' }],
      status.options.choices
    )
    assert.deepEqual(choices.slice(0, 2), [
      { id: 'bbb', name: 'done', color: 'green' },
      { id: 'aaa', name: 'Later', color: 'grey' }
    ])
    assert.equal(choices[2]!.color, 'red')
    assert.throws(() => choicesFrom([{ id: 'zzz', name: 'x' }], status.options.choices), ToolError)
  })

  it('are laid over those there are, null taking one away', () => {
    assert.deepEqual(optionsFrom({ min: null, max: 9 }, { min: 1, precision: 2 }), {
      precision: 2,
      max: 9
    })
  })
})

describe('lostInConversion', () => {
  it('counts what is dropped and what is cut to the first of several', () => {
    const text = field('1', 'Name', 'text')
    const number = field('1', 'Name', 'number', { format: 'decimal' })
    assert.equal(lostInConversion(text, number, ['1', 'x', undefined], {}), 1)
    const many = field('1', 'Owner', 'user', { multiple: true })
    const one = field('1', 'Owner', 'user', { multiple: false })
    assert.equal(lostInConversion(many, one, [[ME], [ME, ANA]], {}), 1)
    assert.equal(lostInConversion(many, text, [[ME, ANA]], { nameOf: (_kind, id) => id }), 0)
  })
})

describe('lostInConversion of pages', () => {
  it('counts a page that cannot be named among others that can', () => {
    const from = field('5', 'Docs', 'page', { multiple: true })
    const names = { nameOf: namesFrom(references) }
    const text = field('5', 'Docs', 'text')
    assert.equal(lostInConversion(from, text, [[PAGE], [PAGE, HIDDEN]], names), 1)
  })
})

describe('filters', () => {
  it('are taken by name', async () => {
    assert.deepEqual(
      await conditionsFrom(
        fields,
        [
          { field: 'Status', operator: 'isNoneOf', value: ['Done'] },
          { field: 'Due', operator: 'isBefore', value: 'today' },
          { field: 'Due', operator: 'isWithin', value: { mode: 'nextDays', days: 7 } },
          { field: 'Owner', operator: 'isAnyOf', value: ['me', 'Ana'] },
          { field: 'Docs', operator: 'isEmpty' }
        ],
        refs
      ),
      [
        { fieldId: '2', operator: 'isNoneOf', value: ['bbb'] },
        { fieldId: '3', operator: 'isBefore', value: { mode: 'today' } },
        { fieldId: '3', operator: 'isWithin', value: { mode: 'nextDays', days: 7 } },
        { fieldId: '4', operator: 'isAnyOf', value: ['$me', ANA] },
        { fieldId: '5', operator: 'isEmpty' }
      ]
    )
  })

  it('are refused rather than ignored when they would match everything', async () => {
    for (const filter of [
      { field: 'Status', operator: 'contains', value: 'Done' },
      { field: 'Status', operator: 'isAnyOf', value: [] },
      { field: 'Name', operator: 'contains' },
      { field: 'Hours', operator: 'gt', value: 'many' },
      { field: 'Due', operator: 'is', value: 'someday' },
      { field: 'Due', operator: 'is', value: { mode: 'nextDays', days: 7 } },
      { field: 'Due', operator: 'isWithin', value: 'today' }
    ]) {
      await assert.rejects(conditionsFrom(fields, [filter], refs), ToolError)
    }
  })
})

describe('views', () => {
  const empty = normalizeViewConfig({}, fields)
  const input = {
    fields: ['Due', 'Status'],
    filters: {
      op: 'or' as const,
      conditions: [{ field: 'Status', operator: 'isAnyOf', value: ['Done'] }]
    },
    sorts: [{ field: 'Due', dir: 'desc' as const }],
    groups: [{ field: 'Owner', dir: 'asc' as const }],
    summaries: { Hours: 'sum' }
  }

  it('are described in the shape they are taken in', async () => {
    const config = await viewConfigFrom(table, empty, input, refs)
    const shown = viewTo(table, { id: 'v', name: 'V', type: 'grid', position: 'a0', config })
    assert.deepEqual(shown, {
      id: 'v',
      name: 'V',
      type: 'grid',
      ...input,
      fields: ['Name', 'Due', 'Status']
    })
  })

  it('keep the parts that are not sent', async () => {
    const before = await viewConfigFrom(table, empty, input, refs)
    const after = await viewConfigFrom(table, before, { sorts: [] }, refs)
    assert.deepEqual(after, { ...before, sorts: [] })
  })

  it('refuse a field that cannot lay out a board or a gantt', async () => {
    await assert.rejects(
      viewConfigFrom(table, empty, { board: { field: 'Name' } }, refs),
      ToolError
    )
    await assert.rejects(
      viewConfigFrom(table, empty, { gantt: { start: 'Status' } }, refs),
      ToolError
    )
  })
})

describe('positionsAfter', () => {
  // -> Two of them share a key, as two things dropped at once do
  const items = [
    { id: 'a', position: 'a0' },
    { id: 'b', position: 'a1' },
    { id: 'c', position: 'a1' },
    { id: 'd', position: 'a2' }
  ]
  const order = (after: string | null | undefined) =>
    [
      ...items,
      ...positionsAfter(items, after, 2).map((position, index) => ({ id: `n${index}`, position }))
    ]
      .sort(comparePositioned)
      .map((item) => item.id)
      .join(' ')

  it('places things at the end, at the start, and after another', () => {
    assert.equal(order(undefined), 'a b c d n0 n1')
    assert.equal(order(null), 'n0 n1 a b c d')
    assert.equal(order('a'), 'a n0 n1 b c d')
    assert.equal(order('b'), 'a b c n0 n1 d')
  })
})
