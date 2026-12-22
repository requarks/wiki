<template>
  <div class="record-view-controls">
    <!-- ----------------------------- -->
    <!-- Fields -->
    <!-- ----------------------------- -->
    <w-btn
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:eye-slash"
      :label="shown(fieldsLabel, hiddenCount > 0)"
      :aria-label="fieldsLabel"
      :class="{ 'is-on': hiddenCount > 0 }">
      <w-tooltip v-if="compact && hiddenCount < 1">{{ fieldsLabel }}</w-tooltip>
      <w-menu ref="fieldsMenu" class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 300px">
          <w-input
            v-model="fieldSearch"
            transparent
            dense
            hide-bottom-space
            :placeholder="t('bases.view.findField')"
            clearable />
          <div class="record-view-list">
            <label v-for="field of filteredFields" :key="field.id" class="record-view-row">
              <w-icon :name="FIELD_TYPE_ICONS[field.type]" size="14px" class="opacity-60" />
              <span class="flex-1 truncate">{{ field.name }}</span>
              <w-toggle
                dense
                :model-value="!isHidden(field.id)"
                :disable="field.id === table.primaryFieldId"
                :aria-label="field.name"
                @update:model-value="setHidden(field.id, !$event)" />
            </label>
          </div>
          <div class="record-view-footer">
            <!-- -> The fields themselves, for whoever may change them: the tab menu's Manage Fields -->
            <w-btn
              v-if="source.rights.canEditStructure"
              flat
              dense
              round
              size="13px"
              icon="la:pen"
              :aria-label="t('bases.field.manage')"
              @click="manageFields">
              <w-tooltip>{{ t('bases.field.manage') }}</w-tooltip>
            </w-btn>
            <w-space />
            <w-btn
              flat
              dense
              no-caps
              size="13px"
              padding="4px 8px"
              :label="t('bases.view.hideAll')"
              @click="setAllHidden(true)" />
            <w-separator vertical class="my-1" />
            <w-btn
              flat
              dense
              no-caps
              size="13px"
              padding="4px 8px"
              :label="t('bases.view.showAll')"
              @click="setAllHidden(false)" />
          </div>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- Filter -->
    <!-- ----------------------------- -->
    <w-btn
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:filter"
      :label="shown(filterLabel, activeFilters > 0)"
      :aria-label="filterLabel"
      :class="{ 'is-on': activeFilters > 0 }">
      <w-tooltip v-if="compact && activeFilters < 1">{{ filterLabel }}</w-tooltip>
      <!--
        Bound to its button like the other menus here -- a `v-model` would leave opening it to this
        component, and the button never did. Opened from code by `addCondition`, through `show()`.
      -->
      <w-menu ref="filterMenu" class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 620px; max-width: 94vw">
          <div v-if="config.filters.conditions.length < 1" class="record-view-empty">
            {{ t('bases.view.noFilters') }}
          </div>
          <div
            v-for="(condition, index) of config.filters.conditions"
            :key="index"
            class="record-view-condition">
            <div class="record-view-conj">
              <template v-if="index === 0">{{ t('bases.view.where') }}</template>
              <w-btn
                v-else-if="index === 1"
                flat
                dense
                no-caps
                size="13px"
                :label="t(`bases.view.op.${config.filters.op}`)"
                @click="setFilterOp(config.filters.op === `and` ? `or` : `and`)" />
              <span v-else class="opacity-60">{{ t(`bases.view.op.${config.filters.op}`) }}</span>
            </div>
            <w-select
              class="record-view-field"
              dense
              hide-bottom-space
              :model-value="condition.fieldId"
              :options="table.fields"
              option-value="id"
              option-label="name"
              emit-value
              map-options
              :aria-label="t('bases.view.field')"
              @update:model-value="
                setCondition(index, {
                  fieldId: $event,
                  operator: operatorsFor(fieldById($event))[0],
                  value: undefined
                })
              " />
            <w-select
              class="record-view-operator"
              dense
              hide-bottom-space
              :model-value="condition.operator"
              :options="
                operatorsFor(fieldById(condition.fieldId)).map((value) => ({
                  value,
                  label: t(`bases.operators.${value}`)
                }))
              "
              emit-value
              map-options
              :aria-label="t('bases.view.operator')"
              @update:model-value="
                setCondition(index, {
                  operator: $event,
                  value: keepsOperand(condition.operator, $event) ? condition.value : undefined
                })
              " />
            <div class="record-view-operand">
              <filter-operand
                v-if="!isUnaryOperator(condition.operator)"
                :field="fieldById(condition.fieldId)"
                :operator="condition.operator"
                :value="condition.value"
                :table-id="table.id"
                @update="setCondition(index, { value: $event })" />
            </div>
            <button
              type="button"
              class="record-view-remove"
              :aria-label="t('bases.view.removeFilter')"
              @click="removeCondition(index)">
              <w-icon name="la:times" size="14px" />
            </button>
          </div>
          <div class="record-view-footer">
            <w-btn
              class="acrylic-btn"
              flat
              dense
              no-caps
              size="13px"
              padding="4px 8px"
              :color="addColor"
              icon="la:plus"
              :label="t('bases.view.addFilter')"
              @click="addCondition()" />
          </div>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- Group -->
    <!-- ----------------------------- -->
    <w-btn
      v-if="view.type === `grid`"
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:layer-group"
      :label="shown(groupLabel, config.groups.length > 0)"
      :aria-label="groupLabel"
      :class="{ 'is-on': config.groups.length > 0 }">
      <w-tooltip v-if="compact && config.groups.length < 1">{{ groupLabel }}</w-tooltip>
      <w-menu class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 380px">
          <div v-if="config.groups.length < 1" class="record-view-empty">
            {{ t('bases.view.noGroups') }}
          </div>
          <div
            v-for="(group, index) of config.groups"
            :key="group.fieldId"
            class="record-view-condition">
            <w-select
              class="flex-1"
              dense
              hide-bottom-space
              :model-value="group.fieldId"
              :options="table.fields"
              option-value="id"
              option-label="name"
              emit-value
              map-options
              :aria-label="t('bases.view.field')"
              @update:model-value="setGroup(index, { fieldId: $event })" />
            <w-btn-toggle
              :model-value="group.dir"
              no-caps
              :options="[
                { value: `asc`, label: t('bases.view.asc') },
                { value: `desc`, label: t('bases.view.desc') }
              ]"
              @update:model-value="setGroup(index, { dir: $event })" />
            <button
              type="button"
              class="record-view-remove"
              :aria-label="t('bases.view.removeGroup')"
              @click="removeGroup(index)">
              <w-icon name="la:times" size="14px" />
            </button>
          </div>
          <div v-if="config.groups.length < 3" class="record-view-footer">
            <w-btn
              class="acrylic-btn"
              flat
              dense
              no-caps
              size="13px"
              padding="4px 8px"
              :color="addColor"
              icon="la:plus"
              :label="t('bases.view.addGroup')"
              @click="addGroup()" />
          </div>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- Sort -->
    <!-- ----------------------------- -->
    <w-btn
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:sort-amount-down"
      :label="shown(sortLabel, config.sorts.length > 0)"
      :aria-label="sortLabel"
      :class="{ 'is-on': config.sorts.length > 0 }">
      <w-tooltip v-if="compact && config.sorts.length < 1">{{ sortLabel }}</w-tooltip>
      <w-menu class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 380px">
          <div v-if="config.sorts.length < 1" class="record-view-empty">
            {{ t('bases.view.noSorts') }}
          </div>
          <div
            v-for="(sort, index) of config.sorts"
            :key="sort.fieldId"
            class="record-view-condition">
            <w-select
              class="flex-1"
              dense
              hide-bottom-space
              :model-value="sort.fieldId"
              :options="table.fields"
              option-value="id"
              option-label="name"
              emit-value
              map-options
              :aria-label="t('bases.view.field')"
              @update:model-value="setSort(index, { fieldId: $event })" />
            <w-btn-toggle
              :model-value="sort.dir"
              no-caps
              :options="[
                { value: `asc`, label: t('bases.view.asc') },
                { value: `desc`, label: t('bases.view.desc') }
              ]"
              @update:model-value="setSort(index, { dir: $event })" />
            <button
              type="button"
              class="record-view-remove"
              :aria-label="t('bases.view.removeSort')"
              @click="removeSort(index)">
              <w-icon name="la:times" size="14px" />
            </button>
          </div>
          <div class="record-view-footer">
            <w-btn
              class="acrylic-btn"
              flat
              dense
              no-caps
              size="13px"
              padding="4px 8px"
              :color="addColor"
              icon="la:plus"
              :label="t('bases.view.addSort')"
              @click="addSort()" />
          </div>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- Board settings -->
    <!-- ----------------------------- -->
    <w-btn
      v-if="view.type === `board`"
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:columns"
      :label="shown(lanesLabel, false)"
      :aria-label="lanesLabel">
      <w-tooltip v-if="compact">{{ lanesLabel }}</w-tooltip>
      <w-menu class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 320px">
          <w-select
            dense
            :label="t('bases.view.laneField')"
            :model-value="config.board.fieldId"
            :options="table.fields.filter(mayGroupBoardBy)"
            option-value="id"
            option-label="name"
            emit-value
            map-options
            @update:model-value="
              emit('updateConfig', { board: { ...config.board, fieldId: $event } })
            " />
          <div v-if="!table.fields.some(mayGroupBoardBy)" class="record-view-empty">
            {{ t('bases.view.noLaneFields') }}
          </div>
          <label class="record-view-row mt-2">
            <span class="flex-1">{{ t('bases.view.hideEmptyLanes') }}</span>
            <w-toggle
              dense
              :model-value="config.board.hideEmptyLanes === true"
              :aria-label="t('bases.view.hideEmptyLanes')"
              @update:model-value="
                emit('updateConfig', { board: { ...config.board, hideEmptyLanes: $event } })
              " />
          </label>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- Gantt settings -->
    <!-- ----------------------------- -->
    <w-btn
      v-if="view.type === `gantt`"
      flat
      dense
      no-caps
      size="13px"
      padding="4px 8px"
      icon="la:calendar"
      :label="shown(t('bases.view.timeline'), false)"
      :aria-label="t('bases.view.timeline')">
      <w-tooltip v-if="compact">{{ t('bases.view.timeline') }}</w-tooltip>
      <w-menu class="translucent-menu" anchor="bottom left" self="top left">
        <div class="record-view-panel" style="width: 320px">
          <w-select
            dense
            :label="t('bases.view.startField')"
            :model-value="config.gantt.startFieldId"
            :options="dateFields"
            option-value="id"
            option-label="name"
            emit-value
            map-options
            @update:model-value="setGantt({ startFieldId: $event })" />
          <w-select
            dense
            class="mt-2"
            :label="t('bases.view.endField')"
            :model-value="config.gantt.endFieldId"
            :options="[{ id: null, name: t('bases.view.noEndField') }, ...dateFields]"
            option-value="id"
            option-label="name"
            emit-value
            map-options
            @update:model-value="setGantt({ endFieldId: $event })" />
          <w-select
            dense
            class="mt-2"
            :label="t('bases.view.colorField')"
            :model-value="config.gantt.colorFieldId"
            :options="[
              { id: null, name: t('bases.view.tableColor') },
              ...table.fields.filter((f) => f.type === `singleSelect`)
            ]"
            option-value="id"
            option-label="name"
            emit-value
            map-options
            @update:model-value="setGantt({ colorFieldId: $event })" />
          <div v-if="dateFields.length < 1" class="record-view-empty">
            {{ t('bases.view.noDateFields') }}
          </div>
        </div>
      </w-menu>
    </w-btn>

    <!-- ----------------------------- -->
    <!-- View options: what is changed now and then rather than all day -->
    <!-- ----------------------------- -->
    <w-btn
      v-if="view.type === `grid`"
      flat
      dense
      size="13px"
      padding="4px 6px"
      icon="la:ellipsis-h"
      :aria-label="t('bases.view.options')">
      <w-tooltip>{{ t('bases.view.options') }}</w-tooltip>
      <w-menu
        class="translucent-menu"
        auto-close
        anchor="bottom left"
        self="top left"
        content-class="base-menu">
        <w-list dense style="min-width: 200px">
          <!-- -> `.base-menu-heading` is declared with the menus it heads, in `PageBase.vue` -->
          <div class="base-menu-heading">{{ t('bases.view.rowHeight') }}</div>
          <w-item
            v-for="height of ROW_HEIGHTS"
            :key="height"
            clickable
            :active="config.rowHeight === height"
            @click="emit('updateConfig', { rowHeight: height })">
            <w-item-section avatar>
              <w-icon v-if="config.rowHeight === height" name="la:check" size="14px" />
            </w-item-section>
            <w-item-section>{{ t(`bases.view.rowHeights.${height}`) }}</w-item-section>
          </w-item>
        </w-list>
      </w-menu>
    </w-btn>
  </div>
