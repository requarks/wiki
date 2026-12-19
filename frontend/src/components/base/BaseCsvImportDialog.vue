<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card class="base-import">
      <w-card-header>
        <w-icon name="la:file-csv" class="mr-3" />
        {{ t('bases.import.title', { table: table?.name }) }}
      </w-card-header>
      <w-card-section>
        <div v-if="!rows.length" class="base-import-drop" @dragover.prevent @drop.prevent="onDrop">
          <w-icon name="la:file-upload" size="40px" class="opacity-40" />
          <div class="mt-2">{{ t('bases.import.drop') }}</div>
          <w-btn
            class="mt-3"
            unelevated
            no-caps
            color="primary"
            :label="t('bases.import.choose')"
            @click="fileInput.click()" />
          <input
            ref="fileInput"
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
            class="hidden"
            @change="onFile" />
        </div>

        <template v-else>
          <div class="flex items-center justify-between mb-2">
            <div class="text-caption opacity-70">
              {{
                t(
                  'bases.import.summary',
                  { count: dataRows.length, file: fileName },
                  dataRows.length
                )
              }}
            </div>
            <w-toggle v-model="hasHeader" dense :label="t('bases.import.header')" />
          </div>
          <div class="base-import-map">
            <div v-for="(column, index) of columns" :key="index" class="base-import-column">
              <div class="base-import-source">
                <div class="truncate font-medium">{{ column.name }}</div>
                <div class="text-caption opacity-60 truncate">{{ samples(index) }}</div>
              </div>
              <w-icon name="la:long-arrow-alt-right" class="opacity-40" />
              <w-select
                class="base-import-target"
                dense
                hide-bottom-space
                :model-value="mapping[index]"
                :options="targetOptions(column)"
                emit-value
                map-options
                :aria-label="t('bases.import.target')"
                @update:model-value="mapping[index] = $event" />
            </div>
          </div>
          <div v-if="tooMany" class="base-import-warning">
            <w-icon name="la:exclamation-triangle" class="mr-2" />
            {{ t('bases.import.tooMany', { limit: LIMIT }) }}
          </div>
        </template>
      </w-card-section>
      <w-card-actions>
        <w-space />
        <w-btn flat color="grey" :label="t('common.actions.cancel')" @click="onDialogCancel" />
        <w-btn
          unelevated
          color="primary"
          :label="t('bases.import.go', { count: dataRows.length }, dataRows.length)"
          :disable="!dataRows.length || tooMany || !mapping.some((m) => m !== `skip`)"
          @click="go" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  choicesFor,
  isComputedType,
  missingChoiceNames,
  parseNumber,
  parsePlainDate,
  parseText,
  positionAt,
  positionsBetween
} from '@backend/records'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { newId, useFieldContext } from '@/composables/baseRecords'
import { parseDelimited } from '@/helpers/baseClipboard'

import { useBaseStore } from '@/stores/base'

/**
 * Records from a CSV or TSV file, into a table: each column to a field of the table (matched by name
 * when they agree), to a new field, or left out. A new field's type is guessed from the column — a
 * number where every value reads as one, a date likewise, text otherwise — and a value a field cannot
 * read is left empty rather than refusing the file.
 *
 * Committed in batches of 5,000 records, in order, as ordinary changes: the history has them, and
 * each batch can be undone.
 */

const props = defineProps({
  tableId: {
    type: String,
    required: true
  },
  /** The base, handed over since a dialog is mounted outside the page that provides it. */
  source: {
    type: Object,
    required: true
  }
})

defineEmits([...dialogComponentEmits])

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()
const { t } = useI18n()
const baseStore = useBaseStore()
const { ctx } = useFieldContext(props.source)

const LIMIT = 20000
const BATCH = 5000

const fileInput = ref(null)
const fileName = ref('')
const rows = ref([])
const hasHeader = ref(true)
const mapping = ref([])

const table = computed(() => baseStore.tableById(props.tableId))

const columns = computed(() => {
  const width = Math.max(0, ...rows.value.map((r) => r.length))
  return Array.from({ length: width }, (_, index) => ({
    name: hasHeader.value
      ? rows.value[0]?.[index] || t('bases.import.column', { n: index + 1 })
      : t('bases.import.column', { n: index + 1 })
  }))
})

const dataRows = computed(() => (hasHeader.value ? rows.value.slice(1) : rows.value))

const tooMany = computed(
  () => dataRows.value.length + baseStore.recordsOf(props.tableId).length > LIMIT
)

function samples(index) {
  return dataRows.value
    .slice(0, 3)
    .map((row) => row[index])
    .filter(Boolean)
    .join(' · ')
}

function targetOptions(column) {
  const writable = (table.value?.fields ?? []).filter((f) => !isComputedType(f.type))
  return [
    { value: 'skip', label: t('bases.import.skip') },
    ...(baseStore.rights.canEditStructure
      ? [{ value: 'new', label: t('bases.import.newField', { name: column.name }) }]
      : []),
    ...writable.map((f) => ({ value: f.id, label: f.name }))
  ]
}

