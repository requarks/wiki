/**
 * Field types: what a column of records may hold, and everything that is decided per type.
 *
 * One stored shape per type, and "empty" is always the key being absent from a record's cells — never
 * `null`, `""`, `false` or `[]`. Every write path runs a value through {@link normalizeValue} before it
 * is stored, which is what lets everything that reads a value trust its shape.
 *
 * Not specific to bases: nothing here knows about records, tables, pages or the change log. A field is
 * a definition, a value is a value, and a field's id is an opaque string — a UUID in a base, a readable
 * key in structured data later (`dev/specs/bases.md` §19).
 *
 * Shared with the browser as `@backend/records`, which is why it imports nothing but its siblings and
 * uses nothing but the language, `Intl` and `Temporal`. See `index.ts`.
 */

// ----------------------------------------
// Definitions
// ----------------------------------------

export const FIELD_TYPES = [
  'text',
  'longText',
  'markdown',
  'number',
  'checkbox',
  'date',
  'singleSelect',
  'multipleSelect',
  'labels',
  'page',
  'user',
  'url',
  'email',
  'createdTime',
  'updatedTime',
  'createdBy',
  'updatedBy'
] as const

export type FieldType = (typeof FIELD_TYPES)[number]

/** The types whose value is read off the record itself rather than stored in its cells. */
export const COMPUTED_FIELD_TYPES: readonly FieldType[] = [
  'createdTime',
  'updatedTime',
  'createdBy',
  'updatedBy'
]

/** The types a table's primary field may be: what names a record in a list, a card and a bar. */
export const PRIMARY_FIELD_TYPES: readonly FieldType[] = ['text', 'number', 'date']

export const CHOICE_COLORS = [
  'grey',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink'
] as const

export type ChoiceColor = (typeof CHOICE_COLORS)[number]

export const NUMBER_FORMATS = ['decimal', 'integer', 'percent', 'currency'] as const
export type NumberFormat = (typeof NUMBER_FORMATS)[number]

export interface Choice {
  /** Immutable, and what a cell stores. `^[a-z0-9][a-z0-9-]{0,63}$`. */
  id: string
  name: string
  color: ChoiceColor
}

export interface FieldOptions {
  maxLength?: number
  format?: NumberFormat
  precision?: number
  currency?: string
  min?: number
  max?: number
  includeTime?: boolean
  /** An IANA zone a date with time is always shown in, rather than the reader's own. */
  timeZone?: string
  choices?: Choice[]
  multiple?: boolean
  /** A page path the page picker is limited to. */
  under?: string
}

export interface FieldDef {
  id: string
  name: string
  type: FieldType
  description?: string
  options: FieldOptions
}

export type CellValue = string | number | boolean | string[]
export type Cells = Record<string, CellValue>

/** A record as far as anything here needs one: its cells, and the bookkeeping system fields read. */
export interface RecordLike {
  id: string
  position?: string
  cells: Cells
  createdAt?: string
  updatedAt?: string
  createdBy?: string | null
  updatedBy?: string | null
}

/**
 * What formatting, parsing, sorting and filtering may need to know beyond the values themselves.
 *
 * `nameOf` turns a user or page id into what is shown for it — a display name, a page title, or the
 * "restricted" placeholder — and is what sorting by a user or page field sorts on.
 */
export interface FieldContext {
  locale?: string
  timeZone?: string
  /** The reader, for the "is me" filter. */
  userId?: string | null
  /** Today in the reader's time zone, as `YYYY-MM-DD`, for relative date filters. */
  today?: string
  nameOf?: (kind: 'user' | 'page', id: string) => string
  /** The reverse of `nameOf`, for a pasted name: the id it names, or null. */
  idOf?: (kind: 'user' | 'page', name: string) => string | null
}

/** A value or a definition that cannot be stored. `code` is the key the API answers with. */
export class FieldError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

// ----------------------------------------
// Limits
// ----------------------------------------

export const MAX_FIELD_NAME_LENGTH = 255
export const MAX_FIELD_DESCRIPTION_LENGTH = 2000
export const DEFAULT_TEXT_LENGTH = 1000
export const MAX_TEXT_LENGTH = 10000
export const MAX_LONG_TEXT_LENGTH = 100000
export const MAX_CHOICES = 500
export const MAX_CHOICE_NAME_LENGTH = 255
export const MAX_LABELS = 100
export const MAX_LABEL_LENGTH = 100
export const MAX_REFERENCES = 100
export const MAX_URL_LENGTH = 2048
export const MAX_EMAIL_LENGTH = 254

const CHOICE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CURRENCY_PATTERN = /^[A-Z]{3}$/
const URL_SCHEMES = ['http:', 'https:', 'mailto:']

export function isFieldType(type: unknown): type is FieldType {
  return typeof type === 'string' && (FIELD_TYPES as readonly string[]).includes(type)
}

