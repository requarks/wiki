import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import { pickBy } from 'es-toolkit/object'

import { renderBaseTable } from '../helpers/baseRender.ts'
import { CustomError } from '../helpers/common.ts'
import { liveCondition, maySeeUnpublished } from '../helpers/publishing.ts'
import {
  changesValueShape,
  comparePositioned,
  formatValue,
  conversionOptions,
  convertValue,
  FieldError,
  isComputedType,
  isFieldType,
  isUuid,
  isValidPosition,
  isViewType,
  normalizeFieldDescription,
  normalizeFieldName,
  normalizeOptions,
  normalizeValue,
  normalizeViewConfig,
  PRIMARY_FIELD_TYPES,
  positionBetween,
  removedChoiceIds,
  sameValue,
  CHOICE_COLORS,
  type CellValue,
  type Cells,
  type FieldContext,
  type FieldDef,
  type FieldType,
  type ViewConfig,
  type ViewType
} from '../helpers/records/index.ts'
import {
  baseChanges as baseChangesTable,
  baseFields as baseFieldsTable,
  baseRecords as baseRecordsTable,
  bases as basesTable,
  baseTables as baseTablesTable,
  baseViews as baseViewsTable,
  pageHistory as pageHistoryTable,
  pages as pagesTable,
  users as usersTable
} from '../db/schema.ts'

import type { AccessActor } from './groups.ts'
import type { RulePageRef } from '../helpers/pageRules.ts'

/** The database, or a transaction on it. */
type Executor = typeof WIKI.db | Parameters<Parameters<typeof WIKI.db.transaction>[0]>[0]

/*
  A base: a page written with the `base` editor, holding tables of records that the people who may
  edit the page change together, live, with no save. `dev/specs/bases.md` is the design.

  **The database is the storage, and every change goes through {@link Bases.commit}.** A client sends
  a batch of operations stating what it wants (`record.update` these cells, `field.insert` this field);
  commit takes the base's row lock, checks every operation against the base as it stands, applies the
  lot or none of it, writes it to the change log with what each operation replaced, and moves the base's
  `seq` on by one. The lock is what numbers the changes without gaps across instances, and what makes
  the log the history: nothing reaches a base's tables any other way. Then the change is broadcast to
  everyone with the base open (`collab.baseChanged`), here and on every other instance.

  A value has one stored shape per field type (`helpers/records/fieldTypes.ts`), and the browser and
  the API cannot store any other: every cell is normalized here on the way in.
*/

/** Limits on what one base holds. A table is loaded whole into the browser, hence the first. */
export const BASE_LIMITS = {
  recordsPerTable: 20000,
  // -> As many again, so that deleting every record of a table can still be undone
  deletedRecordsPerTable: 20000,
  fieldsPerTable: 200,
  deletedFieldsPerTable: 200,
  tablesPerBase: 50,
  deletedTablesPerBase: 50,
  viewsPerTable: 50,
  deletedViewsPerTable: 50,
  opsPerBatch: 10000
}

/**
 * A change with more operations than this is not sent to clients as it is: they are told which tables
 * to reload instead, as for a conversion. Keeps one large paste from being a multi-megabyte NOTIFY.
 */
const BULK_THRESHOLD = 1000

/** How many changes `changesSince` hands back before telling the client to reload instead. */
const MAX_CHANGES_SINCE = 500

/** Rows per statement when many records are written at once. */
const WRITE_CHUNK = 500

const TABLE_NAME_MAX = 255

/** How long a base waits after its last change before it is exported, its render and search text rebuilt. */
const EXPORT_QUIET_MS = 2 * 60 * 1000

/** The longest a base's export waits while changes keep coming without pause. */
const EXPORT_MAX_WAIT_MS = 30 * 60 * 1000

/** The most text a base gives the search index. */
const SEARCH_TEXT_LIMIT = 200000
const VIEW_NAME_MAX = 255

export const BASE_TABLE_COLORS = CHOICE_COLORS

// ----------------------------------------
// Shapes
// ----------------------------------------

export interface BaseRow {
  id: string
  siteId: string
  pageId: string
  seq: number
  exportedSeq: number
  structureLocked: boolean
  deletedAt: Date | null
}

export interface BaseField extends FieldDef {
  position: string
}

export interface BaseView {
  id: string
  name: string
  type: ViewType
  position: string
  config: ViewConfig
}

export interface BaseTable {
  id: string
  name: string
  color: string
  position: string
  primaryFieldId: string
  fields: BaseField[]
  views: BaseView[]
}

export interface BaseRecord {
  id: string
  position: string
  cells: Cells
  createdAt: string
  createdBy: string | null
  updatedAt: string
  updatedBy: string | null
}

/** One operation as a client states it. Checked field by field in `commit`; nothing is trusted. */
export type BaseOp = Record<string, any> & { op: string }

/** A committed change, as it is broadcast, answered and listed. */
export interface BaseChange {
  seq: number
  userId: string | null
  via: string | null
  at: string
  /** The operations as applied, with what each replaced. Absent for a bulk change. */
  ops?: BaseOp[]
  /** Too big to send: reload these tables (and the structure) instead. */
  bulk?: boolean
  tableIds?: string[]
  /**
   * Which client sent it and its own number for the batch, as the client said: echoed on the answer
   * and the broadcast so that a browser can tell its own change when it arrives on the socket before
   * the answer does.
   */
  client?: { id: string; seq: number }
}

/** What the user and page ids in a base's cells are drawn as, for one reader. */
export interface ResolvedReferences {
  users: Record<string, { name: string; hasAvatar: boolean; isActive: boolean }>
  pages: Record<
    string,
    | { status: 'ok'; title: string; path: string; locale: string; icon: string | null }
    | { status: 'restricted' | 'missing' }
  >
}

/** Who is committing, and what they may do. Decided by the caller — the route or the tool. */
export interface CommitActor {
  id: string
  /**
   * The groups and permissions the committer reads with. What a batch derives from pages — the
   * titles a conversion writes as text — is limited to what this actor may read
   */
  access: AccessActor
  mayEditStructure: boolean
  via?: string | null
}

/** What a field definition is when it arrives in an operation, before it is checked. */
interface FieldInput {
  id?: unknown
  name?: unknown
  type?: unknown
  description?: unknown
  options?: unknown
}

// ----------------------------------------
// Commit state: the part of a base one batch reads and writes, held in memory until it is written
// ----------------------------------------

interface TableState {
  row: {
    id: string
    name: string
    color: string
    position: string
    primaryFieldId: string
    deletedAt: Date | null
  }
  isNew: boolean
  dirty: boolean
  /** Every field, deleted ones included. Loaded on first use. */
  fields: Map<string, FieldState> | null
  views: Map<string, ViewState> | null
  /** Live records, counted on first insert, for the per-table limit. */
  liveRecords: number | null
}

interface FieldState {
  def: BaseField
  deletedAt: Date | null
  isNew: boolean
  dirty: boolean
}

interface ViewState {
  view: BaseView
  deletedAt: Date | null
  isNew: boolean
  dirty: boolean
}

interface RecordState {
  id: string
  tableId: string
  position: string
  cells: Cells
  deleted: boolean
  isNew: boolean
  /** The position or the deletion changed. */
  moved: boolean
  /** The cells changed: stamps `updatedAt` / `updatedBy`. */
  touched: boolean
}

function commitError(code: string, message: string, status = 400): CustomError {
  return new CustomError(code, message, status)
}

/** A field as the API and the browser are handed it. */
function fieldOf(row: typeof baseFieldsTable.$inferSelect): BaseField {
  return {
    id: row.id,
    name: row.name,
    type: row.type as FieldType,
    description: row.description,
    options: (row.options ?? {}) as FieldDef['options'],
    position: row.position
  }
}

function recordOf(row: typeof baseRecordsTable.$inferSelect): BaseRecord {
  return {
    id: row.id,
    position: row.position,
    cells: (row.cells ?? {}) as Cells,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy
  }
}

class CommitState {
  tx: Executor
  base: BaseRow
  actor: CommitActor
  tables = new Map<string, TableState>()
  records = new Map<string, RecordState>()
  /** Tables whose records were all loaded (a conversion), so nothing of them is fetched again. */
  fullyLoaded = new Set<string>()
  bulk = false
  bulkTables = new Set<string>()
  /** References written by this batch, checked to exist before it is committed. */
  userRefs = new Set<string>()
  pageRefs = new Set<string>()
  /**
   * Operations sent out otherwise than they are logged: without the values they replaced in deleted
   * records. Those take `read:history`, which neither the sender nor anybody with the base open need
   * have — and an undo putting them back would be refused, since a deleted record cannot be updated.
   */
  sent = new Map<BaseOp, BaseOp>()

  constructor(tx: Executor, base: BaseRow, actor: CommitActor) {
    this.tx = tx
    this.base = base
    this.actor = actor
  }

  async loadTables(): Promise<void> {
    const rows = await this.tx
      .select()
      .from(baseTablesTable)
      .where(eq(baseTablesTable.baseId, this.base.id))
    for (const row of rows) {
      this.tables.set(row.id, {
        row: {
          id: row.id,
          name: row.name,
          color: row.color,
          position: row.position,
          primaryFieldId: row.primaryFieldId,
          deletedAt: row.deletedAt
        },
        isNew: false,
        dirty: false,
        fields: null,
        views: null,
        liveRecords: null
      })
    }
  }

  table(tableId: unknown, { allowDeleted = false } = {}): TableState {
    const table = typeof tableId === 'string' ? this.tables.get(tableId) : undefined
    if (!table || (table.row.deletedAt && !allowDeleted)) {
      throw commitError('baseTableNotFound', 'That table does not exist in this base.', 404)
    }
    return table
  }

  async fields(table: TableState): Promise<Map<string, FieldState>> {
    if (!table.fields) {
      table.fields = new Map()
      if (!table.isNew) {
        const rows = await this.tx
          .select()
          .from(baseFieldsTable)
          .where(eq(baseFieldsTable.tableId, table.row.id))
        for (const row of rows) {
          table.fields.set(row.id, {
            def: fieldOf(row),
            deletedAt: row.deletedAt,
            isNew: false,
            dirty: false
          })
        }
      }
    }
    return table.fields
  }

  async liveField(table: TableState, fieldId: unknown): Promise<FieldState> {
    const field = typeof fieldId === 'string' ? (await this.fields(table)).get(fieldId) : undefined
    if (!field || field.deletedAt) {
      throw commitError('baseFieldNotFound', 'That field does not exist in this table.', 404)
    }
    return field
  }

  async views(table: TableState): Promise<Map<string, ViewState>> {
    if (!table.views) {
      table.views = new Map()
      if (!table.isNew) {
        const rows = await this.tx
          .select()
          .from(baseViewsTable)
          .where(eq(baseViewsTable.tableId, table.row.id))
        const fields = [...(await this.fields(table)).values()].map((field) => field.def)
        for (const row of rows) {
          table.views.set(row.id, {
            view: {
              id: row.id,
              name: row.name,
              type: row.type as ViewType,
              position: row.position,
              config: normalizeViewConfig(row.config, fields)
            },
            deletedAt: row.deletedAt,
            isNew: false,
            dirty: false
          })
        }
      }
    }
    return table.views
  }

