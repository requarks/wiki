<template>
  <div class="record-board">
    <!-- Nothing to lay the board out by yet -->
    <div v-if="!laneField" class="record-board-empty">
      <w-icon name="la:columns" size="48px" class="opacity-30" />
      <div class="text-body1 mt-3">{{ t('bases.board.noLaneField') }}</div>
      <div class="text-caption opacity-60 mt-1">{{ t('bases.board.noLaneFieldHint') }}</div>
      <div class="flex gap-2 mt-4">
        <w-btn
          v-for="field of laneCandidates"
          :key="field.id"
          outline
          no-caps
          size="13px"
          :icon="FIELD_TYPE_ICONS[field.type]"
          :label="field.name"
          @click="emit('updateConfig', { board: { ...config.board, fieldId: field.id } })" />
        <w-btn
          v-if="canEditStructure"
          unelevated
          no-caps
          size="13px"
          color="primary"
          icon="la:plus"
          :label="t('bases.board.addStatusField')"
          @click="addStatusField" />
      </div>
    </div>

    <div v-else class="record-board-lanes">
      <div
        v-for="lane of lanes"
        :key="lane.key"
        class="record-board-lane"
        :class="{ 'is-collapsed': lane.collapsed }"
        :style="{ '--lane-color': lane.swatch }">
        <div class="record-board-lane-header" @click="lane.collapsed && toggleLane(lane)">
          <span
            v-if="lane.choice"
            class="record-chip"
            :class="`record-chip--${lane.choice.color}`"
            >{{ lane.choice.name }}</span
          >
          <span v-else-if="lane.userId" class="record-board-lane-user">
            <record-cell :field="laneField" :value="lane.userId" :links="false" />
          </span>
          <span v-else class="record-board-lane-name">{{ lane.label }}</span>
          <span class="record-board-count">{{ lane.cards.length }}</span>
          <w-space />
          <button
            type="button"
            class="record-board-icon"
            :aria-label="
              lane.collapsed ? t('bases.board.expandLane') : t('bases.board.collapseLane')
            "
            @click.stop="toggleLane(lane)">
            <w-icon
              :name="lane.collapsed ? `la:expand-arrows-alt` : `la:compress-arrows-alt`"
              size="14px" />
          </button>
          <button
            v-if="canEdit && !lane.collapsed"
            type="button"
            class="record-board-icon"
            :aria-label="t('bases.record.add')"
            @click.stop="addCard(lane)">
            <w-icon name="la:plus" size="14px" />
          </button>
        </div>
        <draggable
          v-if="!lane.collapsed"
          class="record-board-cards"
          :list="lane.cards"
          item-key="id"
          group="record-board"
          :sort="canEdit && config.sorts.length === 0"
          :disabled="!canEdit"
          :animation="150"
          ghost-class="is-ghost"
          :data-lane="lane.key"
          @change="onChange(lane, $event)">
          <template #item="{ element }">
            <div class="record-board-card" @click="emit('openRecord', element.id)">
              <div class="record-board-card-title">
                {{ titleOf(element) }}
              </div>
              <div v-for="field of cardFields" :key="field.id" class="record-board-card-field">
                <template v-if="!isEmptyValue(valueOf(field, element))">
                  <div class="record-board-card-label">{{ field.name }}</div>
                  <record-cell :field="field" :value="valueOf(field, element)" :links="false" />
                </template>
              </div>
              <div v-if="peersOn(element.id).length" class="record-board-card-peers">
                <span
                  v-for="peer of peersOn(element.id)"
                  :key="peer.clientId"
                  class="record-board-card-peer"
                  :style="{ backgroundColor: peer.user.color }"
                  >{{ peer.user.name }}</span
                >
              </div>
            </div>
          </template>
        </draggable>
      </div>

      <!-- A new lane is a new choice -->
      <div
        v-if="canEditStructure && laneField.type === `singleSelect`"
        class="record-board-lane is-new">
        <input
          v-model="newLane"
          class="record-board-new"
          :placeholder="t('bases.board.addLane')"
          :aria-label="t('bases.board.addLane')"
          @keydown.enter="addLane" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import draggable from 'vuedraggable'

import {
  applyView,
  choicesFor,
  formatValue,
  isEmptyValue,
  mayGroupBoardBy,
  positionAt,
  positionBetween,
  valueOf,
  visibleFields
} from '@backend/records'

import RecordCell from './RecordCell.vue'

import {
  CHOICE_SWATCHES,
  defaultCellsFor,
  FIELD_TYPE_ICONS,
  matchesSearch,
  newId,
  useFieldContext
} from '@/composables/baseRecords'

import { useRecordSource } from '@/composables/recordSource'

