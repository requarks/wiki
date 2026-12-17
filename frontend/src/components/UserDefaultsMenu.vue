<template>
  <w-menu
    class="translucent-menu"
    anchor="bottom right"
    self="top right"
    :offset="[0, 10]"
    ref="menuRef">
    <w-card style="width: 850px;">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-choose.svg" left size="sm" />
        <span>{{t(`admin.users.defaults`)}}</span>
      </w-card-section>
      <w-list padding>
        <w-item>
          <blueprint-icon icon="timezone" />
          <w-item-section>
            <w-item-label>{{t(`admin.general.defaultTimezone`)}}</w-item-label>
            <w-item-label caption>{{t(`admin.general.defaultTimezoneHint`)}}</w-item-label>
          </w-item-section>
          <w-item-section>
            <w-select
              v-model="state.timezone"
              :options="timezones"
              :no-options-label="t(`profile.timezoneNoResults`)"
              use-input
              emit-value
              map-options
              dense
              options-dense
              :aria-label="t(`admin.general.defaultTimezone`)" />
          </w-item-section>
        </w-item>
        <w-separator class="my-2" inset />
        <w-item>
          <blueprint-icon icon="calendar" />
          <w-item-section>
            <w-item-label>{{t(`admin.general.defaultDateFormat`)}}</w-item-label>
            <w-item-label caption>{{t(`admin.general.defaultDateFormatHint`)}}</w-item-label>
          </w-item-section>
          <w-item-section>
            <w-select
              v-model="state.dateFormat"
              emit-value
              map-options
              dense
              :aria-label="t(`admin.general.defaultDateFormat`)"
              :options="dateFormats" />
          </w-item-section>
        </w-item>
        <w-separator class="my-2" inset />
        <w-item>
          <blueprint-icon icon="clock" />
          <w-item-section>
            <w-item-label>{{t(`admin.general.defaultTimeFormat`)}}</w-item-label>
            <w-item-label caption>{{t(`admin.general.defaultTimeFormatHint`)}}</w-item-label>
          </w-item-section>
          <w-item-section class="flex-none">
            <w-btn-toggle
              v-model="state.timeFormat"
              depth
              no-caps
              toggle-color="primary"
              :options="timeFormats" />
          </w-item-section>
        </w-item>
      </w-list>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t(`common.actions.cancel`)"
          color="cancel"
          padding="xs md"
          @click="menuRef.hide()" />
        <w-btn
          unelevated
          :label="t(`common.actions.save`)"
          color="primary"
          padding="xs md"
          @click="save" />
      </w-card-actions>
      <w-inner-loading :showing="state.loading > 0" />
    </w-card>
  </w-menu>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { apiFailureMessage } from '@/helpers/apiError'
import { timezoneOptions } from '@/helpers/timezones'
import { computed, onMounted, reactive, ref } from 'vue'

import { notify } from '@/composables/notify'

// I18N

const { t, te } = useI18n()

// DATA

const state = reactive({
  loading: 0,
  timezone: '',
  dateFormat: '',
  timeFormat: ''
})

const menuRef = ref(null)

/*
  Computed, not plain arrays: the locale strings are fetched after the app mounts
  (`App.vue` -> `applyLocale`), so a `t()` called once during `setup()` can resolve before they
  land and leave every select showing raw keys for the life of the page — which is what a
  direct load of this screen does, as opposed to a navigation to it. Inside a computed
  they re-evaluate when `setLocaleMessage` fills the strings in.
*/
const dateFormats = computed(() => [
  { value: '', label: t('profile.localeDefault') },
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
  { value: 'DD.MM.YYYY', label: 'DD.MM.YYYY' },
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
  { value: 'YYYY/MM/DD', label: 'YYYY/MM/DD' }
])
const timeFormats = computed(() => [
  { value: '', label: t('profile.localeDefault') },
  { value: '12h', label: t('admin.general.defaultTimeFormat12h') },
  { value: '24h', label: t('admin.general.defaultTimeFormat24h') }
])
// -> Empty first: a new account follows the browser it is read in until its holder picks a zone
const timezones = computed(() => timezoneOptions(t))

// METHODS

async function save() {
  state.loading++
  try {
    const resp = await API_CLIENT.put('users/defaults', {
      json: {
        timezone: state.timezone,
        dateFormat: state.dateFormat,
        timeFormat: state.timeFormat
      }
    }).json()
    if (!resp?.ok) {
      throw new Error(
        apiFailureMessage(resp, {
          t,
          te,
          prefix: 'admin.users',
          fallback: 'An unexpected error occured.'
        })
      )
    }
    notify({
      type: 'positive',
      message: t('admin.users.defaultsSaveSuccess')
    })
    menuRef.value.hide()
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to save user defaults.',
      caption: err.message
    })
  }
  state.loading--
}

// MOUNTED

onMounted(async () => {
  state.loading++
  try {
    const resp = await API_CLIENT.get('users/defaults').json()
    state.timezone = resp?.timezone ?? ''
    state.dateFormat = resp?.dateFormat ?? ''
    state.timeFormat = resp?.timeFormat ?? ''
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to load user defaults',
      caption: err.message
    })
  }
  state.loading--
})
</script>
