<template>
  <aside class="base-pane base-record" :aria-label="t('bases.record.panel')">
    <!--
      The record's name -- its primary field -- as the panel's heading, and typed into where it stands.
      What it was made and last changed by under it, and the record's own actions beside it.
    -->
    <header class="base-record-header">
      <div class="base-record-head">
        <div class="base-record-heading">
          <template v-if="record && primaryField">
            <input
              v-if="titleTyped"
              ref="titleInput"
              v-model="titleDraft"
              class="base-record-title is-input w-field"
              :class="{ 'is-number': primaryField.type === `number` }"
              :inputmode="primaryField.type === `number` ? `decimal` : undefined"
              :maxlength="
                primaryField.type === `text`
                  ? (primaryField.options.maxLength ?? DEFAULT_TEXT_LENGTH)
                  : undefined
              "
              :placeholder="t('bases.record.untitled')"
              :aria-label="primaryField.name"
              @focus="titleFocused = true"
              @blur="onTitleBlur"
              @keydown.enter.prevent="titleInput?.blur()"
              @keydown.esc.prevent.stop="cancelTitle" />
            <record-cell-editor
              v-else-if="editingFieldId === primaryField.id"
              :ref="(el) => (editor = el)"
              class="base-record-title-editor"
              :field="primaryField"
              :value="record.cells[primaryField.id]"
              mode="form"
              @commit="(value, extra) => commitField(primaryField, value, extra)"
              @cancel="editingFieldId = null" />
            <button
              v-else-if="editable(primaryField)"
              type="button"
              class="base-record-title is-button w-field"
              @click="startEdit(primaryField)">
              {{ title }}
            </button>
            <h2 v-else class="base-record-title">{{ title }}</h2>
          </template>
          <h2 v-else class="base-record-title">{{ title }}</h2>
          <div v-if="record && createdLine" class="base-record-meta">{{ createdLine }}</div>
        </div>
        <div class="base-record-actions">
          <w-btn
            v-if="canEdit && record"
            flat
            dense
            round
            size="13px"
            icon="la:trash"
            color="negative"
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
        </div>
      </div>
    </header>

    <div v-if="!record" class="base-pane-empty">
      {{ t('bases.record.gone') }}
    </div>

    <!--
      Two columns: what is read -- text, long text, markdown, links -- in the wide one, everything else
      as a list of facts beside it. One under the other where the panel is too narrow for both, and one
      column alone where a record has fields of only one kind.

      Its comments are at the foot of the wide one, under the fields -- and last of all where there is
      one column, so that a long discussion does not come between the fields.
    -->
    <w-scroll-area v-else class="base-pane-body">
      <div
        class="base-record-columns"
        :class="{ 'is-single': columns.length < 2 && !showsComments }">
        <div
          v-for="column of columns"
          :key="column.key"
          class="base-record-column"
          :class="`is-${column.key}`">
          <div
            v-for="field of column.fields"
            :key="field.id"
            class="base-pane-field"
            :class="{
              'is-checkbox': field.type === `checkbox`,
              'is-multiline': field.type === `longText` || field.type === `markdown`
            }">
            <div class="base-pane-label">
              <w-icon :name="FIELD_TYPE_ICONS[field.type]" size="13px" class="opacity-60" />
              <span>{{ field.name }}</span>
            </div>
            <div v-if="field.description" class="base-pane-desc">{{ field.description }}</div>
            <!-- Editing -->
            <div v-if="editingFieldId === field.id" class="base-pane-editing">
              <record-cell-editor
                :ref="(el) => (editor = el)"
                :field="field"
                :value="record.cells[field.id]"
                mode="form"
                :can-add-choices="canEditStructure"
                :suggestions="labelSuggestions(field)"
                @commit="(value, extra) => commitField(field, value, extra)"
                @cancel="editingFieldId = null" />
              <div v-if="field.type === `markdown`" class="base-pane-hint">
                <w-icon name="la:markdown" size="14px" />{{ t('bases.record.markdownHint') }}
              </div>
            </div>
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
              @click="onValueClick(field, $event)"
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
          <!-- Who made the record and who changed it last, each with when, at the column's foot -->
          <div v-if="column.key === `side`" class="base-record-stamps">
            <div v-for="stamp of stamps" :key="stamp.key" class="base-record-stamp">
              <record-user-avatar v-if="stamp.userId" :id="stamp.userId" size="32px" />
              <w-avatar v-else size="32px" icon="la:user" class="base-record-stamp-nobody" />
              <div class="base-record-stamp-text">
                <div
                  class="base-record-stamp-name"
                  :class="{ 'is-inactive': stamp.userId && !userActive(stamp.userId) }">
                  {{
                    stamp.userId
                      ? baseStore.nameOf('user', stamp.userId)
                      : t('bases.history.someone')
                  }}
                </div>
                <div class="base-record-stamp-when">
                  <w-icon :name="stamp.icon" size="13px" />
                  <span>{{ stamp.label }}</span>
                  <span v-if="stamp.at" class="base-record-stamp-dot">·</span>
                  <time v-if="stamp.at" :datetime="stamp.at" :title="when(stamp.at)">{{
                    stamp.time
                  }}</time>
                </div>
              </div>
            </div>
          </div>
        </div>
        <page-talk
          v-if="showsComments"
          ref="talk"
          class="base-record-talk"
          :class="{ 'is-alone': columns.length < 2 }"
          inline
          :record="{ tableId, id: recordId }" />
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
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import {
  DEFAULT_TEXT_LENGTH,
  formatValue,
  isComputedType,
  isEmptyValue,
  parseText,
  valueOf
} from '@backend/records'

