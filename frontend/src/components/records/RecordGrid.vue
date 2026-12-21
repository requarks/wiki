<template>
  <div class="record-grid" :class="[`is-${config.rowHeight}`, { 'is-reordering': reorder }]">
    <div
      ref="scroller"
      class="record-grid-scroller"
      tabindex="0"
      role="grid"
      :aria-label="table.name"
      :aria-rowcount="recordRows.length"
      :aria-colcount="fields.length"
      @keydown="onKeydown"
      @copy="onCopy"
      @cut="onCut"
      @paste="onPaste"
      @scroll="onScroll">
      <div
        class="record-grid-inner"
        :style="{ width: `max(100%, ${totalWidth}px)`, height: `${innerHeight}px` }">
        <!-- ----------------------------- -->
        <!-- Header -->
        <!-- ----------------------------- -->
        <div class="record-grid-header" role="row">
          <!-- -> Laid out as a row's gutter, an unseen grip and all, so the mark stands over the numbers -->
          <div class="record-grid-gutter is-header" :style="{ width: `${gutter}px` }">
            <span v-if="canEdit" class="record-grid-grip is-spacer" aria-hidden="true">
              <w-icon name="la:grip-lines" size="14px" />
            </span>
            <span class="record-grid-number record-grid-gutter-mark" aria-hidden="true">#</span>
          </div>
          <div
            v-for="(field, ci) of fields"
            :key="field.id"
            class="record-grid-hcell"
            :class="{
              'is-frozen': ci < frozenCount,
              'is-last-frozen': ci === frozenCount - 1,
              'is-drop-before': dropAt?.fieldId === field.id && !dropAt.after,
              'is-drop-after': dropAt?.fieldId === field.id && dropAt.after,
              'is-col-hover': hoverFieldId === field.id
            }"
            :style="cellStyle(ci)"
            role="columnheader"
            @mouseenter="hoverFieldId = field.id"
            @mouseleave="hoverFieldId = null"
            :draggable="ci > 0 && canChangeView"
            @dragstart="onFieldDragStart($event, field)"
            @dragend="dropAt = null"
            @dragover="onFieldDragOver($event, field)"
            @dragleave="dropAt = null"
            @drop="onFieldDrop"
            @dblclick="canEditStructure && emit('editField', field)">
            <w-icon :name="FIELD_TYPE_ICONS[field.type]" size="14px" class="record-grid-hicon" />
            <span class="record-grid-hname">{{ field.name }}</span>
            <w-icon
              v-if="sortOf(field.id)"
              :name="sortOf(field.id) === `desc` ? `la:sort-amount-down` : `la:sort-amount-up`"
              size="13px"
              class="opacity-60" />
            <w-tooltip v-if="field.description">{{ field.description }}</w-tooltip>
            <button
              type="button"
              class="record-grid-hmenu"
              :aria-label="t('bases.field.menu', { name: field.name })"
              @mousedown.stop>
              <w-icon name="la:angle-down" size="13px" />
              <w-menu
                class="translucent-menu"
                auto-close
                anchor="bottom right"
                self="top right"
                content-class="base-menu">
                <w-list dense style="min-width: 220px">
                  <w-item v-if="canEditStructure" clickable @click="emit('editField', field)">
                    <w-item-section avatar><w-icon name="la:pen" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.field.edit') }}</w-item-section>
                  </w-item>
                  <w-item
                    v-if="
                      canEditStructure &&
                      ci > 0 &&
                      field.id !== table.primaryFieldId &&
                      isPrimaryType(field)
                    "
                    clickable
                    @click="makePrimary(field)">
                    <w-item-section avatar><w-icon name="la:star" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.field.makePrimary') }}</w-item-section>
                  </w-item>
                  <w-separator v-if="canEditStructure" class="my-2" inset />
                  <w-item clickable @click="sortBy(field, `asc`)">
                    <w-item-section avatar
                      ><w-icon name="la:sort-amount-up" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.field.sortAsc') }}</w-item-section>
                  </w-item>
                  <w-item clickable @click="sortBy(field, `desc`)">
                    <w-item-section avatar
                      ><w-icon name="la:sort-amount-down" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.field.sortDesc') }}</w-item-section>
                  </w-item>
                  <w-item clickable @click="emit('filterBy', field)">
                    <w-item-section avatar><w-icon name="la:filter" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.field.filter') }}</w-item-section>
                  </w-item>
                  <w-item clickable @click="groupBy(field)">
                    <w-item-section avatar
                      ><w-icon name="la:layer-group" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.field.group') }}</w-item-section>
                  </w-item>
                  <w-item v-if="ci > 0" clickable @click="hideField(field)">
                    <w-item-section avatar
                      ><w-icon name="la:eye-slash" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.field.hide') }}</w-item-section>
                  </w-item>
                  <template v-if="canEditStructure">
                    <w-separator class="my-2" inset />
                    <w-item clickable @click="emit('addField', { after: field.id })">
                      <w-item-section avatar><w-icon name="la:plus" size="16px" /></w-item-section>
                      <w-item-section>{{ t('bases.field.insertRight') }}</w-item-section>
                    </w-item>
                    <w-item
                      v-if="field.id !== table.primaryFieldId"
                      clickable
                      @click="emit('deleteField', field)">
                      <w-item-section avatar
                        ><w-icon name="la:trash" size="16px" color="negative"
                      /></w-item-section>
                      <w-item-section class="text-negative">{{
                        t('bases.field.delete')
                      }}</w-item-section>
                    </w-item>
                  </template>
                </w-list>
              </w-menu>
            </button>
            <div
              v-if="canChangeView"
              class="record-grid-resize"
              @pointerdown.stop.prevent="startResize($event, field)"
              @dblclick.stop />
          </div>
          <button
            v-if="canEditStructure"
            type="button"
            class="record-grid-hcell is-add"
            :aria-label="t('bases.field.add')"
            @dragover="onFieldDragOver($event, null)"
            @dragleave="dropAt = null"
            @drop="onFieldDrop"
            @click="emit('addField', {})">
            <w-icon name="la:plus" size="16px" />
            <w-tooltip>{{ t('bases.field.add') }}</w-tooltip>
          </button>
          <!-- -> The column the rows' delete buttons sit in, kept for whoever may delete without adding fields -->
          <div
            v-else-if="canEdit"
            class="record-grid-hcell is-actions"
            aria-hidden="true"
            @dragover="onFieldDragOver($event, null)"
            @dragleave="dropAt = null"
            @drop="onFieldDrop" />
        </div>

        <!-- ----------------------------- -->
        <!-- Column lines -->
        <!-- ----------------------------- -->
        <!--
          The columns' lines, down to the footer however few rows there are: a row's own cells draw
          them where there are rows, and this is what draws them below the last one -- so a summary in
          the footer stays visibly under its field. Behind the rows, which paint over it, and laid out
          as one: the same widths, the frozen columns as sticky.
        -->
        <div class="record-grid-guides" :style="{ height: `${guidesHeight}px` }" aria-hidden="true">
          <div class="record-grid-gutter" :style="{ width: `${gutter}px` }" />
          <div
            v-for="(field, ci) of fields"
            :key="field.id"
            class="record-grid-guide"
            :class="{
              'is-frozen': ci < frozenCount,
              'is-last-frozen': ci === frozenCount - 1,
              'is-col-hover': hoverFieldId === field.id
            }"
            :style="cellStyle(ci)" />
        </div>

        <!-- ----------------------------- -->
        <!-- Rows -->
        <!-- ----------------------------- -->
        <div
          v-for="vrow of virtualRows"
          :key="rows[vrow.index].key"
          class="record-grid-row"
          :class="rowClass(rows[vrow.index])"
          :style="{ transform: `translateY(${vrow.start}px)`, height: `${vrow.size}px` }"
          role="row">
          <!-- A group's header -->
          <template v-if="rows[vrow.index].kind === `group`">
            <button
              type="button"
              class="record-grid-group"
              :style="{ paddingLeft: `${12 + rows[vrow.index].depth * 20}px` }"
              @click="toggleGroup(rows[vrow.index])">
              <w-icon
                :name="rows[vrow.index].collapsed ? `la:angle-right` : `la:angle-down`"
                size="14px" />
              <span class="record-grid-group-field">{{ fieldName(rows[vrow.index].fieldId) }}</span>
              <record-cell
                v-if="rows[vrow.index].value !== undefined"
                :field="fieldById(rows[vrow.index].fieldId)"
                :value="rows[vrow.index].value"
                :links="false" />
              <span v-else class="opacity-50">{{ t('bases.group.empty') }}</span>
              <span class="record-grid-group-count">{{ rows[vrow.index].count }}</span>
            </button>
          </template>
          <!-- The row that adds a record -->
          <template v-else-if="rows[vrow.index].kind === `add`">
            <button
              type="button"
              class="record-grid-addrow"
              :style="{ paddingLeft: `${12 + rows[vrow.index].depth * 20}px` }"
              @click="addRecord(rows[vrow.index].groupValues)">
              <w-icon name="la:plus" size="14px" class="mr-2" />{{ t('bases.record.add') }}
            </button>
          </template>
          <!-- A record -->
          <template v-else>
            <div class="record-grid-gutter" :style="{ width: `${gutter}px` }">
              <button
                v-if="canEdit"
                type="button"
                class="record-grid-grip"
                :class="{ 'is-disabled': !canReorder }"
                :aria-label="t('bases.record.reorder')"
                @pointerdown="onGripDown($event, rows[vrow.index])">
                <w-icon name="la:grip-lines" size="14px" />
                <w-tooltip>{{
                  canReorder ? t('bases.record.reorder') : t('bases.record.reorderSorted')
                }}</w-tooltip>
              </button>
              <button
                type="button"
                class="record-grid-number is-link"
                :aria-label="t('bases.record.expand')"
                @click="emit('openRecord', rows[vrow.index].record.id)">
                {{ rows[vrow.index].number }}
              </button>
              <button
                type="button"
                class="record-grid-expand"
                :aria-label="t('bases.record.expand')"
                @click="emit('openRecord', rows[vrow.index].record.id)">
                <w-icon name="la:expand-arrows-alt" size="14px" />
              </button>
              <w-menu class="translucent-menu" context-menu auto-close content-class="base-menu">
                <w-list dense style="min-width: 200px">
                  <w-item clickable @click="emit('openRecord', rows[vrow.index].record.id)">
                    <w-item-section avatar
                      ><w-icon name="la:expand-arrows-alt" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.record.expand') }}</w-item-section>
                  </w-item>
                  <template v-if="canEdit">
                    <w-item clickable @click="insertNear(rows[vrow.index].record, -1)">
                      <w-item-section avatar
                        ><w-icon name="la:arrow-up" size="16px"
                      /></w-item-section>
                      <w-item-section>{{ t('bases.record.insertAbove') }}</w-item-section>
                    </w-item>
                    <w-item clickable @click="insertNear(rows[vrow.index].record, 1)">
                      <w-item-section avatar
                        ><w-icon name="la:arrow-down" size="16px"
                      /></w-item-section>
                      <w-item-section>{{ t('bases.record.insertBelow') }}</w-item-section>
                    </w-item>
                    <w-item clickable @click="duplicateRecord(rows[vrow.index].record)">
                      <w-item-section avatar><w-icon name="la:copy" size="16px" /></w-item-section>
                      <w-item-section>{{ t('bases.record.duplicate') }}</w-item-section>
                    </w-item>
                    <w-separator class="my-2" inset />
                    <w-item clickable @click="deleteRecords(rows[vrow.index].record)">
                      <w-item-section avatar
                        ><w-icon name="la:trash" size="16px" color="negative"
                      /></w-item-section>
                      <w-item-section class="text-negative">{{
                        t(
                          'bases.record.delete',
                          { count: selectedRecordIds(rows[vrow.index].record).length },
                          selectedRecordIds(rows[vrow.index].record).length
                        )
                      }}</w-item-section>
                    </w-item>
                  </template>
                </w-list>
              </w-menu>
            </div>
            <div
              v-for="(field, ci) of fields"
              :key="field.id"
              class="record-grid-cell"
              :class="cellClass(rows[vrow.index], field, ci)"
              :style="cellStyle(ci, peerAt(rows[vrow.index].record.id, field.id))"
              role="gridcell"
              @mousedown="onCellDown($event, rows[vrow.index], ci)"
              @mouseenter="onCellEnter($event, rows[vrow.index], ci)"
              @dblclick="startEdit()">
              <span
                v-if="draftAt(rows[vrow.index].record.id, field.id) !== null"
                class="record-grid-draft"
                >{{ draftAt(rows[vrow.index].record.id, field.id) }}</span
              >
              <button
                v-else-if="field.type === `checkbox`"
                type="button"
                class="record-grid-checkbox"
                :class="{ 'is-checked': rows[vrow.index].record.cells[field.id] === true }"
                :disabled="!canEdit"
                :aria-label="field.name"
                @mousedown.stop
                @click="toggleCheckbox(rows[vrow.index].record, field)">
                <w-icon
                  v-if="rows[vrow.index].record.cells[field.id] === true"
                  name="la:check"
                  size="14px" />
              </button>
              <record-cell
                v-else
                :field="field"
                :value="valueOf(field, rows[vrow.index].record)"
                :links="isActiveCell(rows[vrow.index], field.id)" />
              <span v-if="peerAt(rows[vrow.index].record.id, field.id)" class="record-grid-peer">{{
                peerAt(rows[vrow.index].record.id, field.id).user.name
              }}</span>
            </div>
            <!--
              Deleting the row, under the header's + and shown on hover: the one other way was the
              record panel or a right-click nobody would guess. No confirmation, since it is undone
              with Ctrl+Z and restored from the trash like any delete.
            -->
            <div v-if="canEdit" class="record-grid-actions">
              <button
                type="button"
                class="record-grid-delete"
                :aria-label="t('bases.record.deleteOne')"
                @mousedown.stop
                @click="deleteRecord(rows[vrow.index].record)">
                <w-icon name="la:trash-alt" size="15px" />
                <w-tooltip>{{ t('bases.record.deleteOne') }}</w-tooltip>
              </button>
            </div>
          </template>
        </div>

        <!-- ----------------------------- -->
        <!-- The cell being edited -->
        <!-- ----------------------------- -->
        <div v-if="editing" class="record-grid-editor" :style="editorStyle" @mousedown.stop>
          <record-cell-editor
            ref="editor"
            :field="editing.field"
            :value="editing.value"
            :initial-text="editing.initialText"
            :can-add-choices="canEditStructure"
            :suggestions="labelSuggestions(editing.field)"
            @commit="onEditorCommit"
            @cancel="stopEdit"
            @draft="onDraft" />
        </div>

        <!-- Where a row dragged by its grip would land -->
        <div
          v-if="reorder?.line != null"
          class="record-grid-dropline"
          :style="{ top: `${reorder.line}px` }"
          aria-hidden="true" />

        <!-- ----------------------------- -->
        <!-- Footer -->
        <!-- ----------------------------- -->
        <div class="record-grid-footer" :style="{ top: `${footerTop}px` }" role="row">
          <div class="record-grid-gutter is-footer" :style="{ width: `${gutter}px` }">
            {{ t('bases.record.count', { count: recordRows.length }, recordRows.length) }}
          </div>
          <div
            v-for="(field, ci) of fields"
            :key="field.id"
            class="record-grid-fcell"
            :class="{
              'is-frozen': ci < frozenCount,
              'is-last-frozen': ci === frozenCount - 1,
              'is-col-hover': hoverFieldId === field.id
            }"
            :style="cellStyle(ci)"
            @mouseenter="hoverFieldId = field.id"
            @mouseleave="hoverFieldId = null">
            <button
              type="button"
              class="record-grid-summary"
              :class="{ 'is-set': config.summaries[field.id] }">
              <template v-if="config.summaries[field.id]">
                <span class="opacity-60">{{
                  t(`bases.summary.${config.summaries[field.id]}`)
                }}</span>
                <strong>{{ summaryText(field) }}</strong>
              </template>
              <span v-else class="record-grid-summary-hint">{{ t('bases.summary.choose') }}</span>
              <w-menu
                class="translucent-menu"
                auto-close
                anchor="top left"
                self="bottom left"
                content-class="base-menu">
                <w-list dense style="min-width: 180px">
                  <w-item clickable @click="setSummary(field, null)">
                    <w-item-section>{{ t('bases.summary.none') }}</w-item-section>
                  </w-item>
                  <w-item
                    v-for="fn of summariesFor(field)"
                    :key="fn"
                    clickable
                    @click="setSummary(field, fn)">
                    <w-item-section>{{ t(`bases.summary.${fn}`) }}</w-item-section>
                  </w-item>
                </w-list>
              </w-menu>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVirtualizer } from '@tanstack/vue-virtual'