export function isComputedType(type: FieldType): boolean {
  return COMPUTED_FIELD_TYPES.includes(type)
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/** Whether a field of this definition holds an array of values rather than one. */
export function isMultiValued(field: Pick<FieldDef, 'type' | 'options'>): boolean {
  switch (field.type) {
    case 'multipleSelect':
    case 'labels':
      return true
    case 'user':
    case 'page':
      return field.options.multiple === true
    default:
      return false
  }
}

/** A fresh choice id, for a choice added in an editor or created by a paste or a conversion. */
export function newChoiceId(): string {
  let id = ''
  for (let i = 0; i < 8; i++) {
    id += '0123456789abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 36)]
  }
  return id
}

// ----------------------------------------
// Options
// ----------------------------------------

function finiteOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function isValidTimeZone(zone: string): boolean {
  try {
    Temporal.Now.zonedDateTimeISO(zone)
    return true
  } catch {
    return false
  }
}

/** The choices of a select, checked and put into the one shape they are stored in. */
function normalizeChoices(value: unknown): Choice[] {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value)) {
    throw new FieldError('fieldInvalidChoices', 'Choices must be a list.')
  }
  if (value.length > MAX_CHOICES) {
    throw new FieldError('fieldTooManyChoices', `A field can have at most ${MAX_CHOICES} choices.`)
  }
  const ids = new Set<string>()
  const names = new Set<string>()
  return value.map((choice: any) => {
    const id = typeof choice?.id === 'string' ? choice.id : ''
    if (!CHOICE_ID_PATTERN.test(id)) {
      throw new FieldError('fieldInvalidChoiceId', `"${id}" is not a valid choice id.`)
    }
    if (ids.has(id)) {
      throw new FieldError('fieldDuplicateChoiceId', `The choice id "${id}" is used twice.`)
    }
    ids.add(id)
    const name = typeof choice?.name === 'string' ? choice.name.trim() : ''
    if (name.length < 1 || name.length > MAX_CHOICE_NAME_LENGTH) {
      throw new FieldError('fieldInvalidChoiceName', 'A choice needs a name.')
    }
    if (names.has(name.toLowerCase())) {
      throw new FieldError('fieldDuplicateChoiceName', `There are two choices called "${name}".`)
    }
    names.add(name.toLowerCase())
    const color = (CHOICE_COLORS as readonly string[]).includes(choice?.color)
      ? (choice.color as ChoiceColor)
      : 'grey'
    return { id, name, color }
  })
}

/**
 * A field's options, checked and reduced to what its type uses. Anything a type does not read is
 * dropped rather than stored, so two fields of one type always have options of one shape.
 */
export function normalizeOptions(type: FieldType, options: unknown): FieldOptions {
  const raw: any = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  switch (type) {
    case 'text': {
      const maxLength = finiteOrUndefined(raw.maxLength)
      if (maxLength === undefined) {
        return {}
      }
      if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_TEXT_LENGTH) {
        throw new FieldError(
          'fieldInvalidMaxLength',
          `A text field's length limit must be between 1 and ${MAX_TEXT_LENGTH}.`
        )
      }
      return { maxLength }
    }
    case 'number': {
      const result: FieldOptions = {
        format: (NUMBER_FORMATS as readonly string[]).includes(raw.format) ? raw.format : 'decimal'
      }
      const precision = finiteOrUndefined(raw.precision)
      if (precision !== undefined) {
        if (!Number.isInteger(precision) || precision < 0 || precision > 8) {
          throw new FieldError(
            'fieldInvalidPrecision',
            'A number field shows between 0 and 8 decimals.'
          )
        }
        result.precision = precision
      }
      if (result.format === 'currency') {
        const currency = typeof raw.currency === 'string' ? raw.currency.toUpperCase() : 'USD'
        if (!CURRENCY_PATTERN.test(currency)) {
          throw new FieldError('fieldInvalidCurrency', `"${currency}" is not a currency code.`)
        }
        result.currency = currency
      }
      const min = finiteOrUndefined(raw.min)
      const max = finiteOrUndefined(raw.max)
      if (min !== undefined && max !== undefined && min > max) {
        throw new FieldError('fieldInvalidRange', 'The minimum is larger than the maximum.')
      }
      if (min !== undefined) {
        result.min = min
      }
      if (max !== undefined) {
        result.max = max
      }
      return result
    }
    case 'date': {
      const result: FieldOptions = { includeTime: raw.includeTime === true }
      if (result.includeTime && typeof raw.timeZone === 'string' && raw.timeZone) {
        if (!isValidTimeZone(raw.timeZone)) {
          throw new FieldError('fieldInvalidTimeZone', `"${raw.timeZone}" is not a time zone.`)
        }
        result.timeZone = raw.timeZone
      }
      return result
    }
    case 'singleSelect':
    case 'multipleSelect':
      return { choices: normalizeChoices(raw.choices) }
    case 'page': {
      const result: FieldOptions = { multiple: raw.multiple === true }
      if (typeof raw.under === 'string' && raw.under.trim()) {
        result.under = raw.under.trim().replace(/^\/+|\/+$/g, '')
      }
      return result
    }
    case 'user':
      return { multiple: raw.multiple === true }
    default:
      return {}
  }
}

