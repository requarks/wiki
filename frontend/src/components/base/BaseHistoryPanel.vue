<template>
  <aside class="base-pane" :aria-label="t('bases.history.title')">
    <header class="base-pane-header">
      <w-icon name="la:history" class="mr-2 opacity-60" />
      <div class="base-pane-title">{{ t('bases.history.title') }}</div>
      <w-btn
        flat
        dense
        round
        size="13px"
        icon="la:times"
        :aria-label="t('common.actions.close')"
        @click="emit('close')" />
    </header>
    <div class="base-history-tabs">
      <w-btn-toggle
        v-model="tab"
        no-caps
        :options="[
          { value: `history`, label: t('bases.history.tab') },
          { value: `trash`, label: t('bases.history.trash') }
        ]" />
      <w-toggle
        v-if="tab === `history`"
        v-model="thisTable"
        dense
        :label="t('bases.history.thisTable')" />
    </div>

    <w-scroll-area class="base-pane-body">
      <!-- ----------------------------- -->
      <!-- History -->
      <!-- ----------------------------- -->
      <div v-if="tab === `history`" class="base-history">
        <div v-if="!loading && entries.length < 1" class="base-pane-empty">
          {{ t('bases.history.none') }}
        </div>
        <div v-for="entry of entries" :key="entry.key" class="base-history-entry">
          <button type="button" class="base-history-head" @click="toggle(entry.key)">
            <w-avatar
              size="26px"
              class="base-history-avatar"
              :style="{ backgroundColor: entry.userId ? collabUserColor(entry.userId) : '#999' }">
              <img
                v-if="entry.userId && baseStore.users[entry.userId]?.hasAvatar"
                :src="`/_user/${entry.userId}/avatar`"
                alt="" />
              <template v-else>{{ initial(entry.userId) }}</template>
            </w-avatar>
            <div class="base-history-who">
              <div>
                <strong>{{
                  entry.userId ? baseStore.nameOf('user', entry.userId) : t('bases.history.someone')
                }}</strong>
                <span v-if="entry.tableId" class="opacity-60">
                  ·
                  {{
                    baseStore.tableById(entry.tableId)?.name ?? t('bases.history.deletedTable')
                  }}</span
                >
                <span v-if="entry.via" class="base-pane-via">{{
                  t(`bases.history.via.${entry.via}`)
                }}</span>
              </div>
              <div class="base-history-when">
                {{ timeAgo(entry.last, ctx.locale) }}
                <template v-if="entry.changes.length > 1">
                  · {{ timeOfDay(entry.first, ctx.locale) }}–{{
                    timeOfDay(entry.last, ctx.locale)
                  }}</template
                >
              </div>
              <div class="base-history-summary">{{ summaryOf(entry) }}</div>
            </div>
            <w-icon
              :name="expanded.has(entry.key) ? `la:angle-up` : `la:angle-down`"
              size="14px"
              class="opacity-50" />
          </button>
          <div v-if="expanded.has(entry.key)" class="base-history-changes">
            <div v-for="change of entry.changes" :key="change.seq" class="base-history-change">
              <base-change-lines :ops="change.ops" />
              <div class="base-history-change-foot">
                <span class="opacity-50"
                  >#{{ change.seq }} · {{ timeOfDay(change.at, ctx.locale) }}</span
                >
                <w-btn
                  v-if="baseStore.rights.canEdit && revertible(change)"
                  flat
                  dense
                  no-caps
                  size="13px"
                  icon="la:undo"
                  :label="t('bases.history.revert')"
                  @click="revert(change)" />
              </div>
            </div>
          </div>
        </div>
        <div v-if="hasMore" class="flex justify-center py-3">
          <w-btn
            flat
            no-caps
            size="13px"
            :loading="loading"
            :label="t('bases.history.older')"
            @click="loadMore" />
        </div>
      </div>

      <!-- ----------------------------- -->
      <!-- Trash -->
      <!-- ----------------------------- -->
      <div v-else class="base-history">
        <div
          v-if="!trash.tables.length && !trash.fields.length && !trash.records.length"
          class="base-pane-empty">
          {{ t('bases.history.trashEmpty') }}
        </div>
        <template v-if="trash.tables.length">
          <div class="base-pane-section px-4">{{ t('bases.history.deletedTables') }}</div>
          <div v-for="item of trash.tables" :key="item.id" class="base-trash-item">
            <w-icon name="la:table" size="16px" class="opacity-60" />
            <div class="flex-1 truncate">{{ item.name }}</div>
            <span class="base-trash-when">{{ timeAgo(item.deletedAt, ctx.locale) }}</span>
            <w-btn
              v-if="baseStore.rights.canEditStructure"
              flat
              dense
              no-caps
              size="13px"
              :label="t('bases.history.restore')"
              @click="restore({ op: `table.restore`, tableId: item.id })" />
          </div>
        </template>
        <template v-if="trash.fields.length">
          <div class="base-pane-section px-4">
            {{ t('bases.history.deletedFields', { table: activeTable?.name }) }}
          </div>
          <div v-for="item of trash.fields" :key="item.id" class="base-trash-item">
            <w-icon :name="FIELD_TYPE_ICONS[item.type]" size="16px" class="opacity-60" />
            <div class="flex-1 truncate">{{ item.name }}</div>
            <span class="base-trash-when">{{ timeAgo(item.deletedAt, ctx.locale) }}</span>
            <w-btn
              v-if="baseStore.rights.canEditStructure"
              flat
              dense
              no-caps
              size="13px"
              :label="t('bases.history.restore')"
              @click="restore({ op: `field.restore`, tableId: item.tableId, fieldId: item.id })" />
          </div>
        </template>
        <template v-if="trash.records.length">
          <div class="base-pane-section px-4">
            {{ t('bases.history.deletedRecords', { table: activeTable?.name }) }}
          </div>
          <div v-for="item of trash.records" :key="item.id" class="base-trash-item">
            <w-icon name="la:file-invoice" size="16px" class="opacity-60" />
            <div class="flex-1 truncate">{{ recordTitle(item) }}</div>
            <span class="base-trash-when">{{ timeAgo(item.deletedAt, ctx.locale) }}</span>
            <w-btn
              v-if="baseStore.rights.canEdit"
              flat
              dense
              no-caps
              size="13px"
              :label="t('bases.history.restore')"
              @click="
                restore({ op: `record.restore`, tableId: item.tableId, recordIds: [item.id] })
              " />
          </div>
        </template>
      </div>
    </w-scroll-area>
  </aside>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatValue } from '@backend/records'