import {
  applyView,
  choicesFor,
  DEFAULT_FIELD_WIDTH,
  formatValue,
  isComputedType,
  missingChoiceNames,
  parseText,
  positionAt,
  positionsBetween,
  PRIMARY_FIELD_TYPES,
  summariesFor,
  summarize,
  valueOf,
  visibleFields
} from '@backend/records'

import RecordCell from './RecordCell.vue'
import RecordCellEditor from './RecordCellEditor.vue'

import { confirm } from '@/composables/dialog'
import {
  defaultCellsFor,
  FIELD_TYPE_ICONS,
  matchesSearch,
  newId,
  useFieldContext
} from '@/composables/baseRecords'
import { parseDelimited, toDelimited } from '@/helpers/baseClipboard'

import { useRecordSource } from '@/composables/recordSource'

/**
 * A table's records as a grid: the spreadsheet of a base.
 *
 * Records are filtered, sorted and grouped by the view's configuration with the shared record model
 * (`@backend/records`), which is what the server uses for the same view, then flattened into rows —
 * group headers, records, "add" rows — and only the rows in sight are drawn
 * (`@tanstack/vue-virtual`), so 20,000 records scroll like 20.
 *
 * Selection is a cursor and an anchor, by row key and field, so that it stays on the same cell while
 * the records under it move. Keyboard and clipboard behave as a spreadsheet's do: arrows, Tab, Enter
 * to edit and to commit, typing over a cell to replace it, Delete to clear a range, copy and paste of
 * rectangles as TSV to and from any spreadsheet.
 *
 * Every change is a `source.commit`; a change to the VIEW (a sort, a width, a hidden field) is
 * emitted as `updateConfig` for the page to decide whether it is shared or this reader's own.
 */