/**
 * Whether going from one definition to another changes the shape of what is stored, which only a
 * conversion may do: a different type, a date gaining or losing its time, or a reference becoming a
 * list or going back.
 */
export function changesValueShape(
  from: Pick<FieldDef, 'type' | 'options'>,
  to: Pick<FieldDef, 'type' | 'options'>
): boolean {
  if (from.type !== to.type) {
    return true
  }
  if (from.type === 'date') {
    return (from.options.includeTime ?? false) !== (to.options.includeTime ?? false)
  }
  if (from.type === 'user' || from.type === 'page') {
    return (from.options.multiple ?? false) !== (to.options.multiple ?? false)
  }
  return false
}

/** The choice ids an options change removes from a select, whose values have to be cleared. */
export function removedChoiceIds(from: FieldOptions, to: FieldOptions): string[] {
  const kept = new Set((to.choices ?? []).map((choice) => choice.id))
  return (from.choices ?? []).map((choice) => choice.id).filter((id) => !kept.has(id))
}

export function normalizeFieldName(name: unknown): string {
  const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''
  if (trimmed.length < 1) {
    throw new FieldError('fieldNameMissing', 'A field needs a name.')
  }
  if (trimmed.length > MAX_FIELD_NAME_LENGTH) {
    throw new FieldError(
      'fieldNameTooLong',
      `A field name can be at most ${MAX_FIELD_NAME_LENGTH} characters.`
    )
  }
  return trimmed
}

export function normalizeFieldDescription(description: unknown): string {
  const text = typeof description === 'string' ? description.trim() : ''
  if (text.length > MAX_FIELD_DESCRIPTION_LENGTH) {
    throw new FieldError(
      'fieldDescriptionTooLong',
      `A field description can be at most ${MAX_FIELD_DESCRIPTION_LENGTH} characters.`
    )
  }
  return text
}

// ----------------------------------------
// Values
// ----------------------------------------

function invalid(field: FieldDef, message: string): FieldError {
  return new FieldError('cellInvalidValue', `${field.name}: ${message}`)
}

/** A plain date `YYYY-MM-DD`, checked to be one that exists. */
export function isPlainDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    return false
  }
  try {
    Temporal.PlainDate.from(value, { overflow: 'reject' })
    return true
  } catch {
    return false
  }
}

/** An instant, put into the one spelling it is stored as: UTC, millisecond precision. */
export function normalizeInstant(value: string): string | null {
  try {
    return Temporal.Instant.from(value).toString({ smallestUnit: 'millisecond' })
  } catch {
    return null
  }
}

function normalizeReferences(field: FieldDef, value: unknown): string | string[] | undefined {
  if (field.options.multiple) {
    const list = Array.isArray(value) ? value : [value]
    const ids: string[] = []
    for (const id of list) {
      if (!isUuid(id)) {
        throw invalid(field, 'not a valid reference.')
      }
      const lowered = id.toLowerCase()
      if (!ids.includes(lowered)) {
        ids.push(lowered)
      }
    }
    if (ids.length > MAX_REFERENCES) {
      throw invalid(field, `at most ${MAX_REFERENCES} references.`)
    }
    return ids.length > 0 ? ids : undefined
  }
  if (Array.isArray(value)) {
    if (value.length > 1) {
      throw invalid(field, 'only one reference is allowed.')
    }
    value = value[0]
    if (value === undefined) {
      return undefined
    }
  }
  if (!isUuid(value)) {
    throw invalid(field, 'not a valid reference.')
  }
  return value.toLowerCase()
}

/**
 * A value as it will be stored, or `undefined` for empty. Throws {@link FieldError} for a value the
 * field cannot hold — never coerces one type into another, which is {@link convertValue}'s job.
 *
 * `null`, `""`, `false` and `[]` all mean "clear the cell" and come back as `undefined`.
 */