</template>

<script setup>
import { computed, defineComponent, h, ref, resolveComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  isDateLike,
  isUnaryOperator,
  mayGroupBoardBy,
  operatorsFor,
  ROW_HEIGHTS
} from '@backend/records'

import { FIELD_TYPE_ICONS } from '@/composables/baseRecords'
import { useDark } from '@/composables/dark'

import { useRecordSource } from '@/composables/recordSource'

/**
 * The controls of a view's toolbar: which fields it shows, how it filters, groups and sorts, for a
 * board and a gantt what they are laid out by, and under "…" what is changed now and then (how tall a
 * grid's rows are).
 *
 * Each emits `updateConfig` with the part of the configuration that changed. Whether that is the view
 * everybody sees or this reader's own adjustment is the page's decision (`PageBase.vue`). The Fields
 * menu also emits `manageFields`, for the page to open the table's Manage Fields dialog.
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
  /**
   * Short of room: a control that is off is drawn as its icon alone, named in a tooltip. One that is
   * on keeps its words, since they say what is being done to the records.
   */
  compact: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['updateConfig', 'manageFields'])

const { t } = useI18n()
const source = useRecordSource()
const dark = useDark()

const fieldsMenu = ref(null)
const filterMenu = ref(null)
const fieldSearch = ref('')