const props = defineProps({
  table: {
    type: Object,
    required: true
  },
  view: {
    type: Object,
    required: true
  },
  /** The configuration as it applies — the view's, with this reader's own adjustments over it. */
  config: {
    type: Object,
    required: true
  },
  search: {
    type: String,
    default: ''
  },
  canEdit: {
    type: Boolean,
    default: false
  },
  canEditStructure: {
    type: Boolean,
    default: false
  },
  /** Whether this reader may change the view, shared or for themselves. Always, for now. */
  canChangeView: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits([
  'openRecord',
  'editField',
  'addField',
  'deleteField',
  'filterBy',
  'updateConfig'
])

const { t } = useI18n()
const source = useRecordSource()
const { ctx } = useFieldContext()

/** The row numbers' column, wider by a grip for whoever may reorder the rows. */
const gutter = computed(() => (props.canEdit ? 84 : 72))
const HEADER = 36
const FOOTER = 34
const ROW_HEIGHTS = { short: 34, medium: 58, tall: 92 }
const GROUP_HEIGHT = 40
const ADD_HEIGHT = 34

const scroller = ref(null)
const editor = ref(null)

const state = reactive({
  /** `{ rowKey, fieldId }` of the cell with the cursor. */
  active: null,
  /** The other corner of a range, or null for one cell. */
  anchor: null,
  /** Group keys drawn collapsed, by their path. */
  collapsed: new Set(),
  /** Widths being dragged, before they are kept. */
  resizing: null,
  selecting: false,
  scrollTop: 0
})

/**
 * Where a column dragged over the header would land: `{ fieldId, after }`, before that field or, for
 * the last one only, after it — the gap between two columns is always "before" the right-hand one.
 */
const dropAt = ref(null)

/*
  The column under the pointer while it is on a field's header or on its summary in the footer: the
  whole column is tinted, header to footer, so which summary belongs to which field reads at a glance
  however far apart the two are. Not from the cells themselves, where the row's own hover is the
  one that means something.
*/
const hoverFieldId = ref(null)

// ----------------------------------------
// Fields
// ----------------------------------------

const fields = computed(() =>
  visibleFields(props.table.fields, props.config, props.table.primaryFieldId)
)
const fieldsById = computed(() => new Map(props.table.fields.map((f) => [f.id, f])))
const frozenCount = computed(() =>
  Math.min(Math.max(props.config.frozen ?? 1, 1), fields.value.length)
)

function fieldById(id) {
  return fieldsById.value.get(id)
}

function fieldName(id) {
  return fieldById(id)?.name ?? ''
}

function widthOf(field) {
  if (state.resizing?.fieldId === field.id) {
    return state.resizing.width
  }
  const entry = props.config.fields.find((f) => f.id === field.id)
  return entry?.width ?? (field.id === props.table.primaryFieldId ? 240 : DEFAULT_FIELD_WIDTH)
}

const offsets = computed(() => {
  const result = []
  let left = gutter.value
  for (const field of fields.value) {
    result.push(left)
    left += widthOf(field)
  }
  return result
})

const totalWidth = computed(() => {
  const last = fields.value.length - 1
  const end = last >= 0 ? offsets.value[last] + widthOf(fields.value[last]) : gutter.value
  // -> The column of the header's + and the rows' delete buttons, for whoever may use either
  return end + (props.canEditStructure || props.canEdit ? 48 : 0) + 80
})

function cellStyle(ci, peer = null) {
  const field = fields.value[ci]
  const style = { width: `${widthOf(field)}px` }
  if (ci < frozenCount.value) {
    style.left = `${offsets.value[ci]}px`
  }
  if (peer) {
    style['--peer-color'] = peer.user.color
  }
  return style
}

function isPrimaryType(field) {
  return PRIMARY_FIELD_TYPES.includes(field.type)
}

function sortOf(fieldId) {
  return props.config.sorts.find((s) => s.fieldId === fieldId)?.dir ?? null
}

// ----------------------------------------
// Rows
// ----------------------------------------

/** The records this view shows, in its order and groups. */
const result = computed(() => {
  const records = source.recordsOf(props.table.id)
  const viewResult = applyView(records, props.table.fields, props.config, ctx.value)
  const needle = props.search.trim().toLowerCase()
  if (!needle) {
    return viewResult
  }
  const shown = fields.value
  const keep = (record) => matchesSearch(record, shown, needle, ctx.value, formatValue, valueOf)
  const prune = (groups) =>
    groups
      .map((g) => ({ ...g, records: g.records.filter(keep), children: prune(g.children) }))
      .filter((g) => g.records.length > 0)
  return { records: viewResult.records.filter(keep), groups: prune(viewResult.groups) }
})

/**
 * The order rows were in when editing began, kept while the cursor stays on that row: a record that
 * an edit would sort or filter elsewhere stays put under the person editing it, and moves once they
 * leave it — as in Airtable.
 */
const held = ref(null)

/** Everything drawn, in order: group headers, records, and the rows that add a record. */
const rows = computed(() => {
  if (held.value) {
    // -> Fresh records in the held order; one deleted meanwhile drops out
    const records = new Map(source.recordsOf(props.table.id).map((r) => [r.id, r]))
    return held.value
      .map((row) =>
        row.kind === 'record'
          ? records.has(row.record.id)
            ? { ...row, record: records.get(row.record.id) }
            : null
          : row
      )
      .filter(Boolean)
  }
  const list = []
  let number = 0
  const walk = (groups, depth, path, groupValues) => {
    for (const group of groups) {
      const key = `${path}/${group.key}`
      const collapsed = state.collapsed.has(key)
      const values = { ...groupValues, [group.fieldId]: group.value }
      list.push({
        kind: 'group',
        key: `g:${key}`,
        path: key,
        depth,
        fieldId: group.fieldId,
        value: group.value,
        count: group.records.length,
        collapsed
      })
      if (collapsed) {
        continue
      }
      if (group.children.length > 0) {
        walk(group.children, depth + 1, key, values)
      } else {
        for (const record of group.records) {
          list.push({ kind: 'record', key: `${key}|${record.id}`, record, number: ++number, depth })
        }
        if (props.canEdit) {
          list.push({ kind: 'add', key: `a:${key}`, depth, groupValues: values })
        }
      }
    }
  }
  if (props.config.groups.length > 0) {
    walk(result.value.groups, 0, '', {})
  } else {
    for (const record of result.value.records) {
      list.push({ kind: 'record', key: `|${record.id}`, record, number: ++number, depth: 0 })
    }
    if (props.canEdit) {
      list.push({ kind: 'add', key: 'a:', depth: 0, groupValues: {} })
    }
  }
  return list
})

const recordRows = computed(() => rows.value.filter((row) => row.kind === 'record'))
const rowIndexByKey = computed(() => new Map(rows.value.map((row, index) => [row.key, index])))
const recordIndexByKey = computed(
  () => new Map(recordRows.value.map((row, index) => [row.key, index]))
)

function rowSize(row) {
  if (!row) {
    return ROW_HEIGHTS.short
  }
  if (row.kind === 'group') {
    return GROUP_HEIGHT
  }
  if (row.kind === 'add') {
    return ADD_HEIGHT
  }
  return ROW_HEIGHTS[props.config.rowHeight] ?? ROW_HEIGHTS.short
}

const virtualizer = useVirtualizer(
  computed(() => ({
    count: rows.value.length,
    getScrollElement: () => scroller.value,
    estimateSize: (index) => rowSize(rows.value[index]),
    getItemKey: (index) => rows.value[index]?.key ?? index,
    paddingStart: HEADER,
    overscan: 12
  }))
)

const virtualRows = computed(() => virtualizer.value.getVirtualItems())

const innerHeight = computed(() => virtualizer.value.getTotalSize() + FOOTER + 120)

const footerTop = computed(() => {
  const viewport = scroller.value?.clientHeight ?? 0
  return Math.max(virtualizer.value.getTotalSize(), state.scrollTop + viewport - FOOTER)
})

// -> The column lines reach the footer wherever it is: under the last row, or down at the window's edge
const guidesHeight = computed(() => Math.max(innerHeight.value, footerTop.value + FOOTER))

watch(
  () => props.config.rowHeight,
  () => nextTick(() => virtualizer.value.measure())
)

function onScroll() {
  state.scrollTop = scroller.value?.scrollTop ?? 0
}

function rowClass(row) {
  return {
    'is-group': row.kind === 'group',
    'is-add': row.kind === 'add',
    'is-active-row': row.kind === 'record' && state.active?.rowKey === row.key,
    'is-dragged': row.kind === 'record' && reorder.value?.rowKey === row.key
  }
}

function toggleGroup(row) {
  const collapsed = new Set(state.collapsed)
  if (collapsed.has(row.path)) {
    collapsed.delete(row.path)
  } else {
    collapsed.add(row.path)
  }
  state.collapsed = collapsed
}

// ----------------------------------------
// Selection
// ----------------------------------------

function fieldIndex(fieldId) {
  return fields.value.findIndex((f) => f.id === fieldId)
}

/** The selected rectangle as indexes: records `r0..r1`, fields `c0..c1`. */
const range = computed(() => {
  if (!state.active) {
    return null
  }
  const a = state.anchor ?? state.active
  const r0 = recordIndexByKey.value.get(a.rowKey)
  const r1 = recordIndexByKey.value.get(state.active.rowKey)
  const c0 = fieldIndex(a.fieldId)
  const c1 = fieldIndex(state.active.fieldId)
  if (r0 === undefined || r1 === undefined || c0 < 0 || c1 < 0) {
    return null
  }
  return {
    r0: Math.min(r0, r1),
    r1: Math.max(r0, r1),
    c0: Math.min(c0, c1),
    c1: Math.max(c0, c1)
  }
})

function isActiveCell(row, fieldId) {
  return state.active?.rowKey === row.key && state.active.fieldId === fieldId
}

function cellClass(row, field, ci) {
  const r = recordIndexByKey.value.get(row.key)
  const inRange =
    range.value &&
    state.anchor &&
    r >= range.value.r0 &&
    r <= range.value.r1 &&
    ci >= range.value.c0 &&
    ci <= range.value.c1
  return {
    'is-frozen': ci < frozenCount.value,
    'is-last-frozen': ci === frozenCount.value - 1,
    'is-active': isActiveCell(row, field.id),
    'is-in-range': inRange,
    'is-readonly': !props.canEdit || isComputedType(field.type),
    'has-peer': Boolean(peerAt(row.record.id, field.id)),
    'is-col-hover': hoverFieldId.value === field.id
  }
}

function select(rowKey, fieldId, { extend = false } = {}) {
  const leavingRow = state.active?.rowKey !== rowKey
  if (extend && state.active) {
    state.anchor = state.anchor ?? { ...state.active }
  } else {
    state.anchor = null
  }
  state.active = { rowKey, fieldId }
  if (leavingRow && held.value && !editing.value) {
    held.value = null
  }
  const row = rows.value[rowIndexByKey.value.get(rowKey)]
  source.setPresence({
    tableId: props.table.id,
    viewId: props.view.id,
    selection: row?.record ? { recordId: row.record.id, fieldId } : null
  })
}

function onCellDown(event, row, ci) {
  if (event.button !== 0) {
    return
  }
  if (editing.value) {
    editor.value?.commit()
  }
  scroller.value?.focus({ preventScroll: true })
  select(row.key, fields.value[ci].id, { extend: event.shiftKey })
  state.selecting = true
  window.addEventListener('mouseup', onSelectEnd, { once: true })
}

function onCellEnter(event, row, ci) {
  if (state.selecting && event.buttons === 1) {
    state.anchor = state.anchor ?? { ...state.active }
    state.active = { rowKey: row.key, fieldId: fields.value[ci].id }
  }
}

function onSelectEnd() {
  state.selecting = false
}

/** Move the cursor by rows and columns, scrolling it into sight. */
function moveBy(dr, dc, { extend = false } = {}) {
  if (recordRows.value.length < 1 || fields.value.length < 1) {
    return
  }
  const r = state.active ? (recordIndexByKey.value.get(state.active.rowKey) ?? 0) : 0
  const c = state.active ? Math.max(fieldIndex(state.active.fieldId), 0) : 0
  const nr = Math.min(Math.max(r + dr, 0), recordRows.value.length - 1)
  const nc = Math.min(Math.max(c + dc, 0), fields.value.length - 1)
  select(recordRows.value[nr].key, fields.value[nc].id, { extend })
  scrollToActive()
}

function scrollToActive() {
  if (!state.active) {
    return
  }
  const index = rowIndexByKey.value.get(state.active.rowKey)
  if (index !== undefined) {
    virtualizer.value.scrollToIndex(index, { align: 'auto' })
  }
  const ci = fieldIndex(state.active.fieldId)
  const el = scroller.value
  if (ci >= frozenCount.value && el) {
    const left = offsets.value[ci]
    const right = left + widthOf(fields.value[ci])
    const frozenEdge =
      offsets.value[frozenCount.value - 1] + widthOf(fields.value[frozenCount.value - 1])
    if (left - frozenEdge < el.scrollLeft) {
      el.scrollLeft = left - frozenEdge
    } else if (right > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = right - el.clientWidth
    }
  }
}

/** The records of the selected range, or of the row given when it is outside it. */
function selectedRecordIds(fallback = null) {
  if (range.value && state.anchor) {
    return recordRows.value.slice(range.value.r0, range.value.r1 + 1).map((row) => row.record.id)
  }
  return fallback ? [fallback.id] : state.active ? [activeRow()?.record.id].filter(Boolean) : []
}

function activeRow() {
  if (!state.active) {
    return null
  }
  return rows.value[rowIndexByKey.value.get(state.active.rowKey)] ?? null
}

// ----------------------------------------
// Keyboard
// ----------------------------------------

function onKeydown(event) {
  if (editing.value) {
    return
  }
  const mod = event.ctrlKey || event.metaKey
  if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) {
      source.redo()
    } else {
      source.undo()
    }
    return
  }
  if (mod && event.key.toLowerCase() === 'y') {
    event.preventDefault()
    source.redo()
    return
  }
  if (mod && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    if (recordRows.value.length > 0) {
      state.anchor = { rowKey: recordRows.value[0].key, fieldId: fields.value[0].id }
      state.active = { rowKey: recordRows.value.at(-1).key, fieldId: fields.value.at(-1).id }
    }
    return
  }
  switch (event.key) {
    case 'ArrowUp':
      event.preventDefault()
      return moveBy(mod ? -1e9 : -1, 0, { extend: event.shiftKey })
    case 'ArrowDown':
      event.preventDefault()
      return moveBy(mod ? 1e9 : 1, 0, { extend: event.shiftKey })
    case 'ArrowLeft':
      event.preventDefault()
      return moveBy(0, mod ? -1e9 : -1, { extend: event.shiftKey })
    case 'ArrowRight':
      event.preventDefault()
      return moveBy(0, mod ? 1e9 : 1, { extend: event.shiftKey })
    case 'Tab':
      event.preventDefault()
      return moveBy(0, event.shiftKey ? -1 : 1)
    case 'Home':
      event.preventDefault()
      return moveBy(0, -1e9)
    case 'End':
      event.preventDefault()
      return moveBy(0, 1e9)
    case 'PageDown':
      event.preventDefault()
      return moveBy(15, 0)
    case 'PageUp':
      event.preventDefault()
      return moveBy(-15, 0)
    case 'Escape':
      state.anchor = null
      return
    case 'Enter':
    case 'F2':
      event.preventDefault()
      if (event.shiftKey && activeRow()) {
        emit('openRecord', activeRow().record.id)
        return
      }
      return startEdit()
    case ' ': {
      const field = fieldById(state.active?.fieldId)
      if (field?.type === 'checkbox' && activeRow()) {
        event.preventDefault()
        toggleCheckbox(activeRow().record, field)
      } else if (event.shiftKey && activeRow()) {
        event.preventDefault()
        emit('openRecord', activeRow().record.id)
      }
      return
    }
    case 'Delete':
    case 'Backspace':
      event.preventDefault()
      return clearRange()
  }
  // -> A character typed over a cell starts editing it with that character, as a spreadsheet does
  if (event.key.length === 1 && !mod && !event.altKey) {
    const field = fieldById(state.active?.fieldId)
    if (field && !['checkbox', 'page'].includes(field.type)) {
      event.preventDefault()
      startEdit(event.key)
    }
  }
}