  /** Load the records a batch is about to touch, in as few queries as there are thousands of them. */
  async preloadRecords(ids: string[]): Promise<void> {
    const missing = [...new Set(ids)].filter((id) => isUuid(id) && !this.records.has(id))
    for (let i = 0; i < missing.length; i += 1000) {
      const rows = await this.tx
        .select({
          id: baseRecordsTable.id,
          tableId: baseRecordsTable.tableId,
          position: baseRecordsTable.position,
          cells: baseRecordsTable.cells,
          deletedAt: baseRecordsTable.deletedAt
        })
        .from(baseRecordsTable)
        .where(inArray(baseRecordsTable.id, missing.slice(i, i + 1000)))
      for (const row of rows) {
        this.records.set(row.id, {
          id: row.id,
          tableId: row.tableId,
          position: row.position,
          cells: (row.cells ?? {}) as Cells,
          deleted: Boolean(row.deletedAt),
          isNew: false,
          moved: false,
          touched: false
        })
      }
    }
  }

  /** Every record of a table, deleted ones included: what a conversion rewrites. */
  async loadAllRecords(table: TableState): Promise<RecordState[]> {
    if (!this.fullyLoaded.has(table.row.id) && !table.isNew) {
      const rows = await this.tx
        .select({
          id: baseRecordsTable.id,
          position: baseRecordsTable.position,
          cells: baseRecordsTable.cells,
          deletedAt: baseRecordsTable.deletedAt
        })
        .from(baseRecordsTable)
        .where(eq(baseRecordsTable.tableId, table.row.id))
      for (const row of rows) {
        if (!this.records.has(row.id)) {
          this.records.set(row.id, {
            id: row.id,
            tableId: table.row.id,
            position: row.position,
            cells: (row.cells ?? {}) as Cells,
            deleted: Boolean(row.deletedAt),
            isNew: false,
            moved: false,
            touched: false
          })
        }
      }
    }
    this.fullyLoaded.add(table.row.id)
    return [...this.records.values()].filter((record) => record.tableId === table.row.id)
  }

  /** Of values keyed by record id, those of records that are not deleted. */
  ofLiveRecords<T>(values: Record<string, T>): Record<string, T> {
    return pickBy(values, (_value, id) => !this.records.get(id)?.deleted) as Record<string, T>
  }

  record(table: TableState, recordId: unknown): RecordState {
    const record = typeof recordId === 'string' ? this.records.get(recordId) : undefined
    if (!record || record.tableId !== table.row.id) {
      throw commitError('baseRecordNotFound', 'That record does not exist in this table.', 404)
    }
    return record
  }

  async liveRecordCount(table: TableState): Promise<number> {
    if (table.liveRecords === null) {
      if (table.isNew) {
        table.liveRecords = 0
      } else {
        const rows = await this.tx
          .select({ count: sql<number>`count(*)`.mapWith(Number) })
          .from(baseRecordsTable)
          .where(
            and(eq(baseRecordsTable.tableId, table.row.id), isNull(baseRecordsTable.deletedAt))
          )
        table.liveRecords = rows[0]?.count ?? 0
      }
    }
    return table.liveRecords
  }

  requireStructure(): void {
    if (!this.actor.mayEditStructure) {
      throw commitError(
        'baseStructureLocked',
        'The tables, fields and views of this base are locked.',
        403
      )
    }
  }

  liveTables(): TableState[] {
    return [...this.tables.values()].filter((table) => !table.row.deletedAt)
  }

  /** A cell value, checked against its field and remembered if it names a user or a page. */
  normalizeCell(field: BaseField, value: unknown): CellValue | undefined {
    let normalized: CellValue | undefined
    try {
      normalized = normalizeValue(field, value)
    } catch (err: any) {
      if (err instanceof FieldError) {
        throw commitError(err.code, err.message)
      }
      throw err
    }
    if (normalized !== undefined && (field.type === 'user' || field.type === 'page')) {
      const refs = field.type === 'user' ? this.userRefs : this.pageRefs
      for (const id of Array.isArray(normalized) ? normalized : [normalized as string]) {
        refs.add(id)
      }
    }
    return normalized
  }

  /** Cells for a new record or an update, keyed by live, writable fields of the table. */
  async checkCells(
    table: TableState,
    cells: unknown
  ): Promise<Map<string, { field: BaseField; value: CellValue | undefined }>> {
    if (!cells || typeof cells !== 'object' || Array.isArray(cells)) {
      throw commitError('baseInvalidCells', 'Cells must be an object keyed by field id.')
    }
    const result = new Map<string, { field: BaseField; value: CellValue | undefined }>()
    for (const [fieldId, value] of Object.entries(cells)) {
      const field = (await this.liveField(table, fieldId)).def
      if (isComputedType(field.type)) {
        throw commitError('cellComputed', `${field.name} is filled in automatically.`)
      }
      result.set(fieldId, { field, value: this.normalizeCell(field, value) })
    }
    return result
  }

  /** Field options, checked. */
  options(type: FieldType, options: unknown): FieldDef['options'] {
    try {
      return normalizeOptions(type, options)
    } catch (err: any) {
      if (err instanceof FieldError) {
        throw commitError(err.code, err.message)
      }
      throw err
    }
  }

  async assertUniqueName(table: TableState, name: string, exceptId?: string): Promise<void> {
    const lowered = name.toLowerCase()
    for (const field of (await this.fields(table)).values()) {
      if (
        !field.deletedAt &&
        field.def.id !== exceptId &&
        field.def.name.toLowerCase() === lowered
      ) {
        throw commitError(
          'baseFieldNameTaken',
          `This table already has a field called "${name}".`,
          409
        )
      }
    }
  }

  /** A complete field definition from an operation, checked against the table. */
  async newField(table: TableState, input: FieldInput, position: unknown): Promise<FieldState> {
    if (!isUuid(input?.id)) {
      throw commitError('baseInvalidId', 'A new field needs an id.')
    }
    if (this.idTaken(input.id)) {
      throw commitError('baseIdTaken', 'That id is already used.', 409)
    }
    if (!isFieldType(input.type)) {
      throw commitError('baseInvalidFieldType', 'That is not a field type.')
    }
    if (!isValidPosition(position)) {
      throw commitError('baseInvalidPosition', 'That is not a valid position.')
    }
    let name: string
    let description: string
    try {
      name = normalizeFieldName(input.name)
      description = normalizeFieldDescription(input.description)
    } catch (err: any) {
      throw commitError(err.code ?? 'baseInvalidField', err.message)
    }
    await this.assertUniqueName(table, name)
    const fields = await this.fields(table)
    if (
      [...fields.values()].filter((field) => !field.deletedAt).length >= BASE_LIMITS.fieldsPerTable
    ) {
      throw commitError(
        'baseTooManyFields',
        `A table can have at most ${BASE_LIMITS.fieldsPerTable} fields.`
      )
    }
    const state: FieldState = {
      def: {
        id: input.id.toLowerCase(),
        name,
        type: input.type,
        description,
        options: this.options(input.type, input.options),
        position
      },
      deletedAt: null,
      isNew: true,
      dirty: true
    }
    fields.set(state.def.id, state)
    return state
  }

  async newView(table: TableState, input: any, position: unknown): Promise<ViewState> {
    if (!isUuid(input?.id)) {
      throw commitError('baseInvalidId', 'A new view needs an id.')
    }
    if (this.idTaken(input.id)) {
      throw commitError('baseIdTaken', 'That id is already used.', 409)
    }
    if (!isViewType(input.type)) {
      throw commitError('baseInvalidViewType', 'That is not a view type.')
    }
    if (!isValidPosition(position)) {
      throw commitError('baseInvalidPosition', 'That is not a valid position.')
    }
    const views = await this.views(table)
    if ([...views.values()].filter((view) => !view.deletedAt).length >= BASE_LIMITS.viewsPerTable) {
      throw commitError(
        'baseTooManyViews',
        `A table can have at most ${BASE_LIMITS.viewsPerTable} views.`
      )
    }
    const state: ViewState = {
      view: {
        id: input.id.toLowerCase(),
        name: viewName(input.name),
        type: input.type,
        position,
        config: await this.viewConfig(table, input.config)
      },
      deletedAt: null,
      isNew: true,
      dirty: true
    }
    views.set(state.view.id, state)
    return state
  }

  async viewConfig(table: TableState, config: unknown): Promise<ViewConfig> {
    const fields = [...(await this.fields(table)).values()].map((field) => field.def)
    try {
      return normalizeViewConfig(config, fields)
    } catch (err: any) {
      if (err instanceof FieldError) {
        throw commitError(err.code, err.message)
      }
      throw err
    }
  }

  /** Whether an id is already one of this batch's or this base's — tables, fields, views, records. */
  idTaken(id: string): boolean {
    const lowered = id.toLowerCase()
    if (this.tables.has(lowered) || this.records.has(lowered)) {
      return true
    }
    for (const table of this.tables.values()) {
      if (table.fields?.has(lowered) || table.views?.has(lowered)) {
        return true
      }
    }
    return false
  }
}

function tableName(name: unknown): string {
  const text = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''
  if (text.length < 1 || text.length > TABLE_NAME_MAX) {
    throw commitError('baseInvalidTableName', 'A table needs a name.')
  }
  return text
}

function viewName(name: unknown): string {
  const text = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : ''
  if (text.length < 1 || text.length > VIEW_NAME_MAX) {
    throw commitError('baseInvalidViewName', 'A view needs a name.')
  }
  return text
}

function tableColor(color: unknown): string {
  return (CHOICE_COLORS as readonly string[]).includes(color as string) ? (color as string) : 'grey'
}

/** How much of a record's name is carried outside its base, in characters. */
const RECORD_TITLE_MAX_LENGTH = 255

/** A record as something outside its base refers to it. */
export interface RecordSummary {
  id: string
  tableId: string
  tableName: string
  /** Its primary field, as text. Empty for a record nobody has named. */
  title: string
}

// ----------------------------------------
// The model
// ----------------------------------------

class Bases {
  // ----------------------------------------
  // Finding
  // ----------------------------------------

  /** The base a page holds, deleted or not. */
  async getForPage(pageId: string, executor: Executor = WIKI.db): Promise<BaseRow | null> {
    const rows = await executor
      .select()
      .from(basesTable)
      .where(eq(basesTable.pageId, pageId))
      .limit(1)
    return (rows[0] as BaseRow | undefined) ?? null
  }

  async getById(baseId: string, executor: Executor = WIKI.db): Promise<BaseRow | null> {
    const rows = await executor.select().from(basesTable).where(eq(basesTable.id, baseId)).limit(1)
    return (rows[0] as BaseRow | undefined) ?? null
  }

  // ----------------------------------------
  // Creating
  // ----------------------------------------

