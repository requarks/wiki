<template>
  <!--
    Red is dark in both themes: `red-10` is the palette's deepest, standing in on the light page for
    what `red-9/30` comes out as over the dark admin background. The icon is `red-2` there, since
    `negative` all but disappears against it.
  -->
  <w-banner
    :class="
      isCritical
        ? `bg-red-10 text-white dark:bg-red-9/30 dark:text-red-2`
        : `bg-orange-1 text-deep-orange-10 dark:bg-orange-6/10 dark:text-orange-4`
    ">
    <template #avatar>
      <w-icon
        name="la:exclamation-triangle"
        :class="isCritical ? `text-red-2 dark:text-negative` : ``"
        size="lg" />
    </template>
    <div class="font-semibold">{{ alertTitle(alert) }}</div>
    <div class="mt-1 text-xs opacity-90">{{ alertHint(alert) }}</div>
    <template #action>
      <w-btn
        class="acrylic-btn"
        flat
        :color="isCritical && !dark.isActive ? `white` : undefined"
        icon="la:check"
        :label="t(`admin.alerts.acknowledge`)"
        @click="setAcknowledged(alert, true)" />
      <w-btn
        unelevated
        :color="fixColor"
        :text-color="isCritical && !dark.isActive ? `red-10` : undefined"
        icon="la:wrench"
        :label="t(`admin.alerts.fix`)"
        @click="fixAlert(alert)" />
    </template>
  </w-banner>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAdminAlerts } from '@/composables/adminAlerts'
import { useDark } from '@/composables/dark'

/**
 * An admin alert waiting for somebody, with what can be done about it: on the dashboard, and at the
 * top of the Alerts screen.
 */
const props = defineProps({
  /** As `GET /system/alerts` lists it. */
  alert: {
    type: Object,
    required: true
  }
})

const dark = useDark()
const { t } = useI18n()
const { alertTitle, alertHint, fixAlert, setAcknowledged } = useAdminAlerts()

const isCritical = computed(() => props.alert.severity === 'critical')
const fixColor = computed(() => {
  if (!isCritical.value) {
    return 'deep-orange-10'
  }
  return dark.isActive ? 'negative' : 'white'
})
</script>