export function normalizeValue(field: FieldDef, value: unknown): CellValue | undefined {
  if (value === null || value === undefined) {
    return undefined
  }
  if (isComputedType(field.type)) {
    throw new FieldError('cellComputed', `${field.name} is filled in automatically.`)
  }
  switch (field.type) {
    case 'text': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected text.')
      }
      const text = value.replace(/[\r\n\t]+/g, ' ').trim()
      if (text.length > (field.options.maxLength ?? DEFAULT_TEXT_LENGTH)) {
        throw invalid(
          field,
          `at most ${field.options.maxLength ?? DEFAULT_TEXT_LENGTH} characters.`
        )
      }
      return text || undefined
    }
    case 'longText':
    case 'markdown': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected text.')
      }
      const text = value.replace(/\r\n?/g, '\n').trimEnd()
      if (text.length > MAX_LONG_TEXT_LENGTH) {
        throw invalid(field, `at most ${MAX_LONG_TEXT_LENGTH} characters.`)
      }
      return text.trim() ? text : undefined
    }
    case 'number': {
      if (value === '') {
        return undefined
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw invalid(field, 'expected a number.')
      }
      if (field.options.min !== undefined && value < field.options.min) {
        throw invalid(field, `must be at least ${field.options.min}.`)
      }
      if (field.options.max !== undefined && value > field.options.max) {
        throw invalid(field, `must be at most ${field.options.max}.`)
      }
      // -> One zero: -0 would otherwise sort and compare like 0 and still round-trip as "-0"
      return Object.is(value, -0) ? 0 : value
    }
    case 'checkbox': {
      if (typeof value !== 'boolean') {
        throw invalid(field, 'expected true or false.')
      }
      return value || undefined
    }
    case 'date': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected a date.')
      }
      if (value === '') {
        return undefined
      }
      if (field.options.includeTime) {
        const instant = normalizeInstant(value)
        if (!instant) {
          throw invalid(field, 'expected a date and time.')
        }
        return instant
      }
      if (!isPlainDate(value)) {
        throw invalid(field, 'expected a date as YYYY-MM-DD.')
      }
      return value
    }
    case 'singleSelect': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected a choice.')
      }
      if (value === '') {
        return undefined
      }
      if (!(field.options.choices ?? []).some((choice) => choice.id === value)) {
        throw invalid(field, 'not one of its choices.')
      }
      return value
    }
    case 'multipleSelect': {
      const list = Array.isArray(value) ? value : [value]
      const choices = field.options.choices ?? []
      const picked = new Set<string>()
      for (const id of list) {
        if (typeof id !== 'string' || !choices.some((choice) => choice.id === id)) {
          throw invalid(field, 'not one of its choices.')
        }
        picked.add(id)
      }
      // -> Stored in choice order, so two cells with the same choices are the same array
      const ordered = choices.filter((choice) => picked.has(choice.id)).map((choice) => choice.id)
      return ordered.length > 0 ? ordered : undefined
    }
    case 'labels': {
      const list = Array.isArray(value) ? value : [value]
      const labels: string[] = []
      const seen = new Set<string>()
      for (const label of list) {
        if (typeof label !== 'string') {
          throw invalid(field, 'expected text.')
        }
        const text = label.replace(/\s+/g, ' ').trim()
        if (!text) {
          continue
        }
        if (text.length > MAX_LABEL_LENGTH) {
          throw invalid(field, `a label can be at most ${MAX_LABEL_LENGTH} characters.`)
        }
        // -> The first spelling wins: "Urgent" and "urgent" are the same label
        if (!seen.has(text.toLowerCase())) {
          seen.add(text.toLowerCase())
          labels.push(text)
        }
      }
      if (labels.length > MAX_LABELS) {
        throw invalid(field, `at most ${MAX_LABELS} labels.`)
      }
      return labels.length > 0 ? labels : undefined
    }
    case 'page':
    case 'user':
      return normalizeReferences(field, value)
    case 'url': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected a link.')
      }
      const text = value.trim()
      if (!text) {
        return undefined
      }
      if (text.length > MAX_URL_LENGTH || !isSafeUrl(text)) {
        throw invalid(field, 'expected an http, https or mailto link.')
      }
      return text
    }
    case 'email': {
      if (typeof value !== 'string') {
        throw invalid(field, 'expected an email address.')
      }
      const text = value.trim().toLowerCase()
      if (!text) {
        return undefined
      }
      if (text.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(text)) {
        throw invalid(field, 'expected an email address.')
      }
      return text
    }
  }
  throw invalid(field, 'unknown field type.')
}

/** Whether a link may be stored and drawn: http, https or mailto, and nothing else. */
export function isSafeUrl(text: string): boolean {
  try {
    return URL_SCHEMES.includes(new URL(text).protocol)
  } catch {
    return false
  }
}

/** The value a record holds for a field: its cell, or what a system field reads off the record. */
export function valueOf(field: FieldDef, record: RecordLike): CellValue | undefined {
  switch (field.type) {
    case 'createdTime':
      return record.createdAt
    case 'updatedTime':
      return record.updatedAt
    case 'createdBy':
      return record.createdBy ?? undefined
    case 'updatedBy':
      return record.updatedBy ?? undefined
    default:
      return record.cells[field.id]
  }
}

export function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  )
}

/** Two stored values that are the same, which a write leaving a cell as it was is not a change. */
export function sameValue(a: CellValue | undefined, b: CellValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => item === b[index])
  }
  return a === b
}

// ----------------------------------------
// Text: formatting, parsing
// ----------------------------------------

function choiceName(field: FieldDef, id: string): string {
  return (field.options.choices ?? []).find((choice) => choice.id === id)?.name ?? ''
}

