<template>
  <div class="record-gantt">
    <!-- Nothing to draw a timeline from yet -->
    <div v-if="!startField" class="record-gantt-empty">
      <w-icon name="la:stream" size="48px" class="opacity-30" />
      <div class="text-body1 mt-3">{{ t('bases.gantt.noStartField') }}</div>
      <div class="text-caption opacity-60 mt-1">{{ t('bases.gantt.noStartFieldHint') }}</div>
      <div class="flex gap-2 mt-4">
        <w-btn
          v-for="field of dateFields"
          :key="field.id"
          outline
          no-caps
          size="13px"
          icon="la:calendar"
          :label="field.name"
          @click="emit('updateConfig', { gantt: { ...config.gantt, startFieldId: field.id } })" />
        <w-btn
          v-if="canEditStructure"
          unelevated
          no-caps
          size="13px"
          color="primary"
          icon="la:plus"
          :label="t('bases.gantt.addDateFields')"
          @click="addDateFields" />
      </div>
    </div>

    <template v-else>
      <div class="record-gantt-toolbar">
        <w-btn-toggle
          :model-value="config.gantt.scale"
          no-caps
          :options="
            GANTT_SCALES.map((value) => ({ value, label: t(`bases.gantt.scales.${value}`) }))
          "
          @update:model-value="setScale" />
        <w-btn
          flat
          dense
          no-caps
          size="13px"
          icon="la:crosshairs"
          :label="t('bases.gantt.today')"
          @click="scrollToDay(todayNumber, true)" />
      </div>
      <div
        ref="scroller"
        class="record-gantt-scroller"
        @scroll.passive="measureScroll"
        @wheel="onWheel">
        <div
          ref="inner"
          class="record-gantt-inner"
          :style="{
            width: `${LIST_WIDTH + timelineWidth}px`,
            height: `${virtualizer.getTotalSize() + 20}px`
          }">
          <!-- Header: the list's title and the timeline's scale -->
          <div class="record-gantt-header">
            <div class="record-gantt-corner" :style="{ width: `${LIST_WIDTH}px` }">
              {{ primaryField?.name }}
            </div>
            <div class="record-gantt-scale" :style="{ width: `${timelineWidth}px` }">
              <div class="record-gantt-scale-row">
                <div
                  v-for="tick of ticks.top"
                  :key="`t${tick.day}`"
                  class="record-gantt-tick is-top"
                  :style="{ left: `${x(tick.day)}px`, width: `${tick.span * pxPerDay}px` }">
                  <span>{{ tick.label }}</span>
                </div>
              </div>
              <div class="record-gantt-scale-row">
                <div
                  v-for="tick of ticks.bottom"
                  :key="`b${tick.day}`"
                  class="record-gantt-tick"
                  :class="{ 'is-today': tick.today }"
                  :style="{ left: `${x(tick.day)}px`, width: `${tick.span * pxPerDay}px` }">
                  <span>{{ tick.label }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Weekends and today, behind the bars -->
          <div
            class="record-gantt-backdrop"
            :style="{
              left: `${LIST_WIDTH}px`,
              width: `${timelineWidth}px`,
              height: `${Math.max(virtualizer.getTotalSize() - HEADER_HEIGHT, 0)}px`
            }">
            <template v-if="pxPerDay >= 8">
              <div
                v-for="day of weekendDays"
                :key="day"
                class="record-gantt-weekend"
                :style="{ left: `${x(day)}px`, width: `${pxPerDay}px` }" />
            </template>
            <div
              class="record-gantt-todayline"
              :style="{ left: `${x(todayNumber) + pxPerDay / 2}px` }" />
          </div>

          <!-- Rows -->
          <div
            v-for="vrow of virtualizer.getVirtualItems()"
            :key="rows[vrow.index].key"
            class="record-gantt-row"
            :class="{ 'is-group': rows[vrow.index].kind !== `record` }"
            :style="{ transform: `translateY(${vrow.start}px)`, height: `${vrow.size}px` }">
            <template v-if="rows[vrow.index].kind !== `record`">
              <div class="record-gantt-group" :style="{ width: `${LIST_WIDTH}px` }">
                <template v-if="rows[vrow.index].kind === `group`">
                  <record-cell
                    v-if="rows[vrow.index].value !== undefined"
                    :field="groupField"
                    :value="rows[vrow.index].value"
                    :links="false" />
                  <span v-else class="opacity-50">{{ t('bases.group.empty') }}</span>
                </template>
                <span v-else class="opacity-70">{{ t('bases.gantt.unscheduled') }}</span>
                <span class="record-gantt-count">{{ rows[vrow.index].count }}</span>
              </div>
            </template>
            <template v-else>
              <button
                type="button"
                class="record-gantt-label"
                :style="{ width: `${LIST_WIDTH}px` }"
                @click="emit('openRecord', rows[vrow.index].record.id)">
                <span class="truncate">{{ titleOf(rows[vrow.index].record) }}</span>
              </button>
              <div
                class="record-gantt-track"
                :style="{ width: `${timelineWidth}px` }"
                @pointerdown="onTrackDown($event, rows[vrow.index].record)">
                <div
                  v-if="barOf(rows[vrow.index].record)"
                  class="record-gantt-bar"
                  :class="{
                    'is-milestone': barOf(rows[vrow.index].record).milestone,
                    'is-dragging': drag?.recordId === rows[vrow.index].record.id
                  }"
                  :style="barStyle(rows[vrow.index].record)"
                  @pointerdown.stop="onBarDown($event, rows[vrow.index].record)">
                  <span
                    v-if="!barOf(rows[vrow.index].record).milestone"
                    class="record-gantt-bar-label"
                    >{{ titleOf(rows[vrow.index].record) }}</span
                  >
                  <span
                    v-if="canDrag && !barOf(rows[vrow.index].record).milestone"
                    class="record-gantt-handle is-start" />
                  <span
                    v-if="canDrag && endField && !barOf(rows[vrow.index].record).milestone"
                    class="record-gantt-handle is-end" />
                  <w-tooltip>{{ barTooltip(rows[vrow.index].record) }}</w-tooltip>
                </div>
              </div>
            </template>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useVirtualizer } from '@tanstack/vue-virtual'

