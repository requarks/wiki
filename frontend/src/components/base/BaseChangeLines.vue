<template>
  <ul class="base-change-lines">
    <li v-for="(line, index) of visibleLines" :key="index" class="base-change-line">
      <w-icon :name="line.icon" size="14px" class="base-change-icon" />
      <div class="base-change-text">
        <span>{{ line.text }}</span>
        <div
          v-if="line.field && (line.before !== undefined || line.after !== undefined)"
          class="base-change-values">
          <span class="base-change-before">
            <record-cell
              v-if="line.before !== undefined && line.before !== null"
              :field="line.field"
              :value="line.before"
              :links="false" />
            <em v-else class="opacity-50">{{ t('bases.history.empty') }}</em>
          </span>
          <w-icon name="la:long-arrow-alt-right" size="12px" class="opacity-50" />
          <span class="base-change-after">
            <record-cell
              v-if="line.after !== undefined && line.after !== null"
              :field="line.field"
              :value="line.after"
              :links="false" />
            <em v-else class="opacity-50">{{ t('bases.history.empty') }}</em>
          </span>
        </div>
      </div>
    </li>
    <li v-if="lines.length > limit && !showAll" class="base-change-more">
      <w-btn
        flat
        dense
        no-caps
        size="13px"
        :label="t('bases.history.more', { count: lines.length - limit }, lines.length - limit)"
        @click="showAll = true" />
    </li>
  </ul>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import RecordCell from '@/components/records/RecordCell.vue'

import { useFieldContext } from '@/composables/baseRecords'
import { formatValue } from '@backend/records'

import { useBaseStore } from '@/stores/base'

/**
 * The operations of a base's changes, as a reader reads them: "Status: Doing → Done" for a cell, with
 * both values drawn as the field draws them; "Added field Owner"; "Deleted 3 records".
 *
 * Values are drawn with the same resolution as the grid, so a page cell in the history says
 * "restricted" to a reader the page rules hide it from, as the grid does.
 */

const props = defineProps({
  ops: {
    type: Array,
    required: true
  },
  /** Only the lines about this record, for its own history. */
  recordId: {
    type: String,
    default: null
  },
  limit: {
    type: Number,
    default: 12
  }
})

const { t } = useI18n()
const baseStore = useBaseStore()
const { ctx } = useFieldContext()

const showAll = ref(false)

function tableName(id) {
  return baseStore.tableById(id)?.name ?? t('bases.history.deletedTable')
}

function fieldOf(tableId, fieldId) {
  return baseStore.tableById(tableId)?.fields.find((f) => f.id === fieldId) ?? null
}

function recordTitle(tableId, recordId) {
  const table = baseStore.tableById(tableId)
  const record = baseStore.recordById(tableId, recordId)
  const primary = table?.fields.find((f) => f.id === table.primaryFieldId)
  const text = record && primary ? formatValue(primary, record.cells[primary.id], ctx.value) : ''
  return text || t('bases.record.untitled')
}

