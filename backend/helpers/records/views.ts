/**
 * Views: how a list of records is filtered, sorted, grouped and summarized for one way of looking at
 * it — a grid, a board or a gantt.
 *
 * A view's configuration is also the query: the same object decides what the grid shows in the
 * browser and what the server answers an embedded view or an API filter with, through the same
 * functions, so the two cannot disagree about which records match or what order they come in
 * (`dev/specs/bases.md` §8.2, §19).
 *
 * Shared with the browser as `@backend/records`. See `index.ts`.
 */

import {
  compareRecords,
  compareValues,
  FieldError,
  isEmptyValue,
  isMultiValued,
  isPlainDate,
  valueOf,
  type CellValue,
  type FieldContext,
  type FieldDef,
  type RecordLike
} from './fieldTypes.ts'

// ----------------------------------------
// Configuration
// ----------------------------------------

export const VIEW_TYPES = ['grid', 'board', 'gantt'] as const
export type ViewType = (typeof VIEW_TYPES)[number]

export const ROW_HEIGHTS = ['short', 'medium', 'tall'] as const
export const GANTT_SCALES = ['day', 'week', 'month', 'quarter', 'year'] as const

export const MAX_SORTS = 10
export const MAX_GROUPS = 3
export const MAX_FILTERS = 50
export const MIN_FIELD_WIDTH = 60
export const MAX_FIELD_WIDTH = 1200
export const DEFAULT_FIELD_WIDTH = 180

export interface ViewFieldConfig {
  id: string
  width?: number
  hidden?: boolean
}

export interface SortConfig {
  fieldId: string
  dir: 'asc' | 'desc'
}

export interface FilterCondition {
  fieldId: string
  operator: string
  value?: unknown
}

export interface FilterConfig {
  op: 'and' | 'or'
  conditions: FilterCondition[]
}

export interface GroupConfig {
  fieldId: string
  dir: 'asc' | 'desc'
  /** Group keys drawn collapsed. */
  collapsed?: string[]
}

export interface BoardConfig {
  /** The single select, single user or checkbox field whose values are the lanes. */
  fieldId: string | null
  hideEmptyLanes?: boolean
  collapsedLanes?: string[]
}

export interface GanttConfig {
  startFieldId: string | null
  endFieldId: string | null
  colorFieldId: string | null
  scale: (typeof GANTT_SCALES)[number]
}

export interface ViewConfig {
  /** Field order for this view, with widths and which are hidden. Fields not listed come last. */
  fields: ViewFieldConfig[]
  frozen: number
  rowHeight: (typeof ROW_HEIGHTS)[number]
  sorts: SortConfig[]
  filters: FilterConfig
  groups: GroupConfig[]
  board: BoardConfig
  gantt: GanttConfig
  /** Per-field summaries in the grid's footer: fieldId → summary function. */
  summaries: Record<string, string>
}

export function isViewType(type: unknown): type is ViewType {
  return typeof type === 'string' && (VIEW_TYPES as readonly string[]).includes(type)
}

/** The fields a board may be laid out by: one value per record, from a short list. */
export function mayGroupBoardBy(field: FieldDef): boolean {
  return (
    field.type === 'singleSelect' ||
    field.type === 'checkbox' ||
    (field.type === 'user' && !field.options.multiple)
  )
}

/** The fields a gantt may read its bars from. */
export function isDateLike(field: FieldDef): boolean {
  return field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime'
}

/**
 * A view's configuration, checked and put into its one shape. A field id the table does not have
 * (deleted fields included — a restored field takes its place back in every view) is dropped.
 */
