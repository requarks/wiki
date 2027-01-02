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
    <!-- -> The page view draws these over an article, whose column a base takes the place of -->
    <div v-if="pageStore.banners.length > 0" class="flex shrink-0 flex-col gap-2 p-2">
      <page-banner v-for="banner of pageStore.banners" :key="banner.id" :banner="banner" />
    </div>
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
                  <w-item clickable @click="manageFields(table)">
                    <w-item-section avatar><w-icon name="la:th-list" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.field.manage') }}</w-item-section>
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
      <div v-if="activeTable && activeView" ref="toolbar" class="page-base-toolbar">
        <!--
          The views, as segments: each a click away. Not a row of tabs under the tables' (a third row
          of buttons over the records), and no longer a dropdown, which took two clicks for every
          switch. Those the bar has no room for fold into a menu at the end of the strip, the open
          one never (`fitViews`); before that, the controls give up their words (`compactControls`).
        -->
        <div class="page-base-views" role="tablist" :aria-label="t('bases.views')">
          <template v-for="view of shownViews" :key="view.id">
            <input
              v-if="renaming?.kind === `view` && renaming.id === view.id"
              v-model="renaming.name"
              class="page-base-rename page-base-view-rename"
              :aria-label="t('bases.viewMenu.rename')"
              @keydown.enter.stop="finishRename"
              @keydown.escape.stop="renaming = null"
              @blur="finishRename" />
            <div
              v-else
              class="page-base-view"
              :class="{ 'is-active': view.id === activeView.id }"
              role="tab"
              :aria-selected="view.id === activeView.id"
              tabindex="0"
              @click="selectView(view.id)"
              @keydown.enter="selectView(view.id)"
              @dblclick="startRenameView(view)">
              <w-icon :name="VIEW_TYPE_ICONS[view.type]" size="16px" />
              <span class="page-base-view-name">{{ view.name }}</span>
              <w-tooltip v-if="fit.truncated.has(view.id)">{{ view.name }}</w-tooltip>
              <template v-if="view.id === activeView.id">
                <!-- -> This reader has made the view their own; reset from its menu -->
                <span v-if="hasOverride" class="page-base-view-mark">
                  <w-tooltip>{{ t('bases.view.yours') }}</w-tooltip>
                </span>
                <button
                  v-if="hasViewMenu"
                  type="button"
                  class="page-base-tab-menu"
                  :aria-label="t('bases.viewMenu.menu')"
                  @click.stop>
                  <w-icon name="la:angle-down" size="12px" />
                  <w-menu
                    class="translucent-menu"
                    auto-close
                    anchor="bottom left"
                    self="top left"
                    content-class="base-menu">
                    <w-list dense style="min-width: 220px">
                      <w-item v-if="hasOverride" clickable @click="resetOverride">
                        <w-item-section avatar
                          ><w-icon name="la:undo-alt" size="16px"
                        /></w-item-section>
                        <w-item-section>
                          <w-item-label>{{ t('bases.view.resetToShared') }}</w-item-label>
                          <w-item-label caption>{{ t('bases.view.yoursHint') }}</w-item-label>
                        </w-item-section>
                      </w-item>
                      <template v-if="canEditStructure">
                        <w-item clickable @click="startRenameView(view)">
                          <w-item-section avatar
                            ><w-icon name="la:pen" size="16px"
                          /></w-item-section>
                          <w-item-section>{{ t('bases.viewMenu.rename') }}</w-item-section>
                        </w-item>
                        <w-item clickable @click="duplicateView(view)">
                          <w-item-section avatar
                            ><w-icon name="la:clone" size="16px"
                          /></w-item-section>
                          <w-item-section>{{ t('bases.viewMenu.duplicate') }}</w-item-section>
                        </w-item>
                        <w-item
                          clickable
                          :disabled="activeTable.views.length < 2"
                          @click="deleteView(view)">
                          <w-item-section avatar
                            ><w-icon name="la:trash" size="16px" color="negative"
                          /></w-item-section>
                          <w-item-section class="text-negative">{{
                            t('bases.viewMenu.delete')
                          }}</w-item-section>
                        </w-item>
                      </template>
                    </w-list>
                  </w-menu>
                </button>
              </template>
            </div>
          </template>
          <button
            v-if="foldedViews.length"
            type="button"
            class="page-base-view page-base-views-more"
            :aria-label="
              t('bases.viewMenu.more', { count: foldedViews.length }, foldedViews.length)
            ">
            <w-icon name="la:ellipsis-h" size="16px" />
            <span>{{ foldedViews.length }}</span>
            <w-menu
              class="translucent-menu"
              auto-close
              anchor="bottom left"
              self="top left"
              content-class="base-menu">
              <w-list dense style="width: 260px">
                <w-item
                  v-for="view of foldedViews"
                  :key="view.id"
                  clickable
                  @click="selectView(view.id)">
                  <w-item-section avatar
                    ><w-icon :name="VIEW_TYPE_ICONS[view.type]" size="16px"
                  /></w-item-section>
                  <w-item-section class="truncate">{{ view.name }}</w-item-section>
                </w-item>
              </w-list>
            </w-menu>
          </button>
        </div>
        <w-btn
          v-if="canEditStructure"
          class="page-base-views-add"
          flat
          dense
          size="13px"
          padding="4px 6px"
          icon="la:plus"
          :aria-label="t('bases.viewMenu.add')">
          <w-tooltip>{{ t('bases.viewMenu.add') }}</w-tooltip>
          <w-menu
            class="translucent-menu"
            auto-close
            anchor="bottom left"
            self="top left"
            content-class="base-menu">
            <w-list dense style="min-width: 180px">
              <div class="base-menu-heading">{{ t('bases.viewMenu.add') }}</div>
              <w-item v-for="type of VIEW_TYPES" :key="type" clickable @click="addView(type)">
                <w-item-section avatar
                  ><w-icon :name="VIEW_TYPE_ICONS[type]" size="16px"
                /></w-item-section>
                <w-item-section>{{ t(`bases.viewTypes.${type}`) }}</w-item-section>
              </w-item>
            </w-list>
          </w-menu>
        </w-btn>
        <span class="page-base-toolbar-sep" aria-hidden="true" />
        <record-view-controls
          ref="controls"
          :table="activeTable"
          :view="activeView"
          :config="effectiveConfig"
          :compact="compactControls"
          @update-config="updateConfig"
          @manage-fields="manageFields(activeTable)" />
        <w-space />
        <!-- -> One piece, so that `fitViews` sees search open or close as the bar's own width changing -->
        <div class="page-base-toolbar-end">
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
        <!--
          Every view as a segment, out of sight, for `fitViews` to measure: what is drawn above is only
          what fits, and so cannot say how wide the rest would be.
        -->
        <div class="page-base-views-measure" aria-hidden="true">
          <div ref="viewMeasure" class="page-base-views">
            <div
              v-for="view of activeTable.views"
              :key="view.id"
              class="page-base-view"
              :class="{ 'is-active': view.id === activeView.id }"
              :data-view-id="view.id">
              <w-icon :name="VIEW_TYPE_ICONS[view.type]" size="16px" />
              <span class="page-base-view-name">{{ view.name }}</span>
              <template v-if="view.id === activeView.id">
                <span v-if="hasOverride" class="page-base-view-mark" />
                <span v-if="hasViewMenu" class="page-base-tab-menu"
                  ><w-icon name="la:angle-down" size="12px"
                /></span>
              </template>
            </div>
            <div class="page-base-view page-base-views-more">
              <w-icon name="la:ellipsis-h" size="16px" />
              <span>{{ activeTable.views.length }}</span>
            </div>
          </div>
        </div>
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
            @edit-field="editField"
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
          :autofocus="openRecordId === addedRecordId"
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
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'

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
import PageBanner from '@/components/PageBanner.vue'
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
const toolbar = ref(null)
const viewMeasure = ref(null)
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
  // -> A link to a comment is about the record it is on, and stops being true once that one is left
  const leavesComment = query.record !== route.query.record && route.hash.startsWith('#comment-')
  router.replace({ query, hash: leavesComment ? '' : route.hash })
}

