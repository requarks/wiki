import {
  choicesFor,
  convertValue,
  FieldError,
  isCompleteCondition,
  isComputedType,
  isDateLike,
  isEmptyValue,
  isMultiValued,
  isPlainDate,
  isUnaryOperator,
  isUuid,
  mayGroupBoardBy,
  normalizeValue,
  normalizeViewConfig,
  operatorsFor,
  positionsBetween,
  summariesFor,
  valueOf,
  visibleFields
} from '../helpers/records/index.ts'
import { cutPoint } from '../helpers/text.ts'
import { ToolError } from './tool.ts'
import type {
  CellValue,
  Choice,
  FieldContext,
  FieldDef,
  FieldOptions,
  FilterCondition,
  Positioned,
  RecordLike,
  SortConfig,
  ViewConfig
} from '../helpers/records/index.ts'
import type { BaseTable, BaseView, ResolvedReferences } from '../models/bases.ts'

/*
  A base as an assistant is shown it, and what it sends back as a base stores it.

  A base keys everything by id: a cell by its field's, a select's value by its choice's, a user and a
  page by theirs. A model reads and writes names far more reliably, so the tools speak names in both
  directions and this is the one place they are turned into ids and back. What a tool answers with is
  always something it takes: a record read can be edited and sent back as it is.

  Nothing here touches the database, so that it can be tested on its own (`bases.test.ts`). What is
  sent is still checked by `bases.commit`, which trusts none of it; what is checked here as well is
  what the commit would drop in silence (a filter with an operator the field does not have) or refuse
  without saying which record or which name it was about.
*/

/** How a tool turns what is not in the base itself into an id: the caller, a user, a page. */
export interface ReferenceLookup {
  /** The caller's own user id, which `me` stands for. */
  me: string | null
  /** The id of a user named in the table by this display name, or a `ToolError`. */
  user(name: string): Promise<string>
  /** The id of a page the caller may read at this path or URL, or a `ToolError`. */
  page(ref: string): Promise<string>
}

// ----------------------------------------
// Naming
// ----------------------------------------

/** The names of some things, for an error to offer: a base can hold more than is worth listing. */
function namesOf(items: { name: string }[]): string {
  const names = items.slice(0, 50).map((item) => `"${item.name}"`)
  return `${names.join(', ')}${items.length > 50 ? ', …' : ''}`
}

/**
 * The table, field or view a tool was told of, by id or by name.
 *
 * Tables and views may share a name, so a name that fits several is an error naming their ids rather
 * than a guess.
 */
export function pick<T extends { id: string; name: string }>(
  items: T[],
  ref: string,
  kind: 'table' | 'field' | 'view'
): T {
  const wanted = ref.trim()
  const byId = items.find((item) => item.id === wanted.toLowerCase())
  if (byId) {
    return byId
  }
  const exact = items.filter((item) => item.name === wanted)
  const matches =
    exact.length > 0
      ? exact
      : items.filter((item) => item.name.toLowerCase() === wanted.toLowerCase())
  if (matches.length === 1) {
    return matches[0]!
  }
  if (matches.length > 1) {
    throw new ToolError(
      `There are ${matches.length} ${kind}s called "${wanted}". Name the one you mean by its id: ${matches.map((item) => item.id).join(', ')}.`
    )
  }
  throw new ToolError(`There is no ${kind} "${wanted}". There are: ${namesOf(items)}.`)
}

// ----------------------------------------
// Values
// ----------------------------------------

function choiceId(field: FieldDef, value: unknown): string {
  const choices = field.options.choices ?? []
  const text = typeof value === 'string' ? value.trim() : ''
  const choice =
    choices.find((c) => c.name === text) ??
    choices.find((c) => c.name.toLowerCase() === text.toLowerCase()) ??
    choices.find((c) => c.id === text)
  if (!choice) {
    throw new ToolError(
      `${field.name}: ${JSON.stringify(value)} is not one of its choices${choices.length > 0 ? `, which are ${namesOf(choices)}` : ': it has none yet'}. A choice is added with update_base_field.`
    )
  }
  return choice.id
}