import {
  applyView,
  formatValue,
  GANTT_SCALES,
  groupRecords,
  isComputedType,
  isDateLike,
  positionAt,
  valueOf,
  visibleFields
} from '@backend/records'

import RecordCell from './RecordCell.vue'

import { CHOICE_SWATCHES, matchesSearch, newId, useFieldContext } from '@/composables/baseRecords'

import { useRecordSource } from '@/composables/recordSource'

/**
 * A table's records on a timeline: a bar from each record's start date to its end date, inclusive —
 * "ends 31 March" covers the 31st — or a milestone where the view has no end field.
 *
 * Dates are calendar days from end to end (`Temporal.PlainDate`), counted as day numbers here for the
 * arithmetic of drawing and dragging and never as instants, which is what would shift them by a day
 * for half the world. A field with a time is drawn on the day its moment falls on in the reader's zone,
 * and dragging it keeps its time of day.
 *
 * Grouping (the view's first group) splits the timeline into swimlanes. Records with no start date are
 * listed at the end, unscheduled; dragging across one's row gives it dates.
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

const LIST_WIDTH = 280
/** The header over the list and the timeline: the virtualizer starts the rows under it. */
const HEADER_HEIGHT = 52
const ROW = 36
const GROUP_ROW = 32
const PX_PER_DAY = { day: 44, week: 18, month: 5, quarter: 2, year: 0.6 }

/**
 * How far from today the timeline goes, either way: a hundred years. A date can be in the year 9999,
 * and a timeline up to it is wider than a browser can lay out. A bar further away is drawn at its end.
 */
const MAX_DAYS_AWAY = 36525
/** The scale and the weekends are drawn this many pixels at a time, for what is on screen and near it. */
const DRAWN_STEP = 1000

const scroller = ref(null)
const inner = ref(null)
/**
 * A drag in progress: `{ recordId, mode, start, end, originStart, originEnd, originX, moved }`.
 * Declared ahead of everything that draws a bar, which the virtualizer reads while it is set up.
 */
const drag = ref(null)

// ----------------------------------------
// Days as numbers
// ----------------------------------------

const EPOCH = Temporal.PlainDate.from('1970-01-01')

function dayNumber(plainDate) {
  return EPOCH.until(Temporal.PlainDate.from(plainDate), { largestUnit: 'days' }).days
}

function dayOfNumber(n) {
  return EPOCH.add({ days: n })
}