/**
 * A table's records as a kanban board: a lane per value of one field — a single select's choices in
 * their order, a user, ticked and not — and a lane for the records with none.
 *
 * Dragging a card to another lane writes that field; dragging it within a lane moves the record in the
 * table's own order, so the grid's unsorted order follows it, as Airtable's does. A view that sorts
 * has no order of its own to drag within, so only the move between lanes is offered there.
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
  }
})

const emit = defineEmits(['openRecord', 'updateConfig'])

const { t } = useI18n()
const source = useRecordSource()
const { ctx } = useFieldContext()

const newLane = ref('')

const fieldsById = computed(() => new Map(props.table.fields.map((f) => [f.id, f])))
const laneField = computed(() => {
  const field = fieldsById.value.get(props.config.board.fieldId)
  return field && mayGroupBoardBy(field) ? field : null
})
const laneCandidates = computed(() => props.table.fields.filter(mayGroupBoardBy))
const primaryField = computed(() => fieldsById.value.get(props.table.primaryFieldId))

/** What a card shows under its title: the view's visible fields, less the title and the lanes. */
const cardFields = computed(() =>
  visibleFields(props.table.fields, props.config, props.table.primaryFieldId)
    .filter((f) => f.id !== props.table.primaryFieldId && f.id !== laneField.value?.id)
    .slice(0, 8)
)

const records = computed(() => {
  const all = source.recordsOf(props.table.id)
  const shown = applyView(
    all,
    props.table.fields,
    { ...props.config, groups: [] },
    ctx.value
  ).records
  const needle = props.search.trim().toLowerCase()
  if (!needle) {
    return shown
  }
  const fields = visibleFields(props.table.fields, props.config, props.table.primaryFieldId)
  return shown.filter((record) =>
    matchesSearch(record, fields, needle, ctx.value, formatValue, valueOf)
  )
})

const EMPTY_LANE = '$none'

/** The lanes, in order, each with its cards in the view's order. */
const lanes = computed(() => {
  const field = laneField.value
  if (!field) {
    return []
  }
  const collapsed = new Set(props.config.board.collapsedLanes ?? [])
  const lanes = []
  if (field.type === 'singleSelect') {
    for (const choice of field.options.choices ?? []) {
      lanes.push({
        key: choice.id,
        value: choice.id,
        choice,
        swatch: CHOICE_SWATCHES[choice.color]
      })
    }
  } else if (field.type === 'checkbox') {
    lanes.push({
      key: 'true',
      value: true,
      label: t('bases.board.checked'),
      swatch: CHOICE_SWATCHES.green
    })
  } else if (field.type === 'user') {
    const ids = new Set()
    for (const record of records.value) {
      const id = record.cells[field.id]
      if (id) {
        ids.add(id)
      }
    }
    for (const id of [...ids].sort((a, b) =>
      source.nameOf('user', a).localeCompare(source.nameOf('user', b))
    )) {
      lanes.push({ key: id, value: id, userId: id, swatch: CHOICE_SWATCHES.blue })
    }
  }
  lanes.push({
    key: EMPTY_LANE,
    value: null,
    label: field.type === 'checkbox' ? t('bases.board.unchecked') : t('bases.board.uncategorized'),
    swatch: CHOICE_SWATCHES.grey
  })
  const byKey = new Map(
    lanes.map((lane) => [lane.key, { ...lane, cards: [], collapsed: collapsed.has(lane.key) }])
  )
  for (const record of records.value) {
    const value = record.cells[field.id]
    const key = value === undefined ? EMPTY_LANE : String(value)
    ;(byKey.get(key) ?? byKey.get(EMPTY_LANE)).cards.push(record)
  }
  return [...byKey.values()].filter(
    (lane) => !props.config.board.hideEmptyLanes || lane.cards.length > 0
  )
})

function titleOf(record) {
  const field = primaryField.value
  const text = field ? formatValue(field, record.cells[field.id], ctx.value) : ''
  return text || t('bases.record.untitled')
}

function peersOn(recordId) {
  return source.peers.filter(
    (p) => p.tableId === props.table.id && p.selection?.recordId === recordId
  )
}

function toggleLane(lane) {
  const set = new Set(props.config.board.collapsedLanes ?? [])
  if (set.has(lane.key)) {
    set.delete(lane.key)
  } else {
    set.add(lane.key)
  }
  emit('updateConfig', { board: { ...props.config.board, collapsedLanes: [...set] } })
}

/** A key for a card put at `index` among `cards`, between its new neighbours in the table's order. */
function positionInLane(cards, index) {
  const before = cards[index - 1]?.position ?? null
  const after = cards[index + 1]?.position ?? null
  try {
    if (before === null || after === null || before < after) {
      return positionBetween(before, after)
    }
  } catch {}
  // -> Neighbours out of order or level: place it after the one before, in the table's own order
  const order = source.recordsOf(props.table.id).filter((r) => r.id !== cards[index].id)
  return positionAt(
    order,
    order.findIndex((r) => r.id === cards[index - 1]?.id)
  )
}

function onChange(lane, event) {
  const field = laneField.value
  const move = event.added ?? event.moved
  if (!move || !field) {
    return
  }
  const record = move.element
  const op = { op: 'record.update', tableId: props.table.id, recordId: record.id, cells: {} }
  const ops = []
  if (event.added && record.cells[field.id] !== lane.value) {
    op.cells[field.id] = lane.value
    ops.push(op)
  }
  if (props.config.sorts.length === 0) {
    ops.push({
      op: 'record.move',
      tableId: props.table.id,
      recordId: record.id,
      position: positionInLane(lane.cards, move.newIndex)
    })
  }
  source.commit(ops)
}