const fieldsById = computed(() => new Map(props.table.fields.map((f) => [f.id, f])))

function fieldById(id) {
  return fieldsById.value.get(id) ?? props.table.fields[0]
}

/**
 * The Add buttons' colour: the lighter primary on a dark menu, where the brand colour itself reads
 * dim, and the brand colour on a light one, where the lighter shade would be too faint on white.
 */
const addColor = computed(() => (dark.isActive ? 'primary-light' : 'primary'))
const dateFields = computed(() => props.table.fields.filter(isDateLike))

// ----------------------------------------
// Fields
// ----------------------------------------

const filteredFields = computed(() => {
  const needle = fieldSearch.value.trim().toLowerCase()
  return props.table.fields.filter((f) => !needle || f.name.toLowerCase().includes(needle))
})

/** Out of the way first: the dialog opens over the page, not over this menu. */
function manageFields() {
  fieldsMenu.value?.hide()
  emit('manageFields')
}

const hiddenCount = computed(
  () => props.config.fields.filter((e) => e.hidden && fieldsById.value.has(e.id)).length
)

function isHidden(id) {
  return props.config.fields.some((e) => e.id === id && e.hidden)
}

function entries() {
  const known = new Set(props.config.fields.map((e) => e.id))
  return [
    ...props.config.fields,
    ...props.table.fields.filter((f) => !known.has(f.id)).map((f) => ({ id: f.id }))
  ]
}

