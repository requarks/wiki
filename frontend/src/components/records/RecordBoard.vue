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
          <!--
            The lane's menu. Moving a lane is moving its choice in the field's list, which is everybody's
            order and so needs the structure, as editing the field does; removing its records needs no
            more than editing them.
          -->
          <button
            type="button"
            class="record-board-icon"
            :aria-label="t('bases.board.laneMenu')"
            @click.stop>
            <w-icon name="la:ellipsis-h" size="14px" />
            <w-menu
              class="translucent-menu"
              auto-close
              anchor="bottom right"
              self="top right"
              content-class="base-menu">
              <w-list dense style="min-width: 200px">
                <w-item clickable @click="toggleLane(lane)">
                  <w-item-section avatar
                    ><w-icon
                      :name="lane.collapsed ? `la:expand-arrows-alt` : `la:compress-arrows-alt`"
                      size="16px"
                  /></w-item-section>
                  <w-item-section>{{
                    lane.collapsed ? t('bases.board.expand') : t('bases.board.collapse')
                  }}</w-item-section>
                </w-item>
                <template v-if="canEditStructure">
                  <w-item clickable @click="emit('editField', laneField)">
                    <w-item-section avatar><w-icon name="la:pen" size="16px" /></w-item-section>
                    <w-item-section>{{ t('bases.field.edit') }}</w-item-section>
                  </w-item>
                  <w-item clickable :disabled="!neighbourOf(lane, -1)" @click="moveLane(lane, -1)">
                    <w-item-section avatar
                      ><w-icon name="la:arrow-left" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.board.moveLeft') }}</w-item-section>
                  </w-item>
                  <w-item clickable :disabled="!neighbourOf(lane, 1)" @click="moveLane(lane, 1)">
                    <w-item-section avatar
                      ><w-icon name="la:arrow-right" size="16px"
                    /></w-item-section>
                    <w-item-section>{{ t('bases.board.moveRight') }}</w-item-section>
                  </w-item>
                </template>
                <template v-if="canEdit">
                  <w-separator class="my-2" inset />
                  <!-- -> `.base-menu-heading` is declared with the menus it heads, in `PageBase.vue` -->
                  <div class="base-menu-heading">{{ t('bases.board.items') }}</div>
                  <w-item clickable :disabled="lane.cards.length < 1" @click="removeAll(lane)">
                    <w-item-section avatar
                      ><w-icon name="la:trash" size="16px" color="negative"
                    /></w-item-section>
                    <w-item-section class="text-negative">{{
                      t('bases.board.removeAll')
                    }}</w-item-section>
                  </w-item>
                </template>
              </w-list>
            </w-menu>
          </button>
          <button
            v-if="canEdit && !lane.collapsed"
            type="button"
            class="record-board-icon"
            :aria-label="t('bases.record.add')"
            @click.stop="addCard(lane)">
            <w-icon name="la:plus" size="14px" />
            <w-tooltip>{{ t('bases.record.add') }}</w-tooltip>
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
              <div class="record-board-card-head">
                <div class="record-board-card-title">
                  {{ titleOf(element) }}
                </div>
                <span
                  v-if="commentCountOf(element)"
                  class="record-board-card-comments"
                  role="img"
                  :aria-label="commentsLabel(element)">
                  <w-icon name="la:comment" size="14px" />
                  <span>{{ commentCountOf(element) }}</span>
                  <w-tooltip>{{ commentsLabel(element) }}</w-tooltip>
                </span>
              </div>
              <div v-for="field of cardFields" :key="field.id" class="record-board-card-field">
                <template v-if="!isEmptyValue(valueOf(field, element))">
                  <div class="record-board-card-label">{{ field.name }}</div>
                  <record-cell :field="field" :value="valueOf(field, element)" :links="false" />
                </template>
              </div>
            </div>
          </template>
        </draggable>
        <!--
          The card being added: its title typed in place, and the record committed on Enter -- not
          before, so a card abandoned empty leaves nothing behind in the base or its history. Outside
          the draggable list, so Sortable never takes it for a card, and at the lane's foot, where an
          unsorted lane puts the new record.
        -->
        <div v-if="draft?.laneKey === lane.key && !lane.collapsed" class="record-board-draft">
          <div class="record-board-card is-draft" :class="{ 'is-invalid': draft.invalid }">
            <input
              :ref="focusDraft"
              v-model="draft.text"
              class="record-board-draft-input"
              :placeholder="primaryField?.name"
              :aria-label="`${t('bases.record.add')}: ${primaryField?.name ?? ''}`"
              :aria-invalid="draft.invalid || undefined"
              @input="draft.invalid = false"
              @keydown.enter.prevent="onDraftEnter"
              @keydown.escape.stop="cancelDraft"
              @blur="saveDraft" />
          </div>
        </div>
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
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import draggable from 'vuedraggable'