import BaseChangeLines from './BaseChangeLines.vue'
import RecordCell from '@/components/records/RecordCell.vue'
import RecordCellEditor from '@/components/records/RecordCellEditor.vue'
import RecordUserAvatar from '@/components/records/RecordUserAvatar.vue'

import { notify } from '@/composables/notify'
import { FIELD_TYPE_ICONS, useFieldContext } from '@/composables/baseRecords'
import { timeAgo } from '@/helpers/baseTime'

import { baseApiPath, useBaseStore } from '@/stores/base'
import { useNotificationsStore } from '@/stores/notifications'

const PageTalk = defineAsyncComponent(() => import('@/components/PageTalk.vue'))

/**
 * One record, every field of it as a form, and -- in a second pane, on request -- what has been done
 * to it: what a row's expand button opens, and `?record=` links to.
 *
 * The primary field is the heading, edited in place; the rest is laid out in two columns, the wide one
 * for what is read (text, long text, markdown, links) and a narrow one for everything else. Every
 * field, including the ones the view hides, the view's order first; a field the reader may not change
 * is shown and not offered for editing.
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
  },
  /** A record just added: its primary field is focused on opening, to be typed into at once. */
  autofocus: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['close'])

const { t } = useI18n()
const baseStore = useBaseStore()
const notificationsStore = useNotificationsStore()
const { ctx } = useFieldContext()

const editingFieldId = ref(null)
const historyOpen = ref(false)
const history = reactive({ loading: false, changes: [] })

const table = computed(() => baseStore.tableById(props.tableId))
const record = computed(() => baseStore.recordById(props.tableId, props.recordId))
const canEdit = computed(() => baseStore.rights.canEdit)
const canEditStructure = computed(() => baseStore.rights.canEditStructure)

const primaryField = computed(
  () => table.value?.fields.find((f) => f.id === table.value.primaryFieldId) ?? null
)

/** Every field but the primary one, which is the heading: the view's order first. */
const bodyFields = computed(() => {
  const order = new Map((props.config?.fields ?? []).map((entry, index) => [entry.id, index]))
  return (table.value?.fields ?? [])
    .filter((f) => f !== primaryField.value)
    .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9))
})

/** The types that are read rather than glanced at, and so go in the wide column. */
const MAIN_COLUMN_TYPES = ['text', 'longText', 'markdown', 'url']

/**
 * Who made the record and when, and who changed it last and when: at the foot of the side column for
 * every record, whether or not the table has fields for them, each as its author's avatar and name
 * with the moment under it. Read off the record itself rather than through fields; a field of one of
 * these types that the table does have is left out of the columns, rather than shown twice.
 */
