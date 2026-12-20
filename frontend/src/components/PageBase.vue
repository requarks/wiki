<template>
  <div ref="root" class="page-base">
    <!--
      The page's header and the base-wide controls, in place of the page header and actions rail,
      which the page view leaves out for a base (`pages/Index.vue`). Ahead of the states below: the
      page is known before its tables are.
    -->
    <base-page-header
      :history-open="panel === `history`"
      @toggle-history="togglePanel(`history`)"
      @export-csv="exportCsv"
      @import-csv="importCsv" />
    <!-- ----------------------------- -->
    <!-- Loading, and what stops a base from opening -->
    <!-- ----------------------------- -->
    <div
      v-if="baseStore.status === `loading` || baseStore.status === `idle`"
      class="page-base-state">
      <w-spinner size="32px" color="primary" />
    </div>
    <div
      v-else-if="
        [`deleted`, `forbidden`, `error`].includes(baseStore.status) && !baseStore.tables.length
      "
      class="page-base-state">
      <w-icon
        :name="baseStore.status === `error` ? `la:exclamation-circle` : `la:ban`"
        size="40px"
        class="opacity-40" />
      <div class="mt-2">{{ t(`bases.status.${baseStore.status}`) }}</div>
      <w-btn
        v-if="baseStore.status === `error`"
        class="mt-3"
        flat
        no-caps
        color="primary"
        :label="t('bases.retry')"
        @click="open" />
    </div>

    <template v-else>
      <!-- ----------------------------- -->
      <!-- Tables -->
      <!-- ----------------------------- -->
      <!--
        The page's Article / Talk / Links strip (`.page-view-tabs` in `PageViewTabs.vue`, loaded with
        the page view), with the tabs at the start of the line rather than the end: the active table is
        cut out of the strip in the colour of what is under it, so the strip reads as the top level and
        the views below as inside the table. Its classes rather than the component, whose tabs are the
        page's three views.
      -->
      <div class="page-view-tabs page-base-tabs" role="tablist" :aria-label="t('bases.tables')">
        <div class="page-base-tabs-scroll">
          <div
            v-for="table of baseStore.tables"
            :key="table.id"
            class="page-view-tab page-base-tab"
            :class="{
              'is-active': table.id === activeTableId,
              'is-drop-target': dragOverTableId === table.id
            }"
            :style="{ '--tab-color': CHOICE_SWATCHES[table.color] }"
            role="tab"
            :aria-selected="table.id === activeTableId"
            tabindex="0"
            :draggable="canEditStructure"
            @click="selectTable(table.id)"
            @keydown.enter="selectTable(table.id)"
            @dblclick="startRenameTable(table)"
            @dragstart="onTableDragStart($event, table)"
            @dragover="onTableDragOver($event, table)"
            @dragleave="dragOverTableId = null"
            @drop="onTableDrop($event, table)">
            <span class="page-base-tab-color" aria-hidden="true" />
            <input
              v-if="renaming?.kind === `table` && renaming.id === table.id"
              v-model="renaming.name"
              class="page-base-rename"
              :aria-label="t('bases.table.rename')"
              @click.stop
              @keydown.enter.stop="finishRename"
              @keydown.escape.stop="renaming = null"
              @blur="finishRename" />
            <span v-else class="page-base-tab-name">{{ table.name }}</span>
            <w-avatar
              v-for="peer of peersIn(table.id)"
              :key="peer.clientId"
              size="16px"
              class="page-base-tab-peer"
              :style="{ backgroundColor: peer.user.color }">
              {{ (peer.user.name || '?')[0].toUpperCase() }}
            </w-avatar>
            <button
              v-if="canEditStructure"
              type="button"
              class="page-base-tab-menu"
              :aria-label="t('bases.table.menu')"
              @click.stop>
              <w-icon name="la:angle-down" size="12px" />
              <w-menu class="translucent-menu" auto-close content-class="base-menu">
                <w-list dense style="min-width: 220px">
                  <w-item clickable @click="startRenameTable(table)">
                    <w-item-section avatar><w-icon name="la:pen" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.table.rename') }}</w-item-section>
                  </w-item>
                  <w-item>
                    <w-item-section avatar><w-icon name="la:palette" size="16px" /></w-item-section>
                    <w-item-section>
                      <div class="page-base-palette">
                        <button
                          v-for="color of CHOICE_COLORS"
                          :key="color"
                          type="button"
                          class="page-base-swatch"
                          :class="{ 'is-current': table.color === color }"
                          :style="{ backgroundColor: CHOICE_SWATCHES[color] }"
                          :aria-label="color"
                          @click="setTableColor(table, color)" />
                      </div>
                    </w-item-section>
                  </w-item>
                  <w-item clickable @click="duplicateTable(table, false)">
                    <w-item-section avatar><w-icon name="la:clone" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.table.duplicateStructure') }}</w-item-section>
                  </w-item>
                  <w-item clickable @click="duplicateTable(table, true)">
                    <w-item-section avatar><w-icon name="la:copy" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.table.duplicateAll') }}</w-item-section>
                  </w-item>
                  <w-separator class="my-2" inset />
                  <w-item
                    clickable
                    :disabled="baseStore.tables.length < 2"
                    @click="deleteTable(table)">
                    <w-item-section avatar
                      ><w-icon name="la:trash" size="16px" color="negative"
                    /></w-item-section>
                    <w-item-section class="text-negative">{{
                      t('bases.table.delete')
                    }}</w-item-section>
                  </w-item>
                </w-list>
              </w-menu>
            </button>
          </div>
          <w-btn
            v-if="canEditStructure"
            class="page-base-tabs-add"
            flat
            dense
            round
            size="13px"
            icon="la:plus"
            :aria-label="t('bases.table.add')"
            @click="addTable">
            <w-tooltip>{{ t('bases.table.add') }}</w-tooltip>
          </w-btn>
        </div>
      </div>

      <!-- ----------------------------- -->
      <!-- The view's toolbar -->
      <!-- ----------------------------- -->
      <!--
        One bar for the open view, on the surface the open table's tab is cut out of, so the two read
        as one piece: the table, then what is shown of it. The view is picked at its start, and what
        shapes it follows -- then search and adding a record at its end.
      -->
      <div v-if="activeTable && activeView" class="page-base-toolbar">
        <!--
          The view picker: every view of the table, and for whoever may change the structure, what is
          done to the open one and adding another. A dropdown rather than a row of tabs, which ran out
          of room at five or six views and was a third row of buttons over the records.
        -->
        <input
          v-if="renaming?.kind === `view` && renaming.id === activeView.id"
          v-model="renaming.name"
          class="page-base-rename page-base-viewpicker-rename"
          :aria-label="t('bases.viewMenu.rename')"
          @keydown.enter.stop="finishRename"
          @keydown.escape.stop="renaming = null"
          @blur="finishRename" />
        <button
          v-else
          type="button"
          class="page-base-viewpicker"
          :aria-label="`${t('bases.views')}: ${activeView.name}`">
          <w-icon :name="VIEW_TYPE_ICONS[activeView.type]" size="16px" />
          <span class="page-base-viewpicker-name">{{ activeView.name }}</span>
          <!-- -> This reader has made the view their own; reset from the menu -->
          <span v-if="hasOverride" class="page-base-viewpicker-mark">
            <w-tooltip>{{ t('bases.view.yours') }}</w-tooltip>
          </span>
          <w-icon name="la:angle-down" size="12px" class="opacity-60" />
          <w-menu
            class="translucent-menu"
            auto-close
            anchor="bottom left"
            self="top left"
            content-class="base-menu">
            <w-list dense style="width: 280px">
              <w-item
                v-for="view of activeTable.views"
                :key="view.id"
                clickable
                :active="view.id === activeView.id"
                @click="selectView(view.id)">
                <w-item-section avatar
                  ><w-icon :name="VIEW_TYPE_ICONS[view.type]" size="16px"
                /></w-item-section>
                <w-item-section class="truncate">{{ view.name }}</w-item-section>
              </w-item>
              <template v-if="hasOverride">
                <w-separator class="my-2" inset />
                <w-item clickable @click="resetOverride">
                  <w-item-section avatar><w-icon name="la:undo-alt" size="16px" /></w-item-section>
                  <w-item-section>
                    <w-item-label>{{ t('bases.view.resetToShared') }}</w-item-label>
                    <w-item-label caption>{{ t('bases.view.yoursHint') }}</w-item-label>
                  </w-item-section>
                </w-item>
              </template>
              <template v-if="canEditStructure">
                <w-separator class="my-2" inset />
                <w-item clickable @click="startRenameView(activeView)">
                  <w-item-section avatar><w-icon name="la:pen" size="16px" /></w-item-section>
                  <w-item-section>{{ t('bases.viewMenu.rename') }}</w-item-section>
                </w-item>
                <w-item clickable @click="duplicateView(activeView)">
                  <w-item-section avatar><w-icon name="la:clone" size="16px" /></w-item-section>
                  <w-item-section>{{ t('bases.viewMenu.duplicate') }}</w-item-section>
                </w-item>
                <w-item
                  clickable
                  :disabled="activeTable.views.length < 2"
                  @click="deleteView(activeView)">
                  <w-item-section avatar
                    ><w-icon name="la:trash" size="16px" color="negative"
                  /></w-item-section>
                  <w-item-section class="text-negative">{{
                    t('bases.viewMenu.delete')
                  }}</w-item-section>
                </w-item>
                <w-separator class="my-2" inset />
                <div class="base-menu-heading">{{ t('bases.viewMenu.add') }}</div>
                <w-item v-for="type of VIEW_TYPES" :key="type" clickable @click="addView(type)">
                  <w-item-section avatar
                    ><w-icon :name="VIEW_TYPE_ICONS[type]" size="16px"
                  /></w-item-section>
                  <w-item-section>{{ t(`bases.viewTypes.${type}`) }}</w-item-section>
                </w-item>
              </template>
            </w-list>
          </w-menu>
        </button>
        <span class="page-base-toolbar-sep" aria-hidden="true" />
        <record-view-controls
          ref="controls"
          :table="activeTable"
          :view="activeView"
          :config="effectiveConfig"
          @update-config="updateConfig" />
        <w-space />
        <!--
          Search as a magnifier until it is wanted -- clicked, or Ctrl+F inside the base -- and open
          for as long as it holds something.
        -->
        <w-input
          v-if="searchOpen || search"
          ref="searchInput"
          v-model="search"
          class="page-base-search"
          dense
          hide-bottom-space
          clearable
          :placeholder="t('bases.search')"
          @blur="onSearchBlur"
          @keydown.escape="closeSearch">
          <template #prepend><w-icon name="la:search" size="16px" /></template>
        </w-input>
        <w-btn
          v-else
          class="page-base-search-btn"
          flat
          dense
          size="13px"
          padding="4px 6px"
          icon="la:search"
          :aria-label="t('bases.search')"
          @click="openSearch">
          <w-tooltip>{{ t('bases.search') }}</w-tooltip>
        </w-btn>
        <w-btn
          v-if="canEdit && activeView.type !== `board`"
          unelevated
          dense
          no-caps
          size="13px"
          padding="4px 12px"
          color="primary"
          icon="la:plus"
          :label="t('bases.record.add')"
          @click="addRecord" />
      </div>

      <!-- What cannot be done here, said before anybody tries -->
      <div v-if="baseStore.editLocked" class="page-base-notice">
        <w-icon name="la:lock" class="mr-2" />{{ t('bases.editLocked') }}
      </div>
      <div
        v-else-if="baseStore.structureLocked && baseStore.rights.canEdit && !canEditStructure"
        class="page-base-notice is-soft">
        <w-icon name="la:lock" class="mr-2" />{{ t('bases.structureLocked') }}
      </div>

      <!-- ----------------------------- -->
      <!-- The view -->
      <!-- ----------------------------- -->
      <div class="page-base-body">
        <div v-if="activeTable && !baseStore.isLoaded(activeTable.id)" class="page-base-state">
          <w-spinner size="28px" color="primary" />
        </div>
        <template v-else-if="activeTable && activeView">
          <record-grid
            v-if="activeView.type === `grid`"
            ref="grid"
            :table="activeTable"
            :view="activeView"
            :config="effectiveConfig"
            :search="search"
            :can-edit="canEdit"
            :can-edit-structure="canEditStructure"
            @open-record="openRecord"
            @edit-field="editField"
            @add-field="addField"
            @delete-field="deleteField"
            @filter-by="filterBy"
            @update-config="updateConfig" />
          <record-board
            v-else-if="activeView.type === `board`"
            :table="activeTable"
            :view="activeView"
            :config="effectiveConfig"
            :search="search"
            :can-edit="canEdit"
            :can-edit-structure="canEditStructure"
            @open-record="openRecord"
            @update-config="updateConfig" />
          <record-gantt
            v-else-if="activeView.type === `gantt`"
            :table="activeTable"
            :view="activeView"
            :config="effectiveConfig"
            :search="search"
            :can-edit="canEdit"
            :can-edit-structure="canEditStructure"
            @open-record="openRecord"
            @update-config="updateConfig" />
        </template>

        <base-record-panel
          v-if="openRecordId && activeTable"
          :key="openRecordId"
          :table-id="activeTable.id"
          :record-id="openRecordId"
          :config="effectiveConfig"
          @close="closeRecord" />
        <base-history-panel
          v-else-if="panel === `history`"
          :table-id="activeTable?.id"
          @close="panel = null" />
      </div>
    </template>
  </div>