import {
  applyView,
  choicesFor,
  formatValue,
  isEmptyValue,
  mayGroupBoardBy,
  parseText,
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

import { confirm } from '@/composables/dialog'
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

const emit = defineEmits(['openRecord', 'updateConfig', 'editField'])

const { t } = useI18n()
const source = useRecordSource()

/** How many comments a record has. None where the records are of a kind that takes none. */
function commentCountOf(record) {
  return source.commentCountOf?.(record.id) ?? 0
}

function commentsLabel(record) {
  const count = commentCountOf(record)
  return t('bases.record.comments', { count }, count)
}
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

function toggleLane(lane) {
  const set = new Set(props.config.board.collapsedLanes ?? [])
  if (set.has(lane.key)) {
    set.delete(lane.key)
  } else {
    set.add(lane.key)
  }
  emit('updateConfig', { board: { ...props.config.board, collapsedLanes: [...set] } })
}

/**
  The lane a lane would move past, `step` along: the nearest one that is a choice, since only a
  single select's lanes have an order of their own -- a user's are by name, and the lane of records
  with no value is always last. Lanes hidden for being empty are stepped over, so that a move is
  always one that can be seen.
*/
function neighbourOf(lane, step) {
  if (!lane.choice) {
    return null
  }
  const shown = lanes.value
  for (let i = shown.indexOf(lane) + step; i >= 0 && i < shown.length; i += step) {
    if (shown[i].choice) {
      return shown[i]
    }
  }
  return null
}

/** Moves a lane's choice past its neighbour's in the field's list, which is the lanes' order. */
function moveLane(lane, step) {
  const target = neighbourOf(lane, step)
  const field = laneField.value
  if (!target || !field) {
    return
  }
  const choices = field.options.choices.filter((c) => c.id !== lane.choice.id)
  const at = choices.findIndex((c) => c.id === target.choice.id)
  choices.splice(step < 0 ? at : at + 1, 0, lane.choice)
  source.commit([
    {
      op: 'field.update',
      tableId: props.table.id,
      fieldId: field.id,
      options: { ...field.options, choices }
    }
  ])
}

function laneName(lane) {
  return lane.choice?.name ?? (lane.userId ? source.nameOf('user', lane.userId) : lane.label)
}

/**
 * Deletes the lane's records -- the ones it shows, so a record the view filters out, or a search
 * hides, is left alone -- once asked, naming how many. They go to the trash, as any record does.
 */
function removeAll(lane) {
  const ids = lane.cards.map((r) => r.id)
  if (ids.length < 1) {
    return
  }
  confirm({
    title: t('bases.board.removeAllTitle'),
    cancel: true,
    message: t(
      'bases.board.removeAllMessage',
      { count: ids.length, name: laneName(lane) },
      ids.length
    ),
    color: 'negative',
    okLabel: t('bases.board.removeAll')
  }).onOk(() => {
    source.commit([{ op: 'record.delete', tableId: props.table.id, recordIds: ids }])
  })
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

/**
 * The card being added, if any: the lane it goes in, the lane's value at the time, and the primary
 * field's text so far. `invalid` once the text has been offered and the field could not read it -- a
 * number or a date field as the primary one.
 */
const draft = ref(null)
let draftEl = null

/** Opens a card in `lane` with its title to type, rather than the record panel to fill in. */
function addCard(lane) {
  draft.value = { laneKey: lane.key, laneValue: lane.value, text: '', invalid: false }
}

/**
 * Focuses the draft's input once, as it appears: a function ref is called on every render. After the
 * render, not in the ref itself, which Vue calls while the new card is still outside the document --
 * where `focus()` does nothing.
 */
function focusDraft(el) {
  if (el && el !== draftEl) {
    nextTick(() => el.focus())
  }
  draftEl = el
}

function cancelDraft() {
  draft.value = null
}

function onDraftEnter(ev) {
  // -> An IME's Enter picks a candidate; it does not finish the title
  if (!ev.isComposing) {
    saveDraft()
  }
}

/**
 * Commits the draft as a record, on Enter or as focus leaves it. Empty, it is dropped; text the
 * primary field cannot read keeps the card open and marked rather than losing what was typed.
 */
function saveDraft() {
  const current = draft.value
  const field = primaryField.value
  if (!current || !field) {
    return
  }
  if (!current.text.trim()) {
    draft.value = null
    return
  }
  const value = parseText(field, current.text, ctx.value)
  if (value === undefined) {
    current.invalid = true
    return
  }
  const cells = defaultCellsFor(props.table.fields, props.config)
  if (current.laneValue !== null && laneField.value) {
    cells[laneField.value.id] = current.laneValue
  }
  cells[field.id] = value
  // -> Cleared first: committing re-renders the lane, and the input going away must not save twice
  draft.value = null
  const order = source.recordsOf(props.table.id)
  source.commit([
    {
      op: 'record.insert',
      tableId: props.table.id,
      recordId: newId(),
      position: positionAt(order, order.length - 1),
      cells
    }
  ])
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
    padding: 3px 8px;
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

  // -> A real border, so hover can colour it. Dark mode changes only the custom properties, never
  //    the border colour itself: its selector outranks `:hover` and `.is-draft`, which would lose
  &-card {
    --card-edge: rgba(0, 0, 0, 0.08);
    --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);

    padding: 9px 11px;
    border: 1px solid var(--card-edge);
    border-radius: 6px;
    background-color: #fff;
    box-shadow: var(--card-shadow);
    cursor: pointer;
    transition: border-color 0.12s var(--ease-standard);

    &:hover {
      border-color: var(--color-primary);
    }
    &.is-ghost {
      opacity: 0.4;
    }

    @at-root body.body--dark &, .w-dark-surface & {
      --card-edge: rgba(255, 255, 255, 0.08);
      --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);

      background-color: $dark-3;
    }
  }
  // -> The card being added follows the cards as one more of them: the list gives up the height it
  //    keeps for a drop into an empty lane, and its padding below, while the draft stands under it
  &-cards:has(+ .record-board-draft) {
    min-height: 0;
    padding-bottom: 0;
  }
  &-draft {
    padding: 8px 8px 12px;
  }
  &-cards:empty + &-draft {
    padding-top: 0;
  }
  &-card.is-draft {
    border-color: var(--color-primary);
    cursor: text;

    &.is-invalid {
      border-color: var(--color-negative);
    }
  }
  &-draft-input {
    width: 100%;
    padding: 0;
    border: 0;
    outline: none;
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 500;
    font-size: 0.875rem;
  }
  &-card-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  &-card-comments {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 3px;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.25rem;
    opacity: 0.6;
  }
  &-card-title {
    flex: 1;
    min-width: 0;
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
