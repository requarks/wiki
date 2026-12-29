import { normalizePagePath } from '../../helpers/common.ts'
import { maySeeUnpublished } from '../../helpers/publishing.ts'
import {
  applyView,
  changesValueShape,
  CHOICE_COLORS,
  comparePositioned,
  conversionOptions,
  FIELD_TYPES,
  FieldError,
  GANTT_SCALES,
  matchesFilters,
  mayConvert,
  normalizeOptions,
  normalizeViewConfig,
  NUMBER_FORMATS,
  positionBetween,
  positionsBetween,
  removedChoiceIds,
  ROW_HEIGHTS,
  sortRecords,
  summarize,
  VIEW_TYPES
} from '../../helpers/records/index.ts'
import { BASE_EDITOR } from '../../models/pages.ts'
import {
  cellsFrom,
  conditionsFrom,
  fieldTo,
  fitRecords,
  lostInConversion,
  namesFrom,
  optionsFrom,
  pick,
  positionsAfter,
  recordTo,
  referencesIn,
  sortsFrom,
  summaryFrom,
  viewConfigFrom,
  viewTo
} from '../bases.ts'
import {
  loadPageRef,
  loadReadablePage,
  PAGE_REF_PROPERTIES,
  pageFields,
  resolvePageId
} from '../content.ts'
import { mayOnPage, pageUrl } from '../context.ts'
import { callApi } from '../inject.ts'
import { blocksResult, jsonResult, ToolError } from '../tool.ts'
import { createPageAs, NEW_PAGE_PROPERTIES, REASON_SCHEMA } from './edit.ts'
import type {
  FieldDef,
  FieldOptions,
  FieldType,
  Positioned,
  RecordLike,
  ViewType
} from '../../helpers/records/index.ts'
import type { FilterInput, OptionsInput, ReferenceLookup, SortInput, ViewInput } from '../bases.ts'
import type { McpContext } from '../context.ts'
import type { PageRef } from '../content.ts'
import type { McpTool } from '../tool.ts'
import type { BaseChange, BaseOp, BaseRow, BaseTable } from '../../models/bases.ts'
import type { Page } from '../../models/pages.ts'
import type { NewPageArgs } from './edit.ts'

/*
  The tools for bases: pages holding tables of records (`dev/specs/bases.md`).

  A base is a page, so there is nothing of its own to grant: the reading tools are in the `pages`
  group and take `read:pages`, the writing ones in the `edit` group and take `write:pages`, under the
  `pages` scopes, exactly as `get_page` and `update_page` do.

  Every change is a batch of operations sent to the base's own route in-process (`callApi`), which
  holds the rules — the edit lock, the locked structure, maintenance — and commits them, so that the
  people with the base open see it as it is made and it lands in the history marked as an
  assistant's. What is done here is turning names into ids and back (`mcp/bases.ts`).
*/

const QUERY_MAX_LIMIT = 1000
const RECORDS_PER_CALL = 500

// ----------------------------------------
// Loading
// ----------------------------------------

interface LoadedBase {
  page: Page
  base: BaseRow
}

/**
 * The base a reference names, as this caller may read it — or change it, with `write`.
 *
 * Asked before anything is looked up in the base, since every error after this may name what is in it.
 */
async function loadBase(
  ctx: McpContext,
  ref: PageRef,
  { write = false }: { write?: boolean } = {}
): Promise<LoadedBase> {
  const page = await loadPageRef(ctx, ref)
  if (page.editor !== BASE_EDITOR) {
    throw new ToolError(
      'This page is not a base. Read it with get_page; list_bases lists the bases there are.'
    )
  }
  if (page.isLocked) {
    throw new ToolError('This page is password protected.')
  }
  if (write && !mayOnPage(ctx, 'write:pages', page)) {
    throw new ToolError('You may not edit this base.')
  }
  const base = await WIKI.models.bases.getForPage(page.id)
  if (!base || base.deletedAt) {
    throw new ToolError('This base does not exist.')
  }
  return { page, base }
}

/** The base, and the table of it an argument names. */
async function loadTable(
  ctx: McpContext,
  args: PageRef & { table: string },
  options: { write?: boolean } = {}
): Promise<LoadedBase & { tables: BaseTable[]; table: BaseTable }> {
  const loaded = await loadBase(ctx, args, options)
  const { tables } = await WIKI.models.bases.snapshot(loaded.base.id, [])
  return { ...loaded, tables, table: pick(tables, args.table, 'table') }
}

/** A table with its records, both as of one change. */
async function loadRecords(base: BaseRow, tableId: string) {
  const snapshot = await WIKI.models.bases.snapshot(base.id, [tableId])
  const table = snapshot.tables.find((item) => item.id === tableId)
  if (!table) {
    throw new ToolError('That table has just been deleted.')
  }
  return { seq: snapshot.seq, table, records: snapshot.records[tableId] ?? [] }
}

/** What the users and pages these fields name are called, as far as this caller may know. */
function resolveReferences(ctx: McpContext, fields: FieldDef[], records: RecordLike[]) {
  return WIKI.models.bases.resolveReferences(
    ctx.siteId,
    referencesIn(fields, records),
    (ref, isLive) =>
      mayOnPage(ctx, 'read:pages', ref) &&
      (isLive || (Boolean(ctx.user) && maySeeUnpublished(ctx.actor, ref)))
  )
}

/**
 * How the users and pages an assistant names are found.
 *
 * A page by any address of it, when the caller may read it. A user only by the names this table
 * already shows: the directory of a wiki's users takes a permission of its own, and no personal token
 * reaches it, so what is not in front of the caller is named by id.
 */