/** A user or a page as a tool may be told of one: an id, a name or a path, or what a read answered. */
async function referenceId(
  kind: 'user' | 'page',
  value: unknown,
  refs: ReferenceLookup
): Promise<string> {
  const ref =
    value && typeof value === 'object' && typeof (value as any).id === 'string'
      ? (value as any).id
      : value
  if (typeof ref !== 'string' || !ref.trim()) {
    throw new ToolError(
      kind === 'user'
        ? 'A user is named by id, by `me`, or by the name the table shows.'
        : 'A page is named by id, path or URL.'
    )
  }
  // -> As a plain boolean: narrowed, a string that is not a UUID would be no string at all
  const isId: boolean = isUuid(ref)
  if (isId) {
    return ref.toLowerCase()
  }
  if (kind === 'page') {
    return refs.page(ref.trim())
  }
  if (['me', '$me'].includes(ref.trim().toLowerCase())) {
    if (!refs.me) {
      throw new ToolError('`me` needs a personal access token: this caller is nobody.')
    }
    return refs.me
  }
  return refs.user(ref.trim())
}

/** A cell as a tool is sent it, as the base stores it: null to clear it. */
export async function cellFrom(
  field: FieldDef,
  value: unknown,
  refs: ReferenceLookup
): Promise<CellValue | null> {
  if (isComputedType(field.type)) {
    throw new ToolError(`${field.name} is filled in automatically and cannot be set.`)
  }
  if (isEmptyValue(value)) {
    return null
  }
  let stored: unknown = value
  const list = Array.isArray(value) ? value : [value]
  switch (field.type) {
    case 'singleSelect':
      if (list.length > 1) {
        throw new ToolError(`${field.name}: only one choice is allowed.`)
      }
      stored = choiceId(field, list[0])
      break
    case 'multipleSelect':
      stored = list.map((item) => choiceId(field, item))
      break
    case 'user':
    case 'page': {
      const ids: string[] = []
      for (const item of list) {
        ids.push(await referenceId(field.type, item, refs))
      }
      stored = ids
      break
    }
  }
  try {
    return normalizeValue(field, stored) ?? null
  } catch (err: any) {
    if (err instanceof FieldError) {
      throw new ToolError(err.message)
    }
    throw err
  }
}

/** Cells as a tool is sent them, keyed by field name or id, as the base stores them, keyed by id. */
export async function cellsFrom(
  fields: FieldDef[],
  cells: Record<string, unknown>,
  refs: ReferenceLookup
): Promise<Record<string, CellValue | null>> {
  const result: Record<string, CellValue | null> = {}
  for (const [name, value] of Object.entries(cells)) {
    const field = pick(fields, name, 'field')
    if (field.id in result) {
      throw new ToolError(`${field.name} is given twice.`)
    }
    result[field.id] = await cellFrom(field, value, refs)
  }
  return result
}

function isUserType(field: FieldDef): boolean {
  return ['user', 'createdBy', 'updatedBy'].includes(field.type)
}

/** The users and pages these fields name across these records. */
export function referencesIn(
  fields: FieldDef[],
  records: RecordLike[]
): { users: string[]; pages: string[] } {
  const users = new Set<string>()
  const pages = new Set<string>()
  for (const field of fields) {
    if (field.type !== 'page' && !isUserType(field)) {
      continue
    }
    const ids = field.type === 'page' ? pages : users
    for (const record of records) {
      const value = valueOf(field, record)
      for (const id of Array.isArray(value) ? value : value ? [value as string] : []) {
        ids.add(id)
      }
    }
  }
  return { users: [...users], pages: [...pages] }
}

/**
 * What sorting and converting a user or a page field reads. A page the caller may not read has no
 * name here, so that where it lands in a sorted list says nothing about what it is called.
 */
export function namesFrom(references: ResolvedReferences): FieldContext['nameOf'] {
  return (kind, id) => {
    if (kind === 'user') {
      return references.users[id]?.name ?? ''
    }
    const page = references.pages[id]
    return page?.status === 'ok' ? page.title : ''
  }
}