export function normalizeViewConfig(config: unknown, fields: FieldDef[]): ViewConfig {
  const raw: any = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const byId = new Map(fields.map((field) => [field.id, field]))

  const seen = new Set<string>()
  const viewFields: ViewFieldConfig[] = []
  for (const entry of Array.isArray(raw.fields) ? raw.fields : []) {
    if (!entry || typeof entry.id !== 'string' || !byId.has(entry.id) || seen.has(entry.id)) {
      continue
    }
    seen.add(entry.id)
    const item: ViewFieldConfig = { id: entry.id }
    if (typeof entry.width === 'number' && Number.isFinite(entry.width)) {
      item.width = Math.round(Math.min(MAX_FIELD_WIDTH, Math.max(MIN_FIELD_WIDTH, entry.width)))
    }
    if (entry.hidden === true) {
      item.hidden = true
    }
    viewFields.push(item)
  }

  const sorts: SortConfig[] = []
  for (const sort of Array.isArray(raw.sorts) ? raw.sorts : []) {
    if (sort && byId.has(sort.fieldId) && !sorts.some((s) => s.fieldId === sort.fieldId)) {
      sorts.push({ fieldId: sort.fieldId, dir: sort.dir === 'desc' ? 'desc' : 'asc' })
    }
  }
  if (sorts.length > MAX_SORTS) {
    throw new FieldError('viewTooManySorts', `A view can sort by at most ${MAX_SORTS} fields.`)
  }

  const conditions: FilterCondition[] = []
  for (const condition of Array.isArray(raw.filters?.conditions) ? raw.filters.conditions : []) {
    const field = condition ? byId.get(condition.fieldId) : undefined
    if (!field || !operatorsFor(field).includes(condition.operator)) {
      continue
    }
    const item: FilterCondition = { fieldId: field.id, operator: condition.operator }
    if (condition.value !== undefined && condition.value !== null) {
      item.value = normalizeFilterValue(condition.value)
    }
    conditions.push(item)
  }
  if (conditions.length > MAX_FILTERS) {
    throw new FieldError('viewTooManyFilters', `A view can have at most ${MAX_FILTERS} filters.`)
  }

  const groups: GroupConfig[] = []
  for (const group of Array.isArray(raw.groups) ? raw.groups : []) {
    if (group && byId.has(group.fieldId) && !groups.some((g) => g.fieldId === group.fieldId)) {
      const item: GroupConfig = {
        fieldId: group.fieldId,
        dir: group.dir === 'desc' ? 'desc' : 'asc'
      }
      if (Array.isArray(group.collapsed)) {
        item.collapsed = [
          ...new Set<string>(group.collapsed.filter((key: unknown) => typeof key === 'string'))
        ].slice(0, 500)
      }
      groups.push(item)
    }
  }
  if (groups.length > MAX_GROUPS) {
    throw new FieldError('viewTooManyGroups', `A view can group by at most ${MAX_GROUPS} fields.`)
  }

  const boardField = byId.get(raw.board?.fieldId)
  const board: BoardConfig = {
    fieldId: boardField && mayGroupBoardBy(boardField) ? boardField.id : null
  }
  if (raw.board?.hideEmptyLanes === true) {
    board.hideEmptyLanes = true
  }
  if (Array.isArray(raw.board?.collapsedLanes)) {
    board.collapsedLanes = [
      ...new Set<string>(raw.board.collapsedLanes.filter((key: unknown) => typeof key === 'string'))
    ].slice(0, 500)
  }

  const dateField = (id: unknown): string | null => {
    const field = typeof id === 'string' ? byId.get(id) : undefined
    return field && isDateLike(field) ? field.id : null
  }
  const colorField = byId.get(raw.gantt?.colorFieldId)
  const gantt: GanttConfig = {
    startFieldId: dateField(raw.gantt?.startFieldId),
    endFieldId: dateField(raw.gantt?.endFieldId),
    colorFieldId: colorField?.type === 'singleSelect' ? colorField.id : null,
    scale: (GANTT_SCALES as readonly string[]).includes(raw.gantt?.scale) ? raw.gantt.scale : 'week'
  }

  const summaries: Record<string, string> = {}
  if (raw.summaries && typeof raw.summaries === 'object') {
    for (const [fieldId, fn] of Object.entries(raw.summaries)) {
      const field = byId.get(fieldId)
      if (field && typeof fn === 'string' && summariesFor(field).includes(fn)) {
        summaries[fieldId] = fn
      }
    }
  }

  const frozen = Number.isInteger(raw.frozen) ? Math.min(Math.max(raw.frozen, 0), 10) : 1
  return {
    fields: viewFields,
    frozen,
    rowHeight: (ROW_HEIGHTS as readonly string[]).includes(raw.rowHeight) ? raw.rowHeight : 'short',
    sorts,
    filters: { op: raw.filters?.op === 'or' ? 'or' : 'and', conditions },
    groups,
    board,
    gantt,
    summaries
  }
}