const SYSTEM_FIELD_TYPES = ['createdBy', 'createdTime', 'updatedBy', 'updatedTime']

const TIME_FIELDS = {
  created: { id: 'system:createdTime', type: 'createdTime', options: {} },
  updated: { id: 'system:updatedTime', type: 'updatedTime', options: {} }
}

const stamps = computed(() => {
  const r = record.value
  if (!r) {
    return []
  }
  return [
    {
      key: 'created',
      icon: 'la:calendar-plus',
      label: t('bases.record.stampCreated'),
      userId: r.createdBy,
      at: r.createdAt
    },
    {
      key: 'updated',
      icon: 'la:calendar-check',
      label: t('bases.record.stampUpdated'),
      userId: r.updatedBy,
      at: r.updatedAt
    }
  ].map((stamp) => ({
    ...stamp,
    time: stamp.at ? formatValue(TIME_FIELDS[stamp.key], stamp.at, ctx.value) : ''
  }))
})

function userActive(id) {
  return baseStore.users[id]?.isActive !== false
}

const columns = computed(() =>
  [
    { key: 'main', fields: bodyFields.value.filter((f) => MAIN_COLUMN_TYPES.includes(f.type)) },
    {
      key: 'side',
      fields: bodyFields.value.filter(
        (f) => !MAIN_COLUMN_TYPES.includes(f.type) && !SYSTEM_FIELD_TYPES.includes(f.type)
      )
    }
    // -> The side column always stands, for the record's authors at its foot
  ].filter((column) => column.key === 'side' || column.fields.length > 0)
)

const title = computed(
  () =>
    (record.value &&
      primaryField.value &&
      formatValue(primaryField.value, record.value.cells[primaryField.value.id], ctx.value)) ||
    t('bases.record.untitled')
)

/** Who made the record and when, and when it was last changed if that was later. */
const createdLine = computed(() => {
  const r = record.value
  if (!r?.createdAt) {
    return ''
  }
  const created = r.createdBy
    ? t('bases.record.createdBy', {
        when: when(r.createdAt),
        name: baseStore.nameOf('user', r.createdBy)
      })
    : t('bases.record.created', { when: when(r.createdAt) })
  if (!r.updatedAt || r.updatedAt === r.createdAt) {
    return created
  }
  return `${created} · ${t('bases.record.updated', { when: when(r.updatedAt) })}`
})

// -> The names in that line, which nothing else on screen may have asked for
watch(
  () => [record.value?.createdBy, record.value?.updatedBy],
  (ids) => baseStore.requestNames({ users: ids.filter(Boolean) }),
  { immediate: true }
)

/*
  Its comments: the discussion a page has on its Talk tab, for this record alone. Not until the record
  is saved, since a record just added is open here before the server knows of it.
*/
const talk = ref(null)
const showsComments = computed(
  () => baseStore.showsComments && Boolean(record.value) && !baseStore.isUnsaved(props.recordId)
)

// -> Somebody commented, here or elsewhere, or may have while the connection was lost
watch(
  () => [baseStore.commentRevisions[props.recordId], baseStore.commentsEpoch],
  () => talk.value?.reload({ quiet: true })
)

// -> Reading a record's comments is reading the notifications about them
watch(
  showsComments,
  (shown) => {
    if (shown) {
      notificationsStore.markRecordSeen(props.recordId)
    }
  },
  { immediate: true }
)

/*
  The heading, typed into in place where the primary field is a line of text or a number: an input
  drawn as the heading until it is pointed at. Committed on Enter and on leaving it, put back on
  Escape. A date opens its editor under the heading instead, as any other date does.

  What it shows follows the record while it is not being typed into, so a change made by somebody
  else arrives; once focused it is the reader's until they leave it.
*/
const titleInput = ref(null)
const titleDraft = ref('')
const titleFocused = ref(false)

const titleTyped = computed(
  () =>
    primaryField.value &&
    editable(primaryField.value) &&
    ['text', 'number'].includes(primaryField.value.type)
)

function storedTitleText() {
  const value = record.value?.cells[primaryField.value?.id]
  return value === undefined || value === null ? '' : String(value)
}