function setHidden(id, hidden) {
  emit('updateConfig', {
    fields: entries().map((e) => {
      if (e.id !== id) {
        return e
      }
      const { hidden: _hidden, ...rest } = e
      return hidden ? { ...rest, hidden: true } : rest
    })
  })
}

function setAllHidden(hidden) {
  emit('updateConfig', {
    fields: entries().map((e) => {
      const { hidden: _hidden, ...rest } = e
      return hidden && e.id !== props.table.primaryFieldId ? { ...rest, hidden: true } : rest
    })
  })
}

// ----------------------------------------
// Filter
// ----------------------------------------

const activeFilters = computed(() => props.config.filters.conditions.length)

/*
  What each control says, which is what it is doing once it does anything: the field by name while
  there is one, a count past that. A control that is on reads as a chip (see the stylesheet), so the
  toolbar says why a record is missing or where it went without opening anything.
*/
/** A control's words, unless the bar is short of room and the control is off. */
function shown(label, on) {
  return props.compact && !on ? null : label
}

const fieldsLabel = computed(() =>
  hiddenCount.value
    ? t('bases.view.hiddenFields', { count: hiddenCount.value }, hiddenCount.value)
    : t('bases.view.fields')
)
const lanesLabel = computed(() =>
  t('bases.view.lanes', { name: fieldById(props.config.board.fieldId)?.name ?? '—' })
)
const filterLabel = computed(() => {
  const conditions = props.config.filters.conditions
  if (conditions.length === 1) {
    return t('bases.view.filteredBy', { name: fieldById(conditions[0].fieldId).name })
  }
  return conditions.length
    ? t('bases.view.filtered', { count: conditions.length }, conditions.length)
    : t('bases.view.filter')
})
const groupLabel = computed(() => {
  const groups = props.config.groups
  if (groups.length === 1) {
    return t('bases.view.groupedBy', { name: fieldById(groups[0].fieldId).name })
  }
  return groups.length
    ? t('bases.view.grouped', { count: groups.length }, groups.length)
    : t('bases.view.group')
})
const sortLabel = computed(() => {
  const sorts = props.config.sorts
  if (sorts.length === 1) {
    return t('bases.view.sortedBy', { name: fieldById(sorts[0].fieldId).name })
  }
  return sorts.length
    ? t('bases.view.sorted', { count: sorts.length }, sorts.length)
    : t('bases.view.sort')
})