/** A filter's operand, kept to the plain JSON a condition may hold, of a bounded size. */
function normalizeFilterValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.slice(0, 1000)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => typeof item === 'string')
      .slice(0, 500)
      .map((item: string) => item.slice(0, 255))
  }
  if (value && typeof value === 'object') {
    const raw = value as any
    const result: Record<string, unknown> = {}
    if (typeof raw.mode === 'string') {
      result.mode = raw.mode.slice(0, 32)
    }
    if (isPlainDate(raw.date)) {
      result.date = raw.date
    }
    if (Number.isInteger(raw.days)) {
      result.days = Math.min(Math.max(raw.days, 0), 3650)
    }
    return result
  }
  return undefined
}

/**
 * The fields in this view's order: those the view lists, in its order, then any it does not know of
 * yet (a field added since) in the table's own order. Hidden ones included; `visibleFields` leaves
 * them out.
 */
export function orderedFields(fields: FieldDef[], config: Pick<ViewConfig, 'fields'>): FieldDef[] {
  const byId = new Map(fields.map((field) => [field.id, field]))
  const listed = config.fields.map((entry) => byId.get(entry.id)).filter((f): f is FieldDef => !!f)
  const listedIds = new Set(listed.map((field) => field.id))
  return [...listed, ...fields.filter((field) => !listedIds.has(field.id))]
}

/** The fields a view shows, in its order: the primary field always, first. */
export function visibleFields(
  fields: FieldDef[],
  config: Pick<ViewConfig, 'fields'>,
  primaryFieldId: string | null
): FieldDef[] {
  const hidden = new Set(config.fields.filter((entry) => entry.hidden).map((entry) => entry.id))
  const ordered = orderedFields(fields, config).filter(
    (field) => field.id === primaryFieldId || !hidden.has(field.id)
  )
  const primary = ordered.find((field) => field.id === primaryFieldId)
  return primary ? [primary, ...ordered.filter((field) => field !== primary)] : ordered
}

// ----------------------------------------
// Filtering
// ----------------------------------------

const TEXT_OPERATORS = ['contains', 'notContains', 'is', 'isNot']
const NUMBER_OPERATORS = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte']
const DATE_OPERATORS = ['is', 'isBefore', 'isAfter', 'isOnOrBefore', 'isOnOrAfter', 'isWithin']
const ONE_OF_OPERATORS = ['isAnyOf', 'isNoneOf']
const HAS_OPERATORS = ['hasAnyOf', 'hasAllOf', 'hasNoneOf']
const EMPTY_OPERATORS = ['isEmpty', 'isNotEmpty']

/** The filter operators a field offers. */
export function operatorsFor(field: FieldDef): string[] {
  switch (field.type) {
    case 'text':
    case 'longText':
    case 'markdown':
    case 'url':
    case 'email':
      return [...TEXT_OPERATORS, ...EMPTY_OPERATORS]
    case 'number':
      return [...NUMBER_OPERATORS, ...EMPTY_OPERATORS]
    case 'checkbox':
      return ['isChecked', 'isNotChecked']
    case 'date':
    case 'createdTime':
    case 'updatedTime':
      return [...DATE_OPERATORS, ...EMPTY_OPERATORS]
    case 'singleSelect':
    case 'createdBy':
    case 'updatedBy':
      return [...ONE_OF_OPERATORS, ...EMPTY_OPERATORS]
    case 'multipleSelect':
    case 'labels':
      return [...HAS_OPERATORS, ...EMPTY_OPERATORS]
    case 'user':
    case 'page':
      return isMultiValued(field)
        ? [...HAS_OPERATORS, ...EMPTY_OPERATORS]
        : [...ONE_OF_OPERATORS, ...EMPTY_OPERATORS]
  }
  return EMPTY_OPERATORS
}

