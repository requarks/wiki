/**
 * Operations on a base, as the browser applies them to its own copy.
 *
 * The same operations the server commits (`bases.commit` in `backend/models/bases.ts`), in either of
 * their two forms: as the browser STATES them — applied at once, before the server has answered, so
 * that typing never waits on the network — and as the server APPLIED them, which carry what each
 * replaced (`before`) and are what everybody else receives. Applying the second over the first is
 * always safe: the applied form is the stated one with its values normalized.
 *
 * And their inverses, which is what undo sends: always worked out from the APPLIED form, since only
 * the server knows what a conversion or a removed choice actually replaced.
 */

import { comparePositioned, normalizeValue } from '@backend/records'

/** Every operation that cannot be applied here and has the touched tables reloaded instead. */
export const RELOADING_OPS = ['field.convert', 'table.duplicate', 'table.restore', 'base.copy']

/**
 * Apply one operation to the base's local state.
 *
 * `state` is what `stores/base.js` keeps: `tables` (the structure, each table with sorted `fields`
 * and `views`), `records` (a Map per loaded table, by record id), and `graveyard`, which holds what a
 * local delete took away so that undoing it before the server answers has something to put back.
 *
 * @param {object} state
 * @param {object} op
 * @param {object} [meta] `{ userId, at }` of the change, for the records' system fields
 * @returns {string[]} The tables whose records changed, or `['*reload:<tableId>']` markers for an
 *   operation that has to be reloaded instead
 */
