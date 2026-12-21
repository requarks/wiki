<template>
  <div
    class="record-editor"
    :class="[`is-${field.type}`, `is-${mode}`, { 'w-field': mode === 'form' }]"
    @keydown.stop="onKeydown">
    <!-- ----------------------------- -->
    <!-- Text, number, link, address -->
    <!-- ----------------------------- -->
    <input
      v-if="isLineInput"
      ref="input"
      class="record-editor-input"
      :class="{ 'is-number': field.type === `number` }"
      :type="field.type === `email` ? `email` : `text`"
      :inputmode="field.type === `number` ? `decimal` : undefined"
      :value="text"
      :aria-label="field.name"
      @input="onTextInput" />

    <!-- ----------------------------- -->
    <!-- Long text, markdown -->
    <!-- ----------------------------- -->
    <textarea
      v-else-if="isMultilineText"
      ref="input"
      class="record-editor-textarea"
      :value="text"
      :aria-label="field.name"
      @input="onTextInput" />

    <!-- ----------------------------- -->
    <!-- Date -->
    <!-- ----------------------------- -->
    <div v-else-if="field.type === `date`" class="record-editor-panel">
      <div class="flex items-center gap-2 px-2 pt-2">
        <input
          ref="input"
          class="record-editor-input flex-1"
          :value="text"
          :placeholder="datePlaceholder"
          :aria-label="field.name"
          @input="onTextInput" />
        <input
          v-if="field.options.includeTime"
          class="record-editor-input record-editor-time"
          type="time"
          :value="time"
          :aria-label="t('bases.editor.time')"
          @input="time = $event.target.value" />
      </div>
      <w-date
        class="record-editor-calendar"
        :model-value="pickedDate"
        @update:model-value="pickDate" />
      <div class="record-editor-actions">
        <w-btn flat dense no-caps size="13px" :label="t('bases.editor.today')" @click="pickToday" />
        <w-btn
          flat
          dense
          no-caps
          size="13px"
          :label="t('bases.editor.clear')"
          @click="emitCommit(null)" />
      </div>
    </div>

    <!-- ----------------------------- -->
    <!-- Selects and labels -->
    <!-- ----------------------------- -->
    <div v-else-if="isChoiceType" class="record-editor-panel">
      <div v-if="isMulti && selected.length > 0" class="record-editor-chips">
        <span
          v-for="item of selectedItems"
          :key="item.key"
          class="record-chip"
          :class="item.color ? `record-chip--${item.color}` : `record-chip--outline`">
          {{ item.label }}
          <button
            type="button"
            class="record-editor-unchip"
            :aria-label="t('bases.editor.remove')"
            @click="toggle(item.key)">
            <w-icon name="la:times" size="10px" />
          </button>
        </span>
      </div>
      <input
        ref="input"
        class="record-editor-input record-editor-search"
        :value="query"
        :placeholder="
          field.type === `labels` ? t('bases.editor.addLabel') : t('bases.editor.findChoice')
        "
        :aria-label="field.name"
        @input="onQueryInput" />
      <div class="record-editor-options" role="listbox">
        <button
          v-for="(option, index) of filteredOptions"
          :key="option.key"
          type="button"
          role="option"
          class="record-editor-option"
          :class="{
            'is-active': index === activeIndex,
            'is-selected': selected.includes(option.key)
          }"
          :aria-selected="selected.includes(option.key)"
          @mouseenter="activeIndex = index"
          @click="pickOption(option)">
          <w-icon
            v-if="isMulti"
            :name="selected.includes(option.key) ? `la:check-square` : `la:square`"
            size="16px"
            class="mr-2 opacity-60" />
          <span v-if="option.create" class="record-editor-create">
            <w-icon name="la:plus" size="14px" class="mr-1" />{{
              t('bases.editor.create', { name: option.label })
            }}
          </span>
          <span
            v-else
            class="record-chip"
            :class="option.color ? `record-chip--${option.color}` : `record-chip--outline`"
            >{{ option.label }}</span
          >
        </button>
        <div v-if="filteredOptions.length < 1" class="record-editor-empty">
          {{ t('bases.editor.noChoices') }}
        </div>
      </div>
    </div>

    <!-- ----------------------------- -->
    <!-- Users -->
    <!-- ----------------------------- -->
    <div v-else-if="field.type === `user`" class="record-editor-panel">
      <div v-if="selected.length > 0" class="record-editor-chips">
        <span v-for="id of selected" :key="id" class="record-chip record-chip--outline">
          {{ source.nameOf('user', id) }}
          <button
            type="button"
            class="record-editor-unchip"
            :aria-label="t('bases.editor.remove')"
            @click="toggle(id)">
            <w-icon name="la:times" size="10px" />
          </button>
        </span>
      </div>
      <input
        ref="input"
        class="record-editor-input record-editor-search"
        :value="query"
        :placeholder="t('bases.editor.findUser')"
        :aria-label="field.name"
        @input="onUserQuery" />
      <div class="record-editor-options" role="listbox">
        <button
          v-for="(option, index) of userOptions"
          :key="option.id"
          type="button"
          role="option"
          class="record-editor-option"
          :class="{
            'is-active': index === activeIndex,
            'is-selected': selected.includes(option.id)
          }"
          @mouseenter="activeIndex = index"
          @click="pickUser(option)">
          <w-avatar
            size="22px"
            class="mr-2 record-user-avatar"
            :style="{ backgroundColor: collabUserColor(option.id) }">
            <img v-if="option.hasAvatar" :src="`/_user/${option.id}/avatar`" alt="" />
            <template v-else>{{ (option.name || '?')[0].toUpperCase() }}</template>
          </w-avatar>
          <span class="truncate">{{ option.name }}</span>
          <w-icon
            v-if="selected.includes(option.id)"
            name="la:check"
            class="ml-auto opacity-60"
            size="14px" />
        </button>
        <div v-if="userError" class="record-editor-empty">{{ userError }}</div>
        <div v-else-if="userOptions.length < 1" class="record-editor-empty">
          {{ query ? t('bases.editor.noUsers') : t('bases.editor.typeToFindUsers') }}
        </div>
      </div>
    </div>

    <!-- ----------------------------- -->
    <!-- Pages -->
    <!-- ----------------------------- -->
    <div v-else-if="field.type === `page`" class="record-editor-panel">
      <div v-if="selected.length > 0" class="record-editor-chips">
        <span v-for="id of selected" :key="id" class="record-chip record-chip--outline">
          {{ source.nameOf('page', id) }}
          <button
            type="button"
            class="record-editor-unchip"
            :aria-label="t('bases.editor.remove')"
            @click="toggle(id)">
            <w-icon name="la:times" size="10px" />
          </button>
        </span>
      </div>
      <div class="record-editor-actions">
        <w-btn
          ref="input"
          flat
          dense
          no-caps
          size="13px"
          icon="la:file-alt"
          color="primary"
          :label="t('bases.editor.pickPage')"
          @click="pickPage" />
        <w-btn
          v-if="field.options.multiple"
          flat
          dense
          no-caps
          size="13px"
          :label="t('bases.editor.done')"
          @click="emitCommit(selected)" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { choicesFor, CHOICE_COLORS, formatValue, isMultiValued, parseText } from '@backend/records'