function referenceLookup(
  ctx: McpContext,
  { page, base }: LoadedBase,
  table: BaseTable
): ReferenceLookup {
  const pages = new Map<string, Promise<string>>()
  let users: Promise<{ id: string; name: string }[]> | null = null

  const findPage = async (ref: string) => {
    try {
      const isUrl = ref.startsWith('/') || /^https?:\/\//i.test(ref)
      const id = await resolvePageId(ctx, isUrl ? { url: ref } : { path: ref, locale: page.locale })
      return (await loadReadablePage(ctx, id)).id
    } catch (err: any) {
      throw err instanceof ToolError ? new ToolError(`"${ref}": ${err.message}`) : err
    }
  }
  const listUsers = async () => {
    const { records } = await loadRecords(base, table.id)
    const authors: FieldDef[] = [
      { id: 'createdBy', name: '', type: 'createdBy', options: {} },
      { id: 'updatedBy', name: '', type: 'updatedBy', options: {} }
    ]
    const found = await resolveReferences(ctx, [...table.fields, ...authors], records)
    return Object.entries(found.users).map(([id, user]) => ({ id, name: user.name }))
  }

  return {
    me: ctx.user?.id ?? null,
    page(ref) {
      let id = pages.get(ref)
      if (!id) {
        id = findPage(ref)
        pages.set(ref, id)
      }
      return id
    },
    async user(name) {
      users ??= listUsers()
      const matches = (await users).filter((user) => user.name.toLowerCase() === name.toLowerCase())
      if (matches.length === 1) {
        return matches[0]!.id
      }
      throw new ToolError(
        matches.length > 1
          ? `Several users in this table are called "${name}". Name the one you mean by id: ${matches.map((user) => user.id).join(', ')}.`
          : `Nobody named in this table is called "${name}". Name a user by id, by \`me\`, or by a name the table already shows.`
      )
    }
  }
}

// ----------------------------------------
// Answering and committing
// ----------------------------------------

/** How a tool names the base it answered about: enough to cite it, and to open it again. */
function baseFields(ctx: McpContext, page: Page) {
  return { id: page.id, title: page.title, url: pageUrl(ctx, page.locale, page.path) }
}

/** A table as `get_base` describes it, and as every change to one answers. */
function tableTo(table: BaseTable) {
  return {
    id: table.id,
    name: table.name,
    color: table.color,
    primaryField: table.fields.find((field) => field.id === table.primaryFieldId)?.name ?? null,
    fields: table.fields.map(fieldTo),
    views: table.views.map((view) => viewTo(table, view))
  }
}

/** Commit operations to a base as one change, through its own route. */
function commit(ctx: McpContext, { page }: LoadedBase, ops: BaseOp[]): Promise<BaseChange> {
  return callApi(ctx, 'POST', `sites/${ctx.siteId}/bases/${page.id}/changes`, { body: { ops } })
}

/** Commit a change to a table's structure, and answer with the table as it is after it. */
async function commitStructure(
  ctx: McpContext,
  loaded: LoadedBase,
  tableId: string,
  ops: BaseOp[]
) {
  if (ops.length < 1) {
    throw new ToolError('Nothing to change: say what the change is.')
  }
  const change = await commit(ctx, loaded, ops)
  const { tables } = await WIKI.models.bases.snapshot(loaded.base.id, [])
  const table = tables.find((item) => item.id === tableId)
  return jsonResult({
    base: baseFields(ctx, loaded.page),
    seq: change.seq,
    ...(change.ops?.length ? {} : { note: 'Nothing changed: it was like this already.' }),
    ...(table ? { table: tableTo(table) } : {})
  })
}

/** Run a check that throws a `FieldError`, whose message is written for whoever sent the value. */
function checked<T>(work: () => T): T {
  try {
    return work()
  } catch (err: any) {
    throw err instanceof FieldError ? new ToolError(err.message) : err
  }
}

/** Where one of these goes, as an argument says it: after the one it names, or first for null. */
function placeAfter<T extends Positioned & { name: string }>(
  items: T[],
  after: string | null | undefined,
  kind: 'table' | 'field' | 'view',
  count = 1
): string[] {
  return positionsAfter(items, after ? pick(items, after, kind).id : (after as null), count)
}

// ----------------------------------------
// Schemas
// ----------------------------------------

const TABLE_SCHEMA = {
  type: 'string',
  minLength: 1,
  maxLength: 255,
  description: 'The table, by name or id, as get_base lists it.'
}

const FIELD_NAME_SCHEMA = { type: 'string', minLength: 1, maxLength: 255 }

function afterSchema(kind: string) {
  return {
    type: ['string', 'null'],
    maxLength: 255,
    description: `Where it goes: straight after this ${kind}, by name or id, or first when null.`
  }
}

const CELLS_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  description:
    'Values by field name (or field id). By field type: text, longText, markdown, url and email take a string; number a number; checkbox true or false; date "YYYY-MM-DD", or an ISO 8601 time with its offset where the field has `includeTime`; singleSelect a choice by name, multipleSelect a list of them; labels a list of strings; user `me`, a user id, or the name of somebody the table already names; page a page path, URL or id. A user or page field with `multiple` takes a list. null clears the cell. createdTime, updatedTime, createdBy and updatedBy are filled in automatically.'
}

const FILTER_CONDITIONS_SCHEMA = {
  type: 'array',
  maxItems: 50,
  description:
    'Operators by field type — text, longText, markdown, url, email: contains, notContains, is, isNot. number: eq, neq, lt, lte, gt, gte. checkbox: isChecked, isNotChecked. date, createdTime, updatedTime: is, isBefore, isAfter, isOnOrBefore, isOnOrAfter, isWithin. singleSelect, createdBy, updatedBy, and user or page holding one: isAnyOf, isNoneOf. multipleSelect, labels, and user or page holding several: hasAnyOf, hasAllOf, hasNoneOf. Every type but checkbox: isEmpty, isNotEmpty.',
  items: {
    type: 'object',
    required: ['field', 'operator'],
    additionalProperties: false,
    properties: {
      field: FIELD_NAME_SCHEMA,
      operator: { type: 'string', maxLength: 32 },
      value: {
        description:
          'A string for text and a number for number. For dates "YYYY-MM-DD", "today", "tomorrow", "yesterday" or {"mode": "daysAgo" | "daysFromNow", "days": n}, and for isWithin {"mode": "pastDays" | "nextDays", "days": n}. A list for the rest: choices by name, users and pages as in a cell, `me` being whoever is looking. Left out where the operator needs none.'
      }
    }
  }
}