const lines = computed(() => {
  const result = []
  for (const op of props.ops) {
    if (
      props.recordId &&
      op.recordId !== props.recordId &&
      !op.recordIds?.includes(props.recordId)
    ) {
      continue
    }
    switch (op.op) {
      case 'record.insert':
        result.push({
          icon: 'la:plus',
          text: props.recordId
            ? t('bases.history.created')
            : t('bases.history.recordAdded', { title: recordTitle(op.tableId, op.recordId) })
        })
        break
      case 'record.update':
        for (const [fieldId, after] of Object.entries(op.cells)) {
          const field = fieldOf(op.tableId, fieldId)
          result.push({
            icon: 'la:pen',
            text: props.recordId
              ? (field?.name ?? t('bases.history.deletedField'))
              : t('bases.history.cellChanged', {
                  field: field?.name ?? t('bases.history.deletedField'),
                  title: recordTitle(op.tableId, op.recordId)
                }),
            field,
            before: op.before?.[fieldId] ?? null,
            after
          })
        }
        break
      case 'record.move':
        result.push({
          icon: 'la:arrows-alt-v',
          text: props.recordId
            ? t('bases.history.moved')
            : t('bases.history.recordMoved', { title: recordTitle(op.tableId, op.recordId) })
        })
        break
      case 'record.delete':
        result.push({
          icon: 'la:trash',
          text: t(
            'bases.history.recordsDeleted',
            { count: op.recordIds.length },
            op.recordIds.length
          )
        })
        break
      case 'record.restore':
        result.push({
          icon: 'la:undo',
          text: t(
            'bases.history.recordsRestored',
            { count: op.recordIds.length },
            op.recordIds.length
          )
        })
        break
      case 'field.insert':
        result.push({
          icon: 'la:columns',
          text: t('bases.history.fieldAdded', {
            field: op.field.name,
            table: tableName(op.tableId)
          })
        })
        break
      case 'field.update':
        result.push({
          icon: 'la:sliders-h',
          text: t('bases.history.fieldChanged', {
            field: op.name ?? fieldOf(op.tableId, op.fieldId)?.name ?? ''
          })
        })
        if (op.clearedCount || op.cleared) {
          const count = op.clearedCount ?? Object.keys(op.cleared ?? {}).length
          result.push({
            icon: 'la:eraser',
            text: t('bases.history.valuesCleared', { count }, count)
          })
        }
        break
      case 'field.convert':
        result.push({
          icon: 'la:exchange-alt',
          text: t('bases.history.fieldConverted', {
            field: fieldOf(op.tableId, op.fieldId)?.name ?? '',
            from: t(`bases.types.${op.before?.type}`),
            to: t(`bases.types.${op.type}`)
          })
        })
        break
      case 'field.move':
        result.push({
          icon: 'la:arrows-alt-h',
          text: t('bases.history.fieldMoved', {
            field: fieldOf(op.tableId, op.fieldId)?.name ?? ''
          })
        })
        break
      case 'field.delete':
        result.push({
          icon: 'la:trash',
          text: t('bases.history.fieldDeleted', {
            field: fieldOf(op.tableId, op.fieldId)?.name ?? t('bases.history.deletedField')
          })
        })
        break
      case 'field.restore':
        result.push({
          icon: 'la:undo',
          text: t('bases.history.fieldRestored', { field: op.field?.name ?? '' })
        })
        break
      case 'table.insert':
        result.push({ icon: 'la:table', text: t('bases.history.tableAdded', { table: op.name }) })
        break
      case 'table.duplicate':
        result.push({
          icon: 'la:copy',
          text: t('bases.history.tableDuplicated', { table: op.name })
        })
        break
      case 'table.update':
        result.push({
          icon: 'la:table',
          text: t('bases.history.tableChanged', { table: op.name ?? tableName(op.tableId) })
        })
        break
      case 'table.move':
        result.push({
          icon: 'la:arrows-alt-h',
          text: t('bases.history.tableMoved', { table: tableName(op.tableId) })
        })
        break
      case 'table.delete':
        result.push({
          icon: 'la:trash',
          text: t('bases.history.tableDeleted', { table: tableName(op.tableId) })
        })
        break
      case 'table.restore':
        result.push({
          icon: 'la:undo',
          text: t('bases.history.tableRestored', { table: tableName(op.tableId) })
        })
        break
      case 'view.insert':
      case 'view.update':
      case 'view.move':
      case 'view.delete':
      case 'view.restore': {
        const view = baseStore
          .tableById(op.tableId)
          ?.views.find((v) => v.id === (op.viewId ?? op.view?.id))
        result.push({
          icon: 'la:eye',
          text: t(`bases.history.${op.op.replace('.', '_')}`, {
            view: op.name ?? op.view?.name ?? view?.name ?? ''
          })
        })
        break
      }
      case 'base.copy':
        result.push({ icon: 'la:copy', text: t('bases.history.copied') })
        break
    }
  }
  // -> A view change is one line however many of its parts changed (spec §7.1)
  return result.filter(
    (line, index) => index === 0 || line.icon !== 'la:eye' || line.text !== result[index - 1].text
  )
})

const visibleLines = computed(() =>
  showAll.value ? lines.value : lines.value.slice(0, props.limit)
)
</script>

<style lang="scss">
.base-change-lines {
  margin: 0;
  padding: 0;
  list-style: none;
}
.base-change-line {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 3px 0;
  font-size: 0.8rem;
}
.base-change-icon {
  flex: none;
  margin-top: 2px;
  opacity: 0.5;
}
.base-change-text {
  min-width: 0;
  flex: 1;
}
.base-change-values {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  min-width: 0;

  .record-cell {
    flex-wrap: wrap;
    white-space: normal;
  }
}
.base-change-before {
  min-width: 0;
  text-decoration: line-through;
  text-decoration-color: rgba(128, 128, 128, 0.6);
  opacity: 0.7;
}
.base-change-after {
  min-width: 0;
}
</style>