const todayNumber = computed(() => dayNumber(ctx.value.today))

// ----------------------------------------
// Fields
// ----------------------------------------

const fieldsById = computed(() => new Map(props.table.fields.map((f) => [f.id, f])))
const dateFields = computed(() => props.table.fields.filter(isDateLike))
const startField = computed(() => fieldsById.value.get(props.config.gantt.startFieldId) ?? null)
const endField = computed(() => fieldsById.value.get(props.config.gantt.endFieldId) ?? null)
const colorField = computed(() => fieldsById.value.get(props.config.gantt.colorFieldId) ?? null)
const primaryField = computed(() => fieldsById.value.get(props.table.primaryFieldId))
const groupField = computed(() => fieldsById.value.get(props.config.groups[0]?.fieldId) ?? null)

const canDrag = computed(
  () => props.canEdit && startField.value && !isComputedType(startField.value.type)
)

/** The day a date-like value falls on, as a day number. */
function dayOfValue(field, value) {
  if (!value) {
    return null
  }
  try {
    if (field.type === 'date' && !field.options.includeTime) {
      return dayNumber(value)
    }
    const zone = field.options.timeZone ?? ctx.value.timeZone
    return dayNumber(Temporal.Instant.from(value).toZonedDateTimeISO(zone).toPlainDate())
  } catch {
    return null
  }
}

/** A day number as a value of a field, keeping the time of day an existing value had. */
function valueOfDay(field, day, previous) {
  const date = dayOfNumber(day)
  if (!field.options.includeTime) {
    return date.toString()
  }
  const zone = field.options.timeZone ?? ctx.value.timeZone
  let time = Temporal.PlainTime.from('09:00')
  if (previous) {
    try {
      time = Temporal.Instant.from(previous).toZonedDateTimeISO(zone).toPlainTime()
    } catch {}
  }
  return date
    .toZonedDateTime({ timeZone: zone, plainTime: time })
    .toInstant()
    .toString({ smallestUnit: 'millisecond' })
}

// ----------------------------------------
// Records and rows
// ----------------------------------------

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

/** The bar a record is drawn as, with a drag in progress applied: `{ start, end, milestone }` in days. */
function barOf(record) {
  if (drag.value?.recordId === record.id) {
    return { start: drag.value.start, end: drag.value.end, milestone: !endField.value }
  }
  return storedBarOf(record)
}

/** The bar a record's own dates give it, ignoring any drag in progress. */
function storedBarOf(record) {
  const start = dayOfValue(startField.value, valueOf(startField.value, record))
  if (start === null) {
    return null
  }
  const endValue = endField.value
    ? dayOfValue(endField.value, valueOf(endField.value, record))
    : null
  return { start, end: Math.max(start, endValue ?? start), milestone: !endField.value }
}

/**
 * The rows, placed by the records' stored dates and never by a drag in progress: a row that moved
 * up or down under the pointer as its bar was dragged would be impossible to edit. The dragged
 * record takes its new place once the drop is committed — leaving the unscheduled list too, when the
 * drag gave it dates.
 */
const rows = computed(() => {
  const scheduled = []
  const unscheduled = []
  for (const record of records.value) {
    if (storedBarOf(record)) {
      scheduled.push(record)
    } else {
      unscheduled.push(record)
    }
  }
  // -> Earliest first within a lane, the way a roadmap reads, unless the view sorts
  if (props.config.sorts.length === 0) {
    const bars = new Map(scheduled.map((record) => [record.id, storedBarOf(record)]))
    scheduled.sort((a, b) => {
      const x = bars.get(a.id)
      const y = bars.get(b.id)
      return x.start - y.start || x.end - y.end
    })
  }
  const list = []
  if (groupField.value) {
    const fieldsMap = new Map(props.table.fields.map((f) => [f.id, f]))
    for (const group of groupRecords(scheduled, [props.config.groups[0]], fieldsMap, ctx.value)) {
      list.push({
        kind: 'group',
        key: `g:${group.key}`,
        value: group.value,
        count: group.records.length
      })
      for (const record of group.records) {
        list.push({ kind: 'record', key: `${group.key}|${record.id}`, record })
      }
    }
  } else {
    for (const record of scheduled) {
      list.push({ kind: 'record', key: `|${record.id}`, record })
    }
  }
  if (unscheduled.length > 0) {
    list.push({ kind: 'unscheduled', key: 'u:', count: unscheduled.length })
    for (const record of unscheduled) {
      list.push({ kind: 'record', key: `u|${record.id}`, record })
    }
  }
  return list
})