const FILTERS_SCHEMA = {
  type: 'object',
  required: ['conditions'],
  additionalProperties: false,
  properties: {
    op: {
      type: 'string',
      enum: ['and', 'or'],
      default: 'and',
      description: 'Whether a record must pass every condition or any one of them.'
    },
    conditions: FILTER_CONDITIONS_SCHEMA
  }
}

function sortsSchema(maxItems: number, description: string) {
  return {
    type: 'array',
    maxItems,
    description,
    items: {
      type: 'object',
      required: ['field'],
      additionalProperties: false,
      properties: {
        field: FIELD_NAME_SCHEMA,
        dir: { type: 'string', enum: ['asc', 'desc'], default: 'asc' }
      }
    }
  }
}

const OPTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'What the field type takes; anything else is ignored. null takes a setting away.',
  properties: {
    maxLength: { type: ['integer', 'null'], description: 'text: the most characters.' },
    format: { type: 'string', enum: [...NUMBER_FORMATS], description: 'number' },
    precision: { type: ['integer', 'null'], description: 'number: decimals shown, 0 to 8.' },
    currency: { type: 'string', maxLength: 3, description: 'number, as currency: e.g. EUR.' },
    min: { type: ['number', 'null'], description: 'number' },
    max: { type: ['number', 'null'], description: 'number' },
    includeTime: { type: 'boolean', description: 'date: whether it has a time of day.' },
    timeZone: {
      type: ['string', 'null'],
      maxLength: 64,
      description:
        "date with a time: the IANA zone it is always shown in, rather than the reader's own."
    },
    choices: {
      type: 'array',
      maxItems: 500,
      description:
        'singleSelect, multipleSelect: the complete list of choices, in order. A choice left out is removed from the field and from every record holding it. To rename a choice, give its `id` with the new `name`.',
      items: {
        anyOf: [
          { type: 'string', minLength: 1, maxLength: 255 },
          {
            type: 'object',
            required: ['name'],
            additionalProperties: false,
            properties: {
              id: { type: 'string', maxLength: 64 },
              name: { type: 'string', minLength: 1, maxLength: 255 },
              color: { type: 'string', enum: [...CHOICE_COLORS] }
            }
          }
        ]
      }
    },
    multiple: { type: 'boolean', description: 'user, page: whether a cell holds several.' },
    under: {
      type: ['string', 'null'],
      maxLength: 2048,
      description: 'page: the path the page picker is limited to.'
    }
  }
}

const FIELD_PROPERTIES = {
  name: { ...FIELD_NAME_SCHEMA, description: 'Unique within the table.' },
  type: { type: 'string', enum: [...FIELD_TYPES] },
  description: { type: 'string', maxLength: 2000, description: 'What the field is for.' },
  options: OPTIONS_SCHEMA
}

const FIELD_SCHEMA = {
  type: 'object',
  required: ['name', 'type'],
  additionalProperties: false,
  properties: FIELD_PROPERTIES
}

const VIEW_PROPERTIES = {
  fields: {
    type: 'array',
    maxItems: 200,
    items: FIELD_NAME_SCHEMA,
    description:
      'The fields shown, in order; every other field is hidden. The primary field is always shown, first.'
  },
  filters: FILTERS_SCHEMA,
  sorts: sortsSchema(10, 'What records are sorted by, first to last.'),
  groups: sortsSchema(3, 'What records are grouped by, outermost first.'),
  summaries: {
    type: 'object',
    additionalProperties: { type: 'string', maxLength: 32 },
    description:
      'A summary under each field named, e.g. {"Amount": "sum"}. Any field: filled, empty, percentFilled, unique. number: sum, average, median, min, max, range. date: earliest, latest, rangeDays. checkbox instead: checked, unchecked, percentChecked.'
  },
  rowHeight: { type: 'string', enum: [...ROW_HEIGHTS] },
  board: {
    type: 'object',
    additionalProperties: false,
    description: 'For a `board`: the field whose values are its lanes.',
    properties: {
      field: {
        type: ['string', 'null'],
        maxLength: 255,
        description: 'A singleSelect, a checkbox, or a user field holding one user.'
      },
      hideEmptyLanes: { type: 'boolean' }
    }
  },
  gantt: {
    type: 'object',
    additionalProperties: false,
    description: 'For a `gantt` (a timeline): the fields its bars are drawn from.',
    properties: {
      start: { type: ['string', 'null'], maxLength: 255, description: 'A date field.' },
      end: { type: ['string', 'null'], maxLength: 255, description: 'A date field.' },
      color: { type: ['string', 'null'], maxLength: 255, description: 'A singleSelect field.' },
      scale: { type: 'string', enum: [...GANTT_SCALES] }
    }
  }
}

// ----------------------------------------
// Reading
// ----------------------------------------

const listBases: McpTool<{ query?: string; path?: string; limit: number; offset: number }> = {
  name: 'list_bases',
  title: 'List bases',
  description:
    'The bases you may read: pages holding tables of records (a tracker, an inventory, a roster) rather than prose. Most recently updated first, or by relevance with `query`. Look for one when a question is about a list of things with properties. Then get_base for its tables and fields, and query_base_records for its records.',
  group: 'pages',
  category: 'pages',
  readOnly: true,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        maxLength: 500,
        description:
          'Words to look for in the title and in what the tables hold, which search picks up a few minutes after a change.'
      },
      path: {
        type: 'string',
        maxLength: 2048,
        description: 'Only bases under this path prefix (no locale prefix).'
      },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 }
    },
    additionalProperties: false
  },
  async run(ctx, args) {
    const { results, totalHits } = await WIKI.models.search.searchPages({
      siteId: ctx.siteId,
      actor: ctx.actor,
      unpublished: Boolean(ctx.user),
      editor: BASE_EDITOR,
      query: args.query ?? '',
      path: args.path ? normalizePagePath(args.path) : '',
      limit: args.limit,
      offset: args.offset
    })
    const nextOffset = args.offset + results.length
    return jsonResult({
      totalHits,
      bases: results.map((result) => pageFields(ctx, result)),
      ...(nextOffset < totalHits ? { nextOffset } : {})
    })
  }
}