watch(
  () => [primaryField.value?.id, record.value?.cells[primaryField.value?.id]],
  () => {
    if (!titleFocused.value) {
      titleDraft.value = storedTitleText()
    }
  },
  { immediate: true }
)

function onTitleBlur() {
  titleFocused.value = false
  const field = primaryField.value
  if (!field || !record.value) {
    return
  }
  const typed = titleDraft.value.trim()
  let value = typed || null
  if (typed && field.type === 'number') {
    value = parseText(field, typed, ctx.value) ?? undefined
  }
  if (value === undefined) {
    // -> Not a number: what was there stays
    titleDraft.value = storedTitleText()
    return
  }
  commitField(field, value)
  titleDraft.value = storedTitleText()
}

function cancelTitle() {
  titleDraft.value = storedTitleText()
  titleFocused.value = false
  titleInput.value?.blur()
}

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

/*
  A menu or a dialog the editor opened is part of it: a list's popup, the file manager a page field
  picks from. Both are teleported to the body, so they are matched by class -- `.w-dialog-root` being
  the root of every WDialog, which has no `.w-dialog` class.
*/
function insideEditor(target) {
  return Boolean(
    editor.value?.$el?.contains?.(target) || target.closest?.('.w-menu, .w-dialog-root')
  )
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
  // -> The heading's input where it is one; any other primary field (a date, say) opens its editor
  if (props.autofocus && record.value && primaryField.value) {
    if (titleTyped.value) {
      titleInput.value?.focus()
    } else {
      startEdit(primaryField.value)
    }
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentDown, true)
  document.removeEventListener('click', onDocumentClick, true)
})

/** A click on a value opens its editor -- unless it was on a link inside it, which is followed. */
function onValueClick(field, event) {
  if (event.target.closest?.('a')) {
    return
  }
  startEdit(field)
}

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
  The record: as wide as a page's article and its sidebar together, where the base is wide enough,
  and the whole of the base where it is not.
*/
.base-pane.base-record {
  width: 1280px;
}

