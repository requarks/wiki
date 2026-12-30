<template>
  <w-page>
    <div class="flex flex-wrap items-center p-4">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-alert.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.alerts.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.alerts.subtitle') }}
        </div>
      </div>
      <div class="flex flex-none">
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/alerts`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="acrylic-btn"
          icon="la:redo-alt"
          flat
          color="secondary"
          :loading="state.loading > 0"
          :aria-label="t(`common.actions.refresh`)"
          @click="load">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
      </div>
    </div>
    <w-separator inset />
    <div class="flex flex-col gap-4 p-4">
      <w-banner
        v-if="adminStore.pendingAlerts.length < 1 && state.loading < 1"
        rounded
        :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
        <template #avatar>
          <w-icon name="la:check" color="positive" />
        </template>
        {{ t('admin.alerts.none') }}
      </w-banner>
      <admin-alert-banner
        v-for="alert of adminStore.pendingAlerts"
        :key="alert.key"
        :alert="alert" />
      <w-card v-if="adminStore.acknowledgedAlerts.length > 0">
        <w-card-header>
          {{ t('admin.alerts.acknowledged') }}
          <template #hint>{{ t('admin.alerts.acknowledgedHint') }}</template>
        </w-card-header>
        <w-list separator>
          <w-item v-for="alert of adminStore.acknowledgedAlerts" :key="alert.key">
            <w-item-section avatar>
              <w-icon
                name="la:exclamation-triangle"
                :color="alert.severity === `critical` ? `negative` : `warning`"
                size="md" />
            </w-item-section>
            <w-item-section>
              <w-item-label>
                <strong>{{ alertTitle(alert) }}</strong>
              </w-item-label>
              <w-item-label caption>{{ alertHint(alert) }}</w-item-label>
              <w-item-label caption>
                {{ raisedText(alert) }} · {{ acknowledgedText(alert) }}
              </w-item-label>
            </w-item-section>
            <w-item-section side style="flex-direction: row; align-items: center">
              <w-btn
                class="acrylic-btn mr-2"
                flat
                no-caps
                icon="la:undo"
                color="grey"
                :label="t(`admin.alerts.unacknowledge`)"
                @click="setAcknowledged(alert, false)" />
              <w-btn
                class="acrylic-btn"
                flat
                no-caps
                icon="la:wrench"
                :color="dark.isActive ? `indigo-4` : `indigo`"
                :label="t(`admin.alerts.fix`)"
                @click="fixAlert(alert)" />
            </w-item-section>
          </w-item>
        </w-list>
      </w-card>
      <w-card v-if="resolved.length > 0">
        <w-card-header>
          {{ t('admin.alerts.resolved') }}
          <template #hint>{{ t('admin.alerts.resolvedHint') }}</template>
        </w-card-header>
        <w-list separator>
          <w-item v-for="alert of resolved" :key="alert.key">
            <w-item-section avatar>
              <w-icon name="la:check" color="positive" size="md" />
            </w-item-section>
            <w-item-section>
              <w-item-label>{{ alertTitle(alert) }}</w-item-label>
              <w-item-label caption
                >{{ raisedText(alert) }} · {{ resolvedText(alert) }}</w-item-label
              >
            </w-item-section>
          </w-item>
        </w-list>
      </w-card>
    </div>
  </w-page>
</template>

<script setup>
import { computed, onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAdminAlerts } from '@/composables/adminAlerts'
import { useDark } from '@/composables/dark'
import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import AdminAlertBanner from '@/components/AdminAlertBanner.vue'
import { apiErrorMessage } from '@/helpers/apiError'

// COMPOSABLES

const dark = useDark()
const { alertTitle, alertHint, fixAlert, setAcknowledged } = useAdminAlerts()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('admin.alerts.title')
}))

// DATA

const state = reactive({
  loading: 0
})

// COMPUTED

const resolved = computed(() => adminStore.alerts.filter((alert) => alert.resolvedAt))

// METHODS

function raisedText(alert) {
  return t('admin.alerts.raisedOn', { date: userStore.formatDateTime(t, alert.raisedAt) })
}

function acknowledgedText(alert) {
  const date = userStore.formatDateTime(t, alert.acknowledgedAt)
  return alert.acknowledgedByName
    ? t('admin.alerts.acknowledgedBy', { date, name: alert.acknowledgedByName })
    : t('admin.alerts.acknowledgedOn', { date })
}

function resolvedText(alert) {
  return t('admin.alerts.resolvedOn', { date: userStore.formatDateTime(t, alert.resolvedAt) })
}

async function load() {
  state.loading++
  try {
    await adminStore.fetchAlerts()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.alerts.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading--
}

// MOUNTED

onMounted(load)
</script>