const virtualizer = useVirtualizer(
  computed(() => ({
    count: rows.value.length,
    getScrollElement: () => scroller.value,
    estimateSize: (index) => (rows.value[index]?.kind === 'record' ? ROW : GROUP_ROW),
    getItemKey: (index) => rows.value[index]?.key ?? index,
    paddingStart: HEADER_HEIGHT,
    overscan: 10
  }))
)

// ----------------------------------------
// The timeline
// ----------------------------------------

const pxPerDay = computed(() => PX_PER_DAY[props.config.gantt.scale] ?? PX_PER_DAY.week)

/*
  How wide the scroller is, kept as the window and the panels beside it change: the timeline is never
  shorter than what is on screen, or a wide window showed a blank strip past its last day.
*/
const scrollerWidth = ref(0)
/** How much of the scroller's content is out of sight before what is on screen, in pixels. */
const scrolled = ref(0)

function measureScroll() {
  if (scroller.value && inner.value) {
    // -> Not `scrollLeft`, which counts the other way where the page reads from right to left
    scrolled.value =
      scroller.value.getBoundingClientRect().left - inner.value.getBoundingClientRect().left
  }
}

const resizeObserver = new ResizeObserver(() => {
  scrollerWidth.value = scroller.value?.clientWidth ?? 0
  measureScroll()
})
// -> There is none until the view has a start field, which may be long after this is mounted
watch(scroller, (el) => {
  resizeObserver.disconnect()
  if (el) {
    resizeObserver.observe(el)
  }
})
onBeforeUnmount(() => resizeObserver.disconnect())

/**
 * The days the timeline covers: every bar, today, some room either side, and the whole window -- and
 * nothing past {@link MAX_DAYS_AWAY}.
 */
const span = computed(() => {
  let min = todayNumber.value
  let max = todayNumber.value
  for (const record of records.value) {
    const bar = barOf(record)
    if (bar) {
      min = Math.min(min, bar.start)
      max = Math.max(max, bar.end)
    }
  }
  min = Math.max(min, todayNumber.value - MAX_DAYS_AWAY)
  max = Math.min(max, todayNumber.value + MAX_DAYS_AWAY)
  const pad = Math.ceil(400 / pxPerDay.value)
  const viewportDays = Math.ceil(Math.max(2400, scrollerWidth.value - LIST_WIDTH) / pxPerDay.value)
  const from = min - pad
  return { from, to: Math.max(max + pad, from + viewportDays) }
})

const timelineWidth = computed(() => (span.value.to - span.value.from + 1) * pxPerDay.value)

// -> The timeline can change under a scroller that stays where it is, which then shows other days
watch(timelineWidth, measureScroll, { flush: 'post' })

/** Which step of the timeline is at the left of the screen: a number, so that most scrolling is no change. */
const drawnStep = computed(() => Math.floor(scrolled.value / DRAWN_STEP))

/** The days the scale and the weekends are drawn for: those on screen, and a step or two either side. */
const drawn = computed(() => {
  const { from, to } = span.value
  const left = (drawnStep.value - 1) * DRAWN_STEP
  const right = (drawnStep.value + 2) * DRAWN_STEP + Math.max(2400, scrollerWidth.value)
  return {
    from: Math.min(Math.max(from, from + Math.floor(left / pxPerDay.value)), to),
    to: Math.max(Math.min(to, from + Math.ceil(right / pxPerDay.value)), from)
  }
})

function x(day) {
  return (day - span.value.from) * pxPerDay.value
}

/** The first day of the week where the reader is: Monday, unless their locale says otherwise. */
const firstDayOfWeek = computed(() => {
  try {
    const info =
      new Intl.Locale(ctx.value.locale).getWeekInfo?.() ??
      new Intl.Locale(ctx.value.locale).weekInfo
    return info?.firstDay ?? 1
  } catch {
    return 1
  }
})

const weekendDays = computed(() => {
  const days = []
  for (let d = drawn.value.from; d <= drawn.value.to; d++) {
    const dow = dayOfNumber(d).dayOfWeek
    if (dow === 6 || dow === 7) {
      days.push(d)
    }
  }
  return days
})