/** The number formatter for a field, cached per locale and options. */
const numberFormats = new Map<string, Intl.NumberFormat>()
function numberFormatFor(field: FieldDef, locale: string | undefined): Intl.NumberFormat {
  const key = `${locale ?? ''}|${field.options.format}|${field.options.precision}|${field.options.currency}`
  let format = numberFormats.get(key)
  if (!format) {
    const precision = field.options.precision
    const options: Intl.NumberFormatOptions =
      field.options.format === 'currency'
        ? { style: 'currency', currency: field.options.currency ?? 'USD' }
        : {}
    if (field.options.format === 'integer') {
      options.maximumFractionDigits = 0
    } else if (precision !== undefined) {
      options.minimumFractionDigits = precision
      options.maximumFractionDigits = precision
    } else if (field.options.format !== 'currency') {
      options.maximumFractionDigits = 8
    }
    format = new Intl.NumberFormat(locale, options)
    numberFormats.set(key, format)
  }
  return format
}

/**
 * A value as a reader sees it in a cell, a copied range, a CSV export and the search index.
 *
 * `plain` writes what a spreadsheet should read back — numbers without grouping, dates as ISO — for a
 * copy or an export, rather than what is pleasant to look at.
 */
export function formatValue(
  field: FieldDef,
  value: CellValue | undefined,
  ctx: FieldContext = {},
  { plain = false }: { plain?: boolean } = {}
): string {
  if (isEmptyValue(value)) {
    return ''
  }
  switch (field.type) {
    case 'number': {
      const number = value as number
      if (plain) {
        return String(number)
      }
      const formatted = numberFormatFor(field, ctx.locale).format(number)
      return field.options.format === 'percent' ? `${formatted}%` : formatted
    }
    case 'checkbox':
      return plain ? 'true' : '✓'
    case 'date':
    case 'createdTime':
    case 'updatedTime':
      return formatDate(field, value as string, ctx, plain)
    case 'singleSelect':
      return choiceName(field, value as string)
    case 'multipleSelect':
      return (value as string[]).map((id) => choiceName(field, id)).join(', ')
    case 'labels':
      return (value as string[]).join(', ')
    case 'user':
    case 'page':
    case 'createdBy':
    case 'updatedBy': {
      const kind = field.type === 'page' ? 'page' : 'user'
      const ids = Array.isArray(value) ? value : [value as string]
      // -> A name given as nothing (a page the reader may not see, or one that is gone) leaves no
      //    gap in the list either
      return ids
        .map((id) => ctx.nameOf?.(kind, id) ?? id)
        .filter((name) => name !== '')
        .join(', ')
    }
    default:
      return String(value)
  }
}

function formatDate(field: FieldDef, value: string, ctx: FieldContext, plain: boolean): string {
  const withTime = field.type !== 'date' || field.options.includeTime
  try {
    if (!withTime) {
      if (plain) {
        return value
      }
      return Temporal.PlainDate.from(value).toLocaleString(ctx.locale, { dateStyle: 'medium' })
    }
    const zone = field.options.timeZone ?? ctx.timeZone ?? 'UTC'
    const zoned = Temporal.Instant.from(value).toZonedDateTimeISO(zone)
    if (plain) {
      return zoned.toPlainDateTime().toString({ smallestUnit: 'minute' }).replace('T', ' ')
    }
    // -> No `timeZone` option: a ZonedDateTime carries its zone, and throws if it is given another
    return zoned.toLocaleString(ctx.locale, { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return value
  }
}

/** The decimal and grouping separators a locale writes numbers with. */
function numberSeparators(locale: string | undefined): { decimal: string; group: string } {
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.6)
  return {
    decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.',
    group: parts.find((part) => part.type === 'group')?.value ?? ','
  }
}

/** A number typed or pasted by somebody writing in `locale`: "1.234,5" in German is 1234.5. */
export function parseNumber(text: string, locale?: string): number | null {
  let cleaned = text.trim().replace(/[\s  ]/g, '')
  if (!cleaned) {
    return null
  }
  cleaned = cleaned.replace(/%$/, '').replace(/^[^\d\-+.,]+|[^\d.,]+$/g, '')
  const { decimal, group } = numberSeparators(locale)
  const hasDecimal = cleaned.includes(decimal)
  const other = decimal === '.' ? ',' : '.'
  // -> Only the locale's own decimal separator is read as one, unless the text has just one of the
  //    other kind followed by anything but exactly three digits -- "3.5" pasted into a German grid
  //    is three and a half, while "3.500" is three thousand five hundred
  if (!hasDecimal && cleaned.split(other).length === 2 && !/[.,]\d{3}$/.test(cleaned)) {
    cleaned = cleaned.replace(other, '.')
  } else {
    cleaned = cleaned
      .split(group)
      .join('')
      .split(decimal === '.' ? ',' : '.')
      .join('')
    cleaned = cleaned.replace(decimal, '.')
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(cleaned)) {
    return null
  }
  const number = Number(cleaned)
  if (!Number.isFinite(number)) {
    return null
  }
  return number
}

/** The order day, month and year are written in by a locale, as a short date. */
function dateOrder(locale: string | undefined): ('day' | 'month' | 'year')[] {
  const parts = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric'
  }).formatToParts(new Date(Date.UTC(2006, 10, 22)))
  const order = parts
    .map((part) => part.type)
    .filter((type): type is 'day' | 'month' | 'year' => ['day', 'month', 'year'].includes(type))
  return order.length === 3 ? order : ['year', 'month', 'day']
}