/** A stored value as a tool answers with it, or undefined for an empty cell. */
export function cellTo(
  field: FieldDef,
  value: CellValue | undefined,
  references: ResolvedReferences,
  urlOf: (locale: string, path: string) => string
): unknown {
  if (isEmptyValue(value)) {
    return undefined
  }
  const each = (show: (id: string) => unknown) =>
    Array.isArray(value) ? value.map(show) : show(value as string)
  switch (field.type) {
    case 'singleSelect':
    case 'multipleSelect':
      return each((id) => field.options.choices?.find((choice) => choice.id === id)?.name ?? id)
    case 'user':
    case 'createdBy':
    case 'updatedBy':
      return each((id) => ({ id, name: references.users[id]?.name ?? null }))
    case 'page':
      return each((id) => {
        const page = references.pages[id]
        return page?.status === 'ok'
          ? { id, title: page.title, url: urlOf(page.locale, page.path) }
          : { id, status: page?.status ?? 'missing' }
      })
    default:
      return value
  }
}

/** A record as a tool answers with it: its id, and its cells by field name. Empty cells are absent. */
export interface ShownRecord {
  id: string
  cells: Record<string, unknown>
}

export function recordTo(
  fields: FieldDef[],
  record: RecordLike,
  references: ResolvedReferences,
  urlOf: (locale: string, path: string) => string
): ShownRecord {
  return {
    id: record.id,
    cells: Object.fromEntries(
      fields
        .map((field) => [field.name, cellTo(field, valueOf(field, record), references, urlOf)])
        .filter(([, value]) => value !== undefined)
    )
  }
}

/**
 * As many of these records as fit in `cap` characters, one to a line, at least one of them.
 *
 * A record that is too long on its own — a page's worth of markdown in a cell — has its long texts
 * cut. A cut text is an object rather than a string, saying how much there was, so that it cannot be
 * mistaken for the value: sent back, it is refused rather than stored in place of the whole.
 */
export function fitRecords(records: ShownRecord[], cap: number): { text: string; count: number } {
  const lines: string[] = []
  let length = 4
  for (const record of records) {
    let line = JSON.stringify(record)
    if (line.length + length > cap && lines.length > 0) {
      break
    }
    for (let max = cap; line.length + length > cap && max > 50; max = Math.floor(max / 2)) {
      line = JSON.stringify({
        ...record,
        cells: Object.fromEntries(
          Object.entries(record.cells).map(([name, value]) => [
            name,
            typeof value === 'string' && value.length > max
              ? { cutText: value.slice(0, cutPoint(value, max)), totalChars: value.length }
              : value
          ])
        )
      })
    }
    lines.push(line)
    length += line.length + 2
  }
  return { text: `[\n${lines.join(',\n')}\n]`, count: lines.length }
}

// ----------------------------------------
// Fields
// ----------------------------------------

/** A choice as a tool is sent it: a name, or what to call the choice with this id. */
export type ChoiceInput = string | { id?: string; name: string; color?: string }

/** A field's options as a tool is sent them. A null takes a limit away. */
export type OptionsInput = {
  [K in keyof Omit<FieldOptions, 'choices'>]?: FieldOptions[K] | null
} & { choices?: ChoiceInput[] }

/**
 * A select's choices as a tool is sent them: one named as a choice there is, or by its id, IS that
 * choice, keeping its id — which is what the cells holding it store — and its color unless given one.
 */
export function choicesFrom(input: ChoiceInput[], existing: Choice[] = []): Choice[] {
  const result: Choice[] = []
  for (const item of input) {
    const { id, name, color } =
      typeof item === 'string' ? { id: undefined, name: item, color: undefined } : item
    const known = id
      ? existing.find((choice) => choice.id === id)
      : (existing.find((choice) => choice.name === name.trim()) ??
        existing.find((choice) => choice.name.toLowerCase() === name.trim().toLowerCase()))
    if (id && !known) {
      throw new ToolError(`There is no choice with the id ${id}. Leave the id out to add a choice.`)
    }
    const choice = known ?? choicesFor([name.trim()], [...existing, ...result])[0]!
    result.push({ ...choice, name: name.trim(), ...(color ? { color: color as any } : {}) })
  }
  return result
}

/** A field's options once what a tool was sent is laid over those it has. */
export function optionsFrom(input: OptionsInput, existing: FieldOptions = {}): FieldOptions {
  const { choices, ...rest } = input
  const merged: Record<string, unknown> = { ...existing, ...rest }
  for (const [key, value] of Object.entries(merged)) {
    if (value === null) {
      delete merged[key]
    }
  }
  return {
    ...merged,
    ...(choices ? { choices: choicesFrom(choices, existing.choices) } : {})
  } as FieldOptions
}