// ----------------------------------------
// Editing
// ----------------------------------------

const editing = ref(null)

const editorStyle = computed(() => {
  if (!editing.value) {
    return {}
  }
  const index = rowIndexByKey.value.get(editing.value.rowKey)
  const item = virtualRows.value.find((v) => v.index === index)
  const start = item?.start ?? virtualizer.value.getOffsetForIndex?.(index)?.[0] ?? 0
  const ci = fieldIndex(editing.value.field.id)
  const left =
    ci < frozenCount.value
      ? offsets.value[ci] + (scroller.value?.scrollLeft ?? 0)
      : offsets.value[ci]
  return {
    top: `${start}px`,
    left: `${left}px`,
    minWidth: `${widthOf(editing.value.field)}px`,
    minHeight: `${rowSize(rows.value[index])}px`
  }
})

function startEdit(initialText = null) {
  const row = activeRow()
  const field = fieldById(state.active?.fieldId)
  if (!row?.record || !field || !props.canEdit || isComputedType(field.type)) {
    return
  }
  if (field.type === 'checkbox') {
    toggleCheckbox(row.record, field)
    return
  }
  state.anchor = null
  held.value = rows.value
  editing.value = {
    rowKey: row.key,
    recordId: row.record.id,
    field,
    value: row.record.cells[field.id],
    initialText
  }
  scrollToActive()
}