export function applyOp(state, op, meta = {}) {
  const table = state.tables.find((t) => t.id === op.tableId)
  const records = state.records.get(op.tableId)
  switch (op.op) {
    case 'record.insert': {
      if (!records) {
        return []
      }
      records.set(op.recordId, {
        id: op.recordId,
        position: op.position,
        cells: { ...op.cells },
        createdAt: meta.at ?? new Date().toISOString(),
        createdBy: meta.userId ?? null,
        updatedAt: meta.at ?? new Date().toISOString(),
        updatedBy: meta.userId ?? null
      })
      return [op.tableId]
    }
    case 'record.update': {
      const record = records?.get(op.recordId)
      if (!record) {
        return []
      }
      const cells = { ...record.cells }
      for (const [fieldId, value] of Object.entries(op.cells)) {
        if (value === null || value === undefined) {
          delete cells[fieldId]
        } else {
          cells[fieldId] = value
        }
      }
      // -> A new object, so that whatever drew the old one sees a different record
      records.set(op.recordId, {
        ...record,
        cells,
        updatedAt: meta.at ?? record.updatedAt,
        updatedBy: meta.userId ?? record.updatedBy
      })
      return [op.tableId]
    }
    case 'record.move': {
      const record = records?.get(op.recordId)
      if (!record) {
        return []
      }
      records.set(op.recordId, { ...record, position: op.position })
      return [op.tableId]
    }
    case 'record.delete': {
      if (!records) {
        return []
      }
      for (const id of op.recordIds) {
        const record = records.get(id)
        if (record) {
          state.graveyard.set(id, record)
          records.delete(id)
        }
      }
      return [op.tableId]
    }
    case 'record.restore': {
      if (!records) {
        return []
      }
      // -> Only what this browser itself deleted is known here; anything else is reloaded
      const missing = op.recordIds.filter((id) => !records.has(id) && !state.graveyard.has(id))
      for (const id of op.recordIds) {
        const record = state.graveyard.get(id)
        if (record) {
          records.set(id, record)
          state.graveyard.delete(id)
        }
      }
      return missing.length > 0 ? [`*reload:${op.tableId}`] : [op.tableId]
    }
    case 'field.insert': {
      if (!table || table.fields.some((f) => f.id === op.field.id)) {
        return []
      }
      table.fields = [...table.fields, { ...op.field, position: op.position }].sort(
        comparePositioned
      )
      return []
    }
    case 'field.update': {
      const field = table?.fields.find((f) => f.id === op.fieldId)
      if (!field) {
        return []
      }
      Object.assign(field, pickDefined(op, ['name', 'description', 'options']))
      // -> A choice taken away is taken out of the cells holding it, as the server did
      if (op.cleared && records) {
        for (const recordId of Object.keys(op.cleared)) {
          const record = records.get(recordId)
          if (!record) {
            continue
          }
          const cells = { ...record.cells }
          let value
          try {
            const current = cells[field.id]
            const choices = new Set((field.options.choices ?? []).map((c) => c.id))
            value = normalizeValue(
              field,
              Array.isArray(current)
                ? current.filter((id) => choices.has(id))
                : choices.has(current)
                  ? current
                  : null
            )
          } catch {
            value = undefined
          }
          if (value === undefined) {
            delete cells[field.id]
          } else {
            cells[field.id] = value
          }
          records.set(recordId, { ...record, cells })
        }
        return [op.tableId]
      }
      return []
    }
    case 'field.move': {
      const field = table?.fields.find((f) => f.id === op.fieldId)
      if (!field) {
        return []
      }
      field.position = op.position
      table.fields = [...table.fields].sort(comparePositioned)
      return []
    }
    case 'field.delete': {
      if (!table) {
        return []
      }
      const field = table.fields.find((f) => f.id === op.fieldId)
      if (field) {
        state.graveyard.set(field.id, field)
      }
      table.fields = table.fields.filter((f) => f.id !== op.fieldId)
      return []
    }
    case 'field.restore': {
      if (!table) {
        return []
      }
      const field = op.field
        ? { ...op.field, position: op.position }
        : state.graveyard.get(op.fieldId)
      if (!field) {
        return [`*reload:${op.tableId}`]
      }
      if (!table.fields.some((f) => f.id === field.id)) {
        table.fields = [...table.fields, field].sort(comparePositioned)
      }
      return []
    }
    case 'table.insert': {
      if (state.tables.some((t) => t.id === op.tableId)) {
        return []
      }
      const { position: fieldPosition, ...primary } = op.primaryField
      const { position: viewPosition, ...view } = op.view
      state.tables = [
        ...state.tables,
        {
          id: op.tableId,
          name: op.name,
          color: op.color ?? 'grey',
          position: op.position,
          primaryFieldId: op.primaryField.id,
          fields: [{ ...primary, position: fieldPosition ?? 'a0' }],
          views: [{ ...view, position: viewPosition ?? 'a0' }]
        }
      ].sort(comparePositioned)
      state.records.set(op.tableId, new Map())
      return [op.tableId]
    }
    case 'table.update': {
      if (!table) {
        return []
      }
      Object.assign(table, pickDefined(op, ['name', 'color', 'primaryFieldId']))
      return []
    }
    case 'table.move': {
      if (!table) {
        return []
      }
      table.position = op.position
      state.tables = [...state.tables].sort(comparePositioned)
      return []
    }
    case 'table.delete': {
      if (!table) {
        return []
      }
      state.graveyard.set(table.id, table)
      state.tables = state.tables.filter((t) => t.id !== op.tableId)
      return []
    }
    case 'view.insert': {
      if (!table || table.views.some((v) => v.id === op.view.id)) {
        return []
      }
      table.views = [...table.views, { ...op.view, position: op.position }].sort(comparePositioned)
      return []
    }
    case 'view.update': {
      const view = table?.views.find((v) => v.id === op.viewId)
      if (!view) {
        return []
      }
      Object.assign(view, pickDefined(op, ['name', 'config']))
      return []
    }
    case 'view.move': {
      const view = table?.views.find((v) => v.id === op.viewId)
      if (!view) {
        return []
      }
      view.position = op.position
      table.views = [...table.views].sort(comparePositioned)
      return []
    }
    case 'view.delete': {
      if (!table) {
        return []
      }
      const view = table.views.find((v) => v.id === op.viewId)
      if (view) {
        state.graveyard.set(view.id, view)
      }
      table.views = table.views.filter((v) => v.id !== op.viewId)
      return []
    }
    case 'view.restore': {
      if (!table) {
        return []
      }
      const view = op.view ? { ...op.view, position: op.position } : state.graveyard.get(op.viewId)
      if (view && !table.views.some((v) => v.id === view.id)) {
        table.views = [...table.views, view].sort(comparePositioned)
      }
      return []
    }
  }
  // -> A conversion, a duplicate, a restored table: what it did is reloaded rather than replayed
  if (RELOADING_OPS.includes(op.op)) {
    return [`*reload:${op.tableId ?? '*'}`]
  }
  return []
}

