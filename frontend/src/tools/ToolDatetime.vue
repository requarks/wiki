<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-grid">
        <div>
          <w-input
            v-model="state.input"
            :label="t(`tools.datetime.input`)"
            :hint="t(`tools.datetime.inputHint`)"
            autocomplete="off">
            <template #append>
              <w-btn
                flat
                dense
                no-caps
                color="primary"
                icon="la:clock"
                :label="t(`tools.datetime.now`)"
                @click="setNow" />
            </template>
          </w-input>
        </div>
        <!--
          -> Chips even for one value: with `use-input` the field is the filter box, and a single
             selection shows nowhere else (as the glossary's category field does)
        -->
        <w-select
          :model-value="state.zone"
          use-input
          use-chips
          :options="zones"
          :label="t(`tools.datetime.zone`)"
          :hint="t(`tools.datetime.zoneHint`)"
          @update:model-value="setZone" />
      </div>
      <div v-if="state.input.trim() && !moment" class="tool-error mt-2">
        {{ t('tools.datetime.invalid') }}
      </div>
      <div v-else-if="moment" class="tool-datetime-detected mt-2">
        <w-icon name="la:check-circle" size="xs" class="mr-1" />
        {{ t('tools.datetime.detected', { format: t(`tools.datetime.formats.${moment.format}`) }) }}
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output :label="t(`tools.datetime.isoUtc`)" :value="out.isoUtc" />
        <tool-output :label="t(`tools.datetime.isoOffset`)" :value="out.isoOffset" />
        <tool-output :label="t(`tools.datetime.isoZoned`)" :value="out.isoZoned" />
        <tool-output :label="t(`tools.datetime.rfc2822`)" :value="out.rfc2822" />
        <tool-output :label="t(`tools.datetime.unixSeconds`)" :value="out.unixSeconds" />
        <tool-output :label="t(`tools.datetime.unixMilliseconds`)" :value="out.unixMilliseconds" />
        <tool-output :label="t(`tools.datetime.localized`)" :value="out.localized" :mono="false" />
        <tool-output :label="t(`tools.datetime.relative`)" :value="out.relative" :mono="false" />
        <tool-output :label="t(`tools.datetime.dayOfYear`)" :value="out.dayOfYear" />
        <tool-output :label="t(`tools.datetime.isoWeek`)" :value="out.isoWeek" />
        <tool-output :label="t(`tools.datetime.leapYear`)" :value="out.leapYear" :mono="false" />
      </div>
    </div>
  </div>
</template>

<script setup>
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  reactive,
  ref
} from 'vue'
import { useI18n } from 'vue-i18n'

import { useUserStore } from '@/stores/user'

import { parseMoment, relativeTime } from './datetime'

import ToolOutput from './ToolOutput.vue'

/**
 * Datetime converter: one moment, typed as a timestamp, an ISO 8601 string or a mail-header date,
 * written out in every common form and in a time zone of the reader's choosing.
 *
 * A wall-clock reading with no offset is read in the chosen zone, which is why changing the zone
 * moves the moment for such input and only re-expresses it for the rest.
 */

const userStore = useUserStore()

const { t, locale } = useI18n()

const state = reactive({
  input: Temporal.Now.instant().toString({ smallestUnit: 'second' }),
  zone: userStore.timezoneId()
})

/** The clock "relative" is measured against, ticking while the tool is on screen. */
const now = ref(Temporal.Now.instant())
let ticker = null

/** Every zone the browser knows, with UTC, which some leave out of the list. */
const zones = (() => {
  const list = Intl.supportedValuesOf('timeZone')
  return list.includes('UTC') ? list : ['UTC', ...list]
})()

const moment = computed(() => parseMoment(state.input, state.zone))

const empty = {
  isoUtc: '',
  isoOffset: '',
  isoZoned: '',
  rfc2822: '',
  unixSeconds: '',
  unixMilliseconds: '',
  localized: '',
  relative: '',
  dayOfYear: '',
  isoWeek: '',
  leapYear: ''
}

const out = computed(() => {
  if (!moment.value) {
    return empty
  }
  const instant = moment.value.instant
  const zoned = instant.toZonedDateTimeISO(state.zone)
  const ms = instant.epochMilliseconds
  return {
    isoUtc: instant.toString({ smallestUnit: 'millisecond' }),
    isoOffset: zoned.toString({ smallestUnit: 'millisecond', timeZoneName: 'never' }),
    isoZoned: zoned.toString({ smallestUnit: 'millisecond' }),
    rfc2822: new Date(ms).toUTCString(),
    unixSeconds: String(Math.floor(ms / 1000)),
    unixMilliseconds: String(ms),
    localized: formatLocalized(ms),
    relative: relativeTime(instant, now.value, locale.value),
    dayOfYear: String(zoned.dayOfYear),
    isoWeek: `${zoned.yearOfWeek}-W${String(zoned.weekOfYear).padStart(2, '0')}-${zoned.dayOfWeek}`,
    leapYear: zoned.inLeapYear
      ? t('tools.datetime.leapYes', { year: zoned.year })
      : t('tools.datetime.leapNo', { year: zoned.year })
  }
})

/** The long form a reader in the interface's language would write, in the chosen zone. */
function formatLocalized(ms) {
  const options = { dateStyle: 'full', timeStyle: 'long', timeZone: state.zone }
  try {
    return new Intl.DateTimeFormat(locale.value, options).format(ms)
  } catch {
    // -> A locale code the browser does not know falls back to its own, rather than to nothing
    return new Intl.DateTimeFormat(undefined, options).format(ms)
  }
}

/** Clearing the chip goes back to the reader's own zone rather than leaving none to convert in. */
function setZone(zone) {
  state.zone = zone || userStore.timezoneId()
}

function setNow() {
  state.input = Temporal.Now.instant().toString({ smallestUnit: 'millisecond' })
}

function startTicking() {
  stopTicking()
  now.value = Temporal.Now.instant()
  ticker = setInterval(() => {
    now.value = Temporal.Now.instant()
  }, 1000)
}

function stopTicking() {
  if (ticker) {
    clearInterval(ticker)
    ticker = null
  }
}

// -> The overlay keeps tools alive between visits, and a hidden one has no reason to tick. Started on
//    mount too, for the tool shown outside a KeepAlive; starting twice only restarts the interval.
onMounted(startTicking)
onActivated(startTicking)
onDeactivated(stopTicking)
onBeforeUnmount(stopTicking)
</script>

<style lang="scss" scoped>
.tool-datetime-detected {
  display: flex;
  align-items: center;
  font-size: 0.85rem;
  color: $green-9;

  @at-root .body--dark & {
    color: $green-3;
  }
}
</style>