const getBase: McpTool<PageRef & { table?: string }> = {
  name: 'get_base',
  title: "Read a base's structure",
  description:
    "What a base is made of: its tables, each with its fields (name, type, options, choices), its views and how many records it holds — and whether you may change its records and its structure. Read it before querying or changing a base, since fields and tables are named by what it lists. The records are not included: use query_base_records. Name the base's page by `url`, `id` or `path`.",
  group: 'pages',
  category: 'pages',
  readOnly: true,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: { ...TABLE_SCHEMA, description: 'Only this table, by name or id.' }
    },
    additionalProperties: false
  },
  async run(ctx, args) {
    const { page, base } = await loadBase(ctx, args)
    const { seq, structureLocked, tables } = await WIKI.models.bases.snapshot(base.id, [])
    const chosen = args.table ? [pick(tables, args.table, 'table')] : tables
    const counts = await WIKI.models.bases.recordCounts(chosen.map((table) => table.id))
    const canEdit = Boolean(ctx.user) && mayOnPage(ctx, 'write:pages', page) && !page.isEditLocked
    const describe = (shown: unknown[], extra: Record<string, unknown> = {}) => ({
      ...pageFields(ctx, page),
      seq,
      mayEditRecords: canEdit,
      mayEditStructure: canEdit && (!structureLocked || mayOnPage(ctx, 'manage:pages', page)),
      ...extra,
      tables: shown
    })
    const whole = describe(
      chosen.map((table) => ({ ...tableTo(table), recordCount: counts[table.id] }))
    )
    // -> Whole while it fits. Otherwise what there is to ask for, rather than an answer cut mid-table
    const cap = WIKI.models.mcp.getConfig().maxResultChars
    if (args.table || JSON.stringify(whole, null, 2).length <= cap) {
      return jsonResult(whole)
    }
    return jsonResult(
      describe(
        chosen.map((table) => ({
          id: table.id,
          name: table.name,
          recordCount: counts[table.id],
          fieldCount: table.fields.length,
          viewCount: table.views.length
        })),
        { note: 'Too large to describe whole. Ask for one table at a time with `table`.' }
      )
    )
  }
}

const queryBaseRecords: McpTool<
  PageRef & {
    table: string
    view?: string
    recordIds?: string[]
    filters?: { op?: 'and' | 'or'; conditions: FilterInput[] }
    sorts?: SortInput[]
    fields?: string[]
    summaries?: { field: string; function: string }[]
    limit: number
    offset: number
  }
> = {
  name: 'query_base_records',
  title: 'Query the records of a base',
  description:
    "The records of one table of a base, filtered, sorted and paged. Filter here rather than reading a whole table, and ask for the `fields` you need. `total` is how many records match, and `summaries` computes sums, averages and counts over all of them, so do not add up records yourself. Each record has its `id`, which changing it takes, and its `cells` by field name; an empty cell is left out, and an unticked checkbox is empty. With `view`, the view's own filters and sorts apply first. When `nextOffset` is there, there are more. A long text may come back cut, as an object with `cutText`: ask for that record and field alone to get more of it.",
  group: 'pages',
  category: 'pages',
  readOnly: true,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      view: {
        type: 'string',
        maxLength: 255,
        description: 'A view of the table, by name or id, to look through.'
      },
      recordIds: {
        type: 'array',
        minItems: 1,
        maxItems: QUERY_MAX_LIMIT,
        items: { type: 'string', format: 'uuid' },
        description: 'Only these records.'
      },
      filters: {
        ...FILTERS_SCHEMA,
        description: "Applied on top of the view's, when there is one."
      },
      sorts: sortsSchema(10, "Instead of the view's. The table's own order when there is neither."),
      fields: {
        type: 'array',
        maxItems: 200,
        items: FIELD_NAME_SCHEMA,
        description: "The fields to return. The view's visible fields, or every field, when absent."
      },
      summaries: {
        type: 'array',
        maxItems: 20,
        description: 'Computed over every matching record, not only the ones returned.',
        items: {
          type: 'object',
          required: ['field', 'function'],
          additionalProperties: false,
          properties: {
            field: FIELD_NAME_SCHEMA,
            function: {
              type: 'string',
              maxLength: 32,
              description:
                'Any field: filled, empty, percentFilled, unique. number: sum, average, median, min, max, range. date: earliest, latest, rangeDays. checkbox instead: checked, unchecked, percentChecked.'
            }
          }
        }
      },
      limit: {
        type: 'integer',
        minimum: 0,
        maximum: QUERY_MAX_LIMIT,
        default: 100,
        description: '0 for the count and the summaries alone.'
      },
      offset: { type: 'integer', minimum: 0, default: 0 }
    },
    required: ['table'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args)
    const { seq, table, records } = await loadRecords(loaded.base, loaded.table.id)
    const refs = referenceLookup(ctx, loaded, table)
    const fieldsById = new Map<string, FieldDef>(table.fields.map((field) => [field.id, field]))
    const view = args.view ? pick(table.views, args.view, 'view') : null
    const conditions = await conditionsFrom(table.fields, args.filters?.conditions ?? [], refs)
    const sorts = args.sorts ? sortsFrom(table.fields, args.sorts) : (view?.config.sorts ?? [])
    const summaries = (args.summaries ?? []).map((item) => {
      const field = pick(table.fields, item.field, 'field')
      return { field, fn: summaryFrom(field, item.function) }
    })
    const shown = args.fields
      ? [...new Set(args.fields.map((name) => pick(table.fields, name, 'field')))]
      : view
        ? viewTo(table, view).fields.map((name) => pick(table.fields, name, 'field'))
        : table.fields

    // -> Sorting by a user or a page sorts by what it is called, over every record
    const sortFields = sorts.map((sort) => fieldsById.get(sort.fieldId)!)
    const fieldCtx = {
      locale: loaded.page.locale,
      timeZone: ctx.user?.timezone || undefined,
      userId: ctx.user?.id ?? null,
      nameOf: namesFrom(await resolveReferences(ctx, sortFields, records))
    }
    const wanted = args.recordIds ? new Set(args.recordIds) : null
    let matching = wanted ? records.filter((record) => wanted.has(record.id)) : records
    if (view) {
      matching = applyView(
        matching,
        table.fields,
        { filters: view.config.filters, sorts: [], groups: [] },
        fieldCtx
      ).records
    }
    const filters = { op: args.filters?.op ?? ('and' as const), conditions }
    matching = sortRecords(
      matching.filter((record) => matchesFilters(record, filters, fieldsById, fieldCtx)),
      sorts,
      fieldsById,
      fieldCtx
    )

    const slice = matching.slice(args.offset, args.offset + args.limit)
    const references = await resolveReferences(ctx, shown, slice)
    const urlOf = (locale: string, path: string) => pageUrl(ctx, locale, path)
    const page = fitRecords(
      slice.map((record) => recordTo(shown, record, references, urlOf)),
      WIKI.models.mcp.getConfig().maxResultChars
    )
    const nextOffset = args.offset + page.count
    return blocksResult(
      {
        base: baseFields(ctx, loaded.page),
        table: { id: table.id, name: table.name },
        seq,
        total: matching.length,
        offset: args.offset,
        returned: page.count,
        ...(args.limit > 0 && nextOffset < matching.length ? { nextOffset } : {}),
        ...(summaries.length > 0
          ? {
              summaries: summaries.map(({ field, fn }) => ({
                field: field.name,
                function: fn,
                value: summarize(field, matching, fn)
              }))
            }
          : {})
      },
      page.text
    )
  }
}

