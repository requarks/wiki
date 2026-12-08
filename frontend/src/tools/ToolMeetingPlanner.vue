<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-grid">
        <w-input
          v-model="state.when"
          type="datetime-local"
          :label="t(`tools.meetingPlanner.when`)" />
        <!-- -> Chips even for one value, as `ToolDatetime.vue` explains for its own zone field -->
        <w-select
          :model-value="state.baseZone"
          use-input
          use-chips
          :options="ZONES"
          :label="t(`tools.meetingPlanner.baseZone`)"
          @update:model-value="setBaseZone" />
      </div>
      <w-select
        class="mt-4"
        :model-value="state.zones"
        multiple
        use-input
        use-chips
        :options="ZONES"
        :label="t(`tools.meetingPlanner.zones`)"
        :hint="t(`tools.meetingPlanner.zonesHint`)"
        @update:model-value="setZones" />
      <div v-if="state.when && !wall" class="tool-error mt-3">
        {{ t('tools.meetingPlanner.invalid') }}
      </div>
    </div>

    <div v-if="wall" class="tool-card">
      <div class="tool-meet-legend">
        <span><i class="tool-meet-swatch is-work" />{{ t('tools.meetingPlanner.work') }}</span>
        <span><i class="tool-meet-swatch is-edge" />{{ t('tools.meetingPlanner.edge') }}</span>
        <span><i class="tool-meet-swatch is-night" />{{ t('tools.meetingPlanner.night') }}</span>
        <span class="opacity-70">{{ t('tools.meetingPlanner.pickHint') }}</span>
      </div>
      <div class="tool-meet-rows">
        <div
          v-for="row of rows"
          :key="row.zone"
          class="tool-meet-row"
          :class="{ 'is-base': row.zone === state.baseZone }">
          <div class="tool-meet-zone">
            <div class="tool-meet-time">
              {{ row.time }}
              <span v-if="row.dayOffset !== 0" class="tool-meet-day">
                {{ dayLabel(row.dayOffset) }}
              </span>
            </div>
            <div class="tool-meet-name">{{ row.zone }}</div>
            <div class="tool-meet-offset">{{ row.offset }} · {{ row.date }}</div>
          </div>
          <div class="tool-meet-strip">
            <button
              v-for="cell of row.strip"
              :key="cell.index"
              type="button"
              class="tool-meet-cell"
              :class="[`is-${cell.kind}`, { 'is-selected': cell.index === selectedIndex }]"
              :aria-label="cellLabel(row, cell)"
              :title="cellLabel(row, cell)"
              @click="pickCell(cell)">
              {{ cell.hour }}<sup v-if="cell.minute">{{ cell.minute }}</sup>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <tool-output
        :label="t(`tools.meetingPlanner.summary`)"
        :value="summary"
        :mono="false"
        multiline />
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useUserStore } from '@/stores/user'

import { dayStrip, meetingIn, summaryLine } from './meeting'

import ToolOutput from './ToolOutput.vue'

/**
 * Meeting time planner: a date and time in one zone, seen in every other zone on the list -- the
 * local time and date, the offset in force, and the base zone's day hour by hour with each zone's
 * working hours and night shaded, so that a slot nobody has to get up at 4 a.m. for stands out.
 * Clicking an hour moves the meeting there. The summary is a line to paste into an invitation.
 *
 * The zone list is kept per browser, since whoever plans meetings tends to plan them for the same
 * people.
 */

/** Where the zone list is remembered. */
const ZONES_STORAGE_KEY = 'tools.meetingPlanner.zones'

const DEFAULT_ZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/Berlin',
  'Asia/Tokyo'
]

/** Every zone the browser knows, with UTC, which some leave out of the list. */
const ZONES = (() => {
  const list = Intl.supportedValuesOf('timeZone')
  return list.includes('UTC') ? list : ['UTC', ...list]
})()

const { t } = useI18n()

const userStore = useUserStore()

function storedZones() {
  try {
    const stored = JSON.parse(localStorage.getItem(ZONES_STORAGE_KEY))
    return Array.isArray(stored) ? stored.filter((zone) => ZONES.includes(zone)) : DEFAULT_ZONES
  } catch {
    return DEFAULT_ZONES
  }
}

/** The next whole hour in `zone`, as the field writes it. */
function nextHour(zone) {
  const now = Temporal.Now.zonedDateTimeISO(zone)
  return now
    .round({ smallestUnit: 'hour', roundingMode: 'ceil' })
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' })
}

const state = reactive({
  baseZone: userStore.timezoneId(),
  zones: storedZones(),
  /** As the datetime-local field gives it: `YYYY-MM-DDTHH:MM`. */
  when: ''
})
state.when = nextHour(state.baseZone)

const wall = computed(() => {
  try {
    return Temporal.PlainDateTime.from(state.when)
  } catch {
    return null
  }
})

/** The base zone first, then the others, each once. */
const allZones = computed(() => [
  state.baseZone,
  ...state.zones.filter((zone) => zone !== state.baseZone)
])