  /**
   * The base of a page that has just been created: one table with a primary field and a grid view,
   * ready to type into — or, from a template or a duplicate, a copy of another page's base.
   *
   * Called by `pages.createPage` before the tree entry is written, so that a base that cannot be made
   * takes the page down with it rather than leaving a base page with nothing behind it.
   */
  async createForPage({
    siteId,
    pageId,
    actorId,
    copyFrom
  }: {
    siteId: string
    pageId: string
    actorId: string
    copyFrom?: { pageId: string; withRecords: boolean } | null
  }): Promise<BaseRow> {
    return WIKI.db.transaction(async (tx) => {
      const [base] = await tx.insert(basesTable).values({ siteId, pageId }).returning()
      const source = copyFrom ? await this.getForPage(copyFrom.pageId, tx) : null
      if (source && !source.deletedAt) {
        const tables = await this.loadStructure(source.id, tx)
        for (const table of tables) {
          await this.copyTable(tx, {
            baseId: base.id,
            table,
            name: table.name,
            position: table.position,
            withRecords: copyFrom!.withRecords,
            actorId
          })
        }
        await tx.insert(baseChangesTable).values({
          baseId: base.id,
          seq: 1,
          userId: actorId,
          bulk: true,
          ops: [
            { op: 'base.copy', sourcePageId: copyFrom!.pageId, withRecords: copyFrom!.withRecords }
          ]
        })
        await tx.update(basesTable).set({ seq: 1 }).where(eq(basesTable.id, base.id))
        return { ...base, seq: 1 } as BaseRow
      }
      const tableId = crypto.randomUUID()
      const fieldId = crypto.randomUUID()
      await tx.insert(baseTablesTable).values({
        id: tableId,
        baseId: base.id,
        name: 'Table 1',
        color: 'blue',
        position: positionBetween(null, null),
        primaryFieldId: fieldId
      })
      await tx.insert(baseFieldsTable).values({
        id: fieldId,
        tableId,
        name: 'Name',
        type: 'text',
        options: {},
        position: positionBetween(null, null)
      })
      await tx.insert(baseViewsTable).values({
        id: crypto.randomUUID(),
        tableId,
        name: 'Grid',
        type: 'grid',
        position: positionBetween(null, null),
        config: normalizeViewConfig({}, [])
      })
      return base as BaseRow
    })
  }

  /**
   * A copy of a table into a base — another base, or the same one — with new ids for everything and
   * every reference to an old id rewritten: record cells, view configurations, the primary field.
   */
  private async copyTable(
    tx: Executor,
    {
      baseId,
      table,
      name,
      position,
      withRecords,
      actorId,
      newTableId = crypto.randomUUID()
    }: {
      baseId: string
      table: BaseTable
      name: string
      position: string
      withRecords: boolean
      actorId: string | null
      newTableId?: string
    }
  ): Promise<string> {
    const fieldIds = new Map(table.fields.map((field) => [field.id, crypto.randomUUID()]))
    const remapConfig = (config: ViewConfig): ViewConfig => {
      const json = JSON.stringify(config)
      return JSON.parse(
        json.replace(
          /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
          (id) => fieldIds.get(id.toLowerCase()) ?? id
        )
      )
    }
    await tx.insert(baseTablesTable).values({
      id: newTableId,
      baseId,
      name,
      color: table.color,
      position,
      primaryFieldId: fieldIds.get(table.primaryFieldId)!
    })
    if (table.fields.length > 0) {
      await tx.insert(baseFieldsTable).values(
        table.fields.map((field) => ({
          id: fieldIds.get(field.id)!,
          tableId: newTableId,
          name: field.name,
          type: field.type,
          description: field.description ?? '',
          options: field.options,
          position: field.position
        }))
      )
    }
    if (table.views.length > 0) {
      await tx.insert(baseViewsTable).values(
        table.views.map((view) => ({
          id: crypto.randomUUID(),
          tableId: newTableId,
          name: view.name,
          type: view.type,
          position: view.position,
          config: remapConfig(view.config)
        }))
      )
    }
    if (withRecords) {
      const records = await this.loadRecords(table, tx)
      for (let i = 0; i < records.length; i += WRITE_CHUNK) {
        await tx.insert(baseRecordsTable).values(
          records.slice(i, i + WRITE_CHUNK).map((record) => {
            const cells: Cells = {}
            for (const [fieldId, value] of Object.entries(record.cells)) {
              const mapped = fieldIds.get(fieldId)
              if (mapped) {
                cells[mapped] = value
              }
            }
            return {
              id: crypto.randomUUID(),
              tableId: newTableId,
              position: record.position,
              cells,
              createdBy: actorId,
              updatedBy: actorId
            }
          })
        )
      }
    }
    return newTableId
  }

  // ----------------------------------------
  // Reading
  // ----------------------------------------

  /** A base's live tables with their live fields and views, each in order. */
  async loadStructure(baseId: string, executor: Executor = WIKI.db): Promise<BaseTable[]> {
    const tables = await executor
      .select()
      .from(baseTablesTable)
      .where(and(eq(baseTablesTable.baseId, baseId), isNull(baseTablesTable.deletedAt)))
    if (tables.length < 1) {
      return []
    }
    const tableIds = tables.map((table) => table.id)
    const [fields, views] = await Promise.all([
      executor
        .select()
        .from(baseFieldsTable)
        .where(and(inArray(baseFieldsTable.tableId, tableIds), isNull(baseFieldsTable.deletedAt))),
      executor
        .select()
        .from(baseViewsTable)
        .where(and(inArray(baseViewsTable.tableId, tableIds), isNull(baseViewsTable.deletedAt)))
    ])
    return tables
      .map((table) => {
        const tableFields = fields
          .filter((field) => field.tableId === table.id)
          .map(fieldOf)
          .sort(comparePositioned)
        return {
          id: table.id,
          name: table.name,
          color: table.color,
          position: table.position,
          primaryFieldId: table.primaryFieldId,
          fields: tableFields,
          views: views
            .filter((view) => view.tableId === table.id)
            .map((view) => ({
              id: view.id,
              name: view.name,
              type: view.type as ViewType,
              position: view.position,
              // -> Normalized on the way out too: a field deleted since drops out of the config
              config: normalizeViewConfig(view.config, tableFields)
            }))
            .sort(comparePositioned)
        }
      })
      .sort(comparePositioned)
  }

  /**
   * A table's live records, in the table's order, with the cells of its live fields.
   *
   * A deleted field keeps its cells in the database, for `field.restore` to bring back, and they stop
   * here: what is read is sent to anybody who may read the base, and written to storage. So never a
   * source to write records back from, which would lose them — a commit loads its own (`CommitState`).
   */
  async loadRecords(
    table: Pick<BaseTable, 'id' | 'fields'>,
    executor: Executor = WIKI.db
  ): Promise<BaseRecord[]> {
    const rows = await executor
      .select()
      .from(baseRecordsTable)
      .where(and(eq(baseRecordsTable.tableId, table.id), isNull(baseRecordsTable.deletedAt)))
    const live = new Set(table.fields.map((field) => field.id))
    return rows
      .map((row) => {
        const record = recordOf(row)
        const cells = pickBy(record.cells, (_value, fieldId) => live.has(fieldId)) as Cells
        return { ...record, cells }
      })
      .sort(comparePositioned)
  }

  /**
   * The structure, and the records of the tables asked for, as of one `seq` — read under the base's
   * row lock in share mode, which no commit can hold at the same time, so that what a client starts
   * from is exactly the state after change `seq` and every later change applies on top of it.
   */
  async snapshot(
    baseId: string,
    tableIds: string[]
  ): Promise<{
    seq: number
    structureLocked: boolean
    /** When the last change was made and by whom: null for a base nobody has changed yet. */
    lastChange: { at: string; userId: string | null } | null
    tables: BaseTable[]
    records: Record<string, BaseRecord[]>
  }> {
    return WIKI.db.transaction(async (tx) => {
      const [base] = await tx
        .select()
        .from(basesTable)
        .where(eq(basesTable.id, baseId))
        .for('share')
      if (!base) {
        throw commitError('baseNotFound', 'This base does not exist.', 404)
      }
      const tables = await this.loadStructure(baseId, tx)
      const records: Record<string, BaseRecord[]> = {}
      for (const tableId of tableIds) {
        const table = tables.find((t) => t.id === tableId)
        if (table) {
          records[tableId] = await this.loadRecords(table, tx)
        }
      }
      const [last] =
        base.seq > 0
          ? await tx
              .select({ userId: baseChangesTable.userId, at: baseChangesTable.createdAt })
              .from(baseChangesTable)
              .where(and(eq(baseChangesTable.baseId, baseId), eq(baseChangesTable.seq, base.seq)))
          : []
      return {
        seq: base.seq,
        structureLocked: base.structureLocked,
        lastChange: last ? { at: last.at.toISOString(), userId: last.userId } : null,
        tables,
        records
      }
    })
  }

  /** How many live records each of these tables holds. */
  async recordCounts(tableIds: string[]): Promise<Record<string, number>> {
    const counts: Record<string, number> = Object.fromEntries(tableIds.map((id) => [id, 0]))
    if (tableIds.length > 0) {
      const rows = await WIKI.db
        .select({
          tableId: baseRecordsTable.tableId,
          count: sql<number>`count(*)`.mapWith(Number)
        })
        .from(baseRecordsTable)
        .where(and(inArray(baseRecordsTable.tableId, tableIds), isNull(baseRecordsTable.deletedAt)))
        .groupBy(baseRecordsTable.tableId)
      for (const row of rows) {
        counts[row.tableId] = row.count
      }
    }
    return counts
  }

  /**
   * What these records are called, for whatever refers to one from outside its base: a comment in a
   * listing, a notification. Only the live ones; any other is missing from the answer.
   *
   * A name is safe to tell whoever may read the base: a primary field is text, a number or a date
   * (`PRIMARY_FIELD_TYPES`), so it never holds the name of a page some reader may not know of. Numbers
   * and dates are written in the locale of the base's page.
   *
   * @param pageId Only records of the base at this page
   */
  async describeRecords(
    recordIds: string[],
    { pageId }: { pageId?: string } = {}
  ): Promise<Map<string, RecordSummary>> {
    const unique = [...new Set(recordIds)]
    if (unique.length < 1) {
      return new Map()
    }
    const rows = await WIKI.db
      .select({
        id: baseRecordsTable.id,
        cells: baseRecordsTable.cells,
        tableId: baseTablesTable.id,
        tableName: baseTablesTable.name,
        fieldId: baseFieldsTable.id,
        fieldName: baseFieldsTable.name,
        type: baseFieldsTable.type,
        options: baseFieldsTable.options,
        locale: pagesTable.locale
      })
      .from(baseRecordsTable)
      .innerJoin(baseTablesTable, eq(baseTablesTable.id, baseRecordsTable.tableId))
      .innerJoin(baseFieldsTable, eq(baseFieldsTable.id, baseTablesTable.primaryFieldId))
      .innerJoin(basesTable, eq(basesTable.id, baseTablesTable.baseId))
      .innerJoin(pagesTable, eq(pagesTable.id, basesTable.pageId))
      .where(
        and(
          inArray(baseRecordsTable.id, unique),
          isNull(baseRecordsTable.deletedAt),
          isNull(baseTablesTable.deletedAt),
          isNull(basesTable.deletedAt),
          ...(pageId ? [eq(basesTable.pageId, pageId)] : [])
        )
      )
    return new Map(
      rows.map((row) => {
        const field = {
          id: row.fieldId,
          name: row.fieldName,
          type: row.type,
          options: row.options
        } as FieldDef
        const title = formatValue(field, (row.cells as Cells)[row.fieldId], { locale: row.locale })
          .slice(0, RECORD_TITLE_MAX_LENGTH)
          .toWellFormed()
        return [
          row.id,
          { id: row.id, tableId: row.tableId, tableName: row.tableName, title }
        ] as const
      })
    )
  }