</template>

<script setup>
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import {
  applyView,
  CHOICE_COLORS,
  formatValue,
  normalizeViewConfig,
  positionAt,
  valueOf,
  VIEW_TYPES,
  visibleFields
} from '@backend/records'

import BasePageHeader from '@/components/base/BasePageHeader.vue'
import BaseHistoryPanel from '@/components/base/BaseHistoryPanel.vue'
import BaseRecordPanel from '@/components/base/BaseRecordPanel.vue'
import RecordBoard from '@/components/records/RecordBoard.vue'
import RecordGantt from '@/components/records/RecordGantt.vue'
import RecordGrid from '@/components/records/RecordGrid.vue'
import RecordViewControls from '@/components/records/RecordViewControls.vue'

import { confirm, dialog } from '@/composables/dialog'
import { provideRecordSource } from '@/composables/recordSource'
import { CHOICE_SWATCHES, newId, useFieldContext, VIEW_TYPE_ICONS } from '@/composables/baseRecords'
import { downloadText, toDelimited } from '@/helpers/baseClipboard'

import { useBaseStore } from '@/stores/base'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'

/**
 * A base, on its page: tables as tabs along the top, each table's views under them, and the view
 * itself — a grid, a board or a gantt — edited in place, live, with no save. `dev/specs/bases.md` is
 * the design; `stores/base.js` is the live session and `components/records/` the views.
 *
 * The URL says where the reader is (`?table=`, `?view=`, `?record=`), so that a link can point at a
 * view or a record.
 *
 * **A view is shared.** Whoever may change the base's structure changes a view for everybody, as
 * Airtable does. Anybody else may still sort, filter, group and hide fields — for themselves: their
 * adjustments are kept in this browser, over the view, and marked as theirs with a way back.
 */

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const baseStore = useBaseStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()
// -> The views below read their records from the base, through the record source they inject
provideRecordSource(baseStore)
// -> Its own context from the store itself: what a component provides, it cannot inject
const { ctx } = useFieldContext(baseStore)