let draftTimer = null
let lastDraft = null

function onDraft(text) {
  lastDraft = text
  if (draftTimer) {
    return
  }
  draftTimer = setTimeout(() => {
    draftTimer = null
    if (editing.value) {
      source.setPresence({
        editing: {
          tableId: props.table.id,
          recordId: editing.value.recordId,
          fieldId: editing.value.field.id,
          draft: String(lastDraft ?? '').slice(0, 1000)
        }
      })
    }
  }, 100)
}

function stopEdit() {
  editing.value = null
  clearTimeout(draftTimer)
  draftTimer = null
  source.setPresence({ editing: null })
  nextTick(() => scroller.value?.focus({ preventScroll: true }))
}

function onEditorCommit(value, { move, addChoices }) {
  const current = editing.value
  if (!current) {
    return
  }
  const ops = []
  if (addChoices?.length > 0 && props.canEditStructure) {
    ops.push({
      op: 'field.update',
      tableId: props.table.id,
      fieldId: current.field.id,
      options: {
        ...current.field.options,
        choices: [...(current.field.options.choices ?? []), ...addChoices]
      }
    })
  }
  if (JSON.stringify(value ?? null) !== JSON.stringify(current.value ?? null)) {
    ops.push({
      op: 'record.update',
      tableId: props.table.id,
      recordId: current.recordId,
      cells: { [current.field.id]: value }
    })
  }
  source.commit(ops)
  stopEdit()
  if (move === 'down') {
    moveBy(1, 0)
  } else if (move === 'right') {
    moveBy(0, 1)
  } else if (move === 'left') {
    moveBy(0, -1)
  }
}

/** Close the editor when anything outside it is clicked, keeping what was typed. */
function onDocumentDown(event) {
  if (
    editing.value &&
    !event.target.closest?.('.record-grid-editor, .w-menu, .w-dialog-root')
  ) {
    editor.value?.commit()
  }
}
document.addEventListener('mousedown', onDocumentDown, true)

function toggleCheckbox(record, field) {
  if (!props.canEdit) {
    return
  }
  source.commit([
    {
      op: 'record.update',
      tableId: props.table.id,
      recordId: record.id,
      cells: { [field.id]: record.cells[field.id] === true ? null : true }
    }
  ])
}