/** The two rows of the scale, by the units the zoom level calls for. */
const ticks = computed(() => {
  const scale = props.config.gantt.scale
  const locale = ctx.value.locale
  const top = []
  const bottom = []
  const unitStart = (date, unit) => {
    switch (unit) {
      case 'day':
        return true
      case 'week':
        return date.dayOfWeek === firstDayOfWeek.value
      case 'month':
        return date.day === 1
      case 'quarter':
        return date.day === 1 && (date.month - 1) % 3 === 0
      case 'year':
        return date.day === 1 && date.month === 1
    }
    return false
  }
  const label = (date, unit) => {
    switch (unit) {
      case 'day':
        return String(date.day)
      case 'week':
        return date.toLocaleString(locale, { day: 'numeric', month: 'short' })
      case 'month':
        return date.toLocaleString(locale, {
          month: scale === 'month' ? 'short' : 'long',
          ...(scale === 'month' ? {} : { year: 'numeric' })
        })
      case 'quarter':
        return `Q${Math.ceil(date.month / 3)}`
      case 'year':
        return String(date.year)
    }
    return ''
  }
  const units = {
    day: ['month', 'day'],
    week: ['month', 'week'],
    month: ['year', 'month'],
    quarter: ['year', 'quarter'],
    year: [null, 'year']
  }[scale] ?? ['month', 'week']
  const collect = (unit, target) => {
    if (!unit) {
      return
    }
    // -> From the start of the unit the first day drawn is in, for its label to stand where it does
    let first = drawn.value.from
    while (first > span.value.from && !unitStart(dayOfNumber(first), unit)) {
      first--
    }
    let current = null
    for (let d = first; d <= drawn.value.to; d++) {
      const date = dayOfNumber(d)
      if (current === null || unitStart(date, unit)) {
        if (current) {
          current.span = d - current.day
        }
        current = {
          day: d,
          label: label(date, unit),
          span: 1,
          today: unit === 'day' && d === todayNumber.value
        }
        target.push(current)
      }
    }
    if (current) {
      current.span = drawn.value.to - current.day + 1
    }
  }
  collect(units[0], top)
  collect(units[1], bottom)
  return { top, bottom }
})

function barStyle(record) {
  const bar = barOf(record)
  const choiceId = colorField.value ? record.cells[colorField.value.id] : null
  const choice = colorField.value?.options.choices?.find((c) => c.id === choiceId)
  const color = CHOICE_SWATCHES[choice?.color ?? props.table.color] ?? CHOICE_SWATCHES.blue
  // -> Past the end of the timeline, at the end of it
  const start = Math.min(Math.max(bar.start, span.value.from), span.value.to)
  const end = Math.min(Math.max(bar.end, span.value.from), span.value.to)
  if (bar.milestone) {
    return { left: `${x(start) + pxPerDay.value / 2 - 8}px`, '--bar-color': color }
  }
  return {
    left: `${x(start)}px`,
    width: `${Math.max((end - start + 1) * pxPerDay.value, 6)}px`,
    '--bar-color': color
  }
}

function barTooltip(record) {
  const bar = barOf(record)
  const fmt = (day) => dayOfNumber(day).toLocaleString(ctx.value.locale, { dateStyle: 'medium' })
  if (bar.milestone) {
    return `${titleOf(record)} · ${fmt(bar.start)}`
  }
  const days = bar.end - bar.start + 1
  return `${titleOf(record)} · ${fmt(bar.start)} – ${fmt(bar.end)} (${t('bases.gantt.days', { count: days }, days)})`
}

function titleOf(record) {
  const field = primaryField.value
  return (
    (field && formatValue(field, record.cells[field.id], ctx.value)) || t('bases.record.untitled')
  )
}

// ----------------------------------------
// Scrolling and zoom
// ----------------------------------------

function scrollToDay(day, smooth = false) {
  const el = scroller.value
  if (!el) {
    return
  }
  const left = x(day) + LIST_WIDTH - el.clientWidth / 2
  el.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' })
}

function setScale(scale) {
  // -> Keep the day in the middle of the screen in the middle across the zoom
  const el = scroller.value
  const middle = el
    ? span.value.from + (el.scrollLeft + el.clientWidth / 2 - LIST_WIDTH) / pxPerDay.value
    : todayNumber.value
  emit('updateConfig', { gantt: { ...props.config.gantt, scale } })
  nextTick(() => scrollToDay(Math.round(middle)))
}