import BaseChangeLines from './BaseChangeLines.vue'

import { collabUserColor } from '@/composables/collab'
import { FIELD_TYPE_ICONS, useFieldContext } from '@/composables/baseRecords'
import { timeAgo, timeOfDay } from '@/helpers/baseTime'

import { baseApiPath, useBaseStore } from '@/stores/base'

/**
 * A base's continuous history and its trash.
 *
 * History is the change log, newest first, grouped for reading as it is in the spec (§7.2): one
 * person's changes to one table within five minutes of each other make one entry. Any change can be
 * reverted — a new change that puts back what it replaced, leaving alone any cell somebody else has
 * changed since — and the revert is undoable like any other edit.
 *
 * The trash is what has been deleted and can be restored: tables, and the active table's fields and
 * records.
 */

const props = defineProps({
  /** The table on screen, whose fields and records the trash lists. */
  tableId: {
    type: String,
    default: null
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const baseStore = useBaseStore()
const { ctx: ctxRef } = useFieldContext()
const ctx = computed(() => ctxRef.value)

const GROUP_MS = 5 * 60 * 1000

const tab = ref('history')
const thisTable = ref(false)
const loading = ref(false)
const hasMore = ref(false)
const changes = ref([])
const expanded = ref(new Set())
const trash = reactive({ tables: [], fields: [], records: [] })

const activeTable = computed(() => baseStore.tableById(props.tableId))

// ----------------------------------------
// History
// ----------------------------------------

async function load({ before = null } = {}) {
  loading.value = true
  try {
    const data = await API_CLIENT.get(baseApiPath(baseStore, '/history'), {
      searchParams: {
        limit: 100,
        ...(before ? { before } : {}),
        ...(thisTable.value && props.tableId ? { tableId: props.tableId } : {})
      }
    }).json()
    changes.value = before ? [...changes.value, ...data.changes] : data.changes
    hasMore.value = data.changes.length === 100
    baseStore.requestNames({ users: data.changes.map((c) => c.userId).filter(Boolean) })
  } catch (err) {
    console.warn(err)
  } finally {
    loading.value = false
  }
}

function loadMore() {
  load({ before: changes.value.at(-1)?.seq })
}

/** Changes as entries: one person, one table, a few minutes. */
const entries = computed(() => {
  const result = []
  for (const change of changes.value) {
    const tableId = singleTable(change)
    const time = Temporal.Instant.from(change.at).epochMilliseconds
    const last = result.at(-1)
    if (
      last &&
      last.userId === change.userId &&
      last.tableId === tableId &&
      last.via === change.via &&
      last.firstMs - time <= GROUP_MS
    ) {
      last.changes.push(change)
      last.first = change.at
      last.firstMs = time
      continue
    }
    result.push({
      key: change.seq,
      userId: change.userId,
      via: change.via,
      tableId,
      changes: [change],
      first: change.at,
      last: change.at,
      firstMs: time
    })
  }
  return result
})

function singleTable(change) {
  const ids = new Set((change.ops ?? []).map((op) => op.tableId).filter(Boolean))
  return ids.size === 1 ? [...ids][0] : null
}

/** "Edited 12 cells in 5 records · added a field", for an entry's head. */
function summaryOf(entry) {
  let cells = 0
  const records = new Set()
  let added = 0
  let deleted = 0
  let structure = 0
  let views = 0
  for (const change of entry.changes) {
    for (const op of change.ops ?? []) {
      if (op.op === 'record.update') {
        cells += Object.keys(op.cells).length
        records.add(op.recordId)
      } else if (op.op === 'record.insert') {
        added++
      } else if (op.op === 'record.delete') {
        deleted += op.recordIds.length
      } else if (op.op.startsWith('view.')) {
        views++
      } else if (op.op.startsWith('field.') || op.op.startsWith('table.')) {
        structure++
      }
    }
  }
  const parts = []
  if (cells) {
    parts.push(t('bases.history.sumCells', { cells, records: records.size }, cells))
  }
  if (added) {
    parts.push(t('bases.history.sumAdded', { count: added }, added))
  }
  if (deleted) {
    parts.push(t('bases.history.sumDeleted', { count: deleted }, deleted))
  }
  if (structure) {
    parts.push(t('bases.history.sumStructure', { count: structure }, structure))
  }
  if (views) {
    parts.push(t('bases.history.sumViews', { count: views }, views))
  }
  return parts.join(' · ')
}

function toggle(key) {
  const set = new Set(expanded.value)
  if (set.has(key)) {
    set.delete(key)
  } else {
    set.add(key)
  }
  expanded.value = set
}

/** A change whose operations came back in full: a conversion's history holds only a count. */
function revertible(change) {
  return (change.ops ?? []).every(
    (op) =>
      !(op.op === 'field.convert' && op.before?.cells === undefined) &&
      !(op.op === 'field.update' && op.clearedCount && !op.cleared) &&
      op.op !== 'base.copy' &&
      op.op !== 'table.duplicate'
  )
}

function revert(change) {
  baseStore.revert(change.ops)
}

function initial(userId) {
  return (baseStore.users[userId]?.name || '?')[0].toUpperCase()
}

// ----------------------------------------
// Trash
// ----------------------------------------

async function loadTrash() {
  try {
    const data = await API_CLIENT.get(baseApiPath(baseStore, '/trash'), {
      searchParams: props.tableId ? { tableId: props.tableId } : {}
    }).json()
    Object.assign(trash, data)
  } catch (err) {
    console.warn(err)
  }
}

function recordTitle(record) {
  const table = baseStore.tableById(record.tableId)
  const primary = table?.fields.find((f) => f.id === table.primaryFieldId)
  return (
    (primary && formatValue(primary, record.cells[primary.id], ctx.value)) ||
    t('bases.record.untitled')
  )
}

function restore(op) {
  baseStore.commit([op])
  // -> The server's answer reloads what was restored; the list follows once it has
  setTimeout(loadTrash, 600)
}

// ----------------------------------------
// Keeping current
// ----------------------------------------

watch(
  [tab, thisTable, () => props.tableId],
  () => (tab.value === 'history' ? load() : loadTrash()),
  { immediate: true }
)

let refreshTimer = null
watch(
  () => baseStore.seq,
  () => {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => (tab.value === 'history' ? load() : loadTrash()), 1200)
  }
)
</script>

<style lang="scss">
.base-history-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.15);
}
.base-history {
  padding-bottom: 24px;
}
.base-history-entry {
  border-bottom: 1px solid rgba(128, 128, 128, 0.12);
}
.base-history-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 16px;
  text-align: left;
  font-size: 0.8rem;
  cursor: pointer;

  &:hover {
    background-color: rgba(128, 128, 128, 0.06);
  }
}
.base-history-avatar {
  flex: none;
  color: #fff;
  font-size: 0.7rem;
}
.base-history-who {
  flex: 1;
  min-width: 0;
}
.base-history-when {
  opacity: 0.6;
  font-size: 0.75rem;
}
.base-history-summary {
  margin-top: 2px;
  font-size: 0.75rem;
  opacity: 0.85;
}
.base-history-changes {
  padding: 0 16px 8px 52px;
}
.base-history-change {
  padding: 6px 0;
  border-top: 1px dashed rgba(128, 128, 128, 0.2);
}
.base-history-change-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.7rem;
}
.base-trash-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 16px;
  font-size: 0.85rem;

  &:hover {
    background-color: rgba(128, 128, 128, 0.06);
  }
}
.base-trash-when {
  opacity: 0.55;
  font-size: 0.75rem;
}
</style>