function labelSuggestions(field) {
  if (field.type !== 'labels') {
    return []
  }
  const seen = new Map()
  for (const record of source.recordsOf(props.table.id)) {
    for (const label of record.cells[field.id] ?? []) {
      if (!seen.has(label.toLowerCase())) {
        seen.set(label.toLowerCase(), label)
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

// ----------------------------------------
// Presence
// ----------------------------------------

/** Who else has this cell selected, for its border in their colour. */
const peerCells = computed(() => {
  const map = new Map()
  for (const peer of source.peers) {
    if (peer.tableId === props.table.id && peer.selection) {
      map.set(`${peer.selection.recordId}:${peer.selection.fieldId}`, peer)
    }
  }
  return map
})

const peerDrafts = computed(() => {
  const map = new Map()
  for (const peer of source.peers) {
    if (peer.editing?.tableId === props.table.id) {
      map.set(`${peer.editing.recordId}:${peer.editing.fieldId}`, peer.editing.draft)
    }
  }
  return map
})

function peerAt(recordId, fieldId) {
  return peerCells.value.get(`${recordId}:${fieldId}`) ?? null
}

function draftAt(recordId, fieldId) {
  return peerDrafts.value.get(`${recordId}:${fieldId}`) ?? null
}

// ----------------------------------------
// Records
// ----------------------------------------

/** The records of the table in its own order, which is what a new one's position is between. */
function tableOrder() {
  return source.recordsOf(props.table.id)
}

function addRecord(groupValues = {}) {
  const order = tableOrder()
  const id = newId()
  source.commit([
    {
      op: 'record.insert',
      tableId: props.table.id,
      recordId: id,
      position: positionAt(order, order.length - 1),
      cells: defaultCellsFor(props.table.fields, props.config, groupValues)
    }
  ])
  nextTick(() => {
    const row = recordRows.value.find((r) => r.record.id === id)
    if (row) {
      select(row.key, fields.value[0].id)
      scrollToActive()
    }
  })
}

function insertNear(record, direction) {
  const order = tableOrder()
  const index = order.findIndex((r) => r.id === record.id)
  source.commit([
    {
      op: 'record.insert',
      tableId: props.table.id,
      recordId: newId(),
      position: positionAt(order, direction < 0 ? index - 1 : index),
      cells: defaultCellsFor(props.table.fields, props.config)
    }
  ])
}

function duplicateRecord(record) {
  const order = tableOrder()
  const index = order.findIndex((r) => r.id === record.id)
  const cells = {}
  for (const field of props.table.fields) {
    if (!isComputedType(field.type) && record.cells[field.id] !== undefined) {
      cells[field.id] = record.cells[field.id]
    }
  }
  source.commit([
    {
      op: 'record.insert',
      tableId: props.table.id,
      recordId: newId(),
      position: positionAt(order, index),
      cells
    }
  ])
}

/** Delete one row, as its delete button does, whatever else is selected. */
function deleteRecord(record) {
  source.commit([{ op: 'record.delete', tableId: props.table.id, recordIds: [record.id] }])
  state.anchor = null
}

function deleteRecords(fallback) {
  const ids = selectedRecordIds(fallback)
  if (ids.length < 1) {
    return
  }
  source.commit([{ op: 'record.delete', tableId: props.table.id, recordIds: ids }])
  state.anchor = null
}

/** Clear every writable cell of the selection. */
function clearRange() {
  if (!props.canEdit || !range.value) {
    return
  }
  const { r0, r1, c0, c1 } = range.value
  const ops = []
  for (const row of recordRows.value.slice(r0, r1 + 1)) {
    const cells = {}
    for (const field of fields.value.slice(c0, c1 + 1)) {
      if (!isComputedType(field.type) && row.record.cells[field.id] !== undefined) {
        cells[field.id] = null
      }
    }
    if (Object.keys(cells).length > 0) {
      ops.push({ op: 'record.update', tableId: props.table.id, recordId: row.record.id, cells })
    }
  }
  source.commit(ops)
}

// ----------------------------------------
// Clipboard
// ----------------------------------------

function onCopy(event) {
  if (editing.value || !range.value) {
    return
  }
  event.preventDefault()
  const { r0, r1, c0, c1 } = range.value
  const matrix = recordRows.value
    .slice(r0, r1 + 1)
    .map((row) =>
      fields.value
        .slice(c0, c1 + 1)
        .map((field) => formatValue(field, valueOf(field, row.record), ctx.value, { plain: true }))
    )
  event.clipboardData.setData('text/plain', toDelimited(matrix))
}

function onCut(event) {
  onCopy(event)
  if (!editing.value) {
    clearRange()
  }
}

/**
 * Paste a rectangle at the cursor, or one value over the whole selection. Rows beyond the last record
 * are added; choices a select does not have are added to it, for whoever may change the field; a
 * value a field cannot read is left out rather than refusing the paste.
 */
async function onPaste(event) {
  if (editing.value || !props.canEdit || !range.value) {
    return
  }
  event.preventDefault()
  const text = event.clipboardData.getData('text/plain')
  if (!text) {
    return
  }
  let matrix = parseDelimited(text)
  if (matrix.length < 1) {
    return
  }
  const { r0, r1, c0, c1 } = range.value
  // -> One value over a selected range fills the range
  if (matrix.length === 1 && matrix[0].length === 1 && state.anchor) {
    matrix = Array.from({ length: r1 - r0 + 1 }, () =>
      Array.from({ length: c1 - c0 + 1 }, () => matrix[0][0])
    )
  }
  const targetFields = fields.value.slice(c0, c0 + matrix[0].length)
  const overflow = Math.max(0, r0 + matrix.length - recordRows.value.length)
  if (overflow > 100) {
    const ok = await new Promise((resolve) => {
      confirm({
        title: t('bases.paste.manyTitle'),
        cancel: true,
        message: t('bases.paste.manyMessage', { count: overflow }, overflow)
      })
        .onOk(() => resolve(true))
        .onCancel(() => resolve(false))
        .onDismiss?.(() => resolve(false))
    })
    if (!ok) {
      return
    }
  }

  const ops = []
  // -> Choices first, so that the values naming them can be read
  const effective = new Map()
  for (const [index, field] of targetFields.entries()) {
    let target = field
    if (
      (field.type === 'singleSelect' || field.type === 'multipleSelect') &&
      props.canEditStructure
    ) {
      const missing = missingChoiceNames(
        field,
        matrix.map((row) => row[index] ?? '')
      )
      if (missing.length > 0) {
        const choices = [
          ...(field.options.choices ?? []),
          ...choicesFor(missing, field.options.choices ?? [])
        ]
        ops.push({
          op: 'field.update',
          tableId: props.table.id,
          fieldId: field.id,
          options: { ...field.options, choices }
        })
        target = { ...field, options: { ...field.options, choices } }
      }
    }
    effective.set(field.id, target)
  }

  const order = tableOrder()
  const newPositions = positionsBetween(order.at(-1)?.position ?? null, null, overflow)
  matrix.forEach((cellsText, ri) => {
    const cells = {}
    targetFields.forEach((field, ci) => {
      // -> A system field cannot be written, and a short row leaves the cells past its end alone
      if (isComputedType(field.type) || cellsText[ci] === undefined) {
        return
      }
      const raw = cellsText[ci] ?? ''
      const value = parseText(effective.get(field.id), raw, ctx.value)
      if (value !== undefined || !raw.trim()) {
        cells[field.id] = value ?? null
      }
    })
    const row = recordRows.value[r0 + ri]
    if (row) {
      ops.push({ op: 'record.update', tableId: props.table.id, recordId: row.record.id, cells })
    } else {
      for (const key of Object.keys(cells)) {
        if (cells[key] === null) {
          delete cells[key]
        }
      }
      ops.push({
        op: 'record.insert',
        tableId: props.table.id,
        recordId: newId(),
        position: newPositions[ri - (recordRows.value.length - r0)],
        cells: { ...defaultCellsFor(props.table.fields, props.config), ...cells }
      })
    }
  })
  source.commit(ops.filter((op) => op.op !== 'record.update' || Object.keys(op.cells).length > 0))
}

// ----------------------------------------
// The view: sorting, grouping, widths, order
// ----------------------------------------

function sortBy(field, dir) {
  emit('updateConfig', { sorts: [{ fieldId: field.id, dir }] })
}

function groupBy(field) {
  if (props.config.groups.some((g) => g.fieldId === field.id)) {
    return
  }
  emit('updateConfig', {
    groups: [...props.config.groups, { fieldId: field.id, dir: 'asc' }].slice(0, 3)
  })
}

function hideField(field) {
  const entries = orderedEntries()
  emit('updateConfig', {
    fields: entries.map((e) => (e.id === field.id ? { ...e, hidden: true } : e))
  })
}

function makePrimary(field) {
  source.commit([{ op: 'table.update', tableId: props.table.id, primaryFieldId: field.id }])
}

/** The view's field entries for every field of the table, in its order. */
function orderedEntries() {
  const known = new Map(props.config.fields.map((e) => [e.id, e]))
  const listed = props.config.fields.filter((e) => fieldsById.value.has(e.id))
  const rest = props.table.fields.filter((f) => !known.has(f.id)).map((f) => ({ id: f.id }))
  return [...listed, ...rest]
}

function startResize(event, field) {
  const startX = event.clientX
  const startWidth = widthOf(field)
  state.resizing = { fieldId: field.id, width: startWidth }
  const onMove = (e) => {
    state.resizing = {
      fieldId: field.id,
      width: Math.min(1200, Math.max(60, startWidth + e.clientX - startX))
    }
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    const width = state.resizing?.width
    state.resizing = null
    if (width && width !== startWidth) {
      emit('updateConfig', {
        fields: orderedEntries().map((e) => (e.id === field.id ? { ...e, width } : e))
      })
    }
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp, { once: true })
}

function onFieldDragStart(event, field) {
  event.dataTransfer.setData('application/x-base-field', field.id)
  event.dataTransfer.effectAllowed = 'move'
}

/**
 * A column header takes a drop on either side of it, by the half the pointer is over; `field` null is
 * the cell after the last column, which takes it at the end. Nothing goes before the primary field.
 */
function onFieldDragOver(event, field) {
  if (!event.dataTransfer.types.includes('application/x-base-field')) {
    return
  }
  const cols = fields.value
  let index = cols.length
  if (field) {
    const rect = event.currentTarget.getBoundingClientRect()
    index = cols.indexOf(field) + (event.clientX > rect.left + rect.width / 2 ? 1 : 0)
  }
  if (cols.length === 0 || (index === 0 && cols[0].id === props.table.primaryFieldId)) {
    return
  }
  event.preventDefault()
  dropAt.value =
    index < cols.length
      ? { fieldId: cols[index].id, after: false }
      : { fieldId: cols[cols.length - 1].id, after: true }
}

function onFieldDrop(event) {
  const target = dropAt.value
  dropAt.value = null
  const id = event.dataTransfer.getData('application/x-base-field')
  if (!id || !target) {
    return
  }
  event.preventDefault()
  const entries = orderedEntries()
  const moving = entries.find((e) => e.id === id)
  const rest = entries.filter((e) => e.id !== id)
  // -> Dropped against one of its own edges: it stays where it is
  const anchor = rest.findIndex((e) => e.id === target.fieldId)
  if (!moving || anchor < 0) {
    return
  }
  rest.splice(anchor + (target.after ? 1 : 0), 0, moving)
  if (rest.every((e, i) => e.id === entries[i].id)) {
    return
  }
  emit('updateConfig', { fields: rest })
}

// ----------------------------------------
// Reordering rows
// ----------------------------------------

/**
 * A row dragged by its grip goes into the table's own order (`record.move`), the one order the board
 * and an unsorted view share — so only while this view does not sort, where the place it was dropped
 * would not be where it is drawn. Within its group, when the view groups: another group would mean
 * changing the record's values as well, and some groups (a formula's, a multiple select's) cannot be
 * moved into.
 */
const canReorder = computed(() => props.canEdit && props.config.sorts.length === 0)

/**
 * A row being dragged: `{ rowKey, recordId, group, siblings, target, line }`. `siblings` are the
 * records of its group in their order, `target` where it would land — `{ afterId }` or `{ beforeId }`,
 * null where dropping changes nothing — and `line` the y of the marker drawn there.
 */
const reorder = ref(null)
/** Ends the drag in progress without dropping, should the grid go away under it. */
let cancelReorder = null

/** The group path a record row or an add row belongs to, as their keys spell it. */
function groupPathOf(row) {
  return row.kind === 'add' ? row.key.slice(2) : row.key.slice(0, row.key.lastIndexOf('|'))
}

const AUTOSCROLL_EDGE = 40

function onGripDown(event, row) {
  if (event.button !== 0 || !canReorder.value) {
    return
  }
  event.preventDefault()
  if (editing.value) {
    editor.value?.commit()
  }
  // -> A row held in place for an edit would not move to where it is dropped
  held.value = null
  const group = groupPathOf(row)
  reorder.value = {
    rowKey: row.key,
    recordId: row.record.id,
    group,
    siblings: rows.value
      .filter((r) => r.kind === 'record' && groupPathOf(r) === group)
      .map((r) => r.record.id),
    target: null,
    line: null
  }
  let clientY = event.clientY
  let frame = 0
  // -> Scrolls while the pointer is near the top or the bottom, faster the closer it is to the edge
  const tick = () => {
    const el = scroller.value
    if (!reorder.value || !el) {
      return
    }
    const rect = el.getBoundingClientRect()
    const top = rect.top + HEADER + AUTOSCROLL_EDGE
    const bottom = rect.bottom - FOOTER - AUTOSCROLL_EDGE
    const depth = clientY < top ? clientY - top : clientY > bottom ? clientY - bottom : 0
    if (depth !== 0) {
      el.scrollTop += Math.sign(depth) * Math.ceil(Math.min(Math.abs(depth), AUTOSCROLL_EDGE) / 3)
      aimAt(clientY)
    }
    frame = requestAnimationFrame(tick)
  }
  const onMove = (e) => {
    clientY = e.clientY
    aimAt(clientY)
  }
  const finish = (drop) => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey, true)
    cancelAnimationFrame(frame)
    cancelReorder = null
    const drag = reorder.value
    reorder.value = null
    if (drop && drag?.target) {
      moveRecord(drag.recordId, drag.target)
    }
  }
  const onUp = () => finish(true)
  const onCancel = () => finish(false)
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      finish(false)
    }
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey, true)
  cancelReorder = onCancel
  frame = requestAnimationFrame(tick)
}