function onWheel(event) {
  if (!event.ctrlKey && !event.metaKey) {
    return
  }
  event.preventDefault()
  const index = GANTT_SCALES.indexOf(props.config.gantt.scale)
  const next =
    GANTT_SCALES[
      Math.min(Math.max(index + (event.deltaY > 0 ? 1 : -1), 0), GANTT_SCALES.length - 1)
    ]
  if (next !== props.config.gantt.scale) {
    setScale(next)
  }
}

// ----------------------------------------
// Dragging
// ----------------------------------------

function dayAt(event) {
  const track =
    event.currentTarget.closest('.record-gantt-row')?.querySelector('.record-gantt-track') ??
    event.currentTarget
  const rect = track.getBoundingClientRect()
  return span.value.from + Math.floor((event.clientX - rect.left) / pxPerDay.value)
}

function onBarDown(event, record) {
  if (event.button !== 0) {
    return
  }
  const bar = barOf(record)
  if (!canDrag.value) {
    emit('openRecord', record.id)
    return
  }
  const handle = event.target.closest('.record-gantt-handle')
  const mode = handle?.classList.contains('is-start')
    ? 'start'
    : handle?.classList.contains('is-end')
      ? 'end'
      : 'move'
  beginDrag(event, record, mode, bar.start, bar.end)
}

function onTrackDown(event, record) {
  if (event.button !== 0 || !canDrag.value || barOf(record)) {
    return
  }
  const day = dayAt(event)
  beginDrag(event, record, 'create', day, day)
}

function beginDrag(event, record, mode, start, end) {
  event.preventDefault()
  drag.value = {
    recordId: record.id,
    mode,
    start,
    end,
    originStart: start,
    originEnd: end,
    originX: event.clientX,
    moved: mode === 'create'
  }
  const onMove = (e) => {
    const delta = Math.round((e.clientX - drag.value.originX) / pxPerDay.value)
    const d = drag.value
    if (Math.abs(e.clientX - d.originX) > 3) {
      d.moved = true
    }
    if (d.mode === 'move') {
      d.start = d.originStart + delta
      d.end = d.originEnd + delta
    } else if (d.mode === 'start') {
      d.start = Math.min(d.originStart + delta, d.end)
    } else {
      d.end = Math.max(d.originEnd + delta, d.start)
    }
  }
  const onUp = () => {
    window.removeEventListener('pointermove', onMove)
    const d = drag.value
    drag.value = null
    if (!d) {
      return
    }
    if (!d.moved) {
      emit('openRecord', record.id)
      return
    }
    commitDrag(record, d)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp, { once: true })
}

function commitDrag(record, d) {
  const cells = {}
  const start = startField.value
  const end = endField.value
  if (d.start !== d.originStart || d.mode === 'create') {
    cells[start.id] = valueOfDay(start, d.start, record.cells[start.id])
  }
  if (end && !isComputedType(end.type) && (d.end !== d.originEnd || d.mode === 'create')) {
    cells[end.id] = valueOfDay(end, d.end, record.cells[end.id])
  }
  if (Object.keys(cells).length > 0) {
    source.commit([{ op: 'record.update', tableId: props.table.id, recordId: record.id, cells }])
  }
}

// ----------------------------------------
// Setting a timeline up
// ----------------------------------------

/** Start and End date fields, for a table that has none. */
function addDateFields() {
  const fields = props.table.fields
  const taken = new Set(fields.map((f) => f.name.toLowerCase()))
  const nameFor = (base) => {
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) {
      name = `${base} ${n}`
    }
    taken.add(name.toLowerCase())
    return name
  }
  const startId = newId()
  const endId = newId()
  const first = positionAt(fields, fields.length - 1)
  source.commit([
    {
      op: 'field.insert',
      tableId: props.table.id,
      position: first,
      field: { id: startId, name: nameFor(t('bases.gantt.start')), type: 'date', options: {} }
    },
    {
      op: 'field.insert',
      tableId: props.table.id,
      position: positionAt([...fields, { id: startId, position: first }], fields.length),
      field: { id: endId, name: nameFor(t('bases.gantt.end')), type: 'date', options: {} }
    }
  ])
  emit('updateConfig', {
    gantt: { ...props.config.gantt, startFieldId: startId, endFieldId: endId }
  })
}