  /** A table's live records without their cells, in the table's order: what placing one needs. */
  async recordPositions(tableId: string): Promise<{ id: string; position: string }[]> {
    const rows = await WIKI.db
      .select({ id: baseRecordsTable.id, position: baseRecordsTable.position })
      .from(baseRecordsTable)
      .where(and(eq(baseRecordsTable.tableId, tableId), isNull(baseRecordsTable.deletedAt)))
    return rows.sort(comparePositioned)
  }

  /**
   * Name the users and pages a base refers to, for one reader.
   *
   * A user by display name, never their email. A page by title and path only where `mayRead` says the
   * reader may read it: any other is `restricted` and nothing else, so that a base cannot tell a
   * reader the title of a page the page rules hide from them.
   */
  async resolveReferences(
    siteId: string,
    { users: userIds, pages: pageIds }: { users: string[]; pages: string[] },
    mayRead: (page: RulePageRef, isLive: boolean) => boolean
  ): Promise<ResolvedReferences> {
    const result: ResolvedReferences = { users: {}, pages: {} }
    const uniqueUsers = [...new Set(userIds)]
    for (let i = 0; i < uniqueUsers.length; i += 1000) {
      const rows = await WIKI.db
        .select({
          id: usersTable.id,
          name: usersTable.name,
          hasAvatar: usersTable.hasAvatar,
          isActive: usersTable.isActive
        })
        .from(usersTable)
        .where(inArray(usersTable.id, uniqueUsers.slice(i, i + 1000)))
      for (const row of rows) {
        result.users[row.id] = { name: row.name, hasAvatar: row.hasAvatar, isActive: row.isActive }
      }
    }
    const uniquePages = [...new Set(pageIds)]
    for (const id of uniquePages) {
      result.pages[id] = { status: 'missing' }
    }
    for (let i = 0; i < uniquePages.length; i += 1000) {
      const rows = await WIKI.db
        .select({
          id: pagesTable.id,
          title: pagesTable.title,
          path: pagesTable.path,
          locale: pagesTable.locale,
          icon: pagesTable.icon,
          tags: pagesTable.tags,
          isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean)
        })
        .from(pagesTable)
        .where(
          and(eq(pagesTable.siteId, siteId), inArray(pagesTable.id, uniquePages.slice(i, i + 1000)))
        )
      for (const row of rows) {
        const ref = { siteId, path: row.path, locale: row.locale, tags: row.tags ?? [] }
        result.pages[row.id] = mayRead(ref, row.isLive)
          ? { status: 'ok', title: row.title, path: row.path, locale: row.locale, icon: row.icon }
          : { status: 'restricted' }
      }
    }
    return result
  }

  /** What a stored change looks like to a client: the ops, or for a bulk one, what to reload. */
  private changeOf(row: typeof baseChangesTable.$inferSelect): BaseChange {
    const change: BaseChange = {
      seq: row.seq,
      userId: row.userId,
      via: row.via,
      at: row.createdAt.toISOString()
    }
    if (row.bulk) {
      change.bulk = true
      change.tableIds = tableIdsOf(row.ops as BaseOp[])
    } else {
      change.ops = row.ops as BaseOp[]
    }
    return change
  }

  /**
   * The changes after `since`, for a client that missed some — a relay message lost, a socket that
   * dropped. Too many, and the client is told to reload instead (`complete: false`).
   *
   * This is the history, replaced values and deleted records included: only for a caller who may read
   * that (`read:history`), which the route checks.
   */
  async changesSince(
    baseId: string,
    since: number
  ): Promise<{ changes: BaseChange[]; complete: boolean }> {
    const rows = await WIKI.db
      .select()
      .from(baseChangesTable)
      .where(and(eq(baseChangesTable.baseId, baseId), sql`${baseChangesTable.seq} > ${since}`))
      .orderBy(asc(baseChangesTable.seq))
      .limit(MAX_CHANGES_SINCE + 1)
    if (rows.length > MAX_CHANGES_SINCE) {
      return { changes: [], complete: false }
    }
    return { changes: rows.map((row) => this.changeOf(row)), complete: true }
  }

  /**
   * The history: changes newest first, optionally only those touching one table or one record, with
   * a bulk change's operations kept but its per-record values summarized — a conversion of 20,000
   * cells is one line in a history, not 20,000.
   */
  async history({
    baseId,
    tableId,
    recordId,
    before,
    limit = 100
  }: {
    baseId: string
    tableId?: string
    recordId?: string
    before?: number
    limit?: number
  }): Promise<BaseChange[]> {
    const conditions = [eq(baseChangesTable.baseId, baseId)]
    if (tableId) {
      // -> A change touching several tables has no tableId; it is listed when one of its ops names it
      conditions.push(
        sql`(${baseChangesTable.tableId} = ${tableId} OR (${baseChangesTable.tableId} IS NULL AND jsonb_path_exists(${baseChangesTable.ops}, '$[*] ? (@.tableId == $id)', jsonb_build_object('id', ${tableId}::text))))`
      )
    }
    if (recordId) {
      conditions.push(
        sql`jsonb_path_exists(${baseChangesTable.ops}, '$[*] ? (@.recordId == $id || @.recordIds[*] == $id || @.before.cells.keyvalue().key == $id || @.cleared.keyvalue().key == $id)', jsonb_build_object('id', ${recordId}::text))`
      )
    }
    if (before !== undefined) {
      conditions.push(lt(baseChangesTable.seq, before))
    }
    const rows = await WIKI.db
      .select()
      .from(baseChangesTable)
      .where(and(...conditions))
      .orderBy(desc(baseChangesTable.seq))
      .limit(Math.min(Math.max(limit, 1), 500))
    return rows.map((row) => ({
      seq: row.seq,
      userId: row.userId,
      via: row.via,
      at: row.createdAt.toISOString(),
      ...(row.bulk ? { bulk: true, tableIds: tableIdsOf(row.ops as BaseOp[]) } : {}),
      ops: (row.ops as BaseOp[]).map((op) => summarizeOp(op, recordId))
    }))
  }

  /** What has been deleted from a base and can be restored: tables, and per table, fields and records. */
  async trash(
    baseId: string,
    tableId?: string
  ): Promise<{
    tables: { id: string; name: string; deletedAt: string; deletedBy: string | null }[]
    fields: {
      id: string
      tableId: string
      name: string
      type: string
      deletedAt: string
      deletedBy: string | null
    }[]
    records: (BaseRecord & { tableId: string; deletedAt: string; deletedBy: string | null })[]
  }> {
    const tables = await WIKI.db
      .select()
      .from(baseTablesTable)
      .where(and(eq(baseTablesTable.baseId, baseId), isNotNull(baseTablesTable.deletedAt)))
      .orderBy(desc(baseTablesTable.deletedAt))
    const result = {
      tables: tables.map((table) => ({
        id: table.id,
        name: table.name,
        deletedAt: table.deletedAt!.toISOString(),
        deletedBy: table.deletedBy
      })),
      fields: [] as any[],
      records: [] as any[]
    }
    if (!tableId) {
      return result
    }
    // The table must be one of this base's, live or deleted: fields and records carry no base id
    // of their own, so the table id alone would reach into any base on any site.
    const [table] = await WIKI.db
      .select({ id: baseTablesTable.id })
      .from(baseTablesTable)
      .where(and(eq(baseTablesTable.id, tableId), eq(baseTablesTable.baseId, baseId)))
    if (!table) {
      throw commitError('tableNotFound', 'This table does not exist in this base.', 404)
    }
    const fields = await WIKI.db
      .select()
      .from(baseFieldsTable)
      .where(and(eq(baseFieldsTable.tableId, tableId), isNotNull(baseFieldsTable.deletedAt)))
      .orderBy(desc(baseFieldsTable.deletedAt))
    result.fields = fields.map((field) => ({
      id: field.id,
      tableId,
      name: field.name,
      type: field.type,
      deletedAt: field.deletedAt!.toISOString(),
      deletedBy: field.deletedBy
    }))
    const records = await WIKI.db
      .select()
      .from(baseRecordsTable)
      .where(and(eq(baseRecordsTable.tableId, tableId), isNotNull(baseRecordsTable.deletedAt)))
      .orderBy(desc(baseRecordsTable.deletedAt))
      .limit(500)
    result.records = records.map((record) => ({
      ...recordOf(record),
      tableId,
      deletedAt: record.deletedAt!.toISOString(),
      deletedBy: record.deletedBy
    }))
    return result
  }

  // ----------------------------------------
  // Committing
  // ----------------------------------------

  /**
   * Apply a batch of operations to a base, all or nothing, as one change.
   *
   * The caller has decided that the actor may write the base, and whether they may change its
   * structure (`actor.mayEditStructure`); every operation is checked against the base as it stands
   * here, under its row lock. Answers with the change as applied — what every client applies, the
   * sender included — or null when the batch changed nothing.
   *
   * **A batch already committed changes nothing.** A browser whose connection dropped cannot tell
   * whether its batch arrived, so it sends it again; applied twice, it would be refused for ids
   * already used, or undo what somebody wrote in between. `client.since` is the last change the
   * browser had when it first sent the batch, so the batch is among the changes after that one or
   * nowhere. Looked for under the row lock, so a first copy still being committed is waited for.
   */
  async commit({
    baseId,
    actor,
    ops,
    client
  }: {
    baseId: string
    actor: CommitActor
    ops: BaseOp[]
    client?: { id: string; seq: number; since?: number }
  }): Promise<BaseChange | null> {
    if (!Array.isArray(ops) || ops.length < 1) {
      return null
    }
    if (ops.length > BASE_LIMITS.opsPerBatch) {
      throw commitError(
        'baseBatchTooLarge',
        `A change can have at most ${BASE_LIMITS.opsPerBatch} operations.`
      )
    }
    const change = await WIKI.db.transaction(async (tx) => {
      const [base] = await tx
        .select()
        .from(basesTable)
        .where(eq(basesTable.id, baseId))
        .for('update')
      if (!base || base.deletedAt) {
        throw commitError('baseNotFound', 'This base does not exist.', 404)
      }
      if (client?.since !== undefined && client.since < base.seq) {
        const [committed] = await tx
          .select({ seq: baseChangesTable.seq })
          .from(baseChangesTable)
          .where(
            and(
              eq(baseChangesTable.baseId, baseId),
              gt(baseChangesTable.seq, client.since),
              eq(baseChangesTable.clientId, client.id),
              eq(baseChangesTable.clientSeq, client.seq),
              eq(baseChangesTable.userId, actor.id)
            )
          )
          .limit(1)
        if (committed) {
          return null
        }
      }
      const state = new CommitState(tx, base as BaseRow, actor)
      await state.loadTables()
      await state.preloadRecords(
        ops.flatMap((op) => [
          ...(typeof op?.recordId === 'string' ? [op.recordId] : []),
          ...(Array.isArray(op?.recordIds)
            ? op.recordIds.filter((id: unknown) => typeof id === 'string')
            : [])
        ])
      )

      const applied: BaseOp[] = []
      for (const op of ops) {
        if (!op || typeof op !== 'object' || typeof op.op !== 'string') {
          throw commitError('baseInvalidOp', 'Every operation needs an `op`.')
        }
        const result = await this.applyOp(state, op)
        if (result) {
          applied.push(result)
        }
      }
      if (applied.length < 1) {
        return null
      }
      await this.checkReferences(state)
      await this.write(state)

      const seq = base.seq + 1
      const tableIds = tableIdsOf(applied)
      const bulk = state.bulk || applied.length > BULK_THRESHOLD
      const [row] = await tx
        .insert(baseChangesTable)
        .values({
          baseId,
          seq,
          tableId: tableIds.length === 1 ? tableIds[0] : null,
          userId: actor.id,
          via: actor.via ?? null,
          bulk,
          ops: applied,
          clientId: client?.id ?? null,
          clientSeq: client?.seq ?? null
        })
        .returning()
      await tx
        .update(basesTable)
        .set({ seq, updatedAt: sql`now()` })
        .where(eq(basesTable.id, baseId))
      // -> The sender gets the operations as applied even for a bulk change — what undoing it needs —
      //    while the broadcast tells everybody else only what to reload (`collab.baseChanged`)
      return {
        ...this.changeOf(row),
        ops: applied.map((op) => state.sent.get(op) ?? op),
        ...(bulk ? { tableIds: [...new Set([...tableIds, ...state.bulkTables])] } : {})
      }
    })
    if (change) {
      if (client) {
        change.client = { id: client.id, seq: client.seq }
      }
      WIKI.collab.baseChanged(baseId, change)
    }
    return change
  }

  /** One operation, checked and applied to the batch's state. Null when it changes nothing. */
  private async applyOp(state: CommitState, op: BaseOp): Promise<BaseOp | null> {
    switch (op.op) {
      // -- Records --------------------------------------------------------
      case 'record.insert': {
        const table = state.table(op.tableId)
        if (!isUuid(op.recordId)) {
          throw commitError('baseInvalidId', 'A new record needs an id.')
        }
        const recordId = op.recordId.toLowerCase()
        if (state.idTaken(recordId)) {
          throw commitError('baseIdTaken', 'That id is already used.', 409)
        }
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        const count = await state.liveRecordCount(table)
        if (count >= BASE_LIMITS.recordsPerTable) {
          throw commitError(
            'baseTooManyRecords',
            `A table can have at most ${BASE_LIMITS.recordsPerTable} records.`
          )
        }
        table.liveRecords = count + 1
        const cells: Cells = {}
        for (const [fieldId, { value }] of await state.checkCells(table, op.cells ?? {})) {
          if (value !== undefined) {
            cells[fieldId] = value
          }
        }
        state.records.set(recordId, {
          id: recordId,
          tableId: table.row.id,
          position: op.position,
          cells,
          deleted: false,
          isNew: true,
          moved: true,
          touched: true
        })
        return { op: op.op, tableId: table.row.id, recordId, position: op.position, cells }
      }
      case 'record.update': {
        const table = state.table(op.tableId)
        const record = state.record(table, op.recordId)
        if (record.deleted) {
          throw commitError('baseRecordDeleted', 'That record has been deleted.', 409)
        }
        const after: Record<string, CellValue | null> = {}
        const before: Record<string, CellValue | null> = {}
        for (const [fieldId, { value }] of await state.checkCells(table, op.cells)) {
          if (sameValue(record.cells[fieldId], value)) {
            continue
          }
          before[fieldId] = record.cells[fieldId] ?? null
          after[fieldId] = value ?? null
          if (value === undefined) {
            delete record.cells[fieldId]
          } else {
            record.cells[fieldId] = value
          }
        }
        if (Object.keys(after).length < 1) {
          return null
        }
        record.touched = true
        return { op: op.op, tableId: table.row.id, recordId: record.id, cells: after, before }
      }
      case 'record.move': {
        const table = state.table(op.tableId)
        const record = state.record(table, op.recordId)
        if (record.deleted) {
          throw commitError('baseRecordDeleted', 'That record has been deleted.', 409)
        }
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (record.position === op.position) {
          return null
        }
        const previous = record.position
        record.position = op.position
        record.moved = true
        return {
          op: op.op,
          tableId: table.row.id,
          recordId: record.id,
          position: op.position,
          before: { position: previous }
        }
      }
      case 'record.delete':
      case 'record.restore': {
        const table = state.table(op.tableId)
        if (!Array.isArray(op.recordIds) || op.recordIds.length < 1) {
          throw commitError('baseInvalidOp', 'Name the records to delete or restore.')
        }
        const deleting = op.op === 'record.delete'
        const changed: string[] = []
        for (const id of op.recordIds) {
          const record = state.record(table, id)
          if (record.deleted === deleting) {
            continue
          }
          if (!deleting) {
            const count = await state.liveRecordCount(table)
            if (count >= BASE_LIMITS.recordsPerTable) {
              throw commitError(
                'baseTooManyRecords',
                `A table can have at most ${BASE_LIMITS.recordsPerTable} records.`
              )
            }
          }
          if (table.liveRecords !== null) {
            table.liveRecords += deleting ? -1 : 1
          }
          record.deleted = deleting
          record.moved = true
          changed.push(record.id)
        }
        return changed.length > 0 ? { op: op.op, tableId: table.row.id, recordIds: changed } : null
      }

      // -- Fields ---------------------------------------------------------
      case 'field.insert': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field = await state.newField(table, op.field ?? {}, op.position)
        const { position, ...def } = field.def
        return { op: op.op, tableId: table.row.id, field: def, position }
      }
      case 'field.update': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field = await state.liveField(table, op.fieldId)
        const before: Record<string, any> = {}
        const result: BaseOp = { op: op.op, tableId: table.row.id, fieldId: field.def.id }
        if (op.name !== undefined) {
          let name: string
          try {
            name = normalizeFieldName(op.name)
          } catch (err: any) {
            throw commitError(err.code ?? 'baseInvalidField', err.message)
          }
          if (name !== field.def.name) {
            await state.assertUniqueName(table, name, field.def.id)
            before.name = field.def.name
            result.name = name
            field.def.name = name
          }
        }
        if (op.description !== undefined) {
          let description: string
          try {
            description = normalizeFieldDescription(op.description)
          } catch (err: any) {
            throw commitError(err.code ?? 'baseInvalidField', err.message)
          }
          if (description !== (field.def.description ?? '')) {
            before.description = field.def.description ?? ''
            result.description = description
            field.def.description = description
          }
        }
        if (op.options !== undefined) {
          const options = state.options(field.def.type, op.options)
          if (changesValueShape(field.def, { type: field.def.type, options })) {
            throw commitError(
              'baseFieldNeedsConversion',
              'This change converts the values of the field. Change its type instead.'
            )
          }
          if (JSON.stringify(options) !== JSON.stringify(field.def.options)) {
            // -> A choice taken away takes its value out of every cell holding it, deleted records
            //    included, so that a restored record never holds a choice its field no longer has
            const removed = removedChoiceIds(field.def.options, options)
            if (removed.length > 0) {
              const cleared: Record<string, CellValue> = {}
              const next: BaseField = { ...field.def, options }
              for (const record of await state.loadAllRecords(table)) {
                const value = record.cells[field.def.id]
                if (value === undefined) {
                  continue
                }
                const kept = Array.isArray(value)
                  ? value.filter((id) => !removed.includes(id))
                  : removed.includes(value as string)
                    ? undefined
                    : value
                const normalized = kept === undefined ? undefined : normalizeValue(next, kept)
                if (!sameValue(value, normalized)) {
                  cleared[record.id] = value
                  if (normalized === undefined) {
                    delete record.cells[field.def.id]
                  } else {
                    record.cells[field.def.id] = normalized
                  }
                  record.touched = true
                }
              }
              if (Object.keys(cleared).length > 0) {
                result.cleared = cleared
                if (Object.keys(cleared).length > BULK_THRESHOLD) {
                  state.bulk = true
                }
              }
            }
            before.options = field.def.options
            result.options = options
            field.def.options = options
          }
        }
        if (Object.keys(before).length < 1) {
          return null
        }
        field.dirty = true
        result.before = before
        if (result.cleared) {
          state.sent.set(result, { ...result, cleared: state.ofLiveRecords(result.cleared) })
        }
        return result
      }
      case 'field.convert': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field = await state.liveField(table, op.fieldId)
        if (!isFieldType(op.type)) {
          throw commitError('baseInvalidFieldType', 'That is not a field type.')
        }
        if (isComputedType(op.type) !== isComputedType(field.def.type)) {
          throw commitError(
            'baseFieldNotConvertible',
            'A field cannot be converted to or from one that is filled in automatically.'
          )
        }
        if (field.def.id === table.row.primaryFieldId && !PRIMARY_FIELD_TYPES.includes(op.type)) {
          throw commitError(
            'basePrimaryFieldType',
            'The primary field can only be text, a number or a date.'
          )
        }
        const records = await state.loadAllRecords(table)
        const ctx = await this.conversionContext(records, field.def, state.actor.access)
        let options: FieldDef['options']
        try {
          options = conversionOptions(
            field.def,
            { type: op.type, options: op.options ?? {} },
            records.map((record) => record.cells[field.def.id]),
            ctx
          )
        } catch (err: any) {
          throw commitError(err.code ?? 'baseInvalidField', err.message)
        }
        const target: BaseField = { ...field.def, type: op.type, options }
        if (
          !changesValueShape(field.def, target) &&
          JSON.stringify(options) === JSON.stringify(field.def.options)
        ) {
          return null
        }
        const beforeCells: Record<string, CellValue> = {}
        for (const record of records) {
          const value = record.cells[field.def.id]
          if (value === undefined) {
            continue
          }
          const converted = convertValue(field.def, target, value, ctx)
          if (!sameValue(value, converted)) {
            beforeCells[record.id] = value
            if (converted === undefined) {
              delete record.cells[field.def.id]
            } else {
              record.cells[field.def.id] = converted
              if (target.type === 'user' || target.type === 'page') {
                const refs = target.type === 'user' ? state.userRefs : state.pageRefs
                for (const id of Array.isArray(converted) ? converted : [converted as string]) {
                  refs.add(id)
                }
              }
            }
            record.touched = true
          }
        }
        const before = { type: field.def.type, options: field.def.options, cells: beforeCells }
        field.def.type = target.type
        field.def.options = options
        field.dirty = true
        state.bulk = true
        state.bulkTables.add(table.row.id)
        const result: BaseOp = {
          op: op.op,
          tableId: table.row.id,
          fieldId: field.def.id,
          type: target.type,
          options,
          before
        }
        state.sent.set(result, {
          ...result,
          before: { ...before, cells: state.ofLiveRecords(beforeCells) }
        })
        return result
      }
      case 'field.move': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field = await state.liveField(table, op.fieldId)
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (field.def.position === op.position) {
          return null
        }
        const before = { position: field.def.position }
        field.def.position = op.position
        field.dirty = true
        return {
          op: op.op,
          tableId: table.row.id,
          fieldId: field.def.id,
          position: op.position,
          before
        }
      }
      case 'field.delete': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field = await state.liveField(table, op.fieldId)
        if (field.def.id === table.row.primaryFieldId) {
          throw commitError(
            'basePrimaryFieldDelete',
            'The primary field cannot be deleted. Make another field the primary one first.'
          )
        }
        field.deletedAt = new Date()
        field.dirty = true
        return { op: op.op, tableId: table.row.id, fieldId: field.def.id }
      }
      case 'field.restore': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const field =
          typeof op.fieldId === 'string' ? (await state.fields(table)).get(op.fieldId) : undefined
        if (!field) {
          throw commitError('baseFieldNotFound', 'That field does not exist in this table.', 404)
        }
        if (!field.deletedAt) {
          return null
        }
        await state.assertUniqueName(table, field.def.name, field.def.id)
        const live = [...(await state.fields(table)).values()].filter((f) => !f.deletedAt).length
        if (live >= BASE_LIMITS.fieldsPerTable) {
          throw commitError(
            'baseTooManyFields',
            `A table can have at most ${BASE_LIMITS.fieldsPerTable} fields.`
          )
        }
        field.deletedAt = null
        field.dirty = true
        // -> Its values come back with it, and no client was sent them while it was deleted
        state.bulk = true
        state.bulkTables.add(table.row.id)
        // -> Restored as it was, so a client that never had it needs its definition
        const { position, ...def } = field.def
        return { op: op.op, tableId: table.row.id, fieldId: field.def.id, field: def, position }
      }

      // -- Tables ---------------------------------------------------------
      case 'table.insert': {
        state.requireStructure()
        if (!isUuid(op.tableId) || state.idTaken(op.tableId)) {
          throw commitError('baseInvalidId', 'A new table needs an id of its own.')
        }
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (state.liveTables().length >= BASE_LIMITS.tablesPerBase) {
          throw commitError(
            'baseTooManyTables',
            `A base can have at most ${BASE_LIMITS.tablesPerBase} tables.`
          )
        }
        const tableId = op.tableId.toLowerCase()
        const table: TableState = {
          row: {
            id: tableId,
            name: tableName(op.name),
            color: tableColor(op.color),
            position: op.position,
            primaryFieldId: '',
            deletedAt: null
          },
          isNew: true,
          dirty: true,
          fields: null,
          views: null,
          liveRecords: 0
        }
        state.tables.set(tableId, table)
        const primary = await state.newField(
          table,
          op.primaryField ?? {},
          op.primaryField?.position ?? positionBetween(null, null)
        )
        if (!PRIMARY_FIELD_TYPES.includes(primary.def.type)) {
          throw commitError(
            'basePrimaryFieldType',
            'The primary field can only be text, a number or a date.'
          )
        }
        table.row.primaryFieldId = primary.def.id
        const view = await state.newView(
          table,
          op.view ?? {},
          op.view?.position ?? positionBetween(null, null)
        )
        return {
          op: op.op,
          tableId,
          name: table.row.name,
          color: table.row.color,
          position: table.row.position,
          primaryField: { ...primary.def },
          view: { ...view.view }
        }
      }
      case 'table.update': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const before: Record<string, any> = {}
        const result: BaseOp = { op: op.op, tableId: table.row.id }
        if (op.name !== undefined) {
          const name = tableName(op.name)
          if (name !== table.row.name) {
            before.name = table.row.name
            result.name = name
            table.row.name = name
          }
        }
        if (op.color !== undefined) {
          const color = tableColor(op.color)
          if (color !== table.row.color) {
            before.color = table.row.color
            result.color = color
            table.row.color = color
          }
        }
        if (op.primaryFieldId !== undefined && op.primaryFieldId !== table.row.primaryFieldId) {
          const field = await state.liveField(table, op.primaryFieldId)
          if (!PRIMARY_FIELD_TYPES.includes(field.def.type)) {
            throw commitError(
              'basePrimaryFieldType',
              'The primary field can only be text, a number or a date.'
            )
          }
          before.primaryFieldId = table.row.primaryFieldId
          result.primaryFieldId = field.def.id
          table.row.primaryFieldId = field.def.id
        }
        if (Object.keys(before).length < 1) {
          return null
        }
        table.dirty = true
        result.before = before
        return result
      }
      case 'table.move': {
        state.requireStructure()
        const table = state.table(op.tableId)
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (table.row.position === op.position) {
          return null
        }
        const before = { position: table.row.position }
        table.row.position = op.position
        table.dirty = true
        return { op: op.op, tableId: table.row.id, position: op.position, before }
      }
      case 'table.delete': {
        state.requireStructure()
        const table = state.table(op.tableId)
        if (state.liveTables().length <= 1) {
          throw commitError('baseLastTable', 'A base needs at least one table.')
        }
        table.row.deletedAt = new Date()
        table.dirty = true
        return { op: op.op, tableId: table.row.id }
      }
      case 'table.restore': {
        state.requireStructure()
        const table = state.table(op.tableId, { allowDeleted: true })
        if (!table.row.deletedAt) {
          return null
        }
        if (state.liveTables().length >= BASE_LIMITS.tablesPerBase) {
          throw commitError(
            'baseTooManyTables',
            `A base can have at most ${BASE_LIMITS.tablesPerBase} tables.`
          )
        }
        table.row.deletedAt = null
        table.dirty = true
        state.bulk = true
        state.bulkTables.add(table.row.id)
        return { op: op.op, tableId: table.row.id }
      }
      case 'table.duplicate': {
        state.requireStructure()
        const source = state.table(op.sourceTableId)
        if (!isUuid(op.tableId) || state.idTaken(op.tableId)) {
          throw commitError('baseInvalidId', 'A new table needs an id of its own.')
        }
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (state.liveTables().length >= BASE_LIMITS.tablesPerBase) {
          throw commitError(
            'baseTooManyTables',
            `A base can have at most ${BASE_LIMITS.tablesPerBase} tables.`
          )
        }
        // -> Copied from what is stored: a table edited earlier in this same batch is not offered,
        //    which keeps the copy one statement after the other rather than a merge of the two
        if (
          source.dirty ||
          source.isNew ||
          [...(source.fields?.values() ?? [])].some((f) => f.dirty)
        ) {
          throw commitError('baseInvalidOp', 'Duplicate a table in a change of its own.')
        }
        const tableId = op.tableId.toLowerCase()
        const [structure] = (await this.loadStructure(state.base.id, state.tx)).filter(
          (table) => table.id === source.row.id
        )
        const name = tableName(op.name ?? `${source.row.name} copy`)
        await this.copyTable(state.tx, {
          baseId: state.base.id,
          table: structure,
          name,
          position: op.position,
          withRecords: op.withRecords === true,
          actorId: state.actor.id,
          newTableId: tableId
        })
        // -> Known to the rest of this batch, which may go on to change it
        state.tables.set(tableId, {
          row: {
            id: tableId,
            name,
            color: structure.color,
            position: op.position,
            primaryFieldId: '',
            deletedAt: null
          },
          isNew: false,
          dirty: false,
          fields: null,
          views: null,
          liveRecords: null
        })
        const [copied] = await state.tx
          .select({ primaryFieldId: baseTablesTable.primaryFieldId })
          .from(baseTablesTable)
          .where(eq(baseTablesTable.id, tableId))
        state.tables.get(tableId)!.row.primaryFieldId = copied.primaryFieldId
        state.bulk = true
        state.bulkTables.add(tableId)
        return {
          op: op.op,
          tableId,
          sourceTableId: source.row.id,
          name,
          position: op.position,
          withRecords: op.withRecords === true
        }
      }

      // -- Views ----------------------------------------------------------
      case 'view.insert': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const view = await state.newView(table, op.view ?? {}, op.position)
        const { position, ...rest } = view.view
        return { op: op.op, tableId: table.row.id, view: rest, position }
      }
      case 'view.update': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const view =
          typeof op.viewId === 'string' ? (await state.views(table)).get(op.viewId) : undefined
        if (!view || view.deletedAt) {
          throw commitError('baseViewNotFound', 'That view does not exist in this table.', 404)
        }
        const before: Record<string, any> = {}
        const result: BaseOp = { op: op.op, tableId: table.row.id, viewId: view.view.id }
        if (op.name !== undefined) {
          const name = viewName(op.name)
          if (name !== view.view.name) {
            before.name = view.view.name
            result.name = name
            view.view.name = name
          }
        }
        if (op.config !== undefined) {
          const config = await state.viewConfig(table, op.config)
          if (JSON.stringify(config) !== JSON.stringify(view.view.config)) {
            before.config = view.view.config
            result.config = config
            view.view.config = config
          }
        }
        if (Object.keys(before).length < 1) {
          return null
        }
        view.dirty = true
        result.before = before
        return result
      }
      case 'view.move': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const view =
          typeof op.viewId === 'string' ? (await state.views(table)).get(op.viewId) : undefined
        if (!view || view.deletedAt) {
          throw commitError('baseViewNotFound', 'That view does not exist in this table.', 404)
        }
        if (!isValidPosition(op.position)) {
          throw commitError('baseInvalidPosition', 'That is not a valid position.')
        }
        if (view.view.position === op.position) {
          return null
        }
        const before = { position: view.view.position }
        view.view.position = op.position
        view.dirty = true
        return {
          op: op.op,
          tableId: table.row.id,
          viewId: view.view.id,
          position: op.position,
          before
        }
      }
      case 'view.delete':
      case 'view.restore': {
        state.requireStructure()
        const table = state.table(op.tableId)
        const views = await state.views(table)
        const view = typeof op.viewId === 'string' ? views.get(op.viewId) : undefined
        if (!view) {
          throw commitError('baseViewNotFound', 'That view does not exist in this table.', 404)
        }
        const deleting = op.op === 'view.delete'
        if (Boolean(view.deletedAt) === deleting) {
          return null
        }
        if (deleting && [...views.values()].filter((v) => !v.deletedAt).length <= 1) {
          throw commitError('baseLastView', 'A table needs at least one view.')
        }
        view.deletedAt = deleting ? new Date() : null
        view.dirty = true
        if (deleting) {
          return { op: op.op, tableId: table.row.id, viewId: view.view.id }
        }
        const { position, ...rest } = view.view
        return { op: op.op, tableId: table.row.id, viewId: view.view.id, view: rest, position }
      }
    }
    throw commitError('baseInvalidOp', `"${op.op}" is not an operation.`)
  }

  /**
   * What converting a user or page field to text needs: the names those ids are shown as.
   *
   * A conversion is the editor rewriting the base's own cells, and a cell may name a page the editor
   * cannot read. Its title is written only when the editor may read the page — the same test
   * `POST …/resolve` makes — and any other page becomes nothing, as a page that no longer exists does:
   * text naming it would tell them, and every reader of the base after them, its title.
   */
  private async conversionContext(
    records: RecordState[],
    field: BaseField,
    access: AccessActor
  ): Promise<FieldContext> {
    if (field.type !== 'user' && field.type !== 'page') {
      return {}
    }
    const ids = new Set<string>()
    for (const record of records) {
      const value = record.cells[field.id]
      for (const id of Array.isArray(value) ? value : value ? [value as string] : []) {
        ids.add(id)
      }
    }
    const names = new Map<string, string>()
    const list = [...ids]
    for (let i = 0; i < list.length; i += 1000) {
      const chunk = list.slice(i, i + 1000)
      if (field.type === 'user') {
        const rows = await WIKI.db
          .select({ id: usersTable.id, name: usersTable.name })
          .from(usersTable)
          .where(inArray(usersTable.id, chunk))
        for (const row of rows) {
          names.set(row.id, row.name)
        }
        continue
      }
      const rows = await WIKI.db
        .select({
          id: pagesTable.id,
          title: pagesTable.title,
          siteId: pagesTable.siteId,
          path: pagesTable.path,
          locale: pagesTable.locale,
          tags: pagesTable.tags,
          isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean)
        })
        .from(pagesTable)
        .where(inArray(pagesTable.id, chunk))
      for (const row of rows) {
        const ref = { siteId: row.siteId, path: row.path, locale: row.locale, tags: row.tags ?? [] }
        // -> The committer is always a signed-in user, so an unpublished page is theirs to name
        //    whenever they may edit it
        if (
          WIKI.models.groups.checkAccess(access, 'read:pages', ref) &&
          (row.isLive || maySeeUnpublished(access, ref))
        ) {
          names.set(row.id, row.title)
        }
      }
    }
    return { nameOf: (_kind, id) => names.get(id) ?? '' }
  }

  /** Every user and page a batch writes into a cell has to exist — on this site, for a page. */
  private async checkReferences(state: CommitState): Promise<void> {
    const users = [...state.userRefs]
    for (let i = 0; i < users.length; i += 1000) {
      const chunk = users.slice(i, i + 1000)
      const rows = await state.tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(inArray(usersTable.id, chunk))
      if (rows.length !== chunk.length) {
        throw commitError('cellInvalidReference', 'A cell names a user who does not exist.')
      }
    }
    const pages = [...state.pageRefs]
    for (let i = 0; i < pages.length; i += 1000) {
      const chunk = pages.slice(i, i + 1000)
      const rows = await state.tx
        .select({ id: pagesTable.id })
        .from(pagesTable)
        .where(and(eq(pagesTable.siteId, state.base.siteId), inArray(pagesTable.id, chunk)))
      if (rows.length !== chunk.length) {
        // -> A deleted page is refused the same way, which is right: it cannot be picked any more
        throw commitError('cellInvalidReference', 'A cell names a page that does not exist.')
      }
    }
  }

  /** Write what a batch changed. Under the base's lock, in the batch's transaction. */
  private async write(state: CommitState): Promise<void> {
    const tx = state.tx
    const actorId = state.actor.id
    for (const table of state.tables.values()) {
      if (table.isNew) {
        await tx.insert(baseTablesTable).values({
          id: table.row.id,
          baseId: state.base.id,
          name: table.row.name,
          color: table.row.color,
          position: table.row.position,
          primaryFieldId: table.row.primaryFieldId,
          // -> Added and deleted by one batch. Left out, it would be stored as live, past every limit
          deletedAt: table.row.deletedAt ? sql`now()` : null,
          deletedBy: table.row.deletedAt ? actorId : null
        })
      } else if (table.dirty) {
        await tx
          .update(baseTablesTable)
          .set({
            name: table.row.name,
            color: table.row.color,
            position: table.row.position,
            primaryFieldId: table.row.primaryFieldId,
            deletedAt: table.row.deletedAt
              ? sql`coalesce(${baseTablesTable.deletedAt}, now())`
              : null,
            deletedBy: table.row.deletedAt ? actorId : null
          })
          .where(eq(baseTablesTable.id, table.row.id))
      }
      for (const field of table.fields?.values() ?? []) {
        if (field.isNew) {
          await tx.insert(baseFieldsTable).values({
            id: field.def.id,
            tableId: table.row.id,
            name: field.def.name,
            type: field.def.type,
            description: field.def.description ?? '',
            options: field.def.options,
            position: field.def.position,
            deletedAt: field.deletedAt ? sql`now()` : null,
            deletedBy: field.deletedAt ? actorId : null
          })
        } else if (field.dirty) {
          await tx
            .update(baseFieldsTable)
            .set({
              name: field.def.name,
              type: field.def.type,
              description: field.def.description ?? '',
              options: field.def.options,
              position: field.def.position,
              deletedAt: field.deletedAt
                ? sql`coalesce(${baseFieldsTable.deletedAt}, now())`
                : null,
              deletedBy: field.deletedAt ? actorId : null
            })
            .where(eq(baseFieldsTable.id, field.def.id))
        }
      }
      for (const view of table.views?.values() ?? []) {
        if (view.isNew) {
          await tx.insert(baseViewsTable).values({
            id: view.view.id,
            tableId: table.row.id,
            name: view.view.name,
            type: view.view.type,
            position: view.view.position,
            config: view.view.config,
            deletedAt: view.deletedAt ? sql`now()` : null
          })
        } else if (view.dirty) {
          await tx
            .update(baseViewsTable)
            .set({
              name: view.view.name,
              position: view.view.position,
              config: view.view.config,
              deletedAt: view.deletedAt ? sql`coalesce(${baseViewsTable.deletedAt}, now())` : null
            })
            .where(eq(baseViewsTable.id, view.view.id))
        }
      }
    }

    const inserted = [...state.records.values()].filter((record) => record.isNew)
    for (let i = 0; i < inserted.length; i += WRITE_CHUNK) {
      await tx.insert(baseRecordsTable).values(
        inserted.slice(i, i + WRITE_CHUNK).map((record) => ({
          id: record.id,
          tableId: record.tableId,
          position: record.position,
          cells: record.cells,
          createdBy: actorId,
          updatedBy: actorId,
          deletedAt: record.deleted ? sql`now()` : null,
          deletedBy: record.deleted ? actorId : null
        }))
      )
    }

    // -> Many records at once in one statement per chunk: a paste over 5,000 rows is five statements
    const updated = [...state.records.values()].filter(
      (record) => !record.isNew && (record.moved || record.touched)
    )
    for (let i = 0; i < updated.length; i += WRITE_CHUNK) {
      const rows = updated
        .slice(i, i + WRITE_CHUNK)
        .map(
          (record) =>
            sql`(${record.id}::uuid, ${JSON.stringify(record.cells)}::jsonb, ${record.position}::varchar, ${record.touched}::boolean, ${record.deleted}::boolean)`
        )
      await tx.execute(sql`
        UPDATE "baseRecords" AS r SET
          "cells" = v.cells,
          "position" = v.position,
          "updatedAt" = CASE WHEN v.touched THEN now() ELSE r."updatedAt" END,
          "updatedBy" = CASE WHEN v.touched THEN ${actorId}::uuid ELSE r."updatedBy" END,
          "deletedAt" = CASE WHEN v.deleted THEN coalesce(r."deletedAt", now()) ELSE NULL END,
          "deletedBy" = CASE WHEN v.deleted THEN coalesce(r."deletedBy", ${actorId}::uuid) ELSE NULL END
        FROM (VALUES ${sql.join(rows, sql`, `)}) AS v(id, cells, position, touched, deleted)
        WHERE r.id = v.id
      `)
    }

    await this.trimTrash(state)
  }

  /**
   * Drop what was deleted longest ago, past as many of each kind as the trash holds, wherever a batch
   * deleted something. Adding and deleting over and over would otherwise grow a base without end, and a
   * conversion loads a table whole.
   */
  private async trimTrash(state: CommitState): Promise<void> {
    const tx = state.tx
    const isDeleted = (entry: FieldState | ViewState) => entry.dirty && entry.deletedAt
    const tables = [...state.tables.values()]

    // -> First, since a table takes its records, fields and views with it
    if (tables.some((table) => table.dirty && table.row.deletedAt)) {
      await tx.execute(sql`
        DELETE FROM "baseTables" WHERE id IN (
          SELECT id FROM "baseTables"
          WHERE "baseId" = ${state.base.id} AND "deletedAt" IS NOT NULL
          ORDER BY "deletedAt" DESC, id
          OFFSET ${BASE_LIMITS.deletedTablesPerBase}
        )
      `)
    }

    const deletedFrom = new Set(
      [...state.records.values()]
        .filter((record) => record.deleted && record.moved)
        .map((record) => record.tableId)
    )
    for (const tableId of deletedFrom) {
      await tx.execute(sql`
        DELETE FROM "baseRecords" WHERE id IN (
          SELECT id FROM "baseRecords"
          WHERE "tableId" = ${tableId} AND "deletedAt" IS NOT NULL
          ORDER BY "deletedAt" DESC, id
          OFFSET ${BASE_LIMITS.deletedRecordsPerTable}
        )
      `)
    }

    for (const table of tables) {
      if ([...(table.views?.values() ?? [])].some(isDeleted)) {
        await tx.execute(sql`
          DELETE FROM "baseViews" WHERE id IN (
            SELECT id FROM "baseViews"
            WHERE "tableId" = ${table.row.id} AND "deletedAt" IS NOT NULL
            ORDER BY "deletedAt" DESC, id
            OFFSET ${BASE_LIMITS.deletedViewsPerTable}
          )
        `)
      }
      if ([...(table.fields?.values() ?? [])].some(isDeleted)) {
        const dropped = await tx.execute<{ id: string }>(sql`
          DELETE FROM "baseFields" WHERE id IN (
            SELECT id FROM "baseFields"
            WHERE "tableId" = ${table.row.id} AND "deletedAt" IS NOT NULL
            ORDER BY "deletedAt" DESC, id
            OFFSET ${BASE_LIMITS.deletedFieldsPerTable}
          )
          RETURNING id
        `)
        if (dropped.rows.length > 0) {
          // -> Its values stayed in the records so that it could be restored, which it no longer can
          const ids = sql`ARRAY[${sql.join(
            dropped.rows.map((row) => sql`${row.id}`),
            sql`, `
          )}]::text[]`
          await tx.execute(sql`
            UPDATE "baseRecords" SET "cells" = "cells" - ${ids}
            WHERE "tableId" = ${table.row.id} AND "cells" ?| ${ids}
          `)
        }
      }
    }
  }

  // ----------------------------------------
  // What the rest of the wiki sees of a base
  // ----------------------------------------

  /**
   * A base as one document — what a storage target writes for its page — at the change it is at.
   *
   * Deterministic, so that a change to one cell is a change to one line of the file: tables, fields
   * and views in their order, records by position then id, keys in a fixed order. A user cell holds
   * an id, named beside the data in `users` by display name only — never an email, which anybody
   * reading the repository would otherwise see. A page cell holds an id too, with its path in `pages`.
   * Deleted things and the history are not in it: a repository keeps its own.
   */
  async exportDocument(
    baseId: string
  ): Promise<{ seq: number; document: Record<string, unknown> }> {
    const snapshot = await this.snapshot(baseId, [])
    const tables = []
    const userIds = new Set<string>()
    const pageIds = new Set<string>()
    for (const table of snapshot.tables) {
      const records = await this.loadRecords(table)
      const refFields = table.fields.filter((f) => f.type === 'user' || f.type === 'page')
      for (const record of records) {
        if (record.createdBy) {
          userIds.add(record.createdBy)
        }
        for (const field of refFields) {
          const value = record.cells[field.id]
          for (const id of Array.isArray(value) ? value : value ? [value as string] : []) {
            ;(field.type === 'user' ? userIds : pageIds).add(id)
          }
        }
      }
      tables.push({
        id: table.id,
        name: table.name,
        color: table.color,
        primaryFieldId: table.primaryFieldId,
        fields: table.fields.map((f) => ({
          id: f.id,
          name: f.name,
          type: f.type,
          description: f.description ?? '',
          options: f.options
        })),
        views: table.views.map((v) => ({ id: v.id, name: v.name, type: v.type, config: v.config })),
        records: records.map((r) => ({
          id: r.id,
          position: r.position,
          createdAt: r.createdAt,
          createdBy: r.createdBy,
          cells: sortedKeys(r.cells)
        }))
      })
    }
    const users: Record<string, string> = {}
    for (const row of userIds.size
      ? await WIKI.db
          .select({ id: usersTable.id, name: usersTable.name })
          .from(usersTable)
          .where(inArray(usersTable.id, [...userIds]))
      : []) {
      users[row.id] = row.name
    }
    const pages: Record<string, string> = {}
    for (const row of pageIds.size
      ? await WIKI.db
          .select({ id: pagesTable.id, locale: pagesTable.locale, path: pagesTable.path })
          .from(pagesTable)
          .where(inArray(pagesTable.id, [...pageIds]))
      : []) {
      pages[row.id] = `${row.locale}/${row.path}`
    }
    return {
      seq: snapshot.seq,
      document: { tables, users: sortedKeys(users), pages: sortedKeys(pages) }
    }
  }

  /** The document a storage target writes for a base page, as JSON. `{}` for a page with no base. */
  async exportDocumentForPage(pageId: string): Promise<string> {
    const base = await this.getForPage(pageId)
    if (!base || base.deletedAt) {
      return '{}'
    }
    return JSON.stringify((await this.exportDocument(base.id)).document)
  }

  /**
   * Bring what the rest of the wiki holds of the bases that changed up to date: their search text and
   * render, the links their page cells make, their freshness for lifecycle rules, and their copy in
   * every storage target. Done once a base has been quiet for `EXPORT_QUIET_MS`, or at the latest
   * `EXPORT_MAX_WAIT_MS` after its oldest unexported change while edits keep coming — a base cannot be
   * written out on every cell edit, and none of these needs to be current to the second.
   *
   * Run every minute by the `exportBases` task, on whichever instance takes the job, so that a base
   * edited on one replica is exported even if that replica has gone.
   */
  async exportDue(): Promise<number> {
    const due = await WIKI.db
      .select({ id: basesTable.id })
      .from(basesTable)
      .where(
        and(
          isNull(basesTable.deletedAt),
          sql`${basesTable.seq} > ${basesTable.exportedSeq}`,
          sql`(${basesTable.updatedAt} < now() - ${`${EXPORT_QUIET_MS} milliseconds`}::interval
            OR EXISTS (SELECT 1 FROM ${baseChangesTable} c WHERE c."baseId" = ${basesTable.id}
              AND c."seq" = ${basesTable.exportedSeq} + 1
              AND c."createdAt" < now() - ${`${EXPORT_MAX_WAIT_MS} milliseconds`}::interval))`
        )
      )
      .limit(50)
    let exported = 0
    for (const { id } of due) {
      try {
        await this.refreshDerived(id)
        exported++
      } catch (err: any) {
        WIKI.logger.warn(`Failed to export base ${id}: ${err.message}`)
      }
    }
    return exported
  }

  /** Everything `exportDue` brings up to date, for one base. */
  async refreshDerived(baseId: string): Promise<void> {
    const base = await this.getById(baseId)
    if (!base || base.deletedAt) {
      return
    }
    const [page] = await WIKI.db.select().from(pagesTable).where(eq(pagesTable.id, base.pageId))
    if (!page) {
      return
    }
    const { seq, document } = await this.exportDocument(baseId)
    const tables = document.tables as any[]
    // -> With nobody to name: a user or a page is not among what is searchable
    const ctx: FieldContext = { locale: page.locale }

    // -> The search text: names of tables and fields, and what the text-like cells say
    const parts: string[] = []
    let length = 0
    const push = (text: string) => {
      if (text && length < SEARCH_TEXT_LIMIT) {
        parts.push(text)
        length += text.length + 1
      }
    }
    for (const table of tables) {
      push(table.name)
      for (const field of table.fields) {
        push(field.name)
      }
      const searchable = table.fields.filter((f: BaseField) =>
        [
          'text',
          'longText',
          'markdown',
          'singleSelect',
          'multipleSelect',
          'labels',
          'email',
          'url'
        ].includes(f.type)
      )
      for (const record of table.records) {
        for (const field of searchable) {
          push(formatValue(field, record.cells[field.id], ctx, { plain: true }))
        }
      }
    }

    // -> The render: the first table's first view as a plain table, for a reader without the app
    const html = renderBaseTable(tables[0], {
      locale: page.locale,
      userNames: document.users as Record<string, string>,
      pageIds: new Set(Object.keys(document.pages as Record<string, string>))
    })
    const processed = await WIKI.models.rendering.postProcess(page.siteId, html, {
      scripts: false,
      styles: false
    })

    /*
      The page is dated, and credited, by the last change exported rather than by the last time its
      settings were saved: what a reader of a listing, the sitemap or a link preview means by "last
      modified" is the records. Never moved back, should the page have been saved since -- and then it
      keeps the author of that save. A change by an account since deleted has nobody to credit, and the
      page keeps whoever it had. The page is not versioned for it: a base's history is its changes.
    */
    const [last] = await WIKI.db
      .select({ userId: baseChangesTable.userId, at: baseChangesTable.createdAt })
      .from(baseChangesTable)
      .where(and(eq(baseChangesTable.baseId, baseId), eq(baseChangesTable.seq, seq)))
    // -> As stored: UTC without a zone, which is what a `timestamp` column holds here
    const lastAt = last ? sql`${last.at.toISOString()}::timestamp` : sql`now()`
    const [dated] = await WIKI.db
      .update(pagesTable)
      .set({
        render: processed.render,
        searchContent: parts.join('\n').slice(0, SEARCH_TEXT_LIMIT),
        toc: null,
        contentUpdatedAt: sql`GREATEST(${pagesTable.contentUpdatedAt}, ${lastAt})`,
        updatedAt: sql`GREATEST(${pagesTable.updatedAt}, ${lastAt})`,
        ...(last?.userId
          ? {
              authorId: sql`CASE WHEN ${lastAt} > ${pagesTable.updatedAt}
                THEN ${last.userId}::uuid ELSE ${pagesTable.authorId} END`
            }
          : {})
      })
      .where(eq(pagesTable.id, page.id))
      .returning({ updatedAt: pagesTable.updatedAt })
    await WIKI.models.search.indexPage(page.id, page.locale)
    await WIKI.models.pageLinks.refreshForPage(
      { ...page, render: processed.render },
      processed.links
    )
    await WIKI.models.storage.mirrorPage(
      {
        id: page.id,
        siteId: page.siteId,
        actorId: last?.userId ?? undefined,
        locale: page.locale,
        path: page.path,
        contentType: page.contentType
      },
      {
        title: page.title,
        description: page.description ?? '',
        editor: page.editor,
        tags: page.tags ?? [],
        isPublished: page.publishState === 'published',
        createdAt: page.createdAt,
        updatedAt: dated?.updatedAt ?? page.updatedAt,
        content: JSON.stringify(document)
      }
    )
    await WIKI.db
      .update(basesTable)
      .set({ exportedSeq: sql`GREATEST(${basesTable.exportedSeq}, ${seq})` })
      .where(eq(basesTable.id, baseId))
  }

  // ----------------------------------------
  // Settings
  // ----------------------------------------

  /** Lock or unlock the structure. Taken with `manage:pages` on the base, by the route. */
  async setStructureLock(baseId: string, locked: boolean): Promise<void> {
    await WIKI.db
      .update(basesTable)
      .set({ structureLocked: locked })
      .where(eq(basesTable.id, baseId))
    WIKI.collab.baseSettingsChanged(baseId, { structureLocked: locked })
  }

  // ----------------------------------------
  // The page's lifecycle
  // ----------------------------------------

  /** The pages are going to the recycle bin: their bases go with them, kept for a restore. */
  async markDeleted(pageIds: string[]): Promise<void> {
    if (pageIds.length < 1) {
      return
    }
    const rows = await WIKI.db
      .update(basesTable)
      .set({ deletedAt: sql`now()` })
      .where(and(inArray(basesTable.pageId, pageIds), isNull(basesTable.deletedAt)))
      .returning({ id: basesTable.id })
    for (const row of rows) {
      WIKI.collab.baseDeleted(row.id)
    }
  }

  /** A base page that could not be created after all: its base goes, whatever it held. */
  async discardForPage(pageId: string): Promise<void> {
    await WIKI.db.delete(basesTable).where(eq(basesTable.pageId, pageId))
  }

  /** A page came back out of the recycle bin, under the same id: so does its base. */
  async markRestored(pageId: string): Promise<void> {
    await WIKI.db.update(basesTable).set({ deletedAt: null }).where(eq(basesTable.pageId, pageId))
  }

  /**
   * Drop the bases whose page can no longer come back: deleted, and with no deletion left in the page
   * history to restore it from. Run after the history is purged, which is what empties the bin.
   */
  async purgeOrphaned(): Promise<number> {
    const result = await WIKI.db
      .delete(basesTable)
      .where(
        and(
          isNotNull(basesTable.deletedAt),
          sql`NOT EXISTS (SELECT 1 FROM ${pageHistoryTable} h WHERE h."pageId" = ${basesTable.pageId} AND h."action" = 'deleted')`,
          sql`NOT EXISTS (SELECT 1 FROM ${pagesTable} p WHERE p."id" = ${basesTable.pageId})`
        )
      )
    const purged = result.rowCount ?? 0
    if (purged > 0) {
      WIKI.logger.info(`Purged ${purged} base(s) of pages no longer in the recycle bin [ OK ]`)
    }
    return purged
  }
}

/** An object with its keys in order, so that a document written from it is the same every time. */
function sortedKeys<T>(object: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** The tables a list of operations touches. */
function tableIdsOf(ops: BaseOp[]): string[] {
  return [
    ...new Set(ops.map((op) => op.tableId).filter((id): id is string => typeof id === 'string'))
  ]
}

/**
 * An operation as a history lists it: a bulk operation's per-record values replaced by how many there
 * were, unless the history is of one record, which gets that record's own value.
 */
function summarizeOp(op: BaseOp, recordId?: string): BaseOp {
  const summarize = (cells: Record<string, unknown> | undefined) => {
    if (!cells) {
      return undefined
    }
    if (recordId) {
      return recordId in cells ? { [recordId]: cells[recordId] } : {}
    }
    return undefined
  }
  if (op.op === 'field.convert' && op.before?.cells) {
    const count = Object.keys(op.before.cells).length
    return {
      ...op,
      before: { ...op.before, cells: summarize(op.before.cells), count }
    }
  }
  if (op.op === 'field.update' && op.cleared) {
    return { ...op, cleared: summarize(op.cleared), clearedCount: Object.keys(op.cleared).length }
  }
  return op
}

export const bases = new Bases()