.base-record {
  /* -> Set off from the body by a shade: a touch darker than the pane in light, lighter in dark */
  &-header {
    padding: 18px 12px 16px 24px;
    border-bottom: 1px solid rgba(128, 128, 128, 0.15);
    background-color: rgba(0, 0, 0, 0.025);

    @at-root body.body--dark &, .w-dark-surface & {
      background-color: rgba(255, 255, 255, 0.03);
    }
  }
  &-head {
    display: flex;
    align-items: flex-start;
    gap: 16px;
  }
  &-heading {
    flex: 1;
    min-width: 0;
  }
  &-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding-top: 4px;
  }
  /*
    The primary field as a heading. Typed into in place (an input) or opened (a button, for a date):
    both drawn as the heading until pointed at, then as a field's well -- `.w-field`'s palette, so in
    the dark theme too. Pulled out by its own padding so that its text lines up with the meta line.
  */
  &-title {
    display: block;
    width: calc(100% + 16px);
    margin: 0 0 0 -8px;
    padding: 2px 8px;
    border: 0;
    border-radius: 8px;
    background-color: transparent;
    color: inherit;
    font-family: inherit;
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 1.35;
    text-align: left;
    overflow-wrap: anywhere;

    &.is-input,
    &.is-button {
      cursor: text;
      transition:
        box-shadow 0.15s,
        background-color 0.15s;

      &:hover {
        background-color: var(--w-field-well);
        box-shadow: var(--w-field-well-sh-hover);
      }
      &:focus,
      &:focus-visible {
        outline: none;
        background-color: var(--w-field-well-focus);
        box-shadow: var(--w-field-focus-sh);
      }
    }
    &.is-input::placeholder {
      color: var(--w-field-ph);
      font-weight: 500;
    }
    &.is-number {
      font-variant-numeric: tabular-nums;
    }
  }
  &-title-editor {
    max-width: 360px;
  }
  &-meta {
    margin-top: 4px;
    font-size: 0.8rem;
    opacity: 0.6;
  }

  /*
    The body in two columns: what is read in the wide one, and the rest as a list of facts beside it,
    set off by a rule as a sidebar is.
  */
  &-columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 400px;
    gap: 32px;
    padding: 20px 24px 32px;

    &.is-single {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  /*
    The comments under the wide column's fields: a row of their own, so that they can follow the side
    column where there is only one. The second row takes up whatever the side column has more of than
    the fields, which leaves no gap between them and the comments.
  */
  &-columns:not(.is-single) {
    grid-template-rows: auto 1fr;
  }
  &-columns:not(.is-single) > &-column.is-main {
    grid-area: 1 / 1;
  }
  &-columns:not(.is-single) > &-column.is-side {
    grid-area: 1 / 2 / span 2;
  }
  &-talk.page-talk.is-inline {
    grid-area: 2 / 1;
    min-width: 0;
    margin: 0;

    &.is-alone {
      grid-area: 1 / 1 / span 2;
      padding-top: 0;
      border-top: 0;
    }
  }
  &-column.is-side:not(:only-child) {
    padding-left: 24px;
    border-left: 1px solid rgba(128, 128, 128, 0.15);
  }
  /* -> Both columns alike: each field's label above its value, a little more room between fields */
  &-column .base-pane-field {
    margin-bottom: 20px;
  }
  /*
    Long text and markdown with more room above and below, as text that is read rather than glanced
    at: the value waiting to be edited, and the box it is typed into (a textarea only these two get).
  */
  &-column .base-pane-field.is-multiline > .base-pane-value.is-editable,
  &-column .record-editor.is-form > .record-editor-textarea {
    padding-block: 10px;
  }
  /*
    The side column's wells a size down from the form's 40px, as a list of facts rather than a form:
    a value waiting to be edited, and a line typed into once it is. A list or a calendar keeps its own
    size, being a panel rather than a line.
  */
  &-column.is-side .base-pane-value.is-editable,
  &-column.is-side .record-editor.is-form > .record-editor-input {
    min-height: 32px;
    border-radius: 8px;
    font-size: 13px;
  }
  &-column.is-side .base-pane-value.is-editable {
    padding: 3px 10px;
  }
  &-column.is-side .record-editor.is-form > .record-editor-input {
    padding: 0 10px;
  }
  /*
    A checkbox beside its label rather than under it: a tick is too small to be given a line of its
    own. The description, if any, still goes under the two.
  */
  &-column .base-pane-field.is-checkbox {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 10px;

    > .base-pane-label {
      margin-bottom: 0;
    }
    > .base-pane-check {
      min-height: 0;
    }
    > .base-pane-desc {
      order: 1;
      flex-basis: 100%;
      margin: 2px 0 0;
    }
  }
  /*
    The record's authors as a card at the foot of the side column, set off from the fields the table
    defines by its own shade rather than by a rule: one row per author, their avatar beside their
    name and, under it, what they did and when.
  */
  &-stamps {
    overflow: hidden;
    border: 1px solid rgba(128, 128, 128, 0.18);
    border-radius: 10px;
    background-color: rgba(0, 0, 0, 0.02);

    @at-root body.body--dark &, .w-dark-surface & {
      background-color: rgba(255, 255, 255, 0.03);
    }
  }
  /* -> A little more room above it when it follows fields than the fields keep between them */
  &-column .base-pane-field + &-stamps {
    margin-top: 28px;
  }
  &-stamp {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;

    & + & {
      border-top: 1px solid rgba(128, 128, 128, 0.15);
    }
  }
  /* -> Nobody to name (made by the wiki itself, say): a neutral disc in place of an avatar */
  &-stamp-nobody {
    background-color: rgba(128, 128, 128, 0.18);
    opacity: 0.7;
  }
  &-stamp-text {
    flex: 1;
    min-width: 0;
  }
  &-stamp-name {
    overflow: hidden;
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;

    &.is-inactive {
      opacity: 0.5;
    }
  }
  &-stamp-when {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-top: 2px;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    opacity: 0.65;
  }
  &-stamp-dot {
    opacity: 0.6;
  }
}