/** A field as `get_base` describes it. */
export function fieldTo(field: FieldDef) {
  return {
    id: field.id,
    name: field.name,
    type: field.type,
    ...(field.description ? { description: field.description } : {}),
    ...(Object.keys(field.options).length > 0 ? { options: field.options } : {})
  }
}

/**
 * How many of these values a conversion would not keep whole: dropped altogether, cut down to the
 * first of several, or naming a page this caller may not read, whose title is not theirs to write out.
 * What an assistant is told before it is let through, as the field editor tells a person.
 */
export function lostInConversion(
  from: FieldDef,
  to: FieldDef,
  values: (CellValue | undefined)[],
  ctx: FieldContext
): number {
  // -> Text holds all of a list's values; these hold one
  const keepsOne = ['singleSelect', 'user', 'page'].includes(to.type) && !isMultiValued(to)
  const names = from.type === 'user' || from.type === 'page' ? from.type : null
  return values.filter((value) => {
    if (isEmptyValue(value)) {
      return false
    }
    const items = [value].flat()
    return (
      (keepsOne && items.length > 1) ||
      (names && to.type !== names && items.some((id) => !ctx.nameOf?.(names, String(id)))) ||
      convertValue(from, to, value, ctx) === undefined
    )
  }).length
}

// ----------------------------------------
// Views
// ----------------------------------------

export interface FilterInput {
  field: string
  operator: string
  value?: unknown
}

export interface SortInput {
  field: string
  dir?: 'asc' | 'desc'
}

/** A view's configuration as a tool is sent it and answers with it: everything by name. */
export interface ViewInput {
  fields?: string[]
  filters?: { op?: 'and' | 'or'; conditions: FilterInput[] }
  sorts?: SortInput[]
  groups?: SortInput[]
  summaries?: Record<string, string>
  rowHeight?: string
  board?: { field?: string | null; hideEmptyLanes?: boolean }
  gantt?: { start?: string | null; end?: string | null; color?: string | null; scale?: string }
}

const RELATIVE_DAYS = ['today', 'tomorrow', 'yesterday']
const DAY_COUNTS = ['daysAgo', 'daysFromNow']
const WITHIN_MODES = ['pastDays', 'nextDays']

/** A date filter's operand: a day, a day named relative to today, or a span of days. */
function dateOperand(field: FieldDef, operator: string, value: unknown): unknown {
  const raw: any =
    typeof value === 'string'
      ? RELATIVE_DAYS.includes(value)
        ? { mode: value }
        : { mode: 'exact', date: value }
      : (value ?? {})
  const hasDays = Number.isInteger(raw.days) && raw.days >= 0 && raw.days <= 3650
  if (operator === 'isWithin') {
    if (!WITHIN_MODES.includes(raw.mode) || !hasDays) {
      throw new ToolError(
        `Filter on ${field.name}: \`isWithin\` takes {"mode": "pastDays" or "nextDays", "days": 0 to 3650}.`
      )
    }
    return { mode: raw.mode, days: raw.days }
  }
  if (raw.mode === 'exact' && isPlainDate(raw.date)) {
    return { mode: 'exact', date: raw.date }
  }
  if (RELATIVE_DAYS.includes(raw.mode)) {
    return { mode: raw.mode }
  }
  if (DAY_COUNTS.includes(raw.mode) && hasDays) {
    return { mode: raw.mode, days: raw.days }
  }
  throw new ToolError(
    `Filter on ${field.name}: \`${operator}\` takes a date as YYYY-MM-DD, "today", "tomorrow" or "yesterday", or {"mode": "daysAgo" or "daysFromNow", "days": 0 to 3650}.`
  )
}