function selectTable(id) {
  if (id !== activeTableId.value) {
    setQuery({ table: id, view: null, record: null })
  }
}

function selectView(id) {
  setQuery({ view: id, record: null })
}

/** The record just added from the toolbar, whose panel opens ready to name it. */
const addedRecordId = ref(null)

function openRecord(id) {
  panel.value = null
  addedRecordId.value = null
  setQuery({ table: activeTableId.value, record: id })
}

function closeRecord() {
  addedRecordId.value = null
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

/*
  Changes the server has not taken yet are only in this tab, and go with it. Leaving for another page
  waits for them a moment, which is all it takes normally, and asks when they cannot be sent. Closing
  the tab is asked about by the browser, in its own words.
*/
async function guardUnsavedChanges(to, from) {
  if (to.path === from.path || (await baseStore.whenSaved())) {
    return true
  }
  const count = baseStore.pendingCount
  return new Promise((resolve) => {
    confirm({
      title: t('bases.unsent.title'),
      message: t('bases.unsent.message', { count }, count),
      cancel: true,
      cancelLabel: t('bases.unsent.stay'),
      okLabel: t('bases.unsent.leave'),
      color: 'negative'
    })
      .onOk(() => resolve(true))
      .onCancel(() => resolve(false))
  })
}

onBeforeRouteLeave(guardUnsavedChanges)
onBeforeRouteUpdate(guardUnsavedChanges)

function warnBeforeUnload(event) {
  if (baseStore.pendingCount > 0) {
    event.preventDefault()
    event.returnValue = ''
  }
}

function onNetworkReturned() {
  baseStore.networkReturned()
}

onMounted(() => {
  window.addEventListener('beforeunload', warnBeforeUnload)
  window.addEventListener('online', onNetworkReturned)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warnBeforeUnload)
  window.removeEventListener('online', onNetworkReturned)
})