/** The meeting seen from each zone, the base zone first. */
const meeting = computed(() =>
  wall.value ? meetingIn(state.baseZone, wall.value, allZones.value) : []
)

/**
 * The rows as drawn: west to east by the offset in force at the meeting, so the strips step along
 * in order, and by name where two zones share an offset.
 */
const rows = computed(() => {
  if (!wall.value) {
    return []
  }
  const date = wall.value.toPlainDate()
  return meeting.value
    .map((row) => ({ ...row, strip: dayStrip(state.baseZone, date, row.zone) }))
    .sort(
      (a, b) =>
        a.local.offsetNanoseconds - b.local.offsetNanoseconds || a.zone.localeCompare(b.zone)
    )
})

/** The hour of the base zone's day the meeting starts in. */
const selectedIndex = computed(() => {
  const base = rows.value.find((row) => row.zone === state.baseZone)
  if (!base) {
    return -1
  }
  const start = base.strip[0].instant
  return Math.floor(base.local.since(start, { largestUnit: 'hour' }).total('hour'))
})

/** Base zone first, as an invitation reads, regardless of how the rows are ordered. */
const summary = computed(() => (meeting.value.length > 0 ? summaryLine(meeting.value) : ''))

function dayLabel(offset) {
  return t(
    'tools.meetingPlanner.days',
    {
      n: offset > 0 ? `+${offset}` : `−${Math.abs(offset)}`
    },
    Math.abs(offset)
  )
}

function cellLabel(row, cell) {
  const time = `${String(cell.hour).padStart(2, '0')}:${String(cell.minute).padStart(2, '0')}`
  return `${time} ${row.zone} — ${t(`tools.meetingPlanner.${cell.kind}`)}`
}

function pickCell(cell) {
  state.when = cell.instant.toPlainDateTime().toString({ smallestUnit: 'minute' })
}

/** Clearing the chip goes back to the reader's own zone rather than leaving none to plan in. */
function setBaseZone(zone) {
  state.baseZone = zone || userStore.timezoneId()
}

function setZones(zones) {
  state.zones = zones ?? []
}

watch(
  () => state.zones,
  (zones) => {
    try {
      localStorage.setItem(ZONES_STORAGE_KEY, JSON.stringify(zones))
    } catch {
      // -> Private browsing, or storage refused: the list is simply not remembered
    }
  }
)
</script>

<style lang="scss" scoped>
.tool-meet-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1.25rem;
  margin-bottom: 1rem;
  font-size: 0.8rem;

  span {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
}

.tool-meet-swatch {
  display: inline-block;
  width: 0.9rem;
  height: 0.9rem;
  border-radius: 3px;
}

/* -> Rows padded and pulled back out by the same, so the base row's tint has room without moving it */
.tool-meet-rows {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  margin: 0 -0.5rem;
}

/* -> Zone beside its strip where the panel is wide enough, above it where it is not */
.tool-meet-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.4rem 1rem;
  align-items: center;
  padding: 0.4rem 0.5rem;
  border-radius: 6px;

  /* -> The runtime theme colour, not `$primary`, so a re-themed site tints in its own hue */
  &.is-base {
    background-color: color-mix(in srgb, var(--color-primary) 7%, transparent);

    .body--dark & {
      background-color: color-mix(in srgb, var(--color-primary) 16%, transparent);
    }
  }

  @container (min-width: 640px) {
    grid-template-columns: 13rem minmax(0, 1fr);
  }
}

.tool-meet-zone {
  min-width: 0;
}

.tool-meet-time {
  font-size: 1.25rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.tool-meet-day {
  margin-left: 0.25rem;
  font-size: 0.75rem;
  font-weight: 500;
  color: $primary;

  .body--dark & {
    color: var(--color-primary-light);
  }
}

.tool-meet-name {
  font-size: 0.85rem;
  word-break: break-word;
}

.tool-meet-offset {
  font-size: 0.75rem;
  opacity: 0.6;
}

.tool-meet-strip {
  display: flex;
  gap: 2px;
  min-width: 0;
}

.tool-meet-cell {
  flex: 1 1 0;
  min-width: 0;
  height: 2rem;
  padding: 0;
  border: 0;
  border-radius: 3px;
  font-size: 0.65rem;
  font-variant-numeric: tabular-nums;
  line-height: 2rem;
  text-align: center;
  cursor: pointer;
  color: inherit;

  sup {
    font-size: 0.5rem;
  }

  &.is-selected {
    outline: 2px solid $primary;
    outline-offset: 1px;
    position: relative;
    z-index: 1;
  }
}

/* -> One palette for the swatches and the cells, so the legend is the strip's own colours */
.is-work {
  background-color: rgba(2, 195, 154, 0.35);
}

.is-edge {
  background-color: rgba(249, 157, 77, 0.3);
}

.is-night {
  background-color: rgba(38, 50, 56, 0.25);

  .body--dark & {
    background-color: rgba(0, 0, 0, 0.45);
  }
}
</style>