/** The mapping a column starts with: the field of its name, else a new field, else nothing. */
function initialMapping() {
  const fields = table.value?.fields ?? []
  mapping.value = columns.value.map((column) => {
    const match = fields.find(
      (f) => !isComputedType(f.type) && f.name.toLowerCase() === column.name.trim().toLowerCase()
    )
    if (match) {
      return match.id
    }
    return baseStore.rights.canEditStructure && hasHeader.value ? 'new' : 'skip'
  })
}

watch(hasHeader, initialMapping)

async function readFile(file) {
  fileName.value = file.name
  const text = await file.text()
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  // -> The delimiter is whichever of the usual three the first line has most of
  const delimiter = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0]
  rows.value = parseDelimited(text, delimiter).filter((row) => row.some((cell) => cell.trim()))
  initialMapping()
}

function onFile(event) {
  const file = event.target.files?.[0]
  if (file) {
    readFile(file)
  }
}

function onDrop(event) {
  const file = event.dataTransfer.files?.[0]
  if (file) {
    readFile(file)
  }
}

/** The type a new field is made with, from what its column holds. */
function guessType(index) {
  const values = dataRows.value.map((row) => (row[index] ?? '').trim()).filter(Boolean)
  if (values.length < 1) {
    return 'text'
  }
  if (values.every((v) => parseNumber(v, ctx.value.locale) !== null)) {
    return 'number'
  }
  if (values.every((v) => parsePlainDate(v, ctx.value.locale) !== null)) {
    return 'date'
  }
  if (values.some((v) => v.includes('\n')) || values.some((v) => v.length > 200)) {
    return 'longText'
  }
  return 'text'
}

function go() {
  const ops = []
  const fields = [...(table.value?.fields ?? [])]
  const targets = []
  const taken = new Set(fields.map((f) => f.name.toLowerCase()))
  mapping.value.forEach((target, index) => {
    if (target === 'skip') {
      targets.push(null)
      return
    }
    if (target === 'new') {
      let name =
        columns.value[index].name.trim().slice(0, 255) || t('bases.import.column', { n: index + 1 })
      for (let n = 2; taken.has(name.toLowerCase()); n++) {
        name = `${columns.value[index].name.trim()} ${n}`
      }
      taken.add(name.toLowerCase())
      const field = { id: newId(), name, type: guessType(index), options: {} }
      const position = positionAt(fields, fields.length - 1)
      fields.push({ ...field, position })
      ops.push({ op: 'field.insert', tableId: props.tableId, position, field })
      targets.push(field)
      return
    }
    let field = fields.find((f) => f.id === target)
    // -> Choices the file names that the select lacks are added, where the importer may
    if (
      field &&
      ['singleSelect', 'multipleSelect'].includes(field.type) &&
      baseStore.rights.canEditStructure
    ) {
      const missing = missingChoiceNames(
        field,
        dataRows.value.map((row) => row[index] ?? '')
      )
      if (missing.length > 0) {
        const choices = [
          ...(field.options.choices ?? []),
          ...choicesFor(missing, field.options.choices ?? [])
        ]
        ops.push({
          op: 'field.update',
          tableId: props.tableId,
          fieldId: field.id,
          options: { ...field.options, choices }
        })
        field = { ...field, options: { ...field.options, choices } }
      }
    }
    targets.push(field ?? null)
  })
  if (ops.length > 0) {
    baseStore.commit(ops)
  }

  const order = baseStore.recordsOf(props.tableId)
  const positions = positionsBetween(order.at(-1)?.position ?? null, null, dataRows.value.length)
  for (let start = 0; start < dataRows.value.length; start += BATCH) {
    const batch = dataRows.value.slice(start, start + BATCH).map((row, offset) => {
      const cells = {}
      targets.forEach((field, index) => {
        if (!field) {
          return
        }
        const value = parseText(field, row[index] ?? '', ctx.value)
        if (value !== undefined) {
          cells[field.id] = value
        }
      })
      return {
        op: 'record.insert',
        tableId: props.tableId,
        recordId: newId(),
        position: positions[start + offset],
        cells
      }
    })
    baseStore.commit(batch)
  }
  onDialogOK({ count: dataRows.value.length })
}
</script>

<style lang="scss">
.base-import {
  width: 680px;
  max-width: 94vw;

  &-drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 40px 16px;
    border: 2px dashed rgba(128, 128, 128, 0.35);
    border-radius: 8px;
    text-align: center;
  }
  &-map {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 50vh;
    overflow-y: auto;
  }
  &-column {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  &-source {
    flex: 1;
    min-width: 0;
  }
  &-target {
    flex: none;
    width: 240px;
  }
  &-warning {
    display: flex;
    align-items: center;
    margin-top: 12px;
    padding: 8px 12px;
    border-radius: 4px;
    background-color: rgba(255, 152, 0, 0.12);
    color: $orange-9;
    font-size: 0.8rem;
  }
}
</style>