function addCard(lane) {
  const order = source.recordsOf(props.table.id)
  const cells = defaultCellsFor(props.table.fields, props.config)
  if (lane.value !== null) {
    cells[laneField.value.id] = lane.value
  }
  const id = newId()
  source.commit([
    {
      op: 'record.insert',
      tableId: props.table.id,
      recordId: id,
      position: positionAt(order, order.length - 1),
      cells
    }
  ])
  emit('openRecord', id)
}

function addLane() {
  const name = newLane.value.trim()
  const field = laneField.value
  if (
    !name ||
    !field ||
    (field.options.choices ?? []).some((c) => c.name.toLowerCase() === name.toLowerCase())
  ) {
    return
  }
  const [choice] = choicesFor([name], field.options.choices ?? [])
  source.commit([
    {
      op: 'field.update',
      tableId: props.table.id,
      fieldId: field.id,
      options: { ...field.options, choices: [...(field.options.choices ?? []), choice] }
    }
  ])
  newLane.value = ''
}

/** A board needs something to lay itself out by: a Status field with the usual three, if there is none. */
function addStatusField() {
  const id = newId()
  const order = props.table.fields
  const choices = choicesFor([t('bases.board.todo'), t('bases.board.doing'), t('bases.board.done')])
  choices[0].color = 'grey'
  choices[1].color = 'blue'
  choices[2].color = 'green'
  const taken = new Set(order.map((f) => f.name.toLowerCase()))
  let name = t('bases.board.status')
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    name = `${t('bases.board.status')} ${n}`
  }
  source.commit([
    {
      op: 'field.insert',
      tableId: props.table.id,
      position: positionAt(order, order.length - 1),
      field: { id, name, type: 'singleSelect', options: { choices } }
    }
  ])
  emit('updateConfig', { board: { ...props.config.board, fieldId: id } })
}
</script>

<style lang="scss">
.record-board {
  height: 100%;
  overflow: auto;
  background-color: rgba(128, 128, 128, 0.06);

  &-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 32px;
    text-align: center;
  }

  &-lanes {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-height: 100%;
    padding: 16px;
  }

  &-lane {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 280px;
    max-height: 100%;
    border-radius: 8px;
    border-top: 3px solid var(--lane-color, #9e9e9e);
    background-color: rgba(128, 128, 128, 0.08);

    &.is-collapsed {
      width: 44px;

      // In vertical-rl the inline axis runs top to bottom, so a row stacks the label, the count
      // and the button down the lane (a column would run right to left, out of the lane).
      .record-board-lane-header {
        writing-mode: vertical-rl;
        cursor: pointer;
      }
      .record-board-count {
        writing-mode: horizontal-tb;
      }
    }
    &.is-new {
      border-top-color: transparent;
      background: transparent;
    }
  }
  &-lane-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    font-weight: 500;
    font-size: 0.85rem;
  }
  &-lane-name {
    opacity: 0.7;
  }
  &-count {
    opacity: 0.5;
    font-size: 0.75rem;
  }
  &-icon {
    display: inline-flex;
    padding: 3px;
    border-radius: 4px;
    opacity: 0.5;
    cursor: pointer;

    &:hover {
      opacity: 1;
      background-color: rgba(128, 128, 128, 0.15);
    }
  }

  &-cards {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 48px;
    padding: 0 8px 12px;
    overflow-y: auto;
  }

  &-card {
    padding: 10px 12px;
    border-radius: 6px;
    background-color: #fff;
    box-shadow:
      0 1px 2px rgba(0, 0, 0, 0.1),
      0 0 0 1px rgba(0, 0, 0, 0.04);
    cursor: pointer;

    &:hover {
      box-shadow:
        0 2px 8px rgba(0, 0, 0, 0.12),
        0 0 0 1px rgba($primary, 0.4);
    }
    &.is-ghost {
      opacity: 0.4;
    }

    @at-root body.body--dark &, .w-dark-surface & {
      background-color: $dark-3;
      box-shadow:
        0 1px 2px rgba(0, 0, 0, 0.4),
        0 0 0 1px rgba(255, 255, 255, 0.06);
    }
  }
  &-card-title {
    font-weight: 500;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  &-card-field {
    margin-top: 6px;
    font-size: 0.8rem;

    &:empty {
      display: none;
    }
    .record-cell {
      flex-wrap: wrap;
      white-space: normal;
    }
  }
  &-card-label {
    margin-bottom: 2px;
    opacity: 0.55;
    font-size: 0.7rem;
  }
  &-card-peers {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }
  &-card-peer {
    padding: 0 6px;
    border-radius: 8px;
    color: #fff;
    font-size: 0.65rem;
  }

  &-new {
    width: 100%;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px dashed rgba(128, 128, 128, 0.5);
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.85rem;

    &:focus {
      border-color: $primary;
    }
  }
}
</style>
