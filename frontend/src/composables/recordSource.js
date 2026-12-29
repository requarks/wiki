import { inject, provide } from 'vue'

/**
 * Where the record views get their records from, and send their changes to.
 *
 * The grid, the board, the timeline and the editors in `components/records/` never import the base
 * store: they inject a record source, which the page drawing them provides. A base provides its live
 * session (`stores/base.js`, `PageBase.vue`); structured data will provide the pages of a schema, with
 * changes turned into page saves — the same views over different records (`dev/specs/bases.md` §19).
 *
 * What a source offers, as the views use it:
 *
 * - `recordsOf(tableId)`, `recordById(tableId, recordId)`, `tableById(tableId)` — read, reactive
 * - `commit(ops)` — the operations of `bases.commit`, applied at once and sent
 * - `undo()`, `redo()`, `revert(ops)`
 * - `users`, `pages`, `nameOf(kind, id)`, `requestNames({ users, pages })` — how references are named,
 *   a page the reader may not open as "restricted"
 * - `rights` — `{ canEdit, canEditStructure, canManage, canReadHistory }`
 * - `commentCountOf(recordId)` — optional: how many comments a record has, which the views mark it with
 */
const RECORD_SOURCE = Symbol('recordSource')

export function provideRecordSource(source) {
  provide(RECORD_SOURCE, source)
}

/**
 * The record source above this component — or `explicit`, for a dialog, which `dialog()` mounts in the
 * app's dialog host, outside the page that provides one, and so is handed its source as a prop.
 */
export function useRecordSource(explicit = null) {
  const source = explicit ?? inject(RECORD_SOURCE, null)
  if (!source) {
    throw new Error('A record view needs a record source provided above it (provideRecordSource).')
  }
  return source
}