// ----------------------------------------
// Changing records
// ----------------------------------------

/** Cells as sent for one of several records, an error saying which of them it is about. */
async function cellsOf(
  table: BaseTable,
  cells: Record<string, unknown>,
  refs: ReferenceLookup,
  index: number
) {
  try {
    return await cellsFrom(table.fields, cells, refs)
  } catch (err: any) {
    throw err instanceof ToolError ? new ToolError(`Record ${index + 1}: ${err.message}`) : err
  }
}

/** Refuse ids that are no live record of the table, by name rather than as one refused batch. */
function assertRecords(live: Positioned[], ids: string[]): void {
  const known = new Set(live.map((record) => record.id))
  const missing = [...new Set(ids)].filter((id) => !known.has(id))
  if (missing.length > 0) {
    throw new ToolError(
      `Nothing was changed: this table has no record with the id ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ', …' : ''}. It may have been deleted since you read it.`
    )
  }
}

const AFTER_RECORD_SCHEMA = {
  type: ['string', 'null'],
  format: 'uuid',
  description:
    "Where it goes in the table's own order, which a view without sorts shows: straight after the record with this id, or first when null."
}

const addBaseRecords: McpTool<
  PageRef & {
    table: string
    records: { cells: Record<string, unknown> }[]
    after?: string | null
  }
> = {
  name: 'add_base_records',
  title: 'Add records to a base',
  description:
    'Adds records to a table of a base, all of them or, when one is refused, none. Read the base with get_base first for its field names and choices, and check with query_base_records that what you are adding is not there already. Answers with the ids of the new records, in the order given. People with the base open see them at once.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      records: {
        type: 'array',
        minItems: 1,
        maxItems: RECORDS_PER_CALL,
        items: {
          type: 'object',
          required: ['cells'],
          additionalProperties: false,
          properties: { cells: CELLS_SCHEMA }
        }
      },
      after: {
        ...AFTER_RECORD_SCHEMA,
        description: `${AFTER_RECORD_SCHEMA.description} At the end when absent.`
      }
    },
    required: ['table', 'records'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    const refs = referenceLookup(ctx, loaded, table)
    const live = await WIKI.models.bases.recordPositions(table.id)
    if (args.after) {
      assertRecords(live, [args.after])
    }
    const positions = positionsAfter(live, args.after, args.records.length)
    const ops: BaseOp[] = []
    for (const [index, record] of args.records.entries()) {
      ops.push({
        op: 'record.insert',
        tableId: table.id,
        recordId: crypto.randomUUID(),
        position: positions[index],
        cells: await cellsOf(table, record.cells, refs, index)
      })
    }
    const change = await commit(ctx, loaded, ops)
    return jsonResult({
      base: baseFields(ctx, loaded.page),
      table: { id: table.id, name: table.name },
      seq: change.seq,
      added: ops.map((op) => op.recordId)
    })
  }
}

const updateBaseRecords: McpTool<
  PageRef & {
    table: string
    records: { id: string; cells?: Record<string, unknown>; after?: string | null }[]
  }
> = {
  name: 'update_base_records',
  title: 'Update records of a base',
  description:
    'Changes cells of records of a base, all of them or, when one is refused, none. Name each record by the `id` query_base_records gave, and send only the cells that change: the others stay as they are. A list (labels, several choices, users or pages) is replaced whole, so send what it is to hold. What was there before is kept in the history of the base.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  destructive: true,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      records: {
        type: 'array',
        minItems: 1,
        maxItems: RECORDS_PER_CALL,
        items: {
          type: 'object',
          required: ['id'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            cells: CELLS_SCHEMA,
            after: {
              ...AFTER_RECORD_SCHEMA,
              description: `Moves the record. ${AFTER_RECORD_SCHEMA.description} Leave out to keep its place.`
            }
          }
        }
      }
    },
    required: ['table', 'records'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    const refs = referenceLookup(ctx, loaded, table)
    let live: Positioned[] = await WIKI.models.bases.recordPositions(table.id)
    assertRecords(
      live,
      args.records.flatMap((record) => [record.id, ...(record.after ? [record.after] : [])])
    )
    const ops: BaseOp[] = []
    for (const [index, record] of args.records.entries()) {
      const target = { tableId: table.id, recordId: record.id }
      if (record.cells && Object.keys(record.cells).length > 0) {
        const cells = await cellsOf(table, record.cells, refs, index)
        ops.push({ op: 'record.update', ...target, cells })
      }
      if (record.after !== undefined) {
        if (record.after === record.id) {
          throw new ToolError(`Record ${index + 1}: a record cannot be placed after itself.`)
        }
        // -> Each move is worked out from where the ones before it left things
        const others = live.filter((item) => item.id !== record.id)
        const position = positionsAfter(others, record.after)[0]!
        live = [...others, { id: record.id, position }].sort(comparePositioned)
        ops.push({ op: 'record.move', ...target, position })
      }
    }
    if (ops.length < 1) {
      throw new ToolError('Nothing to change: send `cells` or `after` for each record.')
    }
    const change = await commit(ctx, loaded, ops)
    return jsonResult({
      base: baseFields(ctx, loaded.page),
      table: { id: table.id, name: table.name },
      seq: change.seq,
      // -> Without the records that already were as asked, which are no change
      changed: [...new Set((change.ops ?? []).map((op) => op.recordId))]
    })
  }
}