/**
 * A date typed or pasted by somebody writing in `locale`, as `YYYY-MM-DD`: ISO first, then the
 * locale's own numeric order ("22/11/2006" in British English, "11/22/2006" in American). Two-digit
 * years are taken as this century's.
 */
export function parsePlainDate(text: string, locale?: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(trimmed)
  let year: number, month: number, day: number
  if (iso) {
    year = Number(iso[1])
    month = Number(iso[2])
    day = Number(iso[3])
  } else {
    const numbers = trimmed.split(/[\s./-]+/).filter(Boolean)
    if (numbers.length !== 3 || numbers.some((part) => !/^\d{1,4}$/.test(part))) {
      return null
    }
    const order = dateOrder(locale)
    const parts: Record<string, number> = {}
    order.forEach((part, index) => {
      parts[part] = Number(numbers[index])
    })
    // -> A four-digit first number is a year, whatever the locale says comes first
    if (numbers[0].length === 4) {
      parts.year = Number(numbers[0])
      parts.month = Number(numbers[1])
      parts.day = Number(numbers[2])
    }
    year = parts.year < 100 ? 2000 + parts.year : parts.year
    month = parts.month
    day = parts.day
  }
  try {
    return Temporal.PlainDate.from({ year, month, day }, { overflow: 'reject' }).toString()
  } catch {
    return null
  }
}

const TRUTHY = ['true', 'yes', 'y', '1', 'x', '✓', '✔', 'on', 'checked']

/**
 * A value from text — a paste from a spreadsheet, a CSV cell, a conversion — as `normalizeValue` will
 * take it. Undefined for empty text and for text this field cannot read, which a paste skips rather
 * than refuses. A select matches choices by name, case-insensitively; a name no choice has is
 * dropped (the caller creates the missing choices first where it may: see {@link missingChoiceNames}).
 */
export function parseText(
  field: FieldDef,
  text: string,
  ctx: FieldContext = {}
): CellValue | undefined {
  const trimmed = text.trim()
  if (!trimmed || isComputedType(field.type)) {
    return undefined
  }
  switch (field.type) {
    case 'text':
      return trimmed.replace(/\s+/g, ' ').slice(0, field.options.maxLength ?? DEFAULT_TEXT_LENGTH)
    case 'longText':
    case 'markdown':
      return text.replace(/\r\n?/g, '\n').trimEnd().slice(0, MAX_LONG_TEXT_LENGTH)
    case 'number':
      return parseNumber(trimmed, ctx.locale) ?? undefined
    case 'checkbox':
      return TRUTHY.includes(trimmed.toLowerCase()) || undefined
    case 'date': {
      if (field.options.includeTime) {
        const instant = normalizeInstant(trimmed)
        if (instant) {
          return instant
        }
        const date = parsePlainDate(trimmed, ctx.locale)
        const time = /(\d{1,2}):(\d{2})/.exec(trimmed)
        if (!date) {
          return undefined
        }
        try {
          const zone = field.options.timeZone ?? ctx.timeZone ?? 'UTC'
          return Temporal.PlainDate.from(date)
            .toZonedDateTime({
              timeZone: zone,
              plainTime: time
                ? Temporal.PlainTime.from({ hour: Number(time[1]), minute: Number(time[2]) })
                : undefined
            })
            .toInstant()
            .toString({ smallestUnit: 'millisecond' })
        } catch {
          return undefined
        }
      }
      return parsePlainDate(trimmed, ctx.locale) ?? undefined
    }
    case 'singleSelect': {
      const choice = findChoice(field, trimmed)
      return choice?.id
    }
    case 'multipleSelect': {
      const ids = splitList(trimmed)
        .map((name) => findChoice(field, name)?.id)
        .filter((id): id is string => !!id)
      return ids.length > 0 ? ids : undefined
    }
    case 'labels': {
      const labels = splitList(trimmed)
      return labels.length > 0 ? labels : undefined
    }
    case 'user':
    case 'page': {
      const ids = (field.options.multiple ? splitList(trimmed) : [trimmed])
        .map((name) =>
          isUuid(name)
            ? name.toLowerCase()
            : (ctx.idOf?.(field.type as 'user' | 'page', name) ?? null)
        )
        .filter((id): id is string => !!id)
      if (ids.length < 1) {
        return undefined
      }
      return field.options.multiple ? ids : ids[0]
    }
    case 'url':
      return isSafeUrl(trimmed)
        ? trimmed
        : /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(trimmed)
          ? `https://${trimmed}`
          : undefined
    case 'email':
      return EMAIL_PATTERN.test(trimmed) ? trimmed.toLowerCase() : undefined
  }
  return undefined
}