import { collabUserColor } from '@/composables/collab'
import { dialog } from '@/composables/dialog'
import { useFieldContext } from '@/composables/baseRecords'

import { useRecordSource } from '@/composables/recordSource'

/**
 * Editing one value of a record, as its field type is edited: a line of text, a calendar, a list of
 * choices to pick from (and, for whoever may change the field, to add to), a user search, the page
 * picker.
 *
 * Emits `commit` with the value to store — or `null` to clear — and `{ move, addChoices }`: where the
 * grid's cursor goes next (Enter down, Tab right), and choices to add to the field in the same change.
 * Nothing is validated here beyond parsing what was typed: the server normalizes every value, and the
 * grid shows what it stored.
 *
 * Emits `draft` with the text as it is typed, which the grid shares with everybody else as a preview
 * of the cell being edited (`dev/specs/bases.md` §6.4).
 */

const props = defineProps({
  field: {
    type: Object,
    required: true
  },
  value: {
    type: [String, Number, Boolean, Array],
    default: undefined
  },
  /** A character typed over the cell, which replaces what is there as a spreadsheet does. */
  initialText: {
    type: String,
    default: null
  },
  /** `cell` over the grid, `form` in the record panel. */
  mode: {
    type: String,
    default: 'cell'
  },
  /** Whether choices may be added to a select from here. */
  canAddChoices: {
    type: Boolean,
    default: false
  },
  /** The labels already used in the column, offered as suggestions. */
  suggestions: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['commit', 'cancel', 'draft'])

const { t } = useI18n()
const source = useRecordSource()
const { ctx } = useFieldContext()

const input = ref(null)

// ----------------------------------------
// Text
// ----------------------------------------

const isLineInput = computed(() => ['text', 'number', 'url', 'email'].includes(props.field.type))
/** Typed into a box of several lines, and stored as typed. */
const isMultilineText = computed(() => ['longText', 'markdown'].includes(props.field.type))

function initialTextOf() {
  if (props.initialText !== null) {
    return props.initialText
  }
  if (props.value === undefined || props.value === null) {
    return ''
  }
  if (props.field.type === 'number') {
    return String(props.value)
  }
  if (props.field.type === 'date') {
    return formatValue(
      { ...props.field, options: { ...props.field.options, includeTime: false } },
      String(props.value).slice(0, 10),
      ctx.value
    )
  }
  return String(props.value)
}

const text = ref(initialTextOf())

function onTextInput(event) {
  text.value = event.target.value
  emit('draft', text.value)
}

/** What was typed, as a value of the field. */
function parsedText() {
  if (!text.value.trim()) {
    return null
  }
  if (props.field.type === 'text' || isMultilineText.value) {
    return text.value
  }
  return parseText(props.field, text.value, ctx.value) ?? undefined
}

// ----------------------------------------
// Dates
// ----------------------------------------

const datePlaceholder = computed(() =>
  new Intl.DateTimeFormat(ctx.value.locale, { dateStyle: 'short' }).format(
    new Date(Date.UTC(2026, 11, 31))
  )
)

/** The day the field holds, as `YYYY-MM-DD` in the zone it is shown in. */
function dayOfValue() {
  if (!props.value) {
    return null
  }
  if (!props.field.options.includeTime) {
    return props.value
  }
  try {
    return Temporal.Instant.from(props.value)
      .toZonedDateTimeISO(props.field.options.timeZone ?? ctx.value.timeZone)
      .toPlainDate()
      .toString()
  } catch {
    return null
  }
}

const pickedDate = ref(dayOfValue())

const time = ref(
  (() => {
    if (!props.value || !props.field.options.includeTime) {
      return '09:00'
    }
    try {
      return Temporal.Instant.from(props.value)
        .toZonedDateTimeISO(props.field.options.timeZone ?? ctx.value.timeZone)
        .toPlainTime()
        .toString({ smallestUnit: 'minute' })
    } catch {
      return '09:00'
    }
  })()
)

if (props.field.type === 'date' && props.initialText === null && pickedDate.value) {
  text.value = formatValue(
    { ...props.field, type: 'date', options: {} },
    pickedDate.value,
    ctx.value
  )
}

function pickDate(day) {
  pickedDate.value = day
  text.value = formatValue({ ...props.field, type: 'date', options: {} }, day, ctx.value)
  if (!props.field.options.includeTime) {
    emitCommit(day)
  }
}

function pickToday() {
  pickDate(ctx.value.today)
}

/** The date typed or picked, as the field stores it. */
function dateValue() {
  const typed = text.value.trim()
  if (!typed) {
    return null
  }
  const day = parseText({ ...props.field, options: {} }, typed, ctx.value) ?? pickedDate.value
  if (!day) {
    return undefined
  }
  if (!props.field.options.includeTime) {
    return day
  }
  try {
    const [hour, minute] = (time.value || '00:00').split(':').map(Number)
    return Temporal.PlainDate.from(day)
      .toZonedDateTime({
        timeZone: props.field.options.timeZone ?? ctx.value.timeZone,
        plainTime: Temporal.PlainTime.from({ hour, minute })
      })
      .toInstant()
      .toString({ smallestUnit: 'millisecond' })
  } catch {
    return undefined
  }
}

// ----------------------------------------
// Choices, labels, references
// ----------------------------------------

const isChoiceType = computed(() =>
  ['singleSelect', 'multipleSelect', 'labels'].includes(props.field.type)
)
const isMulti = computed(() => isMultiValued(props.field))

const selected = ref(
  props.value === undefined || props.value === null
    ? []
    : Array.isArray(props.value)
      ? [...props.value]
      : [props.value]
)
const query = ref(props.initialText ?? '')
const activeIndex = ref(0)
/** Choices typed into existence here, added to the field with the value. */
const addedChoices = ref([])

const allChoices = computed(() => [...(props.field.options.choices ?? []), ...addedChoices.value])

const selectedItems = computed(() =>
  selected.value.map((key) => {
    if (props.field.type === 'labels') {
      return { key, label: key, color: null }
    }
    const choice = allChoices.value.find((c) => c.id === key)
    return { key, label: choice?.name ?? '?', color: choice?.color ?? 'grey' }
  })
)

const filteredOptions = computed(() => {
  const needle = query.value.trim().toLowerCase()
  let options
  if (props.field.type === 'labels') {
    options = props.suggestions
      .filter((label) => !needle || label.toLowerCase().includes(needle))
      .slice(0, 50)
      .map((label) => ({ key: label, label, color: null }))
    if (needle && !props.suggestions.some((label) => label.toLowerCase() === needle)) {
      options.unshift({ key: query.value.trim(), label: query.value.trim(), create: true })
    }
    return options
  }
  options = allChoices.value
    .filter((choice) => !needle || choice.name.toLowerCase().includes(needle))
    .map((choice) => ({ key: choice.id, label: choice.name, color: choice.color }))
  if (
    needle &&
    props.canAddChoices &&
    !allChoices.value.some((choice) => choice.name.toLowerCase() === needle)
  ) {
    options.push({ key: '$new', label: query.value.trim(), create: true })
  }
  return options
})

function onQueryInput(event) {
  query.value = event.target.value
  activeIndex.value = 0
  emit('draft', query.value)
}

function toggle(key) {
  if (selected.value.includes(key)) {
    selected.value = selected.value.filter((item) => item !== key)
  } else {
    selected.value = [...selected.value, key]
  }
}

function pickOption(option) {
  let key = option.key
  if (option.create && props.field.type !== 'labels') {
    const [choice] = choicesFor([option.label], allChoices.value)
    choice.color = CHOICE_COLORS[allChoices.value.length % CHOICE_COLORS.length]
    addedChoices.value = [...addedChoices.value, choice]
    key = choice.id
  }
  if (!isMulti.value) {
    emitCommit(key)
    return
  }
  toggle(key)
  query.value = ''
  activeIndex.value = 0
  nextTick(() => input.value?.focus())
}

// -- Users

const userOptions = ref([])
const userError = ref('')
let userTimer = null

function onUserQuery(event) {
  query.value = event.target.value
  activeIndex.value = 0
  clearTimeout(userTimer)
  userTimer = setTimeout(searchUsers, 200)
}

async function searchUsers() {
  const q = query.value.trim()
  if (!q) {
    userOptions.value = []
    return
  }
  try {
    userOptions.value = await API_CLIENT.get('users/lookup', {
      searchParams: { query: q, limit: 10 }
    }).json()
    userError.value = ''
  } catch (err) {
    userOptions.value = []
    userError.value =
      err.response?.status === 403
        ? t('bases.editor.cannotListUsers')
        : t('bases.editor.searchFailed')
  }
}

function pickUser(option) {
  source.users = {
    ...source.users,
    [option.id]: { name: option.name, hasAvatar: option.hasAvatar, isActive: true }
  }
  if (!props.field.options.multiple) {
    emitCommit(option.id)
    return
  }
  toggle(option.id)
}

// -- Pages

function pickPage() {
  dialog({
    component: defineAsyncComponent(() => import('@/components/FilePickerDialog.vue')),
    componentProps: { kind: 'page', folderPath: props.field.options.under ?? null }
  }).onOk((item) => {
    if (!item?.id) {
      return
    }
    source.pages = {
      ...source.pages,
      [item.id]: {
        status: 'ok',
        title: item.title,
        path: [item.folderPath, item.fileName].filter(Boolean).join('/'),
        locale: item.locale,
        icon: ''
      }
    }
    if (!props.field.options.multiple) {
      emitCommit(item.id)
      return
    }
    if (!selected.value.includes(item.id)) {
      selected.value = [...selected.value, item.id]
    }
  })
}

// ----------------------------------------
// Committing
// ----------------------------------------

function emitCommit(value, move = null) {
  emit('commit', value, { move, addChoices: addedChoices.value })
}

/** The value as edited, for whichever kind of editor this is. */
function currentValue() {
  if (isLineInput.value || isMultilineText.value) {
    return parsedText()
  }
  if (props.field.type === 'date') {
    return dateValue()
  }
  if (isMulti.value || props.field.type === 'labels') {
    // -> A label typed and not yet added is added by committing, as a spreadsheet would
    if (
      props.field.type === 'labels' &&
      query.value.trim() &&
      !selected.value.includes(query.value.trim())
    ) {
      return [...selected.value, query.value.trim()]
    }
    return selected.value
  }
  return selected.value[0] ?? null
}

/** Commit what is there, moving the grid's cursor; an unreadable value commits nothing. */
function commitCurrent(move = null) {
  const value = currentValue()
  if (value === undefined) {
    emit('cancel')
    return
  }
  emitCommit(value, move)
}

function onKeydown(event) {
  const listType = isChoiceType.value || props.field.type === 'user'
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (event.key === 'Tab') {
    event.preventDefault()
    commitCurrent(event.shiftKey ? 'left' : 'right')
    return
  }
  if (listType && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    const count =
      props.field.type === 'user' ? userOptions.value.length : filteredOptions.value.length
    if (count > 0) {
      activeIndex.value = (activeIndex.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    }
    return
  }
  if (event.key === 'Enter') {
    if (
      isMultilineText.value &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.shiftKey || props.mode === 'form')
    ) {
      // -> A new line: Shift+Enter over the grid, Enter in the record panel
      return
    }
    event.preventDefault()
    if (listType) {
      const options = props.field.type === 'user' ? userOptions.value : filteredOptions.value
      const option = options[activeIndex.value]
      if (option && (query.value.trim() || !isMulti.value)) {
        if (props.field.type === 'user') {
          pickUser(option)
        } else {
          pickOption(option)
        }
        return
      }
    }
    commitCurrent('down')
  }
  if (
    event.key === 'Backspace' &&
    listType &&
    !query.value &&
    selected.value.length > 0 &&
    isMulti.value
  ) {
    selected.value = selected.value.slice(0, -1)
  }
}

/** For the grid: commit whatever is there when the editor is closed by clicking elsewhere. */
function commit() {
  commitCurrent(null)
}

defineExpose({ commit })

onMounted(() => {
  nextTick(() => {
    const el = input.value?.$el ?? input.value
    el?.focus?.()
    // -> Typed over the cell: the caret after what was typed, not the whole text selected
    if (el?.setSelectionRange && props.initialText === null && isLineInput.value) {
      el.select()
    }
    if (props.initialText) {
      emit('draft', props.initialText)
    }
  })
})

onBeforeUnmount(() => {
  clearTimeout(userTimer)
})
</script>

<style lang="scss">
.record-editor {
  font-size: 0.85rem;

  &.is-cell {
    min-width: 100%;
  }

  &-input,
  &-textarea {
    width: 100%;
    padding: 6px 8px;
    border: none;
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  &-input.is-number {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  &-textarea {
    min-height: 120px;
    resize: vertical;
  }
  &.is-cell &-textarea {
    min-width: 320px;
  }

  /*
    In the record panel a line or a long text is typed into a WInput's well (`.w-field-well`, in
    `tailwind.css`), lit as one while it has focus -- the look of the value it opened from, which the
    panel draws as a well too. The palette is `.w-field`, on the root in this mode, which also gives
    it its dark values.
  */
  &.is-form > &-input,
  &.is-form > &-textarea {
    min-height: 40px;
    padding: 0 12px;
    border-radius: 9px;
    background-color: var(--w-field-well);
    box-shadow: var(--w-field-well-sh);
    color: var(--w-field-ink);
    font-size: 14px;
    font-weight: 500;
    transition:
      box-shadow 0.15s,
      background-color 0.15s;

    &:focus {
      background-color: var(--w-field-well-focus);
      box-shadow: var(--w-field-focus-sh);
    }
  }
  &.is-form > &-textarea {
    min-height: 120px;
    padding-block: 8px;
  }
  // -> Markdown is a document more often than a note: room for one
  &.is-form.is-markdown > &-textarea {
    min-height: 280px;
  }
  &-time {
    width: 110px;
    flex: none;
  }

  /*
    A floating card for the editors that need more than a line: a calendar, a list. Over the grid it
    hangs below the cell it edits; in the record panel it is drawn in place.
  */
  &-panel {
    min-width: 240px;
    max-width: 360px;
  }
  &.is-cell &-panel {
    border-radius: 6px;
    background-color: #fff;
    box-shadow:
      0 6px 24px rgba(0, 0, 0, 0.18),
      0 0 0 1px rgba(0, 0, 0, 0.06);

    @at-root body.body--dark &, .w-dark-surface & {
      background-color: $dark-4;
      box-shadow:
        0 6px 24px rgba(0, 0, 0, 0.5),
        0 0 0 1px rgba(255, 255, 255, 0.08);
    }
  }
  // -> The frame of a field, in its radius and edge (`.w-field`'s palette, so dark too)
  &.is-form &-panel {
    max-width: none;
    border-radius: 9px;
    box-shadow: inset 0 0 0 1px var(--w-field-edge);
  }

  &-search {
    border-bottom: 1px solid rgba(0, 0, 0, 0.08);

    @at-root body.body--dark &, .w-dark-surface & {
      border-bottom-color: rgba(255, 255, 255, 0.08);
    }
  }

  &-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 8px 8px 0;
  }
  &-unchip {
    display: inline-flex;
    margin-left: 4px;
    opacity: 0.6;
    cursor: pointer;

    &:hover {
      opacity: 1;
    }
  }

  &-options {
    max-height: 260px;
    overflow-y: auto;
    padding: 4px;
  }
  &-option {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 4px 8px;
    border-radius: 4px;
    text-align: left;
    cursor: pointer;

    &.is-active {
      background-color: rgba($primary, 0.08);
    }
  }
  &-create {
    display: inline-flex;
    align-items: center;
    color: $primary;
  }
  &-empty {
    padding: 8px;
    opacity: 0.6;
    font-size: 0.8rem;
  }
  &-actions {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px 8px;
  }
  &-calendar {
    margin: 4px 8px;
  }
}
</style>