/*
  How many comments each record has, counted once the live session is joined, so that nothing posted
  between the two is missed -- and again after a connection lost, or once comments are shown that were
  not. Without a session (`offline`) they are counted all the same.
*/
watch(
  () =>
    baseStore.showsComments && ['live', 'offline'].includes(baseStore.status) && baseStore.status,
  (status) => {
    if (status) {
      baseStore.loadCommentCounts()
    }
  },
  { immediate: true }
)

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

/** The open view's menu: there is one to offer when it can be changed, or reset for this reader. */
const hasViewMenu = computed(() => canEditStructure.value || hasOverride.value)

/** Alt+[ and Alt+] step through the table's views, wrapping round at either end. */
function stepView(step) {
  const views = activeTable.value?.views ?? []
  const at = views.findIndex((v) => v.id === activeView.value?.id)
  if (views.length > 1 && at >= 0) {
    selectView(views[(at + step + views.length) % views.length].id)
  }
}

// ----------------------------------------
// Fitting the views into the toolbar
// ----------------------------------------

/*
  The toolbar holds every view as a segment while there is room, and there is no second line to wrap
  onto. Short of room, it gives way in this order: first the controls drop the words of those that
  are off (`compactControls`), then the views fold into a "…" menu from the end, the open one never
  -- it takes the last place shown when it would otherwise be folded. `fit.ids` is what is shown,
  null for every view.

  The views' widths come from a copy of the strip drawn out of sight (`viewMeasure`), since what is
  drawn is only what fits. The controls' width with their words cannot be measured while they are
  compact, so it is kept from the last time they were not, and moved by whatever has changed since:
  a guess that is right unless a control was turned on or off in between, and that corrects itself
  -- if it lets the words back in and they do not fit, they go again, and the width is known.
*/
const fit = ref({ ids: null, truncated: new Set() })
const compactControls = ref(false)
let controlsFull = 0
let controlsCompact = null