/** Filter conditions as a tool is sent them, as a view stores them. */
export async function conditionsFrom(
  fields: FieldDef[],
  conditions: FilterInput[],
  refs: ReferenceLookup
): Promise<FilterCondition[]> {
  const result: FilterCondition[] = []
  for (const input of conditions) {
    const field = pick(fields, input.field, 'field')
    const operators = operatorsFor(field)
    if (!operators.includes(input.operator)) {
      throw new ToolError(
        `${field.name} is a ${field.type} field, which cannot be filtered with "${input.operator}". It takes: ${operators.join(', ')}.`
      )
    }
    const condition: FilterCondition = { fieldId: field.id, operator: input.operator }
    if (!isUnaryOperator(input.operator)) {
      const list = Array.isArray(input.value) ? input.value : [input.value]
      if (isDateLike(field)) {
        condition.value = dateOperand(field, input.operator, input.value)
      } else if (field.type === 'number') {
        if (typeof input.value !== 'number') {
          throw new ToolError(`Filter on ${field.name}: \`${input.operator}\` takes a number.`)
        }
        condition.value = input.value
      } else if (field.type === 'singleSelect' || field.type === 'multipleSelect') {
        condition.value = list.map((item) => choiceId(field, item))
      } else if (field.type === 'page' || isUserType(field)) {
        const ids: string[] = []
        for (const item of list) {
          // -> Kept as "the reader" rather than made this caller, since a view is everybody's
          const isMe =
            field.type !== 'page' && ['me', '$me'].includes(String(item).trim().toLowerCase())
          ids.push(
            isMe ? '$me' : await referenceId(field.type === 'page' ? 'page' : 'user', item, refs)
          )
        }
        condition.value = ids
      } else if (field.type === 'labels') {
        condition.value = list.filter((item) => typeof item === 'string')
      } else {
        condition.value = typeof input.value === 'string' ? input.value : undefined
      }
      if (!isCompleteCondition(condition)) {
        throw new ToolError(`Filter on ${field.name}: \`${input.operator}\` needs a value.`)
      }
    }
    result.push(condition)
  }
  return result
}

export function sortsFrom(fields: FieldDef[], sorts: SortInput[]): SortConfig[] {
  return sorts.map((sort) => ({
    fieldId: pick(fields, sort.field, 'field').id,
    dir: sort.dir ?? 'asc'
  }))
}

/** The function a field is summarized with, refused when the field does not offer it. */
export function summaryFrom(field: FieldDef, fn: string): string {
  if (!summariesFor(field).includes(fn)) {
    throw new ToolError(
      `${field.name} is a ${field.type} field, which cannot be summarized with "${fn}". It takes: ${summariesFor(field).join(', ')}.`
    )
  }
  return fn
}

/**
 * A view's configuration once what a tool was sent is laid over the one it has. Each part given
 * replaces that part whole; a part left out stays as it is.
 */
export async function viewConfigFrom(
  table: Pick<BaseTable, 'fields' | 'primaryFieldId'>,
  current: ViewConfig,
  input: ViewInput,
  refs: ReferenceLookup
): Promise<ViewConfig> {
  const fields = table.fields
  const config: ViewConfig = { ...current }
  if (input.fields) {
    const shown = [...new Set(input.fields.map((name) => pick(fields, name, 'field').id))]
    const widths = new Map(current.fields.map((entry) => [entry.id, entry.width]))
    const entry = (id: string) => ({ id, ...(widths.get(id) ? { width: widths.get(id) } : {}) })
    config.fields = [
      ...shown.map(entry),
      ...fields
        .filter((field) => !shown.includes(field.id))
        // -> The primary field is always drawn, so it is never marked as hidden either
        .map((field) => ({
          ...entry(field.id),
          ...(field.id === table.primaryFieldId ? {} : { hidden: true })
        }))
    ]
  }
  if (input.filters) {
    config.filters = {
      op: input.filters.op ?? 'and',
      conditions: await conditionsFrom(fields, input.filters.conditions, refs)
    }
  }
  if (input.sorts) {
    config.sorts = sortsFrom(fields, input.sorts)
  }
  if (input.groups) {
    config.groups = sortsFrom(fields, input.groups)
  }
  if (input.summaries) {
    config.summaries = Object.fromEntries(
      Object.entries(input.summaries).map(([name, fn]) => {
        const field = pick(fields, name, 'field')
        return [field.id, summaryFrom(field, fn)]
      })
    )
  }
  if (input.rowHeight) {
    config.rowHeight = input.rowHeight as ViewConfig['rowHeight']
  }
  if (input.board) {
    config.board = { ...current.board }
    if (input.board.field !== undefined) {
      const field = input.board.field === null ? null : pick(fields, input.board.field, 'field')
      if (field && !mayGroupBoardBy(field)) {
        throw new ToolError(
          `A board cannot be laid out by ${field.name}: it takes a singleSelect, a checkbox, or a user field holding one user.`
        )
      }
      config.board.fieldId = field?.id ?? null
    }
    if (input.board.hideEmptyLanes !== undefined) {
      config.board.hideEmptyLanes = input.board.hideEmptyLanes
    }
  }
  if (input.gantt) {
    const dateField = (name: string | null) => {
      const field = name === null ? null : pick(fields, name, 'field')
      if (field && !isDateLike(field)) {
        throw new ToolError(`A gantt cannot be drawn from ${field.name}: it is not a date.`)
      }
      return field?.id ?? null
    }
    const { start, end, color, scale } = input.gantt
    config.gantt = { ...current.gantt }
    if (start !== undefined) {
      config.gantt.startFieldId = dateField(start)
    }
    if (end !== undefined) {
      config.gantt.endFieldId = dateField(end)
    }
    if (color !== undefined) {
      const field = color === null ? null : pick(fields, color, 'field')
      if (field && field.type !== 'singleSelect') {
        throw new ToolError(
          `A gantt is colored by a singleSelect field, which ${field.name} is not.`
        )
      }
      config.gantt.colorFieldId = field?.id ?? null
    }
    if (scale) {
      config.gantt.scale = scale as ViewConfig['gantt']['scale']
    }
  }
  try {
    return normalizeViewConfig(config, fields)
  } catch (err: any) {
    if (err instanceof FieldError) {
      throw new ToolError(err.message)
    }
    throw err
  }
}