const deleteBaseRecords: McpTool<PageRef & { table: string; recordIds: string[] }> = {
  name: 'delete_base_records',
  title: 'Delete records of a base',
  description:
    'Deletes records of a table of a base. They go to the trash of the base, from which a person can restore them. Delete records only when the person you are working for asked for it.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  destructive: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      recordIds: {
        type: 'array',
        minItems: 1,
        maxItems: RECORDS_PER_CALL,
        items: { type: 'string', format: 'uuid' }
      }
    },
    required: ['table', 'recordIds'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    assertRecords(await WIKI.models.bases.recordPositions(table.id), args.recordIds)
    const change = await commit(ctx, loaded, [
      { op: 'record.delete', tableId: table.id, recordIds: args.recordIds }
    ])
    return jsonResult({
      base: baseFields(ctx, loaded.page),
      table: { id: table.id, name: table.name },
      seq: change.seq,
      deleted: change.ops?.[0]?.recordIds ?? [],
      note: 'The records are in the trash of the base, from which a person can restore them.'
    })
  }
}

// ----------------------------------------
// Changing the structure
// ----------------------------------------

const createBase: McpTool<NewPageArgs> = {
  name: 'create_base',
  title: 'Create a base',
  description:
    'Creates a new page that is a base: tables of records people and assistants edit together, for a list of things with properties (a tracker, an inventory, a register) that would otherwise be a table in a page. Look for an existing one first (list_bases). It starts with one table, "Table 1", holding one text field, "Name", and a grid view: shape it with update_base_table, update_base_field and add_base_fields, add other tables with create_base_table, then fill it with add_base_records.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  isAvailable: (ctx) => WIKI.sites[ctx.siteId]?.config?.editors?.base?.isActive === true,
  inputSchema: {
    type: 'object',
    properties: { ...NEW_PAGE_PROPERTIES, reason: REASON_SCHEMA },
    required: ['path', 'title', 'reason'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const { page, versionId } = await createPageAs(ctx, args, {
      editor: BASE_EDITOR,
      content: '{}',
      updateWith:
        'If it is a base, read it with get_base and add to it rather than creating another.'
    })
    const base = await WIKI.models.bases.getForPage(page.id)
    const { seq, tables } = await WIKI.models.bases.snapshot(base!.id, [])
    return jsonResult({
      ...pageFields(ctx, page),
      versionId,
      publishState: page.publishState,
      seq,
      tables: tables.map(tableTo)
    })
  }
}

interface FieldInput {
  name: string
  type: FieldType
  description?: string
  options?: OptionsInput
}

/** A new field as an operation takes it, with an id of its own. */
function newField({ name, type, description, options }: FieldInput) {
  return {
    id: crypto.randomUUID(),
    name,
    type,
    description: description ?? '',
    options: optionsFrom(options ?? {})
  }
}

const createBaseTable: McpTool<
  PageRef & { name: string; color?: string; fields: FieldInput[]; after?: string | null }
> = {
  name: 'create_base_table',
  title: 'Add a table to a base',
  description:
    'Adds a table to a base, with its fields and a grid view. The first field is the primary one, which names each record wherever it is listed: a text, number or date. Fields can be added later with add_base_fields, and other views with create_base_view.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      name: { type: 'string', minLength: 1, maxLength: 255 },
      color: { type: 'string', enum: [...CHOICE_COLORS] },
      fields: { type: 'array', minItems: 1, maxItems: 200, items: FIELD_SCHEMA },
      after: afterSchema('table')
    },
    required: ['name', 'fields'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadBase(ctx, args, { write: true })
    const { tables } = await WIKI.models.bases.snapshot(loaded.base.id, [])
    const tableId = crypto.randomUUID()
    const positions = positionsBetween(null, null, args.fields.length)
    const [primary, ...others] = args.fields.map((field, index) => ({
      field: newField(field),
      position: positions[index]!
    }))
    return commitStructure(ctx, loaded, tableId, [
      {
        op: 'table.insert',
        tableId,
        name: args.name,
        color: args.color ?? CHOICE_COLORS[(6 + tables.length) % CHOICE_COLORS.length],
        position: placeAfter(tables, args.after, 'table')[0],
        primaryField: { ...primary!.field, position: primary!.position },
        view: {
          id: crypto.randomUUID(),
          name: 'Grid',
          type: 'grid',
          config: normalizeViewConfig({}, []),
          position: positionBetween(null, null)
        }
      },
      ...others.map(({ field, position }) => ({ op: 'field.insert', tableId, field, position }))
    ])
  }
}

const updateBaseTable: McpTool<
  PageRef & {
    table: string
    name?: string
    color?: string
    primaryField?: string
    after?: string | null
  }