function addCondition(fieldId = null) {
  const field = fieldId ? fieldById(fieldId) : props.table.fields[0]
  emit('updateConfig', {
    filters: {
      ...props.config.filters,
      conditions: [
        ...props.config.filters.conditions,
        { fieldId: field.id, operator: operatorsFor(field)[0] }
      ]
    }
  })
  filterMenu.value?.show()
}

function setCondition(index, patch) {
  const conditions = props.config.filters.conditions.map((c, i) => {
    if (i !== index) {
      return c
    }
    const next = { ...c, ...patch }
    if (next.value === undefined) {
      delete next.value
    }
    return next
  })
  emit('updateConfig', { filters: { ...props.config.filters, conditions } })
}

function removeCondition(index) {
  emit('updateConfig', {
    filters: {
      ...props.config.filters,
      conditions: props.config.filters.conditions.filter((_, i) => i !== index)
    }
  })
}

function setFilterOp(op) {
  emit('updateConfig', { filters: { ...props.config.filters, op } })
}

/** Whether switching operator keeps what was typed: between two that take the same kind of value. */
function keepsOperand(from, to) {
  const lists = ['isAnyOf', 'isNoneOf', 'hasAnyOf', 'hasAllOf', 'hasNoneOf']
  const dates = ['is', 'isBefore', 'isAfter', 'isOnOrBefore', 'isOnOrAfter']
  return (
    (lists.includes(from) && lists.includes(to)) ||
    (dates.includes(from) && dates.includes(to)) ||
    (!lists.includes(from) && !lists.includes(to) && from !== 'isWithin' && to !== 'isWithin')
  )
}

// ----------------------------------------
// Group and sort
// ----------------------------------------

function unusedField(list) {
  return props.table.fields.find((f) => !list.some((item) => item.fieldId === f.id)) ?? null
}

function addGroup() {
  const field = unusedField(props.config.groups)
  if (field) {
    emit('updateConfig', { groups: [...props.config.groups, { fieldId: field.id, dir: 'asc' }] })
  }
}

function setGroup(index, patch) {
  emit('updateConfig', {
    groups: props.config.groups.map((g, i) => (i === index ? { ...g, ...patch } : g))
  })
}