/** A view as `get_base` describes it: its configuration by name, in the shape a tool takes it. */
export function viewTo(table: Pick<BaseTable, 'fields' | 'primaryFieldId'>, view: BaseView) {
  const byId = new Map(table.fields.map((field) => [field.id, field]))
  const nameOf = (id: string | null) => (id ? (byId.get(id)?.name ?? null) : null)
  const { config } = view
  const sorted = (list: { fieldId: string; dir: 'asc' | 'desc' }[]) =>
    list.map((item) => ({ field: nameOf(item.fieldId), dir: item.dir }))
  const summaries = Object.entries(config.summaries)
  return {
    id: view.id,
    name: view.name,
    type: view.type,
    fields: visibleFields(table.fields, config, table.primaryFieldId).map((field) => field.name),
    ...(config.filters.conditions.length > 0
      ? {
          filters: {
            op: config.filters.op,
            conditions: config.filters.conditions.map((condition) => {
              const field = byId.get(condition.fieldId)!
              const choices = field.options.choices
              return {
                field: field.name,
                operator: condition.operator,
                ...(condition.value === undefined
                  ? {}
                  : {
                      value:
                        choices && Array.isArray(condition.value)
                          ? condition.value.map(
                              (id) => choices.find((choice) => choice.id === id)?.name ?? id
                            )
                          : condition.value
                    })
              }
            })
          }
        }
      : {}),
    ...(config.sorts.length > 0 ? { sorts: sorted(config.sorts) } : {}),
    ...(config.groups.length > 0 ? { groups: sorted(config.groups) } : {}),
    ...(summaries.length > 0
      ? { summaries: Object.fromEntries(summaries.map(([id, fn]) => [nameOf(id), fn])) }
      : {}),
    ...(view.type === 'board'
      ? {
          board: {
            field: nameOf(config.board.fieldId),
            ...(config.board.hideEmptyLanes ? { hideEmptyLanes: true } : {})
          }
        }
      : {}),
    ...(view.type === 'gantt'
      ? {
          gantt: {
            start: nameOf(config.gantt.startFieldId),
            end: nameOf(config.gantt.endFieldId),
            color: nameOf(config.gantt.colorFieldId),
            scale: config.gantt.scale
          }
        }
      : {})
  }
}

// ----------------------------------------
// Places
// ----------------------------------------

/**
 * Position keys for `count` things placed one after the other: at the end when `after` is absent, at
 * the start when it is null, and otherwise straight after the one with that id — stepping over
 * neighbours sharing its key, between which there is no key to give.
 */
export function positionsAfter(
  sorted: Positioned[],
  after: string | null | undefined,
  count = 1
): string[] {
  const index =
    after === undefined
      ? sorted.length - 1
      : after === null
        ? -1
        : sorted.findIndex((item) => item.id === after)
  const before = index < 0 ? null : sorted[index]!.position
  const next = sorted
    .slice(index + 1)
    .find((item) => before === null || item.position > before)?.position
  return positionsBetween(before, next ?? null, count)
}