> = {
  name: 'update_base_table',
  title: 'Change a table of a base',
  description:
    'Renames, recolors or moves a table of a base, or makes another of its fields the primary one. Its fields are changed with add_base_fields and update_base_field.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      name: { type: 'string', minLength: 1, maxLength: 255, description: 'The new name.' },
      color: { type: 'string', enum: [...CHOICE_COLORS] },
      primaryField: {
        ...FIELD_NAME_SCHEMA,
        description: 'The field that names each record: a text, number or date.'
      },
      after: afterSchema('table')
    },
    required: ['table'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table, tables } = loaded
    const ops: BaseOp[] = []
    if (args.name !== undefined || args.color !== undefined || args.primaryField !== undefined) {
      ops.push({
        op: 'table.update',
        tableId: table.id,
        name: args.name,
        color: args.color,
        ...(args.primaryField === undefined
          ? {}
          : { primaryFieldId: pick(table.fields, args.primaryField, 'field').id })
      })
    }
    if (args.after !== undefined) {
      const others = tables.filter((item) => item.id !== table.id)
      const [position] = placeAfter(others, args.after, 'table')
      ops.push({ op: 'table.move', tableId: table.id, position })
    }
    return commitStructure(ctx, loaded, table.id, ops)
  }
}

const addBaseFields: McpTool<
  PageRef & { table: string; fields: FieldInput[]; after?: string | null }
> = {
  name: 'add_base_fields',
  title: 'Add fields to a table of a base',
  description:
    'Adds fields to a table of a base, empty in every record: fill them with update_base_records. A view shows a new field after those it already lists; place it in one with update_base_view.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      fields: { type: 'array', minItems: 1, maxItems: 200, items: FIELD_SCHEMA },
      after: afterSchema('field')
    },
    required: ['table', 'fields'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    const positions = placeAfter(table.fields, args.after, 'field', args.fields.length)
    return commitStructure(
      ctx,
      loaded,
      table.id,
      args.fields.map((field, index) => ({
        op: 'field.insert',
        tableId: table.id,
        field: newField(field),
        position: positions[index]
      }))
    )
  }
}

/**
 * The operation giving a field another type or other options — a conversion when the values have to be
 * rewritten for it — and how many records would lose something by it.
 */
async function retypeField(
  ctx: McpContext,
  { base }: LoadedBase,
  tableId: string,
  field: FieldDef,
  type: FieldType,
  input: OptionsInput
): Promise<{ op: BaseOp; lost: number }> {
  const isSelect = (value: FieldType) => value === 'singleSelect' || value === 'multipleSelect'
  if (type !== field.type && !mayConvert(field.type, type)) {
    throw new ToolError(
      `${field.name} cannot be converted: a field that is filled in automatically stays one, and no other becomes one. Add a new field instead.`
    )
  }
  // -> What a field of the old type was set to means nothing to another type, but for two selects,
  //    whose choices are the same thing
  const keeps = type === field.type || (isSelect(type) && isSelect(field.type))
  let options: FieldOptions = checked(() =>
    normalizeOptions(type, optionsFrom(input, keeps ? field.options : {}))
  )
  const target = { op: '', tableId, fieldId: field.id }
  if (!changesValueShape(field, { type, options })) {
    const removed = new Set(removedChoiceIds(field.options, options))
    let lost = 0
    if (removed.size > 0) {
      const { records } = await loadRecords(base, tableId)
      lost = records.filter((record) =>
        [record.cells[field.id]].flat().some((id) => removed.has(id as string))
      ).length
    }
    return { op: { ...target, op: 'field.update', options }, lost }
  }
  const { records } = await loadRecords(base, tableId)
  const values = records.map((record) => record.cells[field.id])
  // -> As the commit reads them: a page this caller may not read has no title to become text
  const names = { nameOf: namesFrom(await resolveReferences(ctx, [field], records)) }
  options = checked(() => conversionOptions(field, { type, options }, values, names))
  return {
    op: { ...target, op: 'field.convert', type, options },
    lost: lostInConversion(field, { ...field, type, options }, values, names)
  }
}

const updateBaseField: McpTool<
  PageRef & {
    table: string
    field: string
    name?: string
    type?: FieldType
    description?: string
    options?: OptionsInput
    after?: string | null
    allowDataLoss: boolean
  }
> = {
  name: 'update_base_field',
  title: 'Change a field of a base',
  description:
    'Renames a field of a table of a base, describes it, moves it, changes its options (the choices of a select, the format of a number) or converts it to another type. Only what you send changes. A conversion rewrites the value of every record, and keeps what it can: converting text to a select makes a choice of every distinct value. When a change would lose values, it is refused, saying how many records are affected, unless `allowDataLoss` is true.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  destructive: true,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      field: { ...FIELD_NAME_SCHEMA, description: 'The field, by its current name or its id.' },
      ...FIELD_PROPERTIES,
      name: { ...FIELD_NAME_SCHEMA, description: 'The new name, unique within the table.' },
      after: {
        ...afterSchema('field'),
        description: `${afterSchema('field').description} A view that sets its own field order keeps it: see update_base_view.`
      },
      allowDataLoss: {
        type: 'boolean',
        default: false,
        description:
          'Make the change even though values are lost. Only once the person you are working for has agreed to it.'
      }
    },
    required: ['table', 'field'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    const field = pick(table.fields, args.field, 'field')
    const ops: BaseOp[] = []
    if ((args.type !== undefined && args.type !== field.type) || args.options) {
      const { op, lost } = await retypeField(
        ctx,
        loaded,
        table.id,
        field,
        args.type ?? field.type,
        args.options ?? {}
      )
      if (lost > 0 && !args.allowDataLoss) {
        throw new ToolError(
          `Nothing was changed: ${lost} record${lost === 1 ? '' : 's'} would lose all or part of the value of ${field.name}. Tell the person you are working for, and send this again with \`allowDataLoss\` once they agree.`
        )
      }
      ops.push(op)
    }
    if (args.name !== undefined || args.description !== undefined) {
      ops.push({
        op: 'field.update',
        tableId: table.id,
        fieldId: field.id,
        name: args.name,
        description: args.description
      })
    }
    if (args.after !== undefined) {
      const others = table.fields.filter((item) => item.id !== field.id)
      const [position] = placeAfter(others, args.after, 'field')
      ops.push({ op: 'field.move', tableId: table.id, fieldId: field.id, position })
    }
    return commitStructure(ctx, loaded, table.id, ops)
  }
}