/** Point the drag at the gap nearest `clientY`: above or below the row under it, in the same group. */
function aimAt(clientY) {
  const drag = reorder.value
  const el = scroller.value
  if (!drag || !el) {
    return
  }
  const y = clientY - el.getBoundingClientRect().top + el.scrollTop
  const item = virtualizer.value.getVirtualItemForOffset(Math.max(y, HEADER))
  const row = item && rows.value[item.index]
  // -> Over a group's header or another group's rows: the marker stays where it was
  if (!row || row.kind === 'group' || groupPathOf(row) !== drag.group) {
    return
  }
  let target
  let line
  if (row.kind === 'add') {
    // -> The add row ends its group: after the last record above it
    const last = drag.siblings.at(-1)
    target = { afterId: last }
    line = item.start
  } else if (y > item.start + item.size / 2) {
    target = { afterId: row.record.id }
    line = item.end
  } else {
    target = { beforeId: row.record.id }
    line = item.start
  }
  // -> Against its own edges, or beside the neighbour it already has, the row would not move
  const at = drag.siblings.indexOf(drag.recordId)
  const unmoved = target.afterId
    ? target.afterId === drag.recordId || drag.siblings[at - 1] === target.afterId
    : target.beforeId === drag.recordId || drag.siblings[at + 1] === target.beforeId
  drag.target = unmoved ? null : target
  drag.line = unmoved ? null : line
}

/**
 * Move a record next to another in the table's order: right after it, or right after whatever comes
 * before it — so that it lands beside that record even when the view hides the ones in between.
 */
function moveRecord(recordId, { afterId, beforeId }) {
  const order = tableOrder().filter((r) => r.id !== recordId)
  const index = order.findIndex((r) => r.id === (afterId ?? beforeId))
  if (index < 0) {
    return
  }
  source.commit([
    {
      op: 'record.move',
      tableId: props.table.id,
      recordId,
      position: positionAt(order, afterId ? index : index - 1)
    }
  ])
}

function setSummary(field, fn) {
  const summaries = { ...props.config.summaries }
  if (fn) {
    summaries[field.id] = fn
  } else {
    delete summaries[field.id]
  }
  emit('updateConfig', { summaries })
}

function summaryText(field) {
  const fn = props.config.summaries[field.id]
  const value = summarize(field, result.value.records, fn)
  if (value === null) {
    return '–'
  }
  if (['percentFilled', 'percentChecked'].includes(fn)) {
    return `${value}%`
  }
  if (['sum', 'average', 'median', 'min', 'max', 'range'].includes(fn)) {
    return formatValue(field, value, ctx.value)
  }
  if (['earliest', 'latest'].includes(fn)) {
    return formatValue(field, value, ctx.value)
  }
  return String(value)
}

// ----------------------------------------
// From outside
// ----------------------------------------

/** Put the cursor on a record, as the record panel or a deep link does. */
function focusRecord(recordId) {
  const row = recordRows.value.find((r) => r.record.id === recordId)
  if (row) {
    select(row.key, fields.value[0].id)
    scrollToActive()
  }
}

defineExpose({ focusRecord, addRecord })

watch(
  () => props.table.id,
  () => {
    state.active = null
    state.anchor = null
    held.value = null
    editing.value = null
  }
)

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentDown, true)
  clearTimeout(draftTimer)
  cancelReorder?.()
})
</script>

