<template>
  <aside class="base-pane" :aria-label="t('bases.record.panel')">
    <header class="base-pane-header">
      <w-icon name="la:file-invoice" class="mr-2 opacity-60" />
      <div class="base-pane-title">{{ title }}</div>
      <w-btn
        v-if="canEdit && record"
        flat
        dense
        round
        size="13px"
        icon="la:trash"
        :aria-label="t('bases.record.deleteOne')"
        @click="deleteRecord">
        <w-tooltip>{{ t('bases.record.deleteOne') }}</w-tooltip>
      </w-btn>
      <w-btn
        v-if="baseStore.rights.canReadHistory && record"
        flat
        dense
        round
        size="13px"
        icon="la:history"
        :color="historyOpen ? `primary` : undefined"
        :aria-label="t('bases.record.history')"
        :aria-pressed="historyOpen"
        @click="historyOpen = !historyOpen">
        <w-tooltip>{{ t('bases.record.history') }}</w-tooltip>
      </w-btn>
      <w-btn
        flat
        dense
        round
        size="13px"
        icon="la:link"
        :aria-label="t('bases.record.copyLink')"
        @click="copyLink">
        <w-tooltip>{{ t('bases.record.copyLink') }}</w-tooltip>
      </w-btn>
      <w-btn
        flat
        dense
        round
        size="13px"
        icon="la:times"
        :aria-label="t('common.actions.close')"
        @click="emit('close')" />
    </header>

    <div v-if="!record" class="base-pane-empty">
      {{ t('bases.record.gone') }}
    </div>

    <w-scroll-area v-else class="base-pane-body">
      <div class="base-pane-fields">
        <div v-for="field of shownFields" :key="field.id" class="base-pane-field">
          <div class="base-pane-label">
            <w-icon :name="FIELD_TYPE_ICONS[field.type]" size="13px" class="opacity-60" />
            <span>{{ field.name }}</span>
          </div>
          <div v-if="field.description" class="base-pane-desc">{{ field.description }}</div>
          <!-- Editing -->
          <record-cell-editor
            v-if="editingFieldId === field.id"
            :ref="(el) => (editor = el)"
            :field="field"
            :value="record.cells[field.id]"
            mode="form"
            :can-add-choices="canEditStructure"
            :suggestions="labelSuggestions(field)"
            @commit="(value, extra) => commitField(field, value, extra)"
            @cancel="editingFieldId = null" />
          <!-- A checkbox is ticked in place -->
          <div v-else-if="field.type === `checkbox`" class="base-pane-check">
            <w-checkbox
              :model-value="record.cells[field.id] === true"
              color="positive"
              :disabled="!editable(field)"
              :aria-label="field.name"
              @update:model-value="toggle(field)" />
          </div>
          <!-- Showing -->
          <div
            v-else
            class="base-pane-value"
            :class="{ 'is-editable w-field w-field-well': editable(field) }"
            :tabindex="editable(field) ? 0 : -1"
            @click="startEdit(field)"
            @keydown.enter.prevent="startEdit(field)">
            <record-cell
              v-if="!isEmptyValue(valueOf(field, record))"
              :field="field"
              :value="valueOf(field, record)"
              multiline />
            <span v-else-if="editable(field)" class="base-pane-value-placeholder">{{
              t('bases.record.emptyEditable')
            }}</span>
            <span v-else class="opacity-40">—</span>
          </div>
        </div>
      </div>
    </w-scroll-area>

    <!--
      Its history, in a pane of its own beside this one rather than under the fields, where it
      crowded them: behind the header's History button, and fetched only while it is open. Docked to
      the record's inner side, or over it where the base is too narrow for both (`base-body`, in
      `PageBase.vue`).
    -->
    <aside
      v-if="historyOpen && record"
      class="base-pane base-record-history"
      :aria-label="t('bases.record.history')">
      <header class="base-pane-header">
        <w-icon name="la:history" class="mr-2 opacity-60" />
        <div class="base-pane-title">{{ t('bases.record.history') }}</div>
        <w-btn
          flat
          dense
          round
          size="13px"
          icon="la:times"
          :aria-label="t('common.actions.close')"
          @click="historyOpen = false" />
      </header>
      <w-scroll-area class="base-pane-body">
        <div class="base-pane-history">
          <div v-if="history.loading && history.changes.length < 1" class="opacity-60 text-caption">
            {{ t('bases.history.loading') }}
          </div>
          <div v-for="change of history.changes" :key="change.seq" class="base-pane-change">
            <div class="base-pane-change-who">
              <strong>{{
                change.userId ? baseStore.nameOf('user', change.userId) : t('bases.history.someone')
              }}</strong>
              <span class="opacity-60"> · {{ when(change.at) }}</span>
              <span v-if="change.via" class="base-pane-via">{{
                t(`bases.history.via.${change.via}`)
              }}</span>
            </div>
            <base-change-lines :ops="change.ops" :record-id="recordId" />
          </div>
        </div>
      </w-scroll-area>
    </aside>
  </aside>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatValue, isComputedType, isEmptyValue, valueOf } from '@backend/records'