const createBaseView: McpTool<
  PageRef & { table: string; name: string; type: ViewType; after?: string | null } & ViewInput
> = {
  name: 'create_base_view',
  title: 'Add a view to a table of a base',
  description:
    'Adds a view to a table of a base: a way of looking at its records that everybody sees, with its own filters, sorts, groups and visible fields. A `grid` is a table; a `board` has a lane for each value of a field; a `gantt` is a timeline drawn from dates.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      name: { type: 'string', minLength: 1, maxLength: 255 },
      type: { type: 'string', enum: [...VIEW_TYPES], default: 'grid' },
      ...VIEW_PROPERTIES,
      after: afterSchema('view')
    },
    required: ['table', 'name'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    if (args.type === 'board' && !args.board?.field) {
      throw new ToolError('A board needs `board.field`, the field whose values are its lanes.')
    }
    if (args.type === 'gantt' && !args.gantt?.start) {
      throw new ToolError('A gantt needs `gantt.start`, the date field its bars start from.')
    }
    const config = await viewConfigFrom(
      table,
      normalizeViewConfig({}, table.fields),
      args,
      referenceLookup(ctx, loaded, table)
    )
    return commitStructure(ctx, loaded, table.id, [
      {
        op: 'view.insert',
        tableId: table.id,
        view: { id: crypto.randomUUID(), name: args.name, type: args.type, config },
        position: placeAfter(table.views, args.after, 'view')[0]
      }
    ])
  }
}

const updateBaseView: McpTool<
  PageRef & { table: string; view: string; name?: string; after?: string | null } & ViewInput
> = {
  name: 'update_base_view',
  title: 'Change a view of a base',
  description:
    'Renames or moves a view of a table of a base, or changes what it shows, for everybody. Each part you send (`filters`, `sorts`, `groups`, `fields`, `summaries`) replaces that part of the view whole, so read the view with get_base first; a part you leave out stays as it is, and an empty list clears one. The type of a view cannot be changed: add another view instead.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  idempotent: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      table: TABLE_SCHEMA,
      view: {
        type: 'string',
        minLength: 1,
        maxLength: 255,
        description: 'The view, by its current name or its id.'
      },
      name: { type: 'string', minLength: 1, maxLength: 255, description: 'The new name.' },
      ...VIEW_PROPERTIES,
      after: afterSchema('view')
    },
    required: ['table', 'view'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    const view = pick(table.views, args.view, 'view')
    const target = { tableId: table.id, viewId: view.id }
    const ops: BaseOp[] = []
    const configures = Object.keys(VIEW_PROPERTIES).some(
      (key) => args[key as keyof ViewInput] !== undefined
    )
    if (args.name !== undefined || configures) {
      const config = configures
        ? await viewConfigFrom(table, view.config, args, referenceLookup(ctx, loaded, table))
        : undefined
      ops.push({ op: 'view.update', ...target, name: args.name, config })
    }
    if (args.after !== undefined) {
      const others = table.views.filter((item) => item.id !== view.id)
      const [position] = placeAfter(others, args.after, 'view')
      ops.push({ op: 'view.move', ...target, position })
    }
    return commitStructure(ctx, loaded, table.id, ops)
  }
}

const deleteBaseItem: McpTool<
  PageRef & { table: string; kind: 'table' | 'field' | 'view'; name?: string }
> = {
  name: 'delete_base_item',
  title: 'Delete a table, field or view of a base',
  description:
    'Deletes a whole table of a base with every record in it, or one field with its value in every record, or one view. A base keeps at least one table and a table at least one view, and the primary field cannot be deleted. Delete only what the person you are working for asked you to.',
  group: 'edit',
  category: 'pages',
  readOnly: false,
  destructive: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      kind: { type: 'string', enum: ['table', 'field', 'view'], description: 'What to delete.' },
      table: {
        ...TABLE_SCHEMA,
        description: 'The table to delete, or the one the field or view is in, by name or id.'
      },
      name: {
        type: 'string',
        minLength: 1,
        maxLength: 255,
        description: 'The field or view to delete, by name or id. Not for a table.'
      }
    },
    required: ['kind', 'table'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const loaded = await loadTable(ctx, args, { write: true })
    const { table } = loaded
    // -> Said twice over, since getting it wrong takes a table where a field was meant
    if ((args.kind === 'table') === (args.name !== undefined)) {
      throw new ToolError(
        args.kind === 'table'
          ? 'To delete a table, name it with `table` alone. To delete something in it, `kind` is `field` or `view`.'
          : `Say which ${args.kind} to delete with \`name\`.`
      )
    }
    let op: BaseOp = { op: 'table.delete', tableId: table.id }
    let deleted: { id: string; name: string } = table
    if (args.kind === 'field') {
      deleted = pick(table.fields, args.name!, 'field')
      op = { op: 'field.delete', tableId: table.id, fieldId: deleted.id }
    } else if (args.kind === 'view') {
      deleted = pick(table.views, args.name!, 'view')
      op = { op: 'view.delete', tableId: table.id, viewId: deleted.id }
    }
    const change = await commit(ctx, loaded, [op])
    return jsonResult({
      base: baseFields(ctx, loaded.page),
      seq: change.seq,
      deleted: { kind: args.kind, id: deleted.id, name: deleted.name },
      ...(args.kind === 'view'
        ? {}
        : {
            note: `The ${args.kind} is in the trash of the base, from which a person can restore it.`
          })
    })
  }
}

/** The tools that only read a base, among those that read a page. */
export const baseReadTools: McpTool[] = [listBases, getBase, queryBaseRecords]

/** The tools that change one, among those that write a page. */
export const baseEditTools: McpTool[] = [
  createBase,
  addBaseRecords,
  updateBaseRecords,
  deleteBaseRecords,
  createBaseTable,
  updateBaseTable,
  addBaseFields,
  updateBaseField,
  createBaseView,
  updateBaseView,
  deleteBaseItem
]