/*
  The panel's fields filled rather than sunken. A form's well -- off-white, an inset shadow, a
  hairline edge -- stacked down a white pane reads as a form to fill in, where this is a record to
  read. Here a field is a flat tint of the ink instead, darker under the pointer, and white with the
  accent's ring and halo while it has focus, so the one being edited lifts out of the rest.

  Done through `.w-field`'s palette, so the value waiting to be edited, the line or text typed into
  once it is (`RecordCellEditor.vue`) and the heading's hover all follow. The palette is declared in
  a layer (`tailwind.css`) and this stylesheet is not, so this wins over its dark values too: they
  are restated below.
*/
.base-record .w-field {
  --w-field-well: rgb(24 28 36 / 0.05);
  --w-field-well-hover: rgb(24 28 36 / 0.08);
  --w-field-well-focus: #fff;
  /* -> A hairline in light, barely there: enough to give the tint an edge against the white pane */
  --w-field-well-sh: inset 0 0 0 1px rgb(24 28 36 / 0.06);
  --w-field-well-sh-hover: inset 0 0 0 1px rgb(24 28 36 / 0.09);
  --w-field-focus-sh:
    0 0 0 1.5px var(--w-field-edge-focus),
    0 0 0 5px color-mix(in srgb, var(--color-primary) 15%, transparent);
}
body.body--dark .base-record .w-field,
.w-dark-surface .base-record .w-field {
  --w-field-well: rgb(255 255 255 / 0.055);
  --w-field-well-hover: rgb(255 255 255 / 0.085);
  --w-field-well-focus: rgb(0 0 0 / 0.25);
  --w-field-well-sh: none;
  --w-field-well-sh-hover: none;
  --w-field-focus-sh:
    0 0 0 1.5px var(--w-field-edge-focus),
    0 0 0 5px color-mix(in srgb, var(--color-primary) 22%, transparent);
}
/* -> The tint deepened under the pointer, and its edge with it */
.base-record .base-pane-value.is-editable:hover:not(:focus),
.base-record .record-editor.is-form > .record-editor-input:hover:not(:focus),
.base-record .record-editor.is-form > .record-editor-textarea:hover:not(:focus) {
  background-color: var(--w-field-well-hover);
  box-shadow: var(--w-field-well-sh-hover);
}
/*
  -> A list or a calendar opened in place is being edited from the moment it opens: framed by the
     focus ring rather than a hairline, so it reads as the field it replaced.
*/
.base-record .record-editor.is-form .record-editor-panel {
  box-shadow: var(--w-field-focus-sh);
}

/* -> Too narrow for two columns: the facts under what is read, the rule above them instead */
@container base-body (max-width: 840px) {
  .base-record-columns {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .base-record-columns:not(.is-single) {
    grid-template-rows: none;
  }
  .base-record-columns:not(.is-single) > .base-record-column.is-main,
  .base-record-columns:not(.is-single) > .base-record-column.is-side {
    grid-area: auto;
  }
  .base-record-talk.page-talk.is-inline,
  .base-record-talk.page-talk.is-inline.is-alone {
    grid-area: auto;
    margin-top: 16px;
    padding-top: 20px;
    border-top: 1px solid rgba(128, 128, 128, 0.15);
  }
  .base-record-column.is-side:not(:only-child) {
    padding: 20px 0 0;
    border-top: 1px solid rgba(128, 128, 128, 0.15);
    border-left: 0;
  }
}

/*
  The record's history, beside the record: a pane nested in the record's own, so it moves and closes
  with it, set against the record's inner edge. Narrower, being a list of lines rather than a form.
*/
.base-pane.base-record-history {
  right: 100%;
  width: 380px;
  border-right: 1px solid rgba(128, 128, 128, 0.15);
}
/*
  -> Too narrow for both side by side: over the record's own sidebar instead, and over all of it on
     a narrow screen. Its close button gives the record back.
*/
@container base-body (max-width: 1660px) {
  .base-pane.base-record-history {
    right: 0;
    border-right: 0;
  }
}
@container base-body (max-width: 880px) {
  .base-pane.base-record-history {
    width: 100%;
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
    /* -> Rendered markdown takes the whole well, so a code block scrolls inside it */
    .record-cell.is-markdown {
      flex: 1;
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
  /* -> Under a field being edited: what may be written in it */
  &-hint {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
    font-size: 0.72rem;
    opacity: 0.6;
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