import BaseChangeLines from './BaseChangeLines.vue'
import RecordCell from '@/components/records/RecordCell.vue'
import RecordCellEditor from '@/components/records/RecordCellEditor.vue'

import { notify } from '@/composables/notify'
import { FIELD_TYPE_ICONS, useFieldContext } from '@/composables/baseRecords'
import { timeAgo } from '@/helpers/baseTime'

import { baseApiPath, useBaseStore } from '@/stores/base'

/**
 * One record, every field of it as a form, and -- in a second pane, on request -- what has been done
 * to it: what a row's expand button opens, and `?record=` links to.
 *
 * Every field, including the ones the view hides, the view's order first; a field the reader may not
 * change is shown and not offered for editing.
 */

const props = defineProps({
  tableId: {
    type: String,
    required: true
  },
  recordId: {
    type: String,
    required: true
  },
  /** The view's configuration, for its field order. */
  config: {
    type: Object,
    default: null
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const baseStore = useBaseStore()
const { ctx } = useFieldContext()

const editingFieldId = ref(null)
const historyOpen = ref(false)
const history = reactive({ loading: false, changes: [] })

const table = computed(() => baseStore.tableById(props.tableId))
const record = computed(() => baseStore.recordById(props.tableId, props.recordId))
const canEdit = computed(() => baseStore.rights.canEdit)
const canEditStructure = computed(() => baseStore.rights.canEditStructure)

const shownFields = computed(() => {
  const fields = table.value?.fields ?? []
  const order = new Map((props.config?.fields ?? []).map((entry, index) => [entry.id, index]))
  const primary = fields.find((f) => f.id === table.value.primaryFieldId)
  const rest = fields
    .filter((f) => f !== primary)
    .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9))
  return primary ? [primary, ...rest] : rest
})

const title = computed(() => {
  const primary = table.value?.fields.find((f) => f.id === table.value.primaryFieldId)
  return (
    (record.value && primary && formatValue(primary, record.value.cells[primary.id], ctx.value)) ||
    t('bases.record.untitled')
  )
})

function editable(field) {
  return canEdit.value && !isComputedType(field.type)
}

/*
  A click anywhere outside the open editor keeps what is in it and closes it, as the grid does -- a
  list editor (labels, a multiple select) has no other way out but Escape, and is tall enough to
  cover the fields below it.

  On the click rather than on mousedown, as the grid does it, and in the capture phase: closing the
  editor on mousedown collapses it under the pointer, the field aimed at moves up before the button
  is released, and the click lands on something else. Captured, it closes the editor before the click
  reaches its target, which is still where it was -- so clicking the next field opens it at once.
  A press that began in the editor (selecting its text, and letting go outside) is not a click away.
*/
const editor = ref(null)
let pressedInEditor = false

function insideEditor(target) {
  return Boolean(editor.value?.$el?.contains?.(target) || target.closest?.('.w-menu, .w-dialog'))
}

function onDocumentDown(event) {
  pressedInEditor = editingFieldId.value !== null && insideEditor(event.target)
}

function onDocumentClick(event) {
  if (editingFieldId.value === null || pressedInEditor || insideEditor(event.target)) {
    return
  }
  editor.value?.commit()
}

onMounted(() => {
  document.addEventListener('mousedown', onDocumentDown, true)
  document.addEventListener('click', onDocumentClick, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentDown, true)
  document.removeEventListener('click', onDocumentClick, true)
})

function startEdit(field) {
  if (editable(field)) {
    editingFieldId.value = field.id
  }
}

function commitField(field, value, { addChoices } = {}) {
  const ops = []
  if (addChoices?.length > 0 && canEditStructure.value) {
    ops.push({
      op: 'field.update',
      tableId: props.tableId,
      fieldId: field.id,
      options: { ...field.options, choices: [...(field.options.choices ?? []), ...addChoices] }
    })
  }
  if (JSON.stringify(value ?? null) !== JSON.stringify(record.value.cells[field.id] ?? null)) {
    ops.push({
      op: 'record.update',
      tableId: props.tableId,
      recordId: props.recordId,
      cells: { [field.id]: value }
    })
  }
  baseStore.commit(ops)
  editingFieldId.value = null
}

function toggle(field) {
  if (!editable(field)) {
    return
  }
  baseStore.commit([
    {
      op: 'record.update',
      tableId: props.tableId,
      recordId: props.recordId,
      cells: { [field.id]: record.value.cells[field.id] ? null : true }
    }
  ])
}

function deleteRecord() {
  baseStore.commit([{ op: 'record.delete', tableId: props.tableId, recordIds: [props.recordId] }])
  emit('close')
}

function labelSuggestions(field) {
  if (field.type !== 'labels') {
    return []
  }
  const seen = new Map()
  for (const r of baseStore.recordsOf(props.tableId)) {
    for (const label of r.cells[field.id] ?? []) {
      seen.set(label.toLowerCase(), label)
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b))
}

async function copyLink() {
  const url = new URL(window.location.href)
  url.searchParams.set('table', props.tableId)
  url.searchParams.set('record', props.recordId)
  try {
    await navigator.clipboard.writeText(url.toString())
    notify({ type: 'positive', message: t('bases.record.linkCopied') })
  } catch {
    notify({ type: 'negative', message: t('bases.record.linkCopyFailed') })
  }
}

function when(at) {
  return timeAgo(at, ctx.value.locale)
}

async function loadHistory() {
  if (!baseStore.rights.canReadHistory) {
    return
  }
  history.loading = true
  try {
    const data = await API_CLIENT.get(baseApiPath(baseStore, '/history'), {
      searchParams: { recordId: props.recordId, limit: 50 }
    }).json()
    history.changes = data.changes
    baseStore.requestNames({ users: data.changes.map((c) => c.userId).filter(Boolean) })
  } catch (err) {
    console.warn(err)
  } finally {
    history.loading = false
  }
}

// -> Fetched when the history pane opens, and not before: most records are opened to be read
watch(historyOpen, (open) => {
  if (open) {
    loadHistory()
  }
})
// -> A change to this record arriving while its history is open belongs in it
watch(
  () => baseStore.seq,
  () => {
    if (historyOpen.value && record.value) {
      loadHistoryLater()
    }
  }
)

let historyTimer = null
function loadHistoryLater() {
  clearTimeout(historyTimer)
  historyTimer = setTimeout(loadHistory, 1500)
}
</script>

<style lang="scss">
/*
  The record's history, beside the record: a pane nested in the record's own, so it moves and closes
  with it, set against the record's inner edge. Narrower, being a list of lines rather than a form.
*/
.base-pane.base-record-history {
  right: 100%;
  width: 380px;
  border-right: 1px solid rgba(128, 128, 128, 0.15);
}
/* -> Too narrow for both side by side: over the record instead, which its close button gives back */
@container base-body (max-width: 880px) {
  .base-pane.base-record-history {
    right: 0;
    width: 100%;
    border-right: 0;
  }
}

.base-pane {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  width: 440px;
  max-width: 100%;
  background-color: #fff;
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.12);

  @at-root body.body--dark &, .w-dark-surface & {
    background-color: $dark-4;
    box-shadow: -8px 0 24px rgba(0, 0, 0, 0.5);
  }

  &-header {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 10px 12px 10px 16px;
    border-bottom: 1px solid rgba(128, 128, 128, 0.15);
  }
  &-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  &-empty {
    padding: 24px 16px;
    opacity: 0.6;
  }
  &-body {
    flex: 1;
    min-height: 0;
  }
  &-fields {
    padding: 12px 16px;
  }
  &-field {
    margin-bottom: 14px;
  }
  &-label {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
    font-size: 0.75rem;
    font-weight: 500;
    opacity: 0.75;
  }
  &-desc {
    margin: -2px 0 4px;
    font-size: 0.7rem;
    opacity: 0.55;
  }
  &-value {
    display: flex;
    align-items: center;
    min-height: 32px;
    width: 100%;
    padding: 4px 8px;
    border-radius: 4px;
    font-size: 0.875rem;
    text-align: left;

    .record-cell {
      flex-wrap: wrap;
      white-space: normal;
    }
    /*
      Drawn as a WInput's well (`.w-field-well`, in `tailwind.css`), so a value waiting to be edited
      looks like a field. The well's metrics are restated: it is in a layer, so the plain value's
      above would win. Padded top and bottom for a value that wraps -- chips, a long text -- and in
      the value's ink and weight rather than the well's secondary ink.
    */
    &.is-editable {
      min-height: 40px;
      padding: 6px 12px;
      border-radius: 9px;
      color: var(--w-field-ink);
      font-size: 14px;
      font-weight: 500;
      cursor: text;

      &:focus {
        outline: none;
      }
    }
    /* -> An empty field's prompt, as a WInput's placeholder */
    &-placeholder {
      color: var(--w-field-ph);
      font-weight: 400;
    }
  }
  /* -> The height of a field beside it, so a form of mixed fields keeps an even rhythm */
  &-check {
    display: flex;
    align-items: center;
    min-height: 40px;
  }
  &-history {
    padding: 12px 16px 24px;
  }
  &-section {
    margin: 12px 0 8px;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.6;
  }
  &-change {
    margin-bottom: 12px;
  }
  &-change-who {
    margin-bottom: 2px;
    font-size: 0.8rem;
  }
  &-via {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 8px;
    background-color: rgba($primary, 0.1);
    color: $primary;
    font-size: 0.65rem;
  }
}
</style>
