<template>
  <div class="field-editor">
    <!-- Name -->
    <w-input
      ref="iptName"
      v-model="state.name"
      dense
      hide-bottom-space
      :label="t('bases.field.name')"
      :rules="[nameRule]"
      @keyup.enter="save" />

    <!-- Type: the app's ordinary select, offering only the types this field may become -->
    <w-select
      class="mt-2 mb-3"
      dense
      :label="t('bases.field.type')"
      :model-value="state.type"
      :options="typeOptions"
      emit-value
      map-options
      @update:model-value="setType" />

    <!-- Options -->
    <template v-if="state.type === `text`">
      <w-input
        v-model.number="state.options.maxLength"
        dense
        type="number"
        :min="1"
        :max="10000"
        :label="t('bases.field.maxLength')"
        :placeholder="String(DEFAULT_TEXT_LENGTH)" />
    </template>

    <template v-else-if="state.type === `number`">
      <div class="field-editor-label">{{ t('bases.field.format') }}</div>
      <w-btn-toggle
        v-model="state.options.format"
        no-caps
        :options="
          NUMBER_FORMATS.map((value) => ({ value, label: t(`bases.numberFormats.${value}`) }))
        " />
      <div class="flex gap-3 mt-3">
        <w-input
          v-if="state.options.format !== `integer`"
          v-model.number="state.options.precision"
          class="flex-1"
          dense
          type="number"
          :min="0"
          :max="8"
          :label="t('bases.field.precision')" />
        <w-input
          v-if="state.options.format === `currency`"
          v-model="state.options.currency"
          class="flex-1"
          dense
          :label="t('bases.field.currency')"
          placeholder="USD" />
      </div>
    </template>

    <template v-else-if="state.type === `date`">
      <w-item class="px-0">
        <w-item-section>
          <w-item-label>{{ t('bases.field.includeTime') }}</w-item-label>
          <w-item-label caption>{{ t('bases.field.includeTimeHint') }}</w-item-label>
        </w-item-section>
        <w-item-section side>
          <w-toggle
            v-model="state.options.includeTime"
            :aria-label="t('bases.field.includeTime')" />
        </w-item-section>
      </w-item>
      <w-input
        v-if="state.options.includeTime"
        v-model="state.options.timeZone"
        dense
        :label="t('bases.field.timeZone')"
        :hint="t('bases.field.timeZoneHint')"
        placeholder="Europe/Paris" />
    </template>

    <template v-else-if="state.type === `singleSelect` || state.type === `multipleSelect`">
      <div class="field-editor-label">{{ t('bases.field.choices') }}</div>
      <draggable
        class="field-editor-choices"
        :list="state.options.choices"
        item-key="id"
        handle=".field-editor-handle"
        :animation="150">
        <template #item="{ element, index }">
          <div class="field-editor-choice">
            <w-icon name="la:grip-lines" class="field-editor-handle" size="16px" />
            <button
              type="button"
              class="field-editor-swatch"
              :style="{ backgroundColor: CHOICE_SWATCHES[element.color] }"
              :aria-label="t('bases.field.color')">
              <w-menu class="translucent-menu" auto-close>
                <div class="field-editor-palette">
                  <button
                    v-for="color of CHOICE_COLORS"
                    :key="color"
                    type="button"
                    class="field-editor-swatch"
                    :class="{ 'is-current': element.color === color }"
                    :style="{ backgroundColor: CHOICE_SWATCHES[color] }"
                    :aria-label="color"
                    @click="element.color = color" />
                </div>
              </w-menu>
            </button>
            <input
              :ref="(el) => (choiceInputs[index] = el)"
              v-model="element.name"
              class="field-editor-choice-name"
              :aria-label="t('bases.field.choiceName')"
              @keydown.enter.prevent="addChoice(index + 1)" />
            <span v-if="usage[element.id]" class="field-editor-usage">{{ usage[element.id] }}</span>
            <button
              type="button"
              class="field-editor-remove"
              :aria-label="t('bases.field.removeChoice')"
              @click="removeChoice(index)">
              <w-icon name="la:times" size="14px" />
            </button>
          </div>
        </template>
      </draggable>
      <w-btn
        flat
        dense
        no-caps
        size="13px"
        :color="dark.isActive ? `primary-light` : `primary`"
        class="acrylic-btn"
        icon="la:plus"
        :label="t('bases.field.addChoice')"
        @click="addChoice()" />
    </template>

    <template v-else-if="state.type === `user` || state.type === `page`">
      <w-item class="px-0">
        <w-item-section>
          <w-item-label>{{ t('bases.field.multiple') }}</w-item-label>
          <w-item-label caption>{{ t(`bases.field.multipleHint.${state.type}`) }}</w-item-label>
        </w-item-section>
        <w-item-section side>
          <w-toggle v-model="state.options.multiple" :aria-label="t('bases.field.multiple')" />
        </w-item-section>
      </w-item>
      <w-input
        v-if="state.type === `page`"
        v-model="state.options.under"
        dense
        :label="t('bases.field.under')"
        :hint="t('bases.field.underHint')"
        placeholder="projects" />
    </template>

    <!-- Description -->
    <w-input
      v-model="state.description"
      class="mt-3"
      dense
      type="textarea"
      :rows="2"
      :label="t('bases.field.description')" />

    <!-- What saving will do to the values -->
    <div v-if="warning" class="field-editor-warning">
      <w-icon name="la:exclamation-triangle" class="mr-2" />
      <span>{{ warning }}</span>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import draggable from 'vuedraggable'