<style lang="scss">
.record-grid {
  position: relative;
  height: 100%;
  min-height: 0;

  --grid-line: rgba(0, 0, 0, 0.08);
  --grid-bg: #fff;
  --grid-header-bg: #f7f8fa;
  --grid-hover: rgba(0, 0, 0, 0.025);
  /* -> The "Add a Record" row: a band tinted with the primary, its words in the primary itself */
  --grid-add-bg: #{color-mix(in srgb, #fff, $primary 6%)};
  --grid-add-hover: #{color-mix(in srgb, #fff, $primary 11%)};
  --grid-add-ink: #{$primary};

  @at-root body.body--dark &, .w-dark-surface & {
    --grid-line: rgba(255, 255, 255, 0.08);
    --grid-bg: #{$dark-5};
    --grid-header-bg: #{$dark-4};
    --grid-hover: rgba(255, 255, 255, 0.03);
    --grid-add-bg: #{color-mix(in srgb, $dark-5, $primary 10%)};
    --grid-add-hover: #{color-mix(in srgb, $dark-5, $primary 16%)};
    --grid-add-ink: #{color-mix(in srgb, $primary, #fff 45%)};
  }

  &-scroller {
    position: absolute;
    inset: 0;
    overflow: auto;
    outline: none;
    background-color: var(--grid-bg);
    font-size: 0.85rem;
  }

  &-inner {
    position: relative;
  }

  /* -- Header -- */

  &-header {
    position: sticky;
    top: 0;
    z-index: 4;
    display: flex;
    height: 36px;
    background-color: var(--grid-header-bg);
    border-bottom: 1px solid var(--grid-line);
  }

  &-hcell {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    border-right: 1px solid var(--grid-line);
    background-color: var(--grid-header-bg);
    font-weight: 500;
    font-size: 0.8rem;
    user-select: none;

    &.is-frozen {
      position: sticky;
      z-index: 2;
    }
    &.is-last-frozen {
      box-shadow: 2px 0 0 var(--grid-line);
    }
    &.is-col-hover {
      background-color: color-mix(in srgb, var(--grid-header-bg), #{$primary} 10%);
    }
    &.is-add {
      justify-content: center;
      width: 48px;
      cursor: pointer;
      opacity: 0.7;

      &:hover {
        opacity: 1;
      }
    }
    &.is-actions {
      width: 48px;
    }
    &.is-drop-before {
      box-shadow: inset 2px 0 0 $primary;
    }
    &.is-drop-after {
      box-shadow: inset -2px 0 0 $primary;
    }
  }
  &-hicon {
    opacity: 0.55;
  }
  &-hname {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-hmenu {
    display: inline-flex;
    padding: 2px;
    border-radius: 4px;
    opacity: 0.5;
    cursor: pointer;

    &:hover {
      opacity: 1;
      background-color: var(--grid-hover);
    }
  }
  &-resize {
    position: absolute;
    top: 0;
    right: -3px;
    z-index: 3;
    width: 6px;
    height: 100%;
    cursor: col-resize;

    &:hover {
      background-color: rgba($primary, 0.4);
    }
  }

  /* -- Rows -- */

  &-row {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    width: 100%;
    border-bottom: 1px solid var(--grid-line);

    // -> The row as well as its cells, for the stretch past the last column when the grid is wider;
    //    not a group's, whose header leaves a gap above it
    &:not(.is-group):hover {
      background-color: color-mix(in srgb, var(--grid-bg), #888 4%);
    }
    &:hover {
      .record-grid-cell,
      .record-grid-gutter {
        background-color: color-mix(in srgb, var(--grid-bg), #888 4%);
      }
      .record-grid-expand,
      .record-grid-grip {
        opacity: 0.7;
      }
      .record-grid-grip.is-disabled {
        opacity: 0.3;
      }
    }
    &.is-dragged {
      opacity: 0.5;
    }
    &.is-group {
      border-bottom: none;
    }
    /* -> Opaque, as the cells are: the column lines below the rows would otherwise run through them */
    &.is-group {
      background-color: var(--grid-bg);
    }
    &.is-add {
      background-color: var(--grid-add-bg);

      &:hover {
        background-color: var(--grid-add-hover);
      }
    }
  }

  &-gutter {
    position: sticky;
    left: 0;
    z-index: 2;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 0 6px 0 12px;
    background-color: var(--grid-bg);
    color: rgba(128, 128, 128, 0.9);
    font-size: 0.75rem;

    &.is-header {
      background-color: var(--grid-header-bg);
      border-right: 1px solid var(--grid-line);
    }
    &.is-footer {
      background-color: var(--grid-header-bg);
      white-space: nowrap;
      overflow: hidden;
    }
  }
  &-number {
    font-variant-numeric: tabular-nums;

    /* -> A record's number opens it, as the expand button beside it does */
    &.is-link {
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;

      &:hover {
        color: $primary;
        text-decoration: underline;
      }
    }
  }
  &-gutter-mark {
    opacity: 0.6;
  }
  /* -> The grip takes the gutter's left padding, the number following it */
  &-gutter:has(> .record-grid-grip) {
    padding-left: 2px;
  }
  &-grip + &-number {
    flex: 1;
    margin-left: 4px;
  }
  &-grip {
    display: inline-flex;
    padding: 2px;
    border-radius: 4px;
    opacity: 0;
    cursor: grab;
    touch-action: none;

    &:hover {
      opacity: 1 !important;
      background-color: var(--grid-hover);
    }
    &.is-spacer {
      visibility: hidden;
    }
    &.is-disabled {
      cursor: not-allowed;

      &:hover {
        opacity: 0.3 !important;
        background-color: transparent;
      }
    }
  }
  &-dropline {
    position: absolute;
    left: 0;
    z-index: 2;
    width: 100%;
    height: 2px;
    margin-top: -1px;
    background-color: $primary;
    pointer-events: none;
  }
  &.is-reordering {
    user-select: none;

    &,
    * {
      cursor: grabbing !important;
    }
  }
  &-expand {
    display: inline-flex;
    padding: 3px;
    border-radius: 4px;
    opacity: 0;
    cursor: pointer;

    &:hover {
      opacity: 1 !important;
      background-color: var(--grid-hover);
    }
  }

  &-cell {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    padding: 0 8px;
    border-right: 1px solid var(--grid-line);
    background-color: var(--grid-bg);
    cursor: default;
    overflow: hidden;

    &.is-frozen {
      position: sticky;
      z-index: 1;
    }
    &.is-last-frozen {
      box-shadow: 2px 0 0 var(--grid-line);
    }
    &.is-in-range {
      background-color: rgba($primary, 0.08) !important;
    }
    /* -> The column of the header or summary under the pointer; see `hoverFieldId` */
    &.is-col-hover {
      background-color: color-mix(in srgb, var(--grid-bg), #{$primary} 5%);
    }
    &.is-active {
      box-shadow: inset 0 0 0 2px $primary;
    }
    &.has-peer:not(.is-active) {
      box-shadow: inset 0 0 0 2px var(--peer-color);
    }
  }
  .is-medium &-cell,
  .is-tall &-cell {
    align-items: flex-start;
    padding-top: 7px;

    .record-cell {
      flex-wrap: wrap;
      white-space: normal;
    }
  }

  &-peer {
    position: absolute;
    top: 0;
    right: 0;
    padding: 0 4px;
    border-bottom-left-radius: 3px;
    background-color: var(--peer-color);
    color: #fff;
    font-size: 0.6rem;
    line-height: 13px;
    pointer-events: none;
  }
  &-draft {
    color: rgba(128, 128, 128, 1);
    font-style: italic;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /*
    The rows' delete buttons, in a column of their own under the header's +. Out of sight until the
    row is hovered, so a grid of a thousand rows is not a column of a thousand bins; red under the
    pointer, since it deletes. A keyboard user reaches the same with Delete on a selection or the
    row's context menu.
  */
  &-actions {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 48px;
  }
  &-delete {
    display: inline-flex;
    padding: 4px;
    border-radius: 4px;
    opacity: 0;
    cursor: pointer;
    transition: opacity 0.1s;

    &:hover,
    &:focus-visible {
      opacity: 1 !important;
      background-color: rgba($negative, 0.1);
      color: $negative;
    }
  }
  &-row:hover &-delete {
    opacity: 0.55;
  }

  &-checkbox {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    margin: auto;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1.5px rgba(128, 128, 128, 0.6);
    cursor: pointer;

    &.is-checked {
      background-color: $positive;
      box-shadow: none;
      color: #fff;
    }
    &:disabled {
      cursor: default;
    }
  }

  &-group {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 100%;
    margin-top: 6px;
    border-top: 1px solid var(--grid-line);
    border-bottom: 1px solid var(--grid-line);
    background-color: var(--grid-header-bg);
    text-align: left;
    cursor: pointer;

    .record-cell {
      flex: none;
      max-width: 50%;
    }
  }
  &-group-field {
    opacity: 0.6;
    font-size: 0.75rem;
  }
  &-group-count {
    padding: 0 8px;
    border-radius: 10px;
    background-color: var(--grid-hover);
    font-size: 0.75rem;
    opacity: 0.8;
  }

  /* -> Its band and its hover are the row's (`.record-grid-row.is-add`), so they reach both edges */
  &-addrow {
    display: flex;
    align-items: center;
    width: 100%;
    color: var(--grid-add-ink);
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
  }

  /* -- Editor -- */

  &-editor {
    position: absolute;
    z-index: 5;
    background-color: var(--grid-bg);
    box-shadow:
      0 0 0 2px $primary,
      0 6px 20px rgba(0, 0, 0, 0.15);
    border-radius: 2px;
  }

  /* -- Footer -- */

  &-footer {
    position: absolute;
    left: 0;
    z-index: 3;
    display: flex;
    height: 34px;
    min-width: 100%;
    border-top: 1px solid var(--grid-line);
    background-color: var(--grid-header-bg);
  }
  /* -- Column lines below the rows; see the markup -- */

  &-guides {
    position: absolute;
    top: 0;
    left: 0;
    /*
      A stacking context of its own, at the bottom: what is frozen in here is raised above the lines
      scrolling under it, and has to stay below every row drawn after it -- the rows are positioned
      too, and without this a frozen column's guide painted over their cells.
    */
    z-index: 0;
    display: flex;
    width: 100%;
    pointer-events: none;
  }
  &-guide {
    flex: none;
    border-right: 1px solid var(--grid-line);

    /* -> Opaque where frozen, so the lines of the columns scrolled under it do not show through */
    &.is-frozen {
      position: sticky;
      z-index: 1;
      background-color: var(--grid-bg);
    }
    &.is-last-frozen {
      box-shadow: 2px 0 0 var(--grid-line);
    }
    /* -> After the frozen fill, which it tints rather than loses to */
    &.is-col-hover {
      background-color: color-mix(in srgb, var(--grid-bg), #{$primary} 5%);
    }
  }

  &-fcell {
    display: flex;
    flex: none;
    align-items: center;
    /* -> The column's line, carried through the footer, so a summary sits between its field's lines */
    border-right: 1px solid var(--grid-line);
    background-color: var(--grid-header-bg);

    &.is-col-hover {
      background-color: color-mix(in srgb, var(--grid-header-bg), #{$primary} 10%);
    }

    &.is-frozen {
      position: sticky;
      z-index: 1;
    }
    &.is-last-frozen {
      box-shadow: 2px 0 0 var(--grid-line);
    }
  }
  &-summary {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    width: 100%;
    height: 100%;
    padding: 0 8px;
    font-size: 0.75rem;
    cursor: pointer;

    &:hover {
      background-color: var(--grid-hover);
    }
    &:not(.is-set) .record-grid-summary-hint {
      opacity: 0;
    }
    &:hover .record-grid-summary-hint {
      opacity: 0.5;
    }
  }
}
</style>
