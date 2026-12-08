<template>
  <w-page class="py-4">
    <div class="w-section-header">{{ t('profile.myInfo') }}</div>
    <w-item v-if="!canEdit">
      <w-item-section>
        <w-card class="bg-negative rounded text-white" flat>
          <w-card-section class="items-center" horizontal>
            <w-card-section class="shrink-0 pr-0">
              <w-icon name="la:ban" size="lg" />
            </w-card-section>
            <w-card-section>
              <span>{{ t('profile.editDisabledTitle') }}</span>
              <div class="text-caption text-red-1">{{ t('profile.editDisabledDescription') }}</div>
            </w-card-section>
          </w-card-section>
        </w-card>
      </w-item-section>
    </w-item>
    <w-item>
      <blueprint-icon icon="contact" />
      <w-item-section>
        <w-item-label>{{ t(`profile.displayName`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.displayNameHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.name"
          dense
          hide-bottom-space
          :aria-label="t(`profile.displayName`)"
          :readonly="!canEdit" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="envelope" />
      <w-item-section>
        <w-item-label>{{ t(`profile.email`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.emailHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.email"
          dense
          :aria-label="t(`profile.email`)"
          readonly />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="rename" />
      <w-item-section>
        <w-item-label>{{ t(`profile.handle`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.handleHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.handle"
          dense
          hide-bottom-space
          prefix="@"
          maxlength="32"
          :rules="[(val) => isValidHandle(val) || t('profile.handleInvalid')]"
          :aria-label="t(`profile.handle`)"
          :readonly="!canEdit" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="address" />
      <w-item-section>
        <w-item-label>{{ t(`profile.location`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.locationHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.location"
          dense
          hide-bottom-space
          :aria-label="t(`profile.location`)"
          :readonly="!canEdit" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="new-job" />
      <w-item-section>
        <w-item-label>{{ t(`profile.jobTitle`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.jobTitleHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.jobTitle"
          dense
          hide-bottom-space
          :aria-label="t(`profile.jobTitle`)"
          :readonly="!canEdit" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="gender" />
      <w-item-section>
        <w-item-label>{{ t(`profile.pronouns`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.pronounsHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-input
          v-model="state.config.pronouns"
          dense
          hide-bottom-space
          :aria-label="t(`profile.pronouns`)"
          :readonly="!canEdit" />
      </w-item-section>
    </w-item>
    <div class="w-section-header mt-6">{{ t('profile.preferences') }}</div>
    <w-item>
      <blueprint-icon icon="timezone" />
      <w-item-section>
        <w-item-label>{{ t(`profile.timezone`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.timezoneHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <!--
          The virtual-scroll props the previous control took are gone: WSelect renders its options
          directly. The timezone list is the longest in the app and the dropdown scrolls internally,
          so this trades a few hundred DOM nodes for a much simpler component.
        -->
        <w-select
          v-model="state.config.timezone"
          :options="timezones"
          dense
          options-dense
          hide-bottom-space
          :aria-label="t(`admin.general.defaultTimezone`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="calendar" />
      <w-item-section>
        <w-item-label>{{ t(`profile.dateFormat`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.dateFormatHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-select
          v-model="state.config.dateFormat"
          emit-value
          map-options
          dense
          hide-bottom-space
          :aria-label="t(`admin.general.defaultDateFormat`)"
          :options="dateFormats" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="clock" />
      <w-item-section>
        <w-item-label>{{ t(`profile.timeFormat`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.timeFormatHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section side>
        <w-btn-toggle
          v-model="state.config.timeFormat"
          depth
          no-caps
          toggle-color="primary"
          :options="timeFormats"
          :aria-label="t(`profile.timeFormat`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="light-on" />
      <w-item-section>
        <w-item-label>{{ t(`profile.appearance`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.appearanceHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section side>
        <w-btn-toggle
          v-model="state.config.appearance"
          depth
          no-caps
          toggle-color="primary"
          :options="appearances"
          :aria-label="t(`profile.appearance`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="translation" />
      <w-item-section>
        <w-item-label>{{ t(`profile.language`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.languageHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section>
        <w-select
          v-model="state.config.locale"
          emit-value
          map-options
          dense
          options-dense
          hide-bottom-space
          :aria-label="t(`profile.language`)"
          :options="languages" />
      </w-item-section>
    </w-item>
    <div class="w-section-header mt-6">{{ t('profile.accessibility') }}</div>
    <!-- -> A desktop's choice only: on a phone or a tablet the chrome always gives way, since there it is
            a third of the screen -- see `composables/collapsingChrome.js`. Shown on and locked while
            the site's theme collapses it for every reader: the stored preference is left as it is, and
            is what applies again once the site turns it off -->
    <w-item tag="label">
      <blueprint-icon icon="navigation-toolbar-top" />
      <w-item-section>
        <w-item-label>{{ t(`profile.collapseHeaderOnScroll`) }}</w-item-label>
        <w-item-label caption>{{
          t(
            siteStore.theme.collapseHeaderOnScroll
              ? `profile.collapseHeaderOnScrollSiteHint`
              : `profile.collapseHeaderOnScrollHint`
          )
        }}</w-item-label>
      </w-item-section>
      <w-item-section avatar>
        <w-toggle
          v-if="siteStore.theme.collapseHeaderOnScroll"
          :model-value="true"
          disable
          :aria-label="t(`profile.collapseHeaderOnScroll`)" />
        <w-toggle
          v-else
          v-model="state.config.collapseHeaderOnScroll"
          :aria-label="t(`profile.collapseHeaderOnScroll`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="visualy-impaired" />
      <w-item-section>
        <w-item-label>{{ t(`profile.cvd`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.cvdHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section side>
        <w-btn-toggle
          v-model="state.config.cvd"
          depth
          no-caps
          toggle-color="primary"
          :options="cvdChoices"
          :aria-label="t(`profile.cvd`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item>
      <blueprint-icon icon="typography" />
      <w-item-section>
        <w-item-label>{{ t(`profile.contentTextSize`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.contentTextSizeHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section side>
        <w-btn-toggle
          v-model="state.config.contentTextSize"
          depth
          no-caps
          toggle-color="primary"
          :options="contentTextSizes"
          :aria-label="t(`profile.contentTextSize`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <w-item tag="label">
      <blueprint-icon icon="swipe-right" />
      <w-item-section>
        <w-item-label>{{ t(`profile.reduceMotion`) }}</w-item-label>
        <w-item-label caption>{{ t(`profile.reduceMotionHint`) }}</w-item-label>
      </w-item-section>
      <w-item-section avatar>
        <w-toggle v-model="state.config.reduceMotion" :aria-label="t(`profile.reduceMotion`)" />
      </w-item-section>
    </w-item>
    <w-separator inset spaced="sm" />
    <!-- -> Shown on and locked while the site's theme underlines links for every reader: the stored
         preference is left as it is, and is what applies again once the site turns it off -->
    <w-item tag="label">
      <blueprint-icon icon="underline" />
      <w-item-section>
        <w-item-label>{{ t(`profile.underlineLinks`) }}</w-item-label>
        <w-item-label caption>{{
          t(
            siteStore.theme.underlineLinks
              ? `profile.underlineLinksSiteHint`
              : `profile.underlineLinksHint`
          )
        }}</w-item-label>
      </w-item-section>
      <w-item-section avatar>
        <w-toggle
          v-if="siteStore.theme.underlineLinks"
          :model-value="true"
          disable
          :aria-label="t(`profile.underlineLinks`)" />
        <w-toggle
          v-else
          v-model="state.config.underlineLinks"
          :aria-label="t(`profile.underlineLinks`)" />
      </w-item-section>
    </w-item>
    <!-- -> Always: the preferences and accessibility settings below are savable whether or not the
         information above is editable -->
    <div class="actions-bar mt-6">
      <w-btn
        icon="la:check"
        unelevated
        :label="t(`common.actions.saveChanges`)"
        color="secondary"
        :disable="state.loading > 0"
        @click="save" />
    </div>
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'

import { apiErrorMessage } from '@/helpers/apiError'
import { isValidHandle } from '@/helpers/handles'
import { loading } from '@/composables/loading'
import { computed, onMounted, reactive } from 'vue'

import { useAuthConfigStore } from '@/stores/authConfig'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

// STORES

const authConfigStore = useAuthConfigStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('profile.myInfo')
}))

// DATA

const state = reactive({
  config: {
    name: '',
    email: '',
    handle: '',
    location: '',
    jobTitle: '',
    pronouns: '',
    locale: '',
    timezone: '',
    dateFormat: '',
    timeFormat: '12h',
    appearance: 'site',
    cvd: 'none',
    reduceMotion: false,
    underlineLinks: false,
    collapseHeaderOnScroll: false,
    contentTextSize: 'default'
  },
  loading: 0
})

/*
  Computed, not plain arrays: the locale strings are fetched after the app mounts (`App.vue` ->
  `applyLocale`), so a `t()` called once during `setup()` can resolve before they land and leave
  every one of these selects showing raw keys for the life of the page -- which is exactly what a
  profile screen opened by a full page load, rather than navigated to, does. Inside a computed they
  re-evaluate when `setLocaleMessage` fills the strings in.
*/

/*
  The site's own languages, and nothing else: those are the ones this wiki can actually be written
  in. Named the way the locale picker in the sidebar names them -- natively, or by whatever an
  administrator renamed them to -- so the two lists read alike.
*/
const languages = computed(() => [
  { value: '', label: t('profile.languageSiteDefault') },
  ...siteStore.locales.active.map((lc) => ({ value: lc.code, label: lc.displayName }))
])

const dateFormats = computed(() => [
  { value: '', label: t('profile.localeDefault') },
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
  { value: 'DD.MM.YYYY', label: 'DD.MM.YYYY' },
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
  { value: 'YYYY/MM/DD', label: 'YYYY/MM/DD' }
])
const timeFormats = computed(() => [
  { value: '12h', label: t('admin.general.defaultTimeFormat12h') },
  { value: '24h', label: t('admin.general.defaultTimeFormat24h') }
])
const appearances = computed(() => [
  { value: 'site', label: t('profile.appearanceDefault') },
  { value: 'light', label: t('profile.appearanceLight') },
  { value: 'dark', label: t('profile.appearanceDark') }
])
const cvdChoices = computed(() => [
  { value: 'none', label: t('profile.cvdNone') },
  { value: 'protanopia', label: t('profile.cvdProtanopia') },
  { value: 'deuteranopia', label: t('profile.cvdDeuteranopia') },
  { value: 'tritanopia', label: t('profile.cvdTritanopia') }
])
const contentTextSizes = computed(() => [
  { value: 'default', label: t('profile.contentTextSizeDefault') },
  { value: 'large', label: t('profile.contentTextSizeLarge') },
  { value: 'larger', label: t('profile.contentTextSizeLarger') }
])
const timezones = Intl.supportedValuesOf('timeZone')

const canEdit = computed(() => authConfigStore.allowProfileEditing)

// METHODS

/**
 * The profile is read from the server rather than from the user store: the store only holds what the
 * session carries (name, email, preferences), while the location / job title / pronouns live in the
 * user's metadata and are not part of it.
 */
async function fetchProfile() {
  state.loading++
  try {
    const profile = await API_CLIENT.get('users/profile').json()
    applyProfile(profile)
  } catch (err) {
    notify({
      type: 'negative',
      message: t('profile.infoLoadingFailed'),
      caption: err.message
    })
  }
  state.loading--
}

function applyProfile(profile) {
  state.config.name = profile.name || ''
  state.config.email = profile.email || ''
  state.config.handle = profile.handle || ''
  state.config.location = profile.location || ''
  state.config.jobTitle = profile.jobTitle || ''
  state.config.pronouns = profile.pronouns || ''
  state.config.locale = profile.locale || ''
  // -> No stored time zone means "whatever the browser resolves"
  state.config.timezone = profile.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  state.config.dateFormat = profile.dateFormat || ''
  state.config.timeFormat = profile.timeFormat || '12h'
  state.config.appearance = profile.appearance || 'site'
  state.config.cvd = profile.cvd || 'none'
  state.config.reduceMotion = profile.reduceMotion ?? false
  state.config.underlineLinks = profile.underlineLinks ?? false
  state.config.collapseHeaderOnScroll = profile.collapseHeaderOnScroll ?? false
  state.config.contentTextSize = profile.contentTextSize || 'default'
}

async function save() {
  // -> Said here in the reader's language, rather than left to the server, which quotes its pattern
  if (canEdit.value && !isValidHandle(state.config.handle)) {
    notify({
      type: 'negative',
      message: t('profile.saveFailed'),
      caption: t('profile.handleInvalid')
    })
    return
  }
  loading.show({
    message: t('profile.saving')
  })
  try {
    /*
      The email is displayed read-only and cannot be changed here, so it is left out entirely — and
      so is everything an identity provider owns while profile editing is off, which the server
      refuses rather than ignores. What is left is this person's own settings, which are theirs to
      change either way.
    */
    const resp = await API_CLIENT.put('users/profile', {
      json: {
        ...(canEdit.value
          ? {
              name: state.config.name,
              handle: state.config.handle.trim(),
              location: state.config.location,
              jobTitle: state.config.jobTitle,
              pronouns: state.config.pronouns
            }
          : {}),
        locale: state.config.locale,
        timezone: state.config.timezone,
        dateFormat: state.config.dateFormat,
        timeFormat: state.config.timeFormat,
        appearance: state.config.appearance,
        cvd: state.config.cvd,
        reduceMotion: state.config.reduceMotion,
        underlineLinks: state.config.underlineLinks,
        collapseHeaderOnScroll: state.config.collapseHeaderOnScroll,
        contentTextSize: state.config.contentTextSize
      }
    }).json()
    if (!resp?.ok) {
      throw new Error(resp?.message || 'An unexpected error occured')
    }
    if (resp.profile) {
      applyProfile(resp.profile)
    }
    // -> Only the fields the store actually holds: the appearance and accessibility choices are
    //    watched by the app shell, so saving them takes effect right away
    userStore.$patch({
      name: state.config.name,
      locale: state.config.locale,
      timezone: state.config.timezone,
      dateFormat: state.config.dateFormat,
      timeFormat: state.config.timeFormat,
      appearance: state.config.appearance,
      cvd: state.config.cvd,
      reduceMotion: state.config.reduceMotion,
      underlineLinks: state.config.underlineLinks,
      collapseHeaderOnScroll: state.config.collapseHeaderOnScroll,
      contentTextSize: state.config.contentTextSize
    })
    notify({
      type: 'positive',
      message: t('profile.saveSuccess')
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('profile.saveFailed'),
      // -> The server's own message, not ky's: a handle somebody else already has comes back as a
      //    sentence the person can act on, and `err.message` would replace it with "Request failed"
      caption: apiErrorMessage(err)
    })
  }
  loading.hide()
}

// MOUNTED

onMounted(() => {
  fetchProfile()
})
</script>