import {
  changesValueShape,
  CHOICE_COLORS,
  choicesFor,
  conversionOptions,
  countLostInConversion,
  DEFAULT_TEXT_LENGTH,
  isComputedType,
  NUMBER_FORMATS,
  positionAt,
  PRIMARY_FIELD_TYPES,
  removedChoiceIds
} from '@backend/records'

import {
  CHOICE_SWATCHES,
  FIELD_TYPE_GROUPS,
  newId,
  useFieldContext
} from '@/composables/baseRecords'

import { useDark } from '@/composables/dark'
import { useRecordSource } from '@/composables/recordSource'

/**
 * The form a base table's field is added or changed with: its name, its type and that type's options.
 * Drawn by `FieldDialog.vue` for one field, and by `ManageFieldsDialog.vue` beside the list of them;
 * the buttons are theirs, so it exposes `save()`, `canSave`, `dirty` and `type` for them to drive.
 *
 * A change of type, or of whether a date has a time or a reference holds several, converts every value
 * the field holds — on the server, in one change that can be undone — and is warned about here first
 * with how many values will not survive it, counted with the same conversion the server runs
 * (`convertValue` in `@backend/records`). Taking choices away from a select clears them from the
 * cells holding them, which is warned about the same way.
 *
 * Emits `saved` with `{ fieldId }` once the change has been committed. The form is filled from `field`
 * once, as it mounts: key it on the field to start again from what the field is now.
 */

const props = defineProps({
  tableId: {
    type: String,
    required: true
  },
  /** The field being changed, or null to add one. */
  field: {
    type: Object,
    default: null
  },
  /** For a new field: the field it goes after, in the table's order. Last when absent. */
  afterFieldId: {
    type: String,
    default: null
  },
  /** The record source, handed over since a dialog is mounted outside the page that provides it. */
  source: {
    type: Object,
    required: true
  }
})

const emit = defineEmits(['saved'])

const { t } = useI18n()
const dark = useDark()
const source = useRecordSource(props.source)
const { ctx } = useFieldContext(props.source)

const iptName = ref(null)
const table = computed(() => source.tableById(props.tableId))
const isPrimary = computed(() => props.field && props.field.id === table.value?.primaryFieldId)

function blankOptions(type) {
  switch (type) {
    case 'number':
      return { format: 'decimal', precision: 0, currency: 'USD' }
    case 'date':
      return { includeTime: false, timeZone: '' }
    case 'singleSelect':
    case 'multipleSelect':
      return { choices: [] }
    case 'user':
    case 'page':
      return { multiple: false, under: '' }
    default:
      return {}
  }
}