const grid = ref(null)
const controls = ref(null)
const search = ref('')
const searchOpen = ref(false)
const searchInput = ref(null)
const root = ref(null)

function openSearch() {
  searchOpen.value = true
  nextTick(() => searchInput.value?.focus())
}

// -> Back to the magnifier once left empty; a search with something in it stays where it can be seen
function onSearchBlur() {
  if (!search.value) {
    searchOpen.value = false
  }
}

function closeSearch() {
  search.value = ''
  searchOpen.value = false
}
const panel = ref(null)
const renaming = ref(null)
const dragOverTableId = ref(null)
/** This reader's own adjustments, by view id, as kept in this browser. */
const overrides = ref({})

const canEdit = computed(() => baseStore.rights.canEdit)
const canEditStructure = computed(() => baseStore.rights.canEditStructure)

// ----------------------------------------
// Where the reader is
// ----------------------------------------

const activeTableId = computed(() => {
  const asked = route.query.table
  return baseStore.tables.find((t) => t.id === asked)?.id ?? baseStore.tables[0]?.id ?? null
})
const activeTable = computed(() => baseStore.tableById(activeTableId.value))
const activeView = computed(() => {
  const views = activeTable.value?.views ?? []
  return views.find((v) => v.id === route.query.view) ?? views[0] ?? null
})
const openRecordId = computed(() =>
  typeof route.query.record === 'string' ? route.query.record : null
)