function removeGroup(index) {
  emit('updateConfig', { groups: props.config.groups.filter((_, i) => i !== index) })
}

function addSort() {
  const field = unusedField(props.config.sorts)
  if (field) {
    emit('updateConfig', { sorts: [...props.config.sorts, { fieldId: field.id, dir: 'asc' }] })
  }
}

function setSort(index, patch) {
  emit('updateConfig', {
    sorts: props.config.sorts.map((s, i) => (i === index ? { ...s, ...patch } : s))
  })
}

function removeSort(index) {
  emit('updateConfig', { sorts: props.config.sorts.filter((_, i) => i !== index) })
}

function setGantt(patch) {
  emit('updateConfig', { gantt: { ...props.config.gantt, ...patch } })
}

defineExpose({ addCondition })

// ----------------------------------------
// A filter's operand, by the type of its field
// ----------------------------------------

const DATE_MODES = ['today', 'tomorrow', 'yesterday', 'daysAgo', 'daysFromNow', 'exact']

/*
  Written as a render function rather than a component file of its own: it is this toolbar's alone,
  and small. Text and number operands are applied as they are typed, after a pause.
*/
const FilterOperand = defineComponent({
  props: {
    field: { type: Object, required: true },
    operator: { type: String, required: true },
    value: { type: [String, Number, Array, Object], default: undefined },
    tableId: { type: String, required: true }
  },
  emits: ['update'],
  setup(operandProps, { emit: emitOperand }) {
    const WInput = resolveComponent('w-input')
    const WSelect = resolveComponent('w-select')
    let timer = null
    const later = (value) => {
      clearTimeout(timer)
      timer = setTimeout(() => emitOperand('update', value), 300)
    }

    /** What a list operand may name: a select's choices, the users and pages the table mentions, labels in use. */
    const listOptions = () => {
      const field = operandProps.field
      if (field.type === 'singleSelect' || field.type === 'multipleSelect') {
        return (field.options.choices ?? []).map((c) => ({ value: c.id, label: c.name }))
      }
      const seen = new Map()
      for (const record of source.recordsOf(operandProps.tableId)) {
        const value =
          field.type === 'createdBy'
            ? record.createdBy
            : field.type === 'updatedBy'
              ? record.updatedBy
              : record.cells[field.id]
        for (const item of Array.isArray(value) ? value : value ? [value] : []) {
          const key = field.type === 'labels' ? item.toLowerCase() : item
          if (!seen.has(key)) {
            seen.set(key, {
              value: field.type === 'labels' ? item : item,
              label:
                field.type === 'labels'
                  ? item
                  : source.nameOf(field.type === 'page' ? 'page' : 'user', item)
            })
          }
        }
      }
      const options = [...seen.values()].sort((a, b) => a.label.localeCompare(b.label))
      if (['user', 'createdBy', 'updatedBy'].includes(field.type)) {
        options.unshift({ value: '$me', label: t('bases.view.me') })
      }
      return options
    }

    return () => {
      const field = operandProps.field
      const operator = operandProps.operator
      if (['isAnyOf', 'isNoneOf', 'hasAnyOf', 'hasAllOf', 'hasNoneOf'].includes(operator)) {
        return h(WSelect, {
          dense: true,
          hideBottomSpace: true,
          multiple: true,
          useChips: true,
          emitValue: true,
          mapOptions: true,
          options: listOptions(),
          modelValue: Array.isArray(operandProps.value) ? operandProps.value : [],
          ariaLabel: t('bases.view.value'),
          'onUpdate:modelValue': (value) => emitOperand('update', value)
        })
      }
      if (field.type === 'date' || field.type === 'createdTime' || field.type === 'updatedTime') {
        const value = operandProps.value ?? {}
        const modes = operator === 'isWithin' ? ['pastDays', 'nextDays'] : DATE_MODES
        const mode = modes.includes(value.mode) ? value.mode : modes[0]
        const children = [
          h(WSelect, {
            dense: true,
            hideBottomSpace: true,
            emitValue: true,
            mapOptions: true,
            options: modes.map((m) => ({ value: m, label: t(`bases.view.dateModes.${m}`) })),
            modelValue: mode,
            ariaLabel: t('bases.view.value'),
            'onUpdate:modelValue': (m) =>
              emitOperand('update', {
                mode: m,
                ...(value.days !== undefined ? { days: value.days } : {}),
                ...(value.date ? { date: value.date } : {})
              })
          })
        ]
        if (['daysAgo', 'daysFromNow', 'pastDays', 'nextDays'].includes(mode)) {
          children.push(
            h(WInput, {
              transparent: true,
              dense: true,
              hideBottomSpace: true,
              type: 'number',
              min: 0,
              modelValue: value.days ?? '',
              ariaLabel: t('bases.view.days'),
              'onUpdate:modelValue': (days) => later({ mode, days: Number.parseInt(days, 10) || 0 })
            })
          )
        }
        if (mode === 'exact') {
          children.push(
            h('input', {
              class: 'record-view-date',
              type: 'date',
              value: value.date ?? '',
              'aria-label': t('bases.view.value'),
              onChange: (event) => emitOperand('update', { mode, date: event.target.value })
            })
          )
        }
        return h('div', { class: 'flex gap-2' }, children)
      }
      return h(WInput, {
        transparent: true,
        dense: true,
        hideBottomSpace: true,
        type: field.type === 'number' ? 'number' : 'text',
        modelValue: operandProps.value ?? '',
        ariaLabel: t('bases.view.value'),
        'onUpdate:modelValue': (value) =>
          later(field.type === 'number' ? (value === '' ? undefined : Number(value)) : value)
      })
    }
  }
})
</script>