const state = reactive({
  name: props.field?.name ?? '',
  type: props.field?.type ?? 'text',
  description: props.field?.description ?? '',
  options: props.field
    ? // -> Copied through JSON rather than `structuredClone`, which throws on the reactive proxy a
      //    field from the store is -- and the dialog never opened. Options are plain JSON anyway
      {
        ...blankOptions(props.field.type),
        ...JSON.parse(JSON.stringify(props.field.options ?? {}))
      }
    : blankOptions('text')
})

/** The form as it was filled, to tell whether anything has been changed since. */
const initial = JSON.stringify(state)
const dirty = computed(() => JSON.stringify(state) !== initial)

const choiceInputs = ref([])

// ----------------------------------------
// Rules
// ----------------------------------------

function nameRule(value) {
  const name = (value ?? '').trim()
  if (!name) {
    return t('bases.field.nameRequired')
  }
  const taken = table.value?.fields.some(
    (f) => f.id !== props.field?.id && f.name.toLowerCase() === name.toLowerCase()
  )
  return taken ? t('bases.field.nameTaken') : true
}

/** A primary field stays one of the types that can name a record; a system field stays one. */
function typeAllowed(type) {
  if (isPrimary.value && !PRIMARY_FIELD_TYPES.includes(type)) {
    return false
  }
  if (props.field && isComputedType(props.field.type) !== isComputedType(type)) {
    return false
  }
  return true
}

/** The types offered, in their groups' order, less the ones this field may not become. */
const typeOptions = computed(() =>
  FIELD_TYPE_GROUPS.flat()
    .filter(typeAllowed)
    .map((value) => ({ value, label: t(`bases.types.${value}`) }))
)

function setType(type) {
  if (type === state.type) {
    return
  }
  // -> Between the two selects the choices come along; otherwise each type starts from its defaults
  const keepChoices = ['singleSelect', 'multipleSelect'].includes(type) && state.options.choices
  state.type = type
  state.options = {
    ...blankOptions(type),
    ...(keepChoices ? { choices: state.options.choices } : {})
  }
}

// ----------------------------------------
// Choices
// ----------------------------------------

function addChoice(at = null) {
  const choices = state.options.choices
  const [choice] = choicesFor([''], choices)
  choice.color = CHOICE_COLORS[choices.length % CHOICE_COLORS.length]
  const index = at ?? choices.length
  choices.splice(index, 0, choice)
  nextTick(() => choiceInputs.value[index]?.focus())
}

function removeChoice(index) {
  state.options.choices.splice(index, 1)
}

/** How many records hold each choice, beside it — what removing it would clear. */
const usage = computed(() => {
  const counts = {}
  if (!props.field || !['singleSelect', 'multipleSelect'].includes(props.field.type)) {
    return counts
  }
  for (const record of source.recordsOf(props.tableId)) {
    const value = record.cells[props.field.id]
    for (const id of Array.isArray(value) ? value : value ? [value] : []) {
      counts[id] = (counts[id] ?? 0) + 1
    }
  }
  return counts
})

// ----------------------------------------
// What will be saved
// ----------------------------------------

/** The options as they will be sent: blanks dropped, so the server's defaults apply. */
function cleanOptions() {
  const options = { ...state.options }
  if (state.type === 'text' && !options.maxLength) {
    delete options.maxLength
  }
  if (state.type === 'number') {
    if (options.format !== 'currency') {
      delete options.currency
    }
    if (options.format === 'integer' || options.precision === '' || options.precision === null) {
      delete options.precision
    }
  }
  if (state.type === 'date' && !options.timeZone) {
    delete options.timeZone
  }
  if (state.type === 'page' && !options.under?.trim()) {
    delete options.under
  }
  if (options.choices) {
    options.choices = options.choices
      .map((c) => ({ ...c, name: c.name.trim() }))
      .filter((c) => c.name)
  }
  return options
}

const converts = computed(
  () =>
    Boolean(props.field) &&
    changesValueShape(props.field, { type: state.type, options: cleanOptions() })
)