function setQuery(patch) {
  const query = { ...route.query, ...patch }
  for (const key of Object.keys(query)) {
    if (query[key] === null || query[key] === undefined) {
      delete query[key]
    }
  }
  router.replace({ query, hash: route.hash })
}

function selectTable(id) {
  if (id !== activeTableId.value) {
    setQuery({ table: id, view: null, record: null })
  }
}

function selectView(id) {
  setQuery({ view: id, record: null })
}

function openRecord(id) {
  panel.value = null
  setQuery({ table: activeTableId.value, record: id })
}

function closeRecord() {
  setQuery({ record: null })
}

function togglePanel(name) {
  panel.value = panel.value === name ? null : name
  if (panel.value) {
    setQuery({ record: null })
  }
}

watch(activeTableId, (id) => {
  if (id) {
    baseStore.ensureTable(id)
  }
})

watch([activeTableId, activeView], () => {
  baseStore.setPresence({
    tableId: activeTableId.value,
    viewId: activeView.value?.id ?? null,
    selection: null
  })
})

function peersIn(tableId) {
  return baseStore.peers.filter((p) => p.tableId === tableId).slice(0, 3)
}

// ----------------------------------------
// Opening
// ----------------------------------------

function open() {
  baseStore.setTranslator(t)
  baseStore.open({ siteId: siteStore.id, pageId: pageStore.id, tableId: route.query.table ?? null })
}