<style lang="scss">
/*
  Quiet while off -- an icon and a word, in the ink of the text around them -- and a chip once on: a
  tinted box in the primary colour naming what it does. The difference is the point; a row of
  identical buttons gave no sign which of them was shaping the records below.
*/
.record-view-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;

  > .w-btn {
    border-radius: 6px;
    opacity: 0.8;

    &:hover {
      opacity: 1;
    }
  }
  > .w-btn.is-on {
    max-width: 260px;
    background-color: rgba($primary, 0.12);
    color: $primary;
    opacity: 1;

    @at-root body.body--dark &, .w-dark-surface & {
      background-color: rgba($primary, 0.25);
      color: color-mix(in srgb, $primary, #fff 45%);
    }
  }
}

.record-view-panel {
  padding: 12px;
}
.record-view-list {
  max-height: 320px;
  margin-top: 8px;
  overflow-y: auto;
}
.record-view-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px;
  border-radius: 4px;
  font-size: 0.85rem;
  cursor: pointer;

  &:hover {
    background-color: rgba(128, 128, 128, 0.08);
  }
}
.record-view-empty {
  padding: 4px 0;
  font-size: 0.8rem;
  opacity: 0.6;
}
.record-view-condition {
  display: flex;
  align-items: center;
  gap: 8px;

  & + & {
    margin-top: 8px;
  }
}
/*
  The panel's own actions -- Add a Filter, Hide All -- on a shaded strip across its foot, set apart
  from the conditions they add to. The negative margins take it out to the panel's edges; the menu
  clips it to its rounded corners.
*/
.record-view-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px -12px -12px;
  padding: 6px 8px;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  background-color: rgba(0, 0, 0, 0.03);

  @at-root body.body--dark &, .w-dark-surface & {
    border-top-color: rgba(255, 255, 255, 0.08);
    background-color: rgba(255, 255, 255, 0.04);
  }

  > .w-btn {
    border-radius: 6px;
  }
}
.record-view-conj {
  flex: none;
  width: 56px;
  font-size: 0.8rem;
}
.record-view-field {
  flex: none;
  width: 150px;
}
.record-view-operator {
  flex: none;
  width: 150px;
}
.record-view-operand {
  flex: 1;
  min-width: 0;
}
.record-view-date {
  padding: 4px 6px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.4);
  background: transparent;
  color: inherit;
  font: inherit;
}
.record-view-remove {
  display: inline-flex;
  padding: 4px;
  opacity: 0.5;
  cursor: pointer;

  &:hover {
    opacity: 1;
  }
}
</style>
