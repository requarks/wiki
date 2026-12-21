import { computed } from 'vue'

import { useRecordSource } from '@/composables/recordSource'
import { useCommonStore } from '@/stores/common'
import { useUserStore } from '@/stores/user'

/**
 * What every view of a base's records shares: the context values are formatted, sorted and filtered
 * in, and how each field type and choice colour looks.
 *
 * The context is the reader's — their interface locale for numbers and dates, their time zone for a
 * date with a time and for "today" — and names users and pages the way the base store resolved them,
 * a page the reader may not open as "restricted".
 */
/**
 * @param explicit The record source, for a component mounted outside the page that provides one — a
 *   dialog. See `useRecordSource`.
 */
export function useFieldContext(explicit = null) {
  const source = useRecordSource(explicit)
  const commonStore = useCommonStore()
  const userStore = useUserStore()

  const timeZone = computed(() => {
    try {
      if (userStore.timezone) {
        Temporal.Now.zonedDateTimeISO(userStore.timezone)
        return userStore.timezone
      }
    } catch {}
    return Temporal.Now.timeZoneId()
  })

  const ctx = computed(() => {
    // -> Read so that a name arriving redraws whatever was formatted with the placeholder
    void source.users
    void source.pages
    return {
      locale: commonStore.locale || 'en',
      timeZone: timeZone.value,
      userId: userStore.id ?? null,
      today: Temporal.Now.plainDateISO(timeZone.value).toString(),
      nameOf: (kind, id) => source.nameOf(kind, id),
      idOf: (kind, name) => {
        const lowered = name.trim().toLowerCase()
        const named = kind === 'user' ? source.users : source.pages
        for (const [id, entry] of Object.entries(named)) {
          const label = kind === 'user' ? entry.name : entry.title
          if (label && label.toLowerCase() === lowered) {
            return id
          }
        }
        return null
      }
    }
  })

  return { ctx, timeZone }
}

/** The icon a field type is drawn with, in headers, menus and the field editor. */
export const FIELD_TYPE_ICONS = {
  text: 'la:font',
  longText: 'la:align-left',
  markdown: 'la:markdown',
  number: 'la:hashtag',
  checkbox: 'la:check-square',
  date: 'la:calendar',
  singleSelect: 'la:chevron-circle-down',
  multipleSelect: 'la:list-ul',
  labels: 'la:tags',
  page: 'la:file-alt',
  user: 'la:user',
  url: 'la:link',
  email: 'la:at',
  createdTime: 'la:calendar-plus',
  updatedTime: 'la:calendar-check',
  createdBy: 'la:user-plus',
  updatedBy: 'la:user-edit'
}

/** The order field types are offered in the field editor, grouped as they are listed. */
export const FIELD_TYPE_GROUPS = [
  ['text', 'longText', 'markdown', 'number', 'checkbox', 'date'],
  ['singleSelect', 'multipleSelect', 'labels'],
  ['user', 'page', 'url', 'email'],
  ['createdTime', 'updatedTime', 'createdBy', 'updatedBy']
]

/**
 * The middle tone of each choice colour, for what is drawn in a choice's colour rather than as a
 * chip: a gantt bar, a board lane's edge, a table's tab. The chips' own pale and deep tones are in
 * `RecordCell.vue`.
 */
export const CHOICE_SWATCHES = {
  grey: '#9e9e9e',
  red: '#e53935',
  orange: '#fb8c00',
  yellow: '#fdd835',
  green: '#43a047',
  teal: '#00897b',
  blue: '#1e88e5',
  indigo: '#3949ab',
  purple: '#8e24aa',
  pink: '#d81b60'
}

/** The icon a view type is drawn with. */
export const VIEW_TYPE_ICONS = {
  grid: 'la:th',
  board: 'la:columns',
  gantt: 'la:stream'
}

/** A fresh id for a record, a field, a view or a table: the client names what it adds. */
export function newId() {
  return crypto.randomUUID()
}

/**
 * The values a record added in a view starts with, so that it does not vanish the moment it is made:
 * what the view's filters require where they name one value (`is`, `isAnyOf` with one choice, a
 * ticked checkbox…), and the group it was added in. Only fields that may be written.
 *
 * @param fields The table's fields
 * @param config The view's configuration, as it applies
 * @param groupValues `fieldId -> value` of the group the record is added to
 */
export function defaultCellsFor(fields, config, groupValues = {}) {
  const writable = new Map(
    fields
      .filter((f) => !['createdTime', 'updatedTime', 'createdBy', 'updatedBy'].includes(f.type))
      .map((f) => [f.id, f])
  )
  const cells = {}
  if (config.filters?.op !== 'or') {
    for (const condition of config.filters?.conditions ?? []) {
      const field = writable.get(condition.fieldId)
      if (!field) {
        continue
      }
      const value = condition.value
      const one = Array.isArray(value) && value.length === 1 ? value[0] : null
      switch (condition.operator) {
        case 'is':
        case 'eq':
          if (value !== undefined && value !== '' && typeof value !== 'object') {
            cells[field.id] = value
          }
          break
        case 'contains':
          if (typeof value === 'string' && value) {
            cells[field.id] = value
          }
          break
        case 'isAnyOf':
          if (one && one !== '$me') {
            cells[field.id] = one
          }
          break
        case 'hasAnyOf':
        case 'hasAllOf':
          if (Array.isArray(value) && value.length > 0) {
            cells[field.id] = [...value]
          }
          break
        case 'isChecked':
          cells[field.id] = true
          break
      }
    }
  }
  for (const [fieldId, value] of Object.entries(groupValues)) {
    if (writable.has(fieldId) && value !== undefined && value !== null && value !== '') {
      cells[fieldId] = value
    }
  }
  return cells
}

/** Whether a record has the search text in any of the fields shown, as they are shown. */
export function matchesSearch(record, fields, needle, ctx, formatValue, valueOf) {
  if (!needle) {
    return true
  }
  for (const field of fields) {
    const value = valueOf(field, record)
    if (value === undefined) {
      continue
    }
    if (formatValue(field, value, ctx).toLowerCase().includes(needle)) {
      return true
    }
  }
  return false
}