onMounted(open)
watch(
  () => pageStore.id,
  (id, previous) => {
    if (id && id !== previous && pageStore.editor === 'base') {
      open()
    }
  }
)
onBeforeUnmount(() => baseStore.close())

// -> The last change, named, for the page's top bar (`pageStore.baseLastEdit`)
watch(
  () => {
    const change = baseStore.lastChange
    return change
      ? {
          pageId: baseStore.pageId,
          at: change.at,
          name: change.userId ? baseStore.nameOf('user', change.userId) : ''
        }
      : null
  },
  (edit) => {
    pageStore.baseLastEdit = edit
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  pageStore.baseLastEdit = null
})

// ----------------------------------------
// The view's configuration: shared, or this reader's own
// ----------------------------------------

function overrideKey(viewId) {
  return `base:${baseStore.baseId}:view:${viewId}`
}

function loadOverride(viewId) {
  if (!viewId || overrides.value[viewId] !== undefined) {
    return
  }
  try {
    const stored = JSON.parse(localStorage.getItem(overrideKey(viewId)) ?? 'null')
    overrides.value = { ...overrides.value, [viewId]: stored }
  } catch {
    overrides.value = { ...overrides.value, [viewId]: null }
  }
}

watch(() => activeView.value?.id, loadOverride, { immediate: true })

const hasOverride = computed(
  () => !canEditStructure.value && Boolean(activeView.value && overrides.value[activeView.value.id])
)

const effectiveConfig = computed(() => {
  const view = activeView.value
  if (!view) {
    return null
  }
  const own = canEditStructure.value ? null : overrides.value[view.id]
  if (!own) {
    return view.config
  }
  return normalizeViewConfig({ ...view.config, ...own }, activeTable.value.fields)
})

/** A change to the view: everybody's, where this reader may change it, else theirs alone. */
function updateConfig(patch) {
  const view = activeView.value
  if (!view) {
    return
  }
  if (canEditStructure.value) {
    const config = normalizeViewConfig({ ...view.config, ...patch }, activeTable.value.fields)
    baseStore.commit([
      { op: 'view.update', tableId: activeTable.value.id, viewId: view.id, config }
    ])
    return
  }
  const own = { ...overrides.value[view.id], ...patch }
  overrides.value = { ...overrides.value, [view.id]: own }
  try {
    localStorage.setItem(overrideKey(view.id), JSON.stringify(own))
  } catch {}
}

function resetOverride() {
  const view = activeView.value
  overrides.value = { ...overrides.value, [view.id]: null }
  try {
    localStorage.removeItem(overrideKey(view.id))
  } catch {}
}

// ----------------------------------------
// Tables
// ----------------------------------------

function uniqueName(base, taken) {
  const lowered = new Set(taken.map((name) => name.toLowerCase()))
  let name = base
  for (let n = 2; lowered.has(name.toLowerCase()); n++) {
    name = `${base} ${n}`
  }
  return name
}

function addTable() {
  const tables = baseStore.tables
  const id = newId()
  const name = uniqueName(
    t('bases.table.defaultName', { n: tables.length + 1 }),
    tables.map((x) => x.name)
  )
  baseStore.commit([
    {
      op: 'table.insert',
      tableId: id,
      name,
      color: CHOICE_COLORS[tables.length % CHOICE_COLORS.length],
      position: positionAt(tables, tables.length - 1),
      primaryField: {
        id: newId(),
        name: t('bases.field.defaultName'),
        type: 'text',
        position: 'a0'
      },
      view: {
        id: newId(),
        name: t('bases.viewTypes.grid'),
        type: 'grid',
        // -> Normalized here as the server will, so that it is drawn right before the server answers
        config: normalizeViewConfig({}, []),
        position: 'a0'
      }
    }
  ])
  setQuery({ table: id, view: null, record: null })
}

function startRenameTable(table) {
  if (canEditStructure.value) {
    renaming.value = { kind: 'table', id: table.id, name: table.name }
    focusRename()
  }
}

function startRenameView(view) {
  if (canEditStructure.value) {
    renaming.value = { kind: 'view', id: view.id, name: view.name }
    focusRename()
  }
}

/** Into the name being edited, all of it selected, as a rename anywhere else starts. */
function focusRename() {
  nextTick(() => {
    const input = root.value?.querySelector('.page-base-rename')
    input?.focus()
    input?.select()
  })
}

