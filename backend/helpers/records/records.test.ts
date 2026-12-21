/**
 * The shared record model. These cases are what keeps the server's evaluation of a view and the
 * grid's in step, since both run this code: sorting across locales, dates, conversions and what
 * counts as empty.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  applyView,
  comparePositioned,
  compareRecords,
  conversionOptions,
  convertValue,
  countLostInConversion,
  FieldError,
  formatValue,
  groupRecords,
  isValidPosition,
  matchesCondition,
  missingChoiceNames,
  normalizeOptions,
  normalizeValue,
  normalizeViewConfig,
  parseNumber,
  parsePlainDate,
  parseText,
  positionAt,
  positionBetween,
  positionsBetween,
  summarize,
  type FieldDef,
  type RecordLike
} from './index.ts'

function field(type: FieldDef['type'], options: FieldDef['options'] = {}, id = 'f'): FieldDef {
  return { id, name: id, type, options: normalizeOptions(type, options) }
}

const status = field(
  'singleSelect',
  {
    choices: [
      { id: 'todo', name: 'To do', color: 'grey' },
      { id: 'doing', name: 'Doing', color: 'blue' },
      { id: 'done', name: 'Done', color: 'green' }
    ]
  },
  'status'
)

describe('positions', () => {
  test('a first key, and keys before and after it', () => {
    const first = positionBetween(null, null)
    assert.equal(first, 'a0')
    const after = positionBetween(first, null)
    const before = positionBetween(null, first)
    assert.ok(before < first && first < after)
  })

  test('keys between two keys stay between them, however many times', () => {
    let a = positionBetween(null, null)
    const b = positionBetween(a, null)
    for (let i = 0; i < 50; i++) {
      const mid = positionBetween(a, b)
      assert.ok(a < mid && mid < b, `${a} < ${mid} < ${b}`)
      a = mid
    }
  })

  test('appending one at a time keeps keys short', () => {
    let key = positionBetween(null, null)
    for (let i = 0; i < 20000; i++) {
      key = positionBetween(key, null)
    }
    assert.ok(key.length <= 4, key)
  })

  test('many keys at once are ascending, distinct and short', () => {
    const keys = positionsBetween('a0', 'a1', 1000)
    assert.equal(keys.length, 1000)
    for (let i = 1; i < keys.length; i++) {
      assert.ok(keys[i - 1] < keys[i])
    }
    assert.ok(keys.every((key) => key > 'a0' && key < 'a1' && key.length < 12))
  })

  test('validation refuses what no generator makes', () => {
    assert.equal(isValidPosition('a0'), true)
    assert.equal(isValidPosition('a10'), false) // -> a trailing zero fraction
    assert.equal(isValidPosition(''), false)
    assert.equal(isValidPosition('a!'), false)
    assert.equal(isValidPosition(42), false)
  })

  test('placing after a run of equal keys steps over them', () => {
    const sorted = [
      { id: '1', position: 'a0' },
      { id: '2', position: 'a1' },
      { id: '3', position: 'a1' },
      { id: '4', position: 'a2' }
    ]
    const key = positionAt(sorted, 1)
    assert.ok(key > 'a1' && key < 'a2')
    assert.ok(positionAt(sorted, -1) < 'a0')
    assert.ok(positionAt(sorted, 3) > 'a2')
  })

  test('siblings sort by key, then id', () => {
    const items = [
      { id: 'b', position: 'a1' },
      { id: 'a', position: 'a1' },
      { id: 'z', position: 'a0' }
    ]
    assert.deepEqual(
      items.toSorted(comparePositioned).map((item) => item.id),
      ['z', 'a', 'b']
    )
  })
})

describe('normalizeValue', () => {
  test('empty has one meaning', () => {
    for (const type of ['text', 'number', 'checkbox', 'labels'] as const) {
      assert.equal(normalizeValue(field(type), null), undefined)
    }
    assert.equal(normalizeValue(field('text'), '   '), undefined)
    assert.equal(normalizeValue(field('checkbox'), false), undefined)
    assert.equal(normalizeValue(field('labels'), []), undefined)
    assert.equal(normalizeValue(field('number'), 0), 0)
  })

  test('text is one line and trimmed, long text and markdown keep their lines', () => {
    assert.equal(normalizeValue(field('text'), '  a\nb  '), 'a b')
    assert.equal(normalizeValue(field('longText'), 'a\r\nb  \n'), 'a\nb')
    // -> Leading indentation is markdown (a code block, a nested list), so only the end is trimmed
    assert.equal(normalizeValue(field('markdown'), '    code\r\n- item  \n'), '    code\n- item')
  })

  test('refuses a value of the wrong type rather than coercing it', () => {
    assert.throws(() => normalizeValue(field('number'), '12'), FieldError)
    assert.throws(() => normalizeValue(field('text'), 12), FieldError)
    assert.throws(() => normalizeValue(field('checkbox'), 'yes'), FieldError)
  })

  test('number limits', () => {
    const percent = field('number', { min: 0, max: 100 })
    assert.equal(normalizeValue(percent, 50), 50)
    assert.throws(() => normalizeValue(percent, 101), FieldError)
    assert.equal(Object.is(normalizeValue(field('number'), -0), 0), true)
  })

  test('dates are calendar dates, checked to exist', () => {
    assert.equal(normalizeValue(field('date'), '2026-02-28'), '2026-02-28')
    assert.throws(() => normalizeValue(field('date'), '2026-02-30'), FieldError)
    assert.throws(() => normalizeValue(field('date'), '2026-02-28T10:00:00Z'), FieldError)
    assert.equal(
      normalizeValue(field('date', { includeTime: true }), '2026-02-28T10:00:00+01:00'),
      '2026-02-28T09:00:00.000Z'
    )
  })

  test('selects store their choice ids, a multiple select in choice order', () => {
    const multi = field('multipleSelect', { choices: status.options.choices })
    assert.equal(normalizeValue(status, 'doing'), 'doing')
    assert.throws(() => normalizeValue(status, 'nope'), FieldError)
    assert.deepEqual(normalizeValue(multi, ['done', 'todo', 'done']), ['todo', 'done'])
  })

  test('labels are free-form, the first spelling wins', () => {
    assert.deepEqual(normalizeValue(field('labels'), [' Urgent ', 'urgent', 'Bug']), [
      'Urgent',
      'Bug'
    ])
  })

  test('references are ids, one or a list', () => {
    const id = '8f1c2c6e-4d7a-4b0a-9a8b-1f2e3d4c5b6a'
    assert.equal(normalizeValue(field('user'), id.toUpperCase()), id)
    assert.throws(() => normalizeValue(field('user'), [id, id.replace('8f', '9f')]), FieldError)
    assert.deepEqual(normalizeValue(field('page', { multiple: true }), [id, id]), [id])
    assert.throws(() => normalizeValue(field('page'), 'not-a-uuid'), FieldError)
  })

  test('links are http, https or mailto only', () => {
    assert.equal(normalizeValue(field('url'), 'https://example.com'), 'https://example.com')
    assert.throws(() => normalizeValue(field('url'), 'javascript:alert(1)'), FieldError)
  })

  test('system fields cannot be written', () => {
    assert.throws(() => normalizeValue(field('createdTime'), '2026-01-01'), FieldError)
  })
})

describe('options', () => {
  test('a select refuses duplicate choice names and bad ids', () => {
    assert.throws(
      () =>
        normalizeOptions('singleSelect', {
          choices: [
            { id: 'a', name: 'A' },
            { id: 'b', name: 'a' }
          ]
        }),
      FieldError
    )
    assert.throws(
      () => normalizeOptions('singleSelect', { choices: [{ id: 'Not Valid', name: 'A' }] }),
      FieldError
    )
  })

  test('options a type does not read are dropped', () => {
    assert.deepEqual(normalizeOptions('email', { maxLength: 4, choices: [] }), {})
  })
})

describe('parsing text', () => {
  test('numbers in the writer’s locale', () => {
    assert.equal(parseNumber('1,234.5', 'en-US'), 1234.5)
    assert.equal(parseNumber('1.234,5', 'de-DE'), 1234.5)
    assert.equal(parseNumber('3.5', 'de-DE'), 3.5)
    assert.equal(parseNumber('$ 12', 'en-US'), 12)
    assert.equal(parseNumber('12%', 'en-US'), 12)
    assert.equal(parseNumber('abc', 'en-US'), null)
  })

  test('dates in ISO and in the locale’s order', () => {
    assert.equal(parsePlainDate('2026-03-31'), '2026-03-31')
    assert.equal(parsePlainDate('31/03/2026', 'en-GB'), '2026-03-31')
    assert.equal(parsePlainDate('03/31/2026', 'en-US'), '2026-03-31')
    assert.equal(parsePlainDate('31.03.26', 'de-DE'), '2026-03-31')
    assert.equal(parsePlainDate('31/02/2026', 'en-GB'), null)
  })

  test('selects match names case-insensitively and report the ones they lack', () => {
    assert.equal(parseText(status, 'doing'), 'doing')
    assert.equal(parseText(status, 'Blocked'), undefined)
    assert.deepEqual(missingChoiceNames(status, ['Blocked', 'doing', 'blocked', '']), ['Blocked'])
  })

  test('a link without a scheme is taken as https', () => {
    assert.equal(parseText(field('url'), 'example.com/x'), 'https://example.com/x')
  })
})

describe('formatting', () => {
  test('numbers and dates follow the locale, plain output is for spreadsheets', () => {
    const money = field('number', { format: 'currency', currency: 'EUR' })
    assert.match(formatValue(money, 1234.5, { locale: 'de-DE' }), /1\.234,50/)
    assert.equal(formatValue(money, 1234.5, {}, { plain: true }), '1234.5')
    assert.equal(formatValue(field('date'), '2026-03-31', {}, { plain: true }), '2026-03-31')
    assert.equal(formatValue(status, 'done'), 'Done')
  })

  test("a moment is shown in the reader's zone, or in the field's own", () => {
    const at = '2026-12-21T11:17:00.000Z'
    const ctx = { locale: 'en-US', timeZone: 'America/New_York' }
    assert.equal(formatValue(field('createdTime'), at, ctx), 'Dec 21, 2026, 6:17 AM')
    const tokyo = field('date', { includeTime: true, timeZone: 'Asia/Tokyo' })
    assert.equal(formatValue(tokyo, at, ctx), 'Dec 21, 2026, 8:17 PM')
  })
})

describe('conversion', () => {
  test('text to number keeps what parses and drops the rest', () => {
    const from = field('text')
    const to = field('number')
    assert.equal(convertValue(from, to, '12.5'), 12.5)
    assert.equal(convertValue(from, to, 'twelve'), undefined)
    assert.equal(countLostInConversion(from, to, ['1', 'x', undefined, '2']), 1)
  })

  test('text to a select creates the choices it needs', () => {
    const from = field('text')
    const options = conversionOptions(from, { type: 'singleSelect', options: {} }, [
      'High',
      'Low',
      'high'
    ])
    assert.deepEqual(
      options.choices!.map((choice) => choice.name),
      ['High', 'Low']
    )
    const to: FieldDef = { id: 'f', name: 'f', type: 'singleSelect', options }
    assert.equal(convertValue(from, to, 'high'), options.choices![0].id)
  })

  test('a select to text writes the choice name', () => {
    assert.equal(convertValue(status, field('text'), 'done'), 'Done')
  })

  test('between selects the ids carry over', () => {
    const multi = field('multipleSelect', { choices: status.options.choices })
    assert.deepEqual(convertValue(status, multi, 'doing'), ['doing'])
    assert.equal(convertValue(multi, status, ['doing', 'done']), 'doing')
  })

  test('a date gaining a time becomes its midnight in the field’s zone, and back', () => {
    const day = field('date')
    const withTime = field('date', { includeTime: true, timeZone: 'Europe/Paris' })
    const instant = convertValue(day, withTime, '2026-03-31')
    assert.equal(instant, '2026-03-30T22:00:00.000Z')
    assert.equal(convertValue(withTime, day, instant), '2026-03-31')
  })

  test('labels and multiple selects convert into each other by name', () => {
    const multi = field('multipleSelect', { choices: status.options.choices })
    assert.deepEqual(convertValue(multi, field('labels'), ['todo', 'done']), ['To do', 'Done'])
    assert.deepEqual(convertValue(field('labels'), multi, ['done', 'Missing']), ['done'])
  })

  test('a page to text writes only the titles it is given, leaving no gap for the rest', () => {
    const ctx = { nameOf: (_kind: 'user' | 'page', id: string) => (id === 'p1' ? 'Readable' : '') }
    const pages = field('page', { multiple: true })
    assert.equal(convertValue(pages, field('text'), ['p2', 'p1', 'p3'], ctx), 'Readable')
    assert.equal(convertValue(field('page'), field('text'), 'p2', ctx), undefined)
  })

  test('anything to a checkbox is "there", except text that says no', () => {
    assert.equal(convertValue(field('text'), field('checkbox'), 'yes'), true)
    assert.equal(convertValue(field('text'), field('checkbox'), 'no'), undefined)
    assert.equal(convertValue(field('number'), field('checkbox'), 0), undefined)
  })
})

describe('sorting', () => {
  const name = field('text', {}, 'name')
  const records: RecordLike[] = [
    { id: '1', position: 'a0', cells: { name: 'item 10', status: 'done' } },
    { id: '2', position: 'a1', cells: { name: 'Item 2' } },
    { id: '3', position: 'a2', cells: { name: 'item 1', status: 'todo' } },
    { id: '4', position: 'a3', cells: { status: 'doing' } }
  ]

  test('text sorts naturally and caselessly, empty last both ways', () => {
    const asc = records.toSorted((a, b) => compareRecords(a, b, [{ field: name, dir: 'asc' }]))
    assert.deepEqual(
      asc.map((r) => r.id),
      ['3', '2', '1', '4']
    )
    const desc = records.toSorted((a, b) => compareRecords(a, b, [{ field: name, dir: 'desc' }]))
    assert.deepEqual(
      desc.map((r) => r.id),
      ['1', '2', '3', '4']
    )
  })

  test('a select sorts by its choices’ order', () => {
    const sorted = records.toSorted((a, b) => compareRecords(a, b, [{ field: status, dir: 'asc' }]))
    assert.deepEqual(
      sorted.map((r) => r.id),
      ['3', '4', '1', '2']
    )
  })

  test('equal records keep the table’s order', () => {
    const same = records.toSorted((a, b) =>
      compareRecords(a, b, [{ field: field('checkbox', {}, 'none'), dir: 'asc' }])
    )
    assert.deepEqual(
      same.map((r) => r.id),
      ['1', '2', '3', '4']
    )
  })
})

describe('filtering', () => {
  const ctx = { today: '2026-03-15', userId: 'me' }

  test('the negative operators match empty cells, the positive ones do not', () => {
    const name = field('text')
    assert.equal(
      matchesCondition(name, undefined, { fieldId: 'f', operator: 'contains', value: 'a' }),
      false
    )
    assert.equal(
      matchesCondition(name, undefined, { fieldId: 'f', operator: 'notContains', value: 'a' }),
      true
    )
  })

  test('an incomplete condition matches everything', () => {
    assert.equal(matchesCondition(field('number'), 5, { fieldId: 'f', operator: 'gt' }), true)
  })

  test('relative dates are counted from today in the reader’s zone', () => {
    const due = field('date')
    const within = { fieldId: 'f', operator: 'isWithin', value: { mode: 'nextDays', days: 7 } }
    assert.equal(matchesCondition(due, '2026-03-20', within, ctx), true)
    assert.equal(matchesCondition(due, '2026-03-30', within, ctx), false)
    assert.equal(
      matchesCondition(
        due,
        '2026-03-14',
        { fieldId: 'f', operator: 'isBefore', value: { mode: 'today' } },
        ctx
      ),
      true
    )
  })

  test('a user filter understands "me"', () => {
    const owner = field('user')
    assert.equal(
      matchesCondition(owner, 'me', { fieldId: 'f', operator: 'isAnyOf', value: ['$me'] }, ctx),
      true
    )
  })

  test('labels match caselessly', () => {
    const labels = field('labels')
    assert.equal(
      matchesCondition(labels, ['Urgent'], {
        fieldId: 'f',
        operator: 'hasAnyOf',
        value: ['urgent']
      }),
      true
    )
  })
})

describe('views', () => {
  const name = field('text', {}, 'name')
  const points = field('number', {}, 'points')
  const fields = [name, status, points]
  const records: RecordLike[] = [
    { id: '1', position: 'a0', cells: { name: 'A', status: 'done', points: 3 } },
    { id: '2', position: 'a1', cells: { name: 'B', status: 'todo', points: 0.1 } },
    { id: '3', position: 'a2', cells: { name: 'C', points: 0.2 } },
    { id: '4', position: 'a3', cells: { name: 'D', status: 'todo' } }
  ]

  test('a configuration is normalized against the fields it names', () => {
    const config = normalizeViewConfig(
      {
        sorts: [{ fieldId: 'name', dir: 'desc' }, { fieldId: 'gone' }],
        filters: {
          op: 'or',
          conditions: [
            { fieldId: 'points', operator: 'gt', value: 1 },
            { fieldId: 'name', operator: 'bogus' }
          ]
        },
        board: { fieldId: 'name' },
        rowHeight: 'huge'
      },
      fields
    )
    assert.deepEqual(config.sorts, [{ fieldId: 'name', dir: 'desc' }])
    assert.equal(config.filters.conditions.length, 1)
    assert.equal(config.board.fieldId, null) // -> a text field cannot be a board's lanes
    assert.equal(config.rowHeight, 'short')
  })

  test('filter, then sort, then group, with the empty group last', () => {
    const result = applyView(records, fields, {
      filters: { op: 'and', conditions: [{ fieldId: 'name', operator: 'isNot', value: 'A' }] },
      sorts: [{ fieldId: 'name', dir: 'desc' }],
      groups: [{ fieldId: 'status', dir: 'asc' }]
    })
    assert.deepEqual(
      result.records.map((r) => r.id),
      ['4', '3', '2']
    )
    assert.deepEqual(
      result.groups.map((g) => [g.key, g.records.map((r) => r.id)]),
      [
        ['todo', ['4', '2']],
        ['', ['3']]
      ]
    )
  })

  test('a multiple value puts a record in each of its groups', () => {
    const labels = field('labels', {}, 'labels')
    const groups = groupRecords(
      [
        { id: '1', cells: { labels: ['a', 'B'] } },
        { id: '2', cells: { labels: ['b'] } }
      ],
      [{ fieldId: 'labels', dir: 'asc' }],
      new Map([[labels.id, labels]])
    )
    assert.deepEqual(
      groups.map((g) => [g.key, g.records.map((r) => r.id)]),
      [
        ['a', ['1']],
        ['b', ['1', '2']]
      ]
    )
  })

  test('sums do not drift', () => {
    assert.equal(summarize(points, records, 'sum'), 3.3)
    assert.equal(summarize(points, records, 'filled'), 3)
    assert.equal(summarize(points, records, 'median'), 0.2)
  })
})