const shownViews = computed(() => {
  const views = activeTable.value?.views ?? []
  const ids = fit.value.ids
  // -> The open view even before the next fit has caught up with picking it from the menu
  return ids ? views.filter((v) => ids.has(v.id) || v.id === activeView.value?.id) : views
})
const foldedViews = computed(() => {
  const shown = new Set(shownViews.value.map((v) => v.id))
  return (activeTable.value?.views ?? []).filter((v) => !shown.has(v.id))
})

/** As wide as `.page-base-view-rename`: a view being renamed is drawn as the input. */
const RENAME_WIDTH = 160

function fitViews() {
  const bar = toolbar.value
  const measure = viewMeasure.value
  const views = activeTable.value?.views
  const strip = bar?.querySelector(':scope > .page-base-views')
  if (!strip || !measure || !views) {
    return
  }
  const barStyle = getComputedStyle(bar)
  const gap = Number.parseFloat(barStyle.columnGap) || 0
  const innerGap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0

  // -> What shares the strip's line: on a phone the controls have one of their own
  const line = strip.getBoundingClientRect()
  const middle = line.top + line.height / 2
  const onLine = [...bar.children].filter((el) => {
    const box = el.getBoundingClientRect()
    return el !== measure.parentElement && box.top <= middle && box.bottom >= middle
  })
  let room =
    bar.clientWidth -
    Number.parseFloat(barStyle.paddingLeft) -
    Number.parseFloat(barStyle.paddingRight) -
    gap * (onLine.length - 1)
  for (const el of onLine) {
    if (el !== strip && !el.classList.contains('w-space')) {
      room -= el.getBoundingClientRect().width
    }
  }

  const widths = new Map()
  const truncated = new Set()
  for (const el of measure.children) {
    const id = el.dataset.viewId
    if (id) {
      const width = el.getBoundingClientRect().width
      widths.set(id, renaming.value?.id === id ? Math.max(width, RENAME_WIDTH) : width)
      const name = el.querySelector('.page-base-view-name')
      if (name.scrollWidth > name.clientWidth) {
        truncated.add(id)
      }
    }
  }
  const moreWidth = measure.lastElementChild.getBoundingClientRect().width
  const all =
    views.reduce((sum, v) => sum + (widths.get(v.id) ?? 0), 0) + innerGap * (views.length - 1)

  const controlsEl = controls.value?.$el
  if (controlsEl && onLine.includes(controlsEl)) {
    const now = controlsEl.getBoundingClientRect().width
    if (!compactControls.value) {
      controlsFull = now
      if (all > room) {
        compactControls.value = true
        controlsCompact = null
        nextTick(fitViews)
        return
      }
    } else {
      controlsCompact ??= now
      const full = controlsFull + (now - controlsCompact)
      if (all <= room - (full - now)) {
        compactControls.value = false
        nextTick(fitViews)
        return
      }
    }
  } else {
    compactControls.value = false
  }

  let ids = null
  if (all > room) {
    const active = activeView.value?.id
    ids = new Set([active])
    let used = (widths.get(active) ?? 0) + innerGap + moreWidth
    for (const view of views) {
      if (view.id === active) {
        continue
      }
      const width = (widths.get(view.id) ?? 0) + innerGap
      if (used + width > room) {
        break
      }
      used += width
      ids.add(view.id)
    }
  }
  const same = (a, b) => a === b || (a && b && a.size === b.size && [...a].every((x) => b.has(x)))
  if (!same(ids, fit.value.ids) || !same(truncated, fit.value.truncated)) {
    fit.value = { ids, truncated }
  }
}

// -> Measured once the browser has laid out what changed, once a frame however much changed
let fitFrame = 0
function scheduleFit() {
  cancelAnimationFrame(fitFrame)
  fitFrame = requestAnimationFrame(fitViews)
}

const fitObserver = new ResizeObserver(scheduleFit)
watch(
  [toolbar, viewMeasure, () => controls.value?.$el],
  (elements) => {
    fitObserver.disconnect()
    const [bar, measure, controlsEl] = elements
    for (const el of [bar, measure, controlsEl, bar?.querySelector('.page-base-toolbar-end')]) {
      if (el) {
        fitObserver.observe(el)
      }
    }
  },
  { flush: 'post' }
)
// -> Not a change of size: which view is open, and whether one is being renamed, decide what is shown
watch(
  () => [activeView.value?.id, renaming.value?.kind === 'view' ? renaming.value.id : null],
  () => nextTick(fitViews)
)
onBeforeUnmount(() => {
  fitObserver.disconnect()
  cancelAnimationFrame(fitFrame)
})