/** Whether an operator takes no operand. */
export function isUnaryOperator(operator: string): boolean {
  return [...EMPTY_OPERATORS, 'isChecked', 'isNotChecked'].includes(operator)
}

/** Today in the reader's zone, as `YYYY-MM-DD`. */
export function todayIn(ctx: FieldContext): string {
  return ctx.today ?? Temporal.Now.plainDateISO(ctx.timeZone ?? 'UTC').toString()
}

/** The calendar day a date-like value falls on, in the field's or the reader's zone. */
function dayOf(field: FieldDef, value: string, ctx: FieldContext): string | null {
  if (field.type === 'date' && !field.options.includeTime) {
    return value
  }
  try {
    return Temporal.Instant.from(value)
      .toZonedDateTimeISO(field.options.timeZone ?? ctx.timeZone ?? 'UTC')
      .toPlainDate()
      .toString()
  } catch {
    return null
  }
}

/** The day a relative date operand names, or null when it names none yet. */
function operandDay(operand: any, ctx: FieldContext): string | null {
  if (!operand || typeof operand !== 'object') {
    return null
  }
  const today = Temporal.PlainDate.from(todayIn(ctx))
  switch (operand.mode) {
    case 'exact':
      return isPlainDate(operand.date) ? operand.date : null
    case 'today':
      return today.toString()
    case 'tomorrow':
      return today.add({ days: 1 }).toString()
    case 'yesterday':
      return today.subtract({ days: 1 }).toString()
    case 'daysAgo':
      return Number.isInteger(operand.days)
        ? today.subtract({ days: operand.days }).toString()
        : null
    case 'daysFromNow':
      return Number.isInteger(operand.days) ? today.add({ days: operand.days }).toString() : null
  }
  return null
}