function pickDefined(source, keys) {
  const result = {}
  for (const key of keys) {
    if (source[key] !== undefined) {
      result[key] = source[key]
    }
  }
  return result
}

/**
 * The operations that undo a change, from its operations AS APPLIED, last first.
 *
 * Undoing a conversion converts back and then puts every value it replaced back; undoing the removal
 * of a choice gives the field its choices back and then the cells their values.
 */
export function inverseOps(applied) {
  const result = []
  for (const op of [...applied].reverse()) {
    switch (op.op) {
      case 'record.insert':
        result.push({ op: 'record.delete', tableId: op.tableId, recordIds: [op.recordId] })
        break
      case 'record.update':
        result.push({
          op: 'record.update',
          tableId: op.tableId,
          recordId: op.recordId,
          cells: op.before
        })
        break
      case 'record.move':
        result.push({
          op: 'record.move',
          tableId: op.tableId,
          recordId: op.recordId,
          position: op.before.position
        })
        break
      case 'record.delete':
        result.push({ op: 'record.restore', tableId: op.tableId, recordIds: op.recordIds })
        break
      case 'record.restore':
        result.push({ op: 'record.delete', tableId: op.tableId, recordIds: op.recordIds })
        break
      case 'field.insert':
        result.push({ op: 'field.delete', tableId: op.tableId, fieldId: op.field.id })
        break
      case 'field.update':
        result.push({ op: 'field.update', tableId: op.tableId, fieldId: op.fieldId, ...op.before })
        for (const [recordId, value] of Object.entries(op.cleared ?? {})) {
          result.push({
            op: 'record.update',
            tableId: op.tableId,
            recordId,
            cells: { [op.fieldId]: value }
          })
        }
        break
      case 'field.convert':
        result.push({
          op: 'field.convert',
          tableId: op.tableId,
          fieldId: op.fieldId,
          type: op.before.type,
          options: op.before.options
        })
        for (const [recordId, value] of Object.entries(op.before.cells ?? {})) {
          result.push({
            op: 'record.update',
            tableId: op.tableId,
            recordId,
            cells: { [op.fieldId]: value }
          })
        }
        break
      case 'field.move':
        result.push({
          op: 'field.move',
          tableId: op.tableId,
          fieldId: op.fieldId,
          position: op.before.position
        })
        break
      case 'field.delete':
        result.push({ op: 'field.restore', tableId: op.tableId, fieldId: op.fieldId })
        break
      case 'field.restore':
        result.push({ op: 'field.delete', tableId: op.tableId, fieldId: op.fieldId })
        break
      case 'table.insert':
      case 'table.duplicate':
        result.push({ op: 'table.delete', tableId: op.tableId })
        break
      case 'table.update':
        result.push({ op: 'table.update', tableId: op.tableId, ...op.before })
        break
      case 'table.move':
        result.push({ op: 'table.move', tableId: op.tableId, position: op.before.position })
        break
      case 'table.delete':
        result.push({ op: 'table.restore', tableId: op.tableId })
        break
      case 'table.restore':
        result.push({ op: 'table.delete', tableId: op.tableId })
        break
      case 'view.insert':
        result.push({ op: 'view.delete', tableId: op.tableId, viewId: op.view.id })
        break
      case 'view.update':
        result.push({ op: 'view.update', tableId: op.tableId, viewId: op.viewId, ...op.before })
        break
      case 'view.move':
        result.push({
          op: 'view.move',
          tableId: op.tableId,
          viewId: op.viewId,
          position: op.before.position
        })
        break
      case 'view.delete':
        result.push({ op: 'view.restore', tableId: op.tableId, viewId: op.viewId })
        break
      case 'view.restore':
        result.push({ op: 'view.delete', tableId: op.tableId, viewId: op.viewId })
        break
    }
  }
  return result
}

/** The cells a list of operations writes, as `recordId:fieldId` keys — what is pending while it is sent. */
export function cellKeysOf(ops) {
  const keys = []
  for (const op of ops) {
    if (op.op === 'record.update') {
      for (const fieldId of Object.keys(op.cells)) {
        keys.push(`${op.recordId}:${fieldId}`)
      }
    } else if (op.op === 'record.move') {
      keys.push(`${op.recordId}:$position`)
    }
  }
  return keys
}