function finishRename() {
  const current = renaming.value
  renaming.value = null
  const name = current?.name?.trim()
  if (!current || !name) {
    return
  }
  if (current.kind === 'table') {
    if (name !== baseStore.tableById(current.id)?.name) {
      baseStore.commit([{ op: 'table.update', tableId: current.id, name }])
    }
  } else if (name !== activeTable.value?.views.find((v) => v.id === current.id)?.name) {
    baseStore.commit([
      { op: 'view.update', tableId: activeTable.value.id, viewId: current.id, name }
    ])
  }
}

function setTableColor(table, color) {
  baseStore.commit([{ op: 'table.update', tableId: table.id, color }])
}

function duplicateTable(table, withRecords) {
  const tables = baseStore.tables
  const index = tables.findIndex((x) => x.id === table.id)
  const id = newId()
  baseStore.commit([
    {
      op: 'table.duplicate',
      sourceTableId: table.id,
      tableId: id,
      name: uniqueName(
        t('bases.table.copyName', { name: table.name }),
        tables.map((x) => x.name)
      ),
      position: positionAt(tables, index),
      withRecords
    }
  ])
  setQuery({ table: id, view: null, record: null })
}

function deleteTable(table) {
  confirm({
    title: t('bases.table.deleteTitle'),
    cancel: true,
    message: t('bases.table.deleteMessage', { name: table.name }),
    color: 'negative',
    okLabel: t('bases.table.delete')
  }).onOk(() => {
    baseStore.commit([{ op: 'table.delete', tableId: table.id }])
    if (table.id === activeTableId.value) {
      setQuery({ table: null, view: null, record: null })
    }
  })
}

function onTableDragStart(event, table) {
  event.dataTransfer.setData('application/x-base-table', table.id)
}

function onTableDragOver(event, table) {
  if (event.dataTransfer.types.includes('application/x-base-table')) {
    event.preventDefault()
    dragOverTableId.value = table.id
  }
}

function onTableDrop(event, target) {
  dragOverTableId.value = null
  const id = event.dataTransfer.getData('application/x-base-table')
  if (!id || id === target.id) {
    return
  }
  event.preventDefault()
  const others = baseStore.tables.filter((x) => x.id !== id)
  const index = others.findIndex((x) => x.id === target.id)
  baseStore.commit([{ op: 'table.move', tableId: id, position: positionAt(others, index - 1) }])
}

// ----------------------------------------
// Views
// ----------------------------------------

function addView(type) {
  const table = activeTable.value
  const id = newId()
  const name = uniqueName(
    t(`bases.viewTypes.${type}`),
    table.views.map((v) => v.name)
  )
  baseStore.commit([
    {
      op: 'view.insert',
      tableId: table.id,
      position: positionAt(table.views, table.views.length - 1),
      view: { id, name, type, config: normalizeViewConfig({}, table.fields) }
    }
  ])
  setQuery({ view: id })
}

function duplicateView(view) {
  const table = activeTable.value
  const index = table.views.findIndex((v) => v.id === view.id)
  const id = newId()
  baseStore.commit([
    {
      op: 'view.insert',
      tableId: table.id,
      position: positionAt(table.views, index),
      view: {
        id,
        name: uniqueName(
          t('bases.table.copyName', { name: view.name }),
          table.views.map((v) => v.name)
        ),
        type: view.type,
        config: view.config
      }
    }
  ])
  setQuery({ view: id })
}

function deleteView(view) {
  baseStore.commit([{ op: 'view.delete', tableId: activeTable.value.id, viewId: view.id }])
  setQuery({ view: null })
}

// ----------------------------------------
// Fields
// ----------------------------------------

const FieldDialog = defineAsyncComponent(() => import('@/components/records/FieldDialog.vue'))

function addField({ after = null } = {}) {
  const table = activeTable.value
  dialog({
    component: FieldDialog,
    componentProps: { tableId: table.id, afterFieldId: after, source: baseStore }
  }).onOk(({ fieldId }) => {
    // -> Placed in the view where it was asked for, not at the far end
    if (after && activeView.value) {
      const config = effectiveConfig.value
      const known = new Set(config.fields.map((e) => e.id))
      const entries = [
        ...config.fields,
        ...table.fields
          .filter((f) => !known.has(f.id) && f.id !== fieldId)
          .map((f) => ({ id: f.id }))
      ]
      const at = entries.findIndex((e) => e.id === after)
      entries.splice(at + 1, 0, { id: fieldId })
      updateConfig({ fields: entries })
    }
  })
}