/** Whether a condition has what it needs to filter anything. An incomplete one matches everything. */
export function isCompleteCondition(condition: FilterCondition): boolean {
  if (isUnaryOperator(condition.operator)) {
    return true
  }
  const value = condition.value
  if (value === undefined || value === null || value === '') {
    return false
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  if (typeof value === 'object') {
    const mode = (value as any).mode
    if (mode === 'exact') {
      return isPlainDate((value as any).date)
    }
    if (['daysAgo', 'daysFromNow', 'pastDays', 'nextDays'].includes(mode)) {
      return Number.isInteger((value as any).days)
    }
    return typeof mode === 'string'
  }
  return true
}

/** Whether one value passes one condition. */
export function matchesCondition(
  field: FieldDef,
  value: CellValue | undefined,
  condition: FilterCondition,
  ctx: FieldContext = {}
): boolean {
  if (!isCompleteCondition(condition)) {
    return true
  }
  const empty = isEmptyValue(value)
  const operand: any = condition.value
  switch (condition.operator) {
    case 'isEmpty':
      return empty
    case 'isNotEmpty':
      return !empty
    case 'isChecked':
      return value === true
    case 'isNotChecked':
      return value !== true
  }

  // -> The negative operators match an empty cell, the positive ones never do
  const negative = ['notContains', 'isNot', 'neq', 'isNoneOf', 'hasNoneOf'].includes(
    condition.operator
  )
  if (empty) {
    return negative
  }

  switch (field.type) {
    case 'text':
    case 'longText':
    case 'markdown':
    case 'url':
    case 'email': {
      const text = String(value).toLowerCase()
      const needle = String(operand).toLowerCase()
      switch (condition.operator) {
        case 'contains':
          return text.includes(needle)
        case 'notContains':
          return !text.includes(needle)
        case 'is':
          return text === needle
        case 'isNot':
          return text !== needle
      }
      return true
    }
    case 'number': {
      const number = value as number
      const target = typeof operand === 'number' ? operand : Number(operand)
      if (!Number.isFinite(target)) {
        return true
      }
      switch (condition.operator) {
        case 'eq':
          return number === target
        case 'neq':
          return number !== target
        case 'lt':
          return number < target
        case 'lte':
          return number <= target
        case 'gt':
          return number > target
        case 'gte':
          return number >= target
      }
      return true
    }
    case 'date':
    case 'createdTime':
    case 'updatedTime': {
      const day = dayOf(field, value as string, ctx)
      if (!day) {
        return false
      }
      if (condition.operator === 'isWithin') {
        const today = Temporal.PlainDate.from(todayIn(ctx))
        const days = operand?.days ?? 0
        if (operand?.mode === 'pastDays') {
          return day >= today.subtract({ days }).toString() && day <= today.toString()
        }
        if (operand?.mode === 'nextDays') {
          return day >= today.toString() && day <= today.add({ days }).toString()
        }
        return true
      }
      const target = operandDay(operand, ctx)
      if (!target) {
        return true
      }
      switch (condition.operator) {
        case 'is':
          return day === target
        case 'isBefore':
          return day < target
        case 'isAfter':
          return day > target
        case 'isOnOrBefore':
          return day <= target
        case 'isOnOrAfter':
          return day >= target
      }
      return true
    }
  }

  // -> What is left compares ids (choices, users, pages) or labels against a list
  const wanted = (Array.isArray(operand) ? operand : [operand]).map((item) =>
    item === '$me' && ctx.userId ? ctx.userId : String(item)
  )
  const caseless = field.type === 'labels'
  const normalize = (item: string) => (caseless ? item.toLowerCase() : item)
  const wantedSet = new Set(wanted.map(normalize))
  const have = (Array.isArray(value) ? value : [value as string]).map((item) =>
    normalize(String(item))
  )
  switch (condition.operator) {
    case 'isAnyOf':
    case 'hasAnyOf':
      return have.some((item) => wantedSet.has(item))
    case 'isNoneOf':
    case 'hasNoneOf':
      return !have.some((item) => wantedSet.has(item))
    case 'hasAllOf':
      return [...wantedSet].every((item) => have.includes(item))
  }
  return true
}

/** Whether a record passes a view's filters. */
export function matchesFilters(
  record: RecordLike,
  filters: FilterConfig,
  fieldsById: Map<string, FieldDef>,
  ctx: FieldContext = {}
): boolean {
  const active = filters.conditions.filter(
    (condition) => fieldsById.has(condition.fieldId) && isCompleteCondition(condition)
  )
  if (active.length < 1) {
    return true
  }
  const test = (condition: FilterCondition) => {
    const field = fieldsById.get(condition.fieldId)!
    return matchesCondition(field, valueOf(field, record), condition, ctx)
  }
  return filters.op === 'or' ? active.some(test) : active.every(test)
}

// ----------------------------------------
// Sorting
// ----------------------------------------

/** Records in a view's order: its sorts, then the table's own order. A new array. */
export function sortRecords<T extends RecordLike>(
  records: T[],
  sorts: SortConfig[],
  fieldsById: Map<string, FieldDef>,
  ctx: FieldContext = {}
): T[] {
  const resolved = sorts
    .map((sort) => ({ field: fieldsById.get(sort.fieldId)!, dir: sort.dir }))
    .filter((sort) => !!sort.field)
  return [...records].sort((a, b) => compareRecords(a, b, resolved, ctx))
}

// ----------------------------------------
// Grouping
// ----------------------------------------

/** The key a group of records with no value in the grouping field has. */
export const EMPTY_GROUP_KEY = ''

/**
 * The groups a value puts a record in. One, usually; a multiple select, labels or a multiple
 * reference puts it in one per value it holds — the record is listed under each — and an empty value
 * in the empty group. A date with a time is grouped by its day.
 */
export function groupKeysOf(
  field: FieldDef,
  value: CellValue | undefined,
  ctx: FieldContext = {}
): string[] {
  if (isEmptyValue(value)) {
    return [EMPTY_GROUP_KEY]
  }
  if (Array.isArray(value)) {
    return field.type === 'labels' ? [...new Set(value.map((item) => item.toLowerCase()))] : value
  }
  if (field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime') {
    return [dayOf(field, value as string, ctx) ?? EMPTY_GROUP_KEY]
  }
  return [String(value)]
}

export interface RecordGroup<T extends RecordLike = RecordLike> {
  fieldId: string
  /** The group's key, {@link EMPTY_GROUP_KEY} for the records with no value. */
  key: string
  /** A value standing for the group, as the field formats it: one item of a list, a day of a date. */
  value: CellValue | undefined
  depth: number
  records: T[]
  /** Subgroups, when the view groups by more than one field. */
  children: RecordGroup<T>[]
}

/** A group key as a value of its field, for drawing and ordering the group by. */
function groupValue(
  field: FieldDef,
  key: string,
  sample: CellValue | undefined
): CellValue | undefined {
  if (key === EMPTY_GROUP_KEY) {
    return undefined
  }
  if (isMultiValued(field)) {
    if (field.type === 'labels' && Array.isArray(sample)) {
      return [sample.find((item) => item.toLowerCase() === key) ?? key]
    }
    return [key]
  }
  if (field.type === 'number') {
    return Number(key)
  }
  if (field.type === 'checkbox') {
    return true
  }
  if (field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime') {
    // -> A day stands for its group whether the field stores days or instants
    return key
  }
  return key
}

/**
 * Records split into nested groups by a view's group fields, in the order the records already have
 * within each group. Groups are ordered by their value — a select by its choices' order — with the
 * empty group last.
 */
export function groupRecords<T extends RecordLike>(
  records: T[],
  groups: GroupConfig[],
  fieldsById: Map<string, FieldDef>,
  ctx: FieldContext = {},
  depth = 0
): RecordGroup<T>[] {
  const config = groups[0]
  const field = config ? fieldsById.get(config.fieldId) : undefined
  if (!config || !field) {
    return []
  }
  // -> Grouped by day, a date with a time compares as a plain date
  const keyField: FieldDef =
    field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime'
      ? { ...field, type: 'date', options: {} }
      : field
  const buckets = new Map<string, { records: T[]; sample: CellValue | undefined }>()
  for (const record of records) {
    const value = valueOf(field, record)
    for (const key of groupKeysOf(field, value, ctx)) {
      let bucket = buckets.get(key)
      if (!bucket) {
        bucket = { records: [], sample: value }
        buckets.set(key, bucket)
      }
      bucket.records.push(record)
    }
  }
  const result: RecordGroup<T>[] = [...buckets.entries()].map(([key, bucket]) => ({
    fieldId: field.id,
    key,
    value: groupValue(field, key, bucket.sample),
    depth,
    records: bucket.records,
    children: []
  }))
  result.sort((a, b) => {
    const emptyA = a.key === EMPTY_GROUP_KEY
    const emptyB = b.key === EMPTY_GROUP_KEY
    if (emptyA || emptyB) {
      return emptyA === emptyB ? 0 : emptyA ? 1 : -1
    }
    const diff =
      isMultiValued(field) && field.type !== 'labels'
        ? compareValues(
            {
              ...field,
              type: field.type === 'multipleSelect' ? 'singleSelect' : field.type,
              options: { ...field.options, multiple: false }
            },
            a.key,
            b.key,
            ctx
          )
        : compareValues(keyField, a.value!, b.value!, ctx)
    return config.dir === 'desc' ? -diff : diff
  })
  if (groups.length > 1) {
    for (const group of result) {
      group.children = groupRecords(group.records, groups.slice(1), fieldsById, ctx, depth + 1)
    }
  }
  return result
}

// ----------------------------------------
// The whole view
// ----------------------------------------

export interface ViewResult<T extends RecordLike = RecordLike> {
  /** The matching records, in the view's order. */
  records: T[]
  /** The same records in groups, when the view groups. Empty otherwise. */
  groups: RecordGroup<T>[]
}

/** A view applied to records: filtered, then sorted, then grouped. */
export function applyView<T extends RecordLike>(
  records: T[],
  fields: FieldDef[],
  config: Pick<ViewConfig, 'filters' | 'sorts' | 'groups'>,
  ctx: FieldContext = {}
): ViewResult<T> {
  const fieldsById = new Map(fields.map((field) => [field.id, field]))
  const matching = records.filter((record) =>
    matchesFilters(record, config.filters, fieldsById, ctx)
  )
  // -> Grouped views sort within their groups, and the group fields come first in that sort so that
  //    a record's position within a group follows the rest of the sorts
  const sorted = sortRecords(matching, config.sorts, fieldsById, ctx)
  return {
    records: sorted,
    groups: config.groups.length > 0 ? groupRecords(sorted, config.groups, fieldsById, ctx) : []
  }
}

// ----------------------------------------
// Summaries
// ----------------------------------------

const COMMON_SUMMARIES = ['filled', 'empty', 'percentFilled', 'unique']

/** The summaries a field's footer may show. */
export function summariesFor(field: FieldDef): string[] {
  switch (field.type) {
    case 'number':
      return [...COMMON_SUMMARIES, 'sum', 'average', 'median', 'min', 'max', 'range']
    case 'checkbox':
      return ['checked', 'unchecked', 'percentChecked']
    case 'date':
    case 'createdTime':
    case 'updatedTime':
      return [...COMMON_SUMMARIES, 'earliest', 'latest', 'rangeDays']
    default:
      return COMMON_SUMMARIES
  }
}

/**
 * A summary over the values of one field across some records — a number, a value of the field (the
 * earliest date), or null when there is nothing to summarize.
 */
export function summarize(
  field: FieldDef,
  records: RecordLike[],
  fn: string
): number | string | null {
  const values = records.map((record) => valueOf(field, record))
  const filled = values.filter((value) => !isEmptyValue(value))
  switch (fn) {
    case 'filled':
      return filled.length
    case 'empty':
      return values.length - filled.length
    case 'percentFilled':
      return values.length ? Math.round((filled.length / values.length) * 1000) / 10 : null
    case 'unique':
      return new Set(filled.map((value) => JSON.stringify(value))).size
    case 'checked':
      return filled.length
    case 'unchecked':
      return values.length - filled.length
    case 'percentChecked':
      return values.length ? Math.round((filled.length / values.length) * 1000) / 10 : null
  }
  if (field.type === 'number') {
    const numbers = (filled as number[]).toSorted((a, b) => a - b)
    if (numbers.length < 1) {
      return null
    }
    switch (fn) {
      case 'sum':
        return sumExact(numbers)
      case 'average':
        return sumExact(numbers) / numbers.length
      case 'median': {
        const mid = Math.floor(numbers.length / 2)
        return numbers.length % 2 ? numbers[mid] : (numbers[mid - 1] + numbers[mid]) / 2
      }
      case 'min':
        return numbers[0]
      case 'max':
        return numbers.at(-1)!
      case 'range':
        return numbers.at(-1)! - numbers[0]
    }
  }
  if (isDateLikeType(field)) {
    const dates = (filled as string[]).toSorted()
    if (dates.length < 1) {
      return null
    }
    switch (fn) {
      case 'earliest':
        return dates[0]
      case 'latest':
        return dates.at(-1)!
      case 'rangeDays': {
        const first = dates[0].slice(0, 10)
        const last = dates.at(-1)!.slice(0, 10)
        try {
          return Temporal.PlainDate.from(first).until(Temporal.PlainDate.from(last)).days
        } catch {
          return null
        }
      }
    }
  }
  return null
}

function isDateLikeType(field: FieldDef): boolean {
  return field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime'
}

/**
 * A sum that does not drift the way adding doubles one at a time does: each term is scaled to an
 * integer by the most decimals any of them has, summed, and scaled back. 0.1 + 0.2 is 0.3 here.
 */
function sumExact(numbers: number[]): number {
  let decimals = 0
  for (const number of numbers) {
    const text = String(number)
    if (text.includes('e')) {
      return numbers.reduce((total, n) => total + n, 0)
    }
    decimals = Math.max(decimals, text.split('.')[1]?.length ?? 0)
  }
  decimals = Math.min(decimals, 12)
  const scale = 10 ** decimals
  return numbers.reduce((total, n) => total + Math.round(n * scale), 0) / scale
}