onMounted(() => nextTick(() => scrollToDay(todayNumber.value)))

watch(startField, (field, previous) => {
  if (field && !previous) {
    nextTick(() => scrollToDay(todayNumber.value))
  }
})
</script>

<style lang="scss">
.record-gantt {
  display: flex;
  flex-direction: column;
  height: 100%;

  --gantt-line: rgba(0, 0, 0, 0.07);
  --gantt-bg: #fff;
  --gantt-header-bg: #f7f8fa;

  @at-root body.body--dark &, .w-dark-surface & {
    --gantt-line: rgba(255, 255, 255, 0.08);
    --gantt-bg: #{$dark-5};
    --gantt-header-bg: #{$dark-4};
  }

  &-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 32px;
    text-align: center;
  }

  &-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--gantt-line);
  }

  &-scroller {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    background-color: var(--gantt-bg);
  }
  &-inner {
    position: relative;
  }

  &-header {
    position: sticky;
    top: 0;
    z-index: 4;
    display: flex;
    height: 52px;
    border-bottom: 1px solid var(--gantt-line);
    background-color: var(--gantt-header-bg);
  }
  &-corner {
    position: sticky;
    left: 0;
    z-index: 2;
    display: flex;
    flex: none;
    align-items: flex-end;
    padding: 0 12px 8px;
    border-right: 1px solid var(--gantt-line);
    background-color: var(--gantt-header-bg);
    font-weight: 500;
    font-size: 0.8rem;
  }
  &-scale {
    position: relative;
    flex: none;
  }
  &-scale-row {
    position: relative;
    height: 26px;
  }
  &-tick {
    position: absolute;
    top: 0;
    height: 100%;
    padding: 5px 4px 0;
    border-left: 1px solid var(--gantt-line);
    font-size: 0.7rem;
    opacity: 0.75;
    overflow: hidden;
    white-space: nowrap;

    &.is-top {
      font-weight: 500;
      opacity: 0.9;
    }
    &.is-today {
      color: $primary;
      font-weight: 700;
      opacity: 1;
    }
  }

  /* -> Down to the last row and no further, where the list column beside it ends too */
  &-backdrop {
    position: absolute;
    top: 52px;
    pointer-events: none;
  }
  &-weekend {
    position: absolute;
    top: 0;
    bottom: 0;
    background-color: rgba(128, 128, 128, 0.06);
  }
  &-todayline {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background-color: $primary;
    opacity: 0.5;
  }

  &-row {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    width: 100%;
    border-bottom: 1px solid var(--gantt-line);

    &.is-group {
      background-color: var(--gantt-header-bg);
    }
  }
  &-label,
  &-group {
    position: sticky;
    left: 0;
    z-index: 2;
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    border-right: 1px solid var(--gantt-line);
    background-color: var(--gantt-bg);
    font-size: 0.85rem;
    text-align: left;
    overflow: hidden;
  }
  &-label {
    cursor: pointer;

    &:hover {
      color: $primary;
    }
  }
  &-group {
    background-color: var(--gantt-header-bg);
    font-weight: 500;
  }
  &-count {
    padding: 0 8px;
    border-radius: 10px;
    background-color: rgba(128, 128, 128, 0.15);
    font-size: 0.7rem;
  }

  &-track {
    position: relative;
    flex: none;
    cursor: crosshair;
  }

  &-bar {
    position: absolute;
    top: 7px;
    height: 22px;
    border-radius: 5px;
    background-color: var(--bar-color);
    color: #fff;
    cursor: grab;
    overflow: hidden;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);

    &.is-dragging {
      cursor: grabbing;
      opacity: 0.85;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
    }
    &.is-milestone {
      top: 10px;
      width: 16px;
      height: 16px;
      border-radius: 2px;
      transform: rotate(45deg);
    }
  }
  &-bar-label {
    display: block;
    padding: 0 8px;
    font-size: 0.75rem;
    line-height: 22px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    text-shadow: 0 1px 1px rgba(0, 0, 0, 0.25);
    pointer-events: none;
  }
  &-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 7px;
    cursor: ew-resize;

    &.is-start {
      left: 0;
    }
    &.is-end {
      right: 0;
    }
    &:hover {
      background-color: rgba(255, 255, 255, 0.35);
    }
  }
}
</style>