function editField(field) {
  dialog({
    component: FieldDialog,
    componentProps: { tableId: activeTable.value.id, field, source: baseStore }
  })
}

function deleteField(field) {
  confirm({
    title: t('bases.field.deleteTitle'),
    cancel: true,
    message: t('bases.field.deleteMessage', { name: field.name }),
    color: 'negative',
    okLabel: t('bases.field.delete')
  }).onOk(() => {
    baseStore.commit([{ op: 'field.delete', tableId: activeTable.value.id, fieldId: field.id }])
  })
}

function filterBy(field) {
  controls.value?.addCondition(field.id)
}

// ----------------------------------------
// Records
// ----------------------------------------

function addRecord() {
  if (activeView.value?.type === 'grid' && grid.value) {
    grid.value.addRecord()
    return
  }
  const table = activeTable.value
  const order = baseStore.recordsOf(table.id)
  const id = newId()
  baseStore.commit([
    {
      op: 'record.insert',
      tableId: table.id,
      recordId: id,
      position: positionAt(order, order.length - 1),
      cells: {}
    }
  ])
  openRecord(id)
}

// ----------------------------------------
// CSV
// ----------------------------------------

/** The view as it is on screen — its fields, its filter and its order — as a CSV file. */
function exportCsv() {
  const table = activeTable.value
  const config = effectiveConfig.value
  const fields = visibleFields(table.fields, config, table.primaryFieldId)
  const records = applyView(baseStore.recordsOf(table.id), table.fields, config, ctx.value).records
  const rows = [
    fields.map((f) => f.name),
    ...records.map((record) =>
      fields.map((field) => formatValue(field, valueOf(field, record), ctx.value, { plain: true }))
    )
  ]
  const name = `${pageStore.title} - ${table.name}`.replace(/[\\/:*?"<>|]+/g, ' ').trim()
  downloadText(toDelimited(rows, ','), `${name}.csv`)
}

function importCsv() {
  dialog({
    component: defineAsyncComponent(() => import('@/components/base/BaseCsvImportDialog.vue')),
    componentProps: { tableId: activeTable.value.id, source: baseStore }
  })
}

// ----------------------------------------
// Keyboard, outside the grid
// ----------------------------------------

function onKeydown(event) {
  const mod = event.ctrlKey || event.metaKey
  /*
    Ctrl+F searches the view, but only from inside the base -- the grid, a toolbar control. Anywhere
    else on the page, and with nothing focused, it is still the browser's own find.
  */
  if (
    mod &&
    !event.altKey &&
    event.key.toLowerCase() === 'f' &&
    root.value?.contains(event.target)
  ) {
    event.preventDefault()
    openSearch()
    return
  }
  if (event.target.closest?.('input, textarea, [contenteditable], .record-grid-scroller')) {
    return
  }
  if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) {
      baseStore.redo()
    } else {
      baseStore.undo()
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<style lang="scss">
.page-base {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;

  --base-line: rgba(0, 0, 0, 0.08);
  /*
    Its own text colour: drawn in place of the article column, it has none to inherit from in the
    dark theme, where everything it draws would otherwise be dark text on a dark grid.
  */
  color: rgba(0, 0, 0, 0.87);

  @at-root body.body--dark &, .w-dark-surface & {
    --base-line: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.87);
  }

  &-state {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 48px 16px;
    text-align: center;
  }

  /* -- Tables -- */

  /* -> On top of `.page-view-tabs` and `.page-view-tab`; only where a table's tab differs */
  &-tabs {
    justify-content: flex-start;
    padding-inline: 0.5rem 0;
    /* -> Nothing under it to leave a hairline for: the strip's gap is a site banner's */
    margin-bottom: 0;
  }
  &-tabs-scroll {
    display: flex;
    flex: 1;
    align-items: flex-end;
    gap: 2px;
    /* -> The strip's full height, so the active tab's shadow above it is inside what scrolls */
    height: 100%;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  &-tab {
    flex: none;
    max-width: 240px;
    user-select: none;

    &.is-drop-target {
      box-shadow: inset 2px 0 0 $primary;
    }
  }
  &-tabs-add {
    flex: none;
    margin: 0 0 4px 4px;
  }
  /*
    The strip drops its tabs' icons on a phone, to keep the labels; a table's menu chevron is no
    decoration, so it stays. Through the menu button, which outranks the strip's own rule.
  */
  &-tab-menu .w-icon {
    @media (max-width: $breakpoint-xs-max) {
      .page-base-tab & {
        display: inline-flex;
      }
    }
  }
  /* -> The table's colour, which marks it out in the strip whether it is the open one or not */
  &-tab-color {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background-color: var(--tab-color);
  }
  &-tab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-tab-peer {
    color: #fff;
    font-size: 0.55rem;
  }
  &-tab-menu {
    display: inline-flex;
    padding: 2px;
    border-radius: 4px;
    opacity: 0.5;
    cursor: pointer;

    &:hover {
      opacity: 1;
      background-color: rgba(128, 128, 128, 0.15);
    }
  }
  &-rename {
    width: 140px;
    padding: 0 4px;
    border-radius: 3px;
    outline: 2px solid $primary;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  &-palette {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  &-swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    cursor: pointer;

    &.is-current {
      box-shadow:
        0 0 0 2px #fff,
        0 0 0 4px rgba(0, 0, 0, 0.4);
    }
  }

  &-notice {
    display: flex;
    align-items: center;
    padding: 6px 16px;
    background-color: rgba(255, 152, 0, 0.12);
    color: $orange-9;
    font-size: 0.8rem;

    &.is-soft {
      background-color: rgba(128, 128, 128, 0.08);
      color: inherit;
      opacity: 0.85;
    }
  }

  /* -- The view's toolbar -- */

  /*
    On the surface the open table's tab is drawn in (`.page-view-tab.is-active` in `PageViewTabs.vue`),
    so tab and toolbar meet with nothing between them; its own edge is along the bottom, where the
    records start.
  */
  &-toolbar {
    display: flex;
    /* -> Its height is its own: the records below take what is left, never the other way round */
    flex: none;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-height: 48px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--base-line);

    @at-root .body--light & {
      background-color: #fff;
    }
    @at-root .body--dark & {
      background-color: $dark-6;
    }
  }
  &-toolbar-sep {
    flex: none;
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background-color: rgba(128, 128, 128, 0.3);
  }
  /* -> Drawn as a field, which is what it is: the one choice the rest of the bar depends on */
  &-viewpicker {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 8px;
    max-width: 280px;
    height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.35);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;

    &:hover {
      background-color: rgba(128, 128, 128, 0.08);
    }
  }
  &-viewpicker-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-viewpicker-mark {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background-color: $primary;
  }
  &-viewpicker-rename {
    width: 200px;
    height: 32px;
  }
  &-search {
    width: 220px;
  }
  /* -> Shaped as the view's controls are, see `.record-view-controls` */
  &-search-btn {
    border-radius: 6px;
  }

  /*
    A phone: the picker, search and Add a Record on the first line, and the controls under them on a
    line of their own that scrolls sideways rather than wrapping into a third and fourth.
  */
  @media (max-width: $breakpoint-xs-max) {
    &-toolbar-sep {
      display: none;
    }
    &-toolbar > .record-view-controls {
      flex-basis: 100%;
      flex-wrap: nowrap;
      order: 10;
      overflow-x: auto;
      scrollbar-width: none;

      > .w-btn {
        flex: none;
      }
    }
    &-search {
      width: 150px;
    }
  }

  &-body {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 420px;
    /* -> What the side panes measure themselves against -- see `.base-record-history` */
    container: base-body / inline-size;

    > .record-grid,
    > .record-board,
    > .record-gantt {
      flex: 1;
      min-height: 0;
    }
  }
}

/*
  The list menus of a base -- a table's, a view's, a field's, a row's -- with room above the first item
  and below the last, as the panels beside them have. Not scoped to the page: a menu is teleported to
  the body. Every one of them is opened from a base, so this is loaded whenever one is.
*/
.base-menu {
  padding-top: 6px;
  padding-bottom: 6px;

  /*
    The icon column as wide as its icon. `avatar` sections are 56px, sized for a 40px avatar, which
    left a 16px icon floating in a wide gutter. The width stays a minimum rather than `auto` so an
    item whose icon is conditional -- the row height's check mark -- keeps its text in line with the
    rest -- 28px, not 16px, because the box is `border-box` and the minimum includes the 12px of
    padding: at 16px an empty section came out 12px narrower than one holding its icon. Through
    `.w-item` to outrank WItemSection's own scoped rule.
  */
  .w-item > .w-item-section--avatar {
    min-width: 28px;
    padding-inline-end: 12px;
  }

  /* -> A heading between a menu's items, aligned with their text rather than with the menu's edge */
  .base-menu-heading {
    padding: 8px 16px 2px;
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    opacity: 0.55;
    text-transform: uppercase;
  }
}

@keyframes page-base-pulse {
  50% {
    opacity: 0.3;
  }
}
</style>