const warning = computed(() => {
  if (!props.field) {
    return null
  }
  const values = source.recordsOf(props.tableId).map((r) => r.cells[props.field.id])
  if (converts.value) {
    let target
    try {
      target = {
        ...props.field,
        type: state.type,
        options: conversionOptions(
          props.field,
          { type: state.type, options: cleanOptions() },
          values,
          ctx.value
        )
      }
    } catch {
      return null
    }
    const lost = countLostInConversion(props.field, target, values, ctx.value)
    return lost > 0
      ? t('bases.field.conversionLoss', { count: lost }, lost)
      : t('bases.field.conversionNote')
  }
  if (['singleSelect', 'multipleSelect'].includes(state.type)) {
    const removed = removedChoiceIds(props.field.options, cleanOptions())
    const cleared = removed.reduce((total, id) => total + (usage.value[id] ?? 0), 0)
    if (cleared > 0) {
      return t('bases.field.choicesCleared', { count: cleared }, cleared)
    }
  }
  return null
})

const canSave = computed(() => nameRule(state.name) === true)

/** Commits the form: a new field, or what has changed of this one. */
function save() {
  if (!canSave.value || !table.value) {
    return
  }
  const name = state.name.trim()
  const options = cleanOptions()
  if (!props.field) {
    const fields = table.value.fields
    const index = props.afterFieldId
      ? fields.findIndex((f) => f.id === props.afterFieldId)
      : fields.length - 1
    const id = newId()
    source.commit([
      {
        op: 'field.insert',
        tableId: props.tableId,
        position: positionAt(fields, index),
        field: { id, name, type: state.type, description: state.description.trim(), options }
      }
    ])
    emit('saved', { fieldId: id })
    return
  }
  const ops = []
  const meta = {}
  if (name !== props.field.name) {
    meta.name = name
  }
  if (state.description.trim() !== (props.field.description ?? '')) {
    meta.description = state.description.trim()
  }
  if (Object.keys(meta).length > 0) {
    ops.push({ op: 'field.update', tableId: props.tableId, fieldId: props.field.id, ...meta })
  }
  if (converts.value) {
    ops.push({
      op: 'field.convert',
      tableId: props.tableId,
      fieldId: props.field.id,
      type: state.type,
      options
    })
  } else if (JSON.stringify(options) !== JSON.stringify(props.field.options)) {
    ops.push({ op: 'field.update', tableId: props.tableId, fieldId: props.field.id, options })
  }
  source.commit(ops)
  emit('saved', { fieldId: props.field.id })
}

function focus() {
  iptName.value?.focus()
}

/** The type as picked so far, for a header icon that follows it. */
const type = computed(() => state.type)

defineExpose({ save, canSave, dirty, focus, type })
</script>

<style lang="scss">
.field-editor {
  display: flex;
  flex-direction: column;
  gap: 4px;

  &-label {
    margin-top: 8px;
    margin-bottom: 4px;
    font-size: 0.75rem;
    font-weight: 500;
    opacity: 0.7;
  }
  &-choices {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 280px;
    overflow-y: auto;
    margin-bottom: 4px;
  }
  &-choice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 4px;
    border-radius: 4px;

    &:hover {
      background-color: rgba(128, 128, 128, 0.08);
    }
  }
  &-handle {
    cursor: grab;
    opacity: 0.4;
  }
  &-swatch {
    flex: none;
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
  &-palette {
    display: grid;
    grid-template-columns: repeat(5, 16px);
    gap: 10px;
    padding: 12px;
  }
  &-choice-name {
    flex: 1;
    min-width: 0;
    padding: 4px 6px;
    border: none;
    border-radius: 4px;
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.85rem;

    &:focus {
      background-color: rgba($primary, 0.08);
    }
  }
  &-usage {
    padding: 0 6px;
    border-radius: 8px;
    background-color: rgba(128, 128, 128, 0.15);
    font-size: 0.7rem;
  }
  &-remove {
    display: inline-flex;
    padding: 2px;
    opacity: 0.5;
    cursor: pointer;

    &:hover {
      opacity: 1;
    }
  }
  &-warning {
    display: flex;
    align-items: flex-start;
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 4px;
    background-color: rgba(255, 152, 0, 0.12);
    color: $orange-9;
    font-size: 0.8rem;

    @at-root body.body--dark &, .w-dark-surface & {
      color: $orange-3;
    }
  }
}
</style>
