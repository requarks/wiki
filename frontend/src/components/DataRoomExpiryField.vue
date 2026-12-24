<template>
  <div>
    <w-select
      v-model="state.choice"
      :options="choices"
      option-value="value"
      option-label="text"
      emit-value
      map-options
      options-dense
      dense
      hide-bottom-space
      :label="t(`dataRoom.expiry.label`)" />
    <w-date
      v-if="state.choice === `date`"
      v-model="state.date"
      class="mt-3"
      bordered
      :aria-label="t(`dataRoom.expiry.label`)" />
    <!-- -> Said for the date as well, whose picker offers every day there is -->
    <div class="text-caption mt-1" :class="isValid ? `opacity-60` : `text-negative`">
      {{ hint }}
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useUserStore } from '@/stores/user'

/**
 * When a data room is to be deleted: some days from now, a date, or never where the site allows it. No
 * later than the site's own maximum.
 *
 * The model is an ISO instant, null for never, or undefined while what is chosen is not a date a room
 * may have -- which is what a form is to hold its button on.
 */

defineProps({
  modelValue: {
    type: null,
    default: undefined
  }
})

const emit = defineEmits(['update:modelValue'])

const accessStore = useDataRoomAccessStore()
const userStore = useUserStore()

const { t } = useI18n()

const LIFETIMES = [7, 30, 90]

const today = Temporal.Now.plainDateISO()

const state = reactive({
  choice: accessStore.defaultLifetimeDays,
  /** In the shape `WDate` binds. */
  date: today.add({ days: accessStore.defaultLifetimeDays }).toString()
})

const lifetimes = computed(() =>
  [...new Set([...LIFETIMES, accessStore.defaultLifetimeDays])]
    .filter((days) => days <= accessStore.maxLifetimeDays)
    .toSorted((a, b) => a - b)
)

const choices = computed(() => [
  ...lifetimes.value.map((days) => ({ value: days, text: t('dataRoom.expiry.days', days) })),
  { value: 'date', text: t('dataRoom.expiry.date') },
  ...(accessStore.allowNeverExpire
    ? [{ value: 'never', text: t('dataRoom.expiry.neverOption') }]
    : [])
])

const latest = computed(() => today.add({ days: accessStore.maxLifetimeDays }))

const chosenDate = computed(() => {
  if (typeof state.choice === 'number') {
    return today.add({ days: state.choice })
  }
  return state.choice === 'date' && state.date ? Temporal.PlainDate.from(state.date) : null
})

const isValid = computed(() => {
  if (state.choice === 'never') {
    return true
  }
  return (
    chosenDate.value !== null &&
    Temporal.PlainDate.compare(chosenDate.value, today) > 0 &&
    Temporal.PlainDate.compare(chosenDate.value, latest.value) <= 0
  )
})

const hint = computed(() => {
  if (state.choice === 'never') {
    return t('dataRoom.expiry.neverHint')
  }
  return isValid.value
    ? t('dataRoom.expiry.hint', { date: userStore.formatDate(endOf(chosenDate.value)) })
    : t('dataRoom.expiry.outOfRange', accessStore.maxLifetimeDays)
})

watch(
  [() => state.choice, () => state.date],
  () => {
    let expiresAt
    if (isValid.value) {
      expiresAt = state.choice === 'never' ? null : endOf(chosenDate.value)
    }
    emit('update:modelValue', expiresAt)
  },
  { immediate: true }
)

/** The last moment of a day where the person choosing it is: a room is there for all of its last day. */
function endOf(date) {
  return date
    .toZonedDateTime({ timeZone: Temporal.Now.timeZoneId(), plainTime: '23:59:59' })
    .toInstant()
    .toString()
}
</script>