// ----------------------------------------
// Fields
// ----------------------------------------

const FieldDialog = defineAsyncComponent(() => import('@/components/records/FieldDialog.vue'))
const ManageFieldsDialog = defineAsyncComponent(
  () => import('@/components/records/ManageFieldsDialog.vue')
)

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

/**
 * Every field of a table, in one dialog: there is no other way to them for a table read only as a
 * board or a timeline. Any table's, from its tab: its records are loaded first, which the warnings of
 * a change of type or of a select's choices count.
 */
function manageFields(table) {
  baseStore.ensureTable(table.id)
  dialog({
    component: ManageFieldsDialog,
    componentProps: { tableId: table.id, source: baseStore }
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
  addedRecordId.value = id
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
  if (event.target.closest?.('input, textarea, [contenteditable]')) {
    return
  }
  // -> From the grid too: it takes no Alt shortcut of its own. `code`, since macOS types a quote with Alt+[
  if (event.altKey && !mod && (event.code === 'BracketLeft' || event.code === 'BracketRight')) {
    event.preventDefault()
    stepView(event.code === 'BracketRight' ? 1 : -1)
    return
  }
  if (event.target.closest?.('.record-grid-scroller')) {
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
    /* -> One line: what does not fit is folded away by `fitViews`, not wrapped onto another */
    flex-wrap: nowrap;
    gap: 6px;
    /* -> What `fitViews` positions its out-of-sight copy of the views against */
    position: relative;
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
  &-toolbar > .record-view-controls,
  &-toolbar-end {
    flex: none;
  }
  &-toolbar-end {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  /* -- The views -- */

  /*
    Shrinks rather than overflowing the bar for the moment between a resize and the next fit, and
    clips what is past its end then -- but not the open view's focus ring.
  */
  &-views {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 2px;
    min-width: 0;
    overflow: clip;
    overflow-clip-margin: 4px;
  }
  &-view {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    font-size: 0.85rem;
    font-weight: 600;
    white-space: nowrap;
    opacity: 0.7;
    cursor: pointer;
    user-select: none;

    &:hover {
      background-color: rgba(128, 128, 128, 0.08);
      opacity: 1;
    }
    &:focus-visible {
      outline: 2px solid $primary;
      outline-offset: -2px;
    }
    /* -> Drawn as a field, which is what it is: the one choice the rest of the bar depends on */
    &.is-active {
      box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.35);
      opacity: 1;
    }
    /* -> Room for the open view's menu chevron, which brings its own padding */
    &.is-active:has(.page-base-tab-menu) {
      padding-inline-end: 6px;
    }
  }
  &-view-name {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  &-view-mark {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background-color: $primary;
  }
  &-view-rename {
    width: 160px;
    height: 32px;
  }
  &-views-more {
    gap: 4px;
    padding: 0 8px;
  }
  /*
    Laid out to be measured and nothing else: never seen, never in the way of a click, and no wider
    than nothing, so that a long list of views cannot give the page a sideways scroll. Its segments
    keep their own widths regardless of what the box is: the strip inside it is as wide as they are,
    which is the size `fitObserver` watches.
  */
  &-views-measure {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;

    > .page-base-views {
      width: max-content;
    }
  }
  &-search {
    width: 220px;
  }
  /* -> Shaped as the view's controls are, see `.record-view-controls` */
  &-search-btn {
    border-radius: 6px;
  }

  /*
    A phone: the views, search and Add a Record on the first line, and the controls under them on a
    line of their own that scrolls sideways rather than wrapping into a third and fourth.
  */
  @media (max-width: $breakpoint-xs-max) {
    &-toolbar {
      flex-wrap: wrap;
    }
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