/** A comma- or semicolon-separated list, as a multiple select or labels cell is pasted. */
export function splitList(text: string): string[] {
  return text
    .split(/[,;\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function findChoice(field: FieldDef, name: string): Choice | undefined {
  const lowered = name.trim().toLowerCase()
  return (field.options.choices ?? []).find((choice) => choice.name.toLowerCase() === lowered)
}

/**
 * The choice names in some text that a select has no choice for — what a paste or a conversion into
 * a select creates before reading the values, where whoever does it may change the field.
 */
export function missingChoiceNames(field: FieldDef, texts: string[]): string[] {
  const missing: string[] = []
  const seen = new Set<string>()
  for (const text of texts) {
    const names = field.type === 'multipleSelect' ? splitList(text) : [text.trim()]
    for (const name of names) {
      const lowered = name.toLowerCase()
      if (!name || seen.has(lowered) || findChoice(field, name)) {
        continue
      }
      seen.add(lowered)
      missing.push(name.slice(0, MAX_CHOICE_NAME_LENGTH))
    }
  }
  return missing
}

/** New choices for names, coloured in turn after the ones a field already has. */
export function choicesFor(names: string[], existing: Choice[] = []): Choice[] {
  const ids = new Set(existing.map((choice) => choice.id))
  return names.map((name, index) => {
    let id = newChoiceId()
    while (ids.has(id)) {
      id = newChoiceId()
    }
    ids.add(id)
    return { id, name, color: CHOICE_COLORS[(existing.length + index) % CHOICE_COLORS.length] }
  })
}

// ----------------------------------------
// Conversion
// ----------------------------------------

/** Whether a field may be converted between these two types at all. */
export function mayConvert(from: FieldType, to: FieldType): boolean {
  return !isComputedType(from) && !isComputedType(to)
}

/**
 * The options a field will have after converting to `to`, given the values it holds: a conversion
 * into a select gains a choice for every distinct name among them, so that nothing is lost that could
 * be kept.
 */
export function conversionOptions(
  from: FieldDef,
  to: { type: FieldType; options: FieldOptions },
  values: (CellValue | undefined)[],
  ctx: FieldContext = {}
): FieldOptions {
  const options = normalizeOptions(to.type, to.options)
  if (to.type !== 'singleSelect' && to.type !== 'multipleSelect') {
    return options
  }
  if (from.type === 'singleSelect' || from.type === 'multipleSelect') {
    // -> Between the two selects the choices carry over as they are, ids and all
    const carried = [...(options.choices ?? [])]
    for (const choice of from.options.choices ?? []) {
      if (
        !carried.some(
          (existing) =>
            existing.id === choice.id || existing.name.toLowerCase() === choice.name.toLowerCase()
        )
      ) {
        carried.push(choice)
      }
    }
    return { ...options, choices: carried.slice(0, MAX_CHOICES) }
  }
  const texts = values
    .filter((value) => !isEmptyValue(value))
    .flatMap((value) =>
      Array.isArray(value)
        ? value.map((item) => formatValue(from, [item], ctx))
        : [formatValue(from, value, ctx, { plain: true })]
    )
  const target: FieldDef = { id: from.id, name: from.name, type: to.type, options }
  const missing = missingChoiceNames(target, texts)
  const choices = [...(options.choices ?? []), ...choicesFor(missing, options.choices ?? [])]
  return { ...options, choices: choices.slice(0, MAX_CHOICES) }
}

/**
 * A value converted from one field definition to another, or undefined where it cannot be kept.
 * Never throws: a conversion keeps what it can and drops the rest, and the editor says beforehand how
 * many values will be dropped ({@link countLostInConversion}).
 */
export function convertValue(
  from: FieldDef,
  to: FieldDef,
  value: CellValue | undefined,
  ctx: FieldContext = {}
): CellValue | undefined {
  if (isEmptyValue(value)) {
    return undefined
  }
  const attempt = (candidate: unknown): CellValue | undefined => {
    try {
      return normalizeValue(to, candidate)
    } catch {
      return undefined
    }
  }
  if (from.type === 'date' && to.type === 'date') {
    if ((from.options.includeTime ?? false) === (to.options.includeTime ?? false)) {
      return attempt(value)
    }
    const zone = to.options.timeZone ?? from.options.timeZone ?? ctx.timeZone ?? 'UTC'
    try {
      if (to.options.includeTime) {
        // -> A day becomes its midnight, in the field's zone
        return Temporal.PlainDate.from(value as string)
          .toZonedDateTime({ timeZone: zone })
          .toInstant()
          .toString({ smallestUnit: 'millisecond' })
      }
      // -> An instant becomes the day it falls on, in the zone it was shown in
      return Temporal.Instant.from(value as string)
        .toZonedDateTimeISO(zone)
        .toPlainDate()
        .toString()
    } catch {
      return undefined
    }
  }
  if ((from.type === 'user' || from.type === 'page') && from.type === to.type) {
    const list = Array.isArray(value) ? value : [value]
    return attempt(to.options.multiple ? list : list[0])
  }
  if (from.type === to.type) {
    // -> The same type with other options: a text that no longer fits is cut to the new limit, and a
    //    choice or a number that no longer fits is dropped
    const direct = attempt(value)
    if (direct === undefined && to.type === 'text') {
      return attempt(String(value).slice(0, to.options.maxLength ?? DEFAULT_TEXT_LENGTH))
    }
    return direct
  }
  if (from.type === 'singleSelect' && to.type === 'multipleSelect') {
    return attempt([value])
  }
  if (from.type === 'multipleSelect' && to.type === 'singleSelect') {
    return attempt((value as string[])[0])
  }
  if (from.type === 'labels' && to.type === 'multipleSelect') {
    return attempt(
      (value as string[]).map((name) => findChoice(to, name)?.id).filter((id): id is string => !!id)
    )
  }
  if (from.type === 'multipleSelect' && to.type === 'labels') {
    return attempt((value as string[]).map((id) => choiceName(from, id)))
  }
  if (from.type === 'number' && to.type === 'checkbox') {
    return value !== 0 || undefined
  }
  if (to.type === 'checkbox') {
    // -> Anything that is there is a tick, apart from text that plainly says no
    const text = formatValue(from, value, ctx, { plain: true }).trim().toLowerCase()
    return !['false', 'no', 'n', '0', 'off', ''].includes(text) || undefined
  }
  // -> Everything else goes through text, which is what a person would retype it as
  const text = formatValue(from, value, ctx, { plain: true })
  if (to.type === 'longText' || to.type === 'markdown' || to.type === 'text') {
    return attempt(
      to.type === 'text' ? text.slice(0, to.options.maxLength ?? DEFAULT_TEXT_LENGTH) : text
    )
  }
  return attempt(parseText(to, text, ctx))
}

/** How many of these values a conversion would drop, which the editor warns about first. */
export function countLostInConversion(
  from: FieldDef,
  to: FieldDef,
  values: (CellValue | undefined)[],
  ctx: FieldContext = {}
): number {
  let lost = 0
  for (const value of values) {
    if (!isEmptyValue(value) && convertValue(from, to, value, ctx) === undefined) {
      lost++
    }
  }
  return lost
}

// ----------------------------------------
// Comparing
// ----------------------------------------

const collators = new Map<string, Intl.Collator>()

/** The collator text is sorted with: the reader's locale, numbers in text compared as numbers. */
export function collatorFor(locale: string | undefined): Intl.Collator {
  const key = locale ?? ''
  let collator = collators.get(key)
  if (!collator) {
    collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
    collators.set(key, collator)
  }
  return collator
}

function choiceIndex(field: FieldDef, id: string): number {
  const index = (field.options.choices ?? []).findIndex((choice) => choice.id === id)
  return index < 0 ? Number.MAX_SAFE_INTEGER : index
}

/**
 * Two values of one field in ascending order. Both are present: an empty cell sorts last in either
 * direction, which {@link compareRecords} sees to.
 *
 * A select sorts by its choices' order rather than alphabetically, since that order is what the
 * person who wrote the choices meant ("Low, Medium, High"). A user or page sorts by what is shown for
 * it. Dates are stored in a spelling that sorts as text, so they compare as text.
 */
export function compareValues(
  field: FieldDef,
  a: CellValue,
  b: CellValue,
  ctx: FieldContext = {}
): number {
  switch (field.type) {
    case 'number':
      return (a as number) - (b as number)
    case 'checkbox':
      return 0
    case 'date':
    case 'createdTime':
    case 'updatedTime':
      return a === b ? 0 : (a as string) < (b as string) ? -1 : 1
    case 'singleSelect':
      return choiceIndex(field, a as string) - choiceIndex(field, b as string)
    case 'multipleSelect': {
      const listA = a as string[]
      const listB = b as string[]
      for (let i = 0; i < Math.min(listA.length, listB.length); i++) {
        const diff = choiceIndex(field, listA[i]) - choiceIndex(field, listB[i])
        if (diff !== 0) {
          return diff
        }
      }
      return listA.length - listB.length
    }
    default: {
      const collator = collatorFor(ctx.locale)
      return collator.compare(formatValue(field, a, ctx), formatValue(field, b, ctx))
    }
  }
}

/**
 * Two records ordered by a list of sorts, and then by their own position — so that records equal on
 * every sort stay in the order the table has them in, the same everywhere.
 */
export function compareRecords(
  a: RecordLike,
  b: RecordLike,
  sorts: { field: FieldDef; dir: 'asc' | 'desc' }[],
  ctx: FieldContext = {}
): number {
  for (const { field, dir } of sorts) {
    const va = valueOf(field, a)
    const vb = valueOf(field, b)
    const emptyA = isEmptyValue(va)
    const emptyB = isEmptyValue(vb)
    if (emptyA || emptyB) {
      if (emptyA && emptyB) {
        continue
      }
      // -> Empty cells last, whichever way the sort runs
      return emptyA ? 1 : -1
    }
    const diff = compareValues(field, va!, vb!, ctx)
    if (diff !== 0) {
      return dir === 'desc' ? -diff : diff
    }
  }
  const pa = a.position ?? ''
  const pb = b.position ?? ''
  if (pa !== pb) {
    return pa < pb ? -1 : 1
  }
  return a.id === b.id ? 0 : a.id < b.id ? -1 : 1
}
