<template>
  <w-page class="admin-locale">
    <div class="flex flex-wrap p-4 items-center">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-language.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.locale.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.locale.subtitle') }}
        </div>
      </div>
      <div class="flex-none flex">
        <w-btn
          class="mr-2 acrylic-btn"
          flat
          icon="la:cloud-download-alt"
          :color="dark.isActive ? `indigo-4` : `indigo`"
          :label="t(`admin.locale.fetch`)"
          @click="fetchLocales">
          <w-tooltip>{{ t(`admin.locale.fetchHint`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="mr-2 acrylic-btn"
          flat
          icon="la:file-upload"
          :color="dark.isActive ? `indigo-4` : `indigo`"
          :label="t(`admin.locale.installFile`)"
          :loading="state.uploading"
          :disabled="state.loading > 0 || state.uploading || Boolean(state.installing)"
          @click="promptInstallFile">
          <w-tooltip>{{ t(`admin.locale.installFileHint`) }}</w-tooltip>
        </w-btn>
        <w-separator class="mr-2" vertical />
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/locale`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:redo-alt"
          flat
          color="secondary"
          :loading="state.loading > 0"
          :aria-label="t(`common.actions.refresh`)"
          @click="load">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
        <w-btn
          unelevated
          icon="mdi:check"
          :label="t(`common.actions.apply`)"
          color="secondary"
          @click="save"
          :disabled="state.loading > 0" />
      </div>
    </div>
    <w-separator inset />
    <div class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12 lg:col-span-7">
        <!-- ----------------------- -->
        <!-- Locale Options -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.locale.settings') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="translation" />
            <w-item-section>
              <w-item-label>{{ t(`admin.locale.primary`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.locale.primaryHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-select
                v-model="state.primary"
                :options="primaryOptions"
                option-value="code"
                option-label="name"
                emit-value
                map-options
                dense
                :aria-label="t(`admin.locale.primary`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="close-pane" />
            <w-item-section>
              <w-item-label>{{ t(`admin.locale.forcePrefix`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.locale.forcePrefixHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.forcePrefix"
                :aria-label="t(`admin.locale.forcePrefixHint`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="geography" />
            <w-item-section>
              <w-item-label>{{ t(`admin.locale.showMenu`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.locale.showMenuHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle v-model="state.showMenu" :aria-label="t(`admin.locale.showMenuHint`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Active Locales -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>
            {{ t('admin.locale.active') }}
            <template #hint>{{ t('admin.locale.activeHint') }}</template>
          </w-card-header>
          <template v-for="(lc, idx) of orderedLocales" :key="lc.code">
            <div v-if="idx === dividerIndex" class="w-section-header mt-6">
              {{ t('admin.locale.available') }}
            </div>
            <!-- -> Dimmed, since it is there to carry the eye across a wide row to its button rather
                    than to divide anything; none above the first row of either half -->
            <w-separator v-else-if="idx > 0" class="opacity-50" inset />
            <!-- -> Not a label, unlike the toggles above: a label forwards a click to its FIRST
                    labelable descendant, and a button is one, so the whole row opened the alias
                    editor rather than flipping the toggle -->
            <w-item>
              <blueprint-icon :text="lc.language" />
              <w-item-section>
                <w-item-label>
                  {{ lc.name }}
                  <w-badge v-if="lc.isRTL" class="ml-1 align-middle" color="grey-7" rounded>
                    {{ t('admin.locale.rtl') }}
                  </w-badge>
                </w-item-label>
                <w-item-label caption>{{ lc.nativeName }} ({{ lc.displayCode }})</w-item-label>
              </w-item-section>
              <!-- -> Upstream's figure, so it is there before a locale is installed, which is when it
                      matters most. Null — nothing shown — for strings that did not come from upstream -->
              <template v-if="lc.completeness !== null">
                <w-item-section side>
                  <div class="flex items-center gap-2">
                    <span class="text-xs tabular-nums">
                      {{
                        t('admin.locale.completeness', { percent: formatPercent(lc.completeness) })
                      }}
                    </span>
                    <w-circular-progress
                      :value="lc.completeness"
                      size="20px"
                      :thickness="0.25"
                      :color="lc.completeness === 100 ? `positive` : `primary`"
                      :track-color="dark.isActive ? `grey-8` : `grey-3`" />
                  </div>
                </w-item-section>
                <w-separator vertical inset class="ms-4" />
              </template>
              <!--
                Installing a locale is a site administrator's to do, but renaming or deleting one is
                not: the name and the short code are how every site on the instance addresses it, and
                every site loses it when it goes, so the endpoints behind these buttons ask for
                `manage:system` and the buttons are offered to nobody else. Whether anything still
                uses the locale is the server's to say -- it is asked across every site, not just
                this one -- and the refusal names what.
              -->
              <w-item-section v-if="lc.isInstalled && userStore.can(`manage:system`)" side>
                <div class="flex items-center gap-1">
                  <w-btn
                    flat
                    dense
                    color="grey"
                    icon="la:pen"
                    :aria-label="t(`admin.locale.editAliases`)"
                    @click="editAliases(lc)">
                    <w-tooltip>{{ t(`admin.locale.editAliases`) }}</w-tooltip>
                  </w-btn>
                  <w-btn
                    :disable="lc.code === `en`"
                    flat
                    dense
                    color="grey"
                    icon="la:trash"
                    :loading="state.deleting === lc.code"
                    :aria-label="t(`admin.locale.delete`)"
                    @click="deleteLocale(lc)">
                    <w-tooltip>{{ t(`admin.locale.delete`) }}</w-tooltip>
                  </w-btn>
                </div>
              </w-item-section>
              <w-item-section avatar>
                <w-toggle
                  v-if="lc.isInstalled"
                  :disable="lc.code === state.primary"
                  v-model="state.active"
                  :val="lc.code"
                  :aria-label="lc.name" />
                <w-btn
                  v-else
                  flat
                  color="primary"
                  icon="la:download"
                  :label="t(`admin.locale.install`)"
                  :loading="state.installing === lc.code"
                  :disabled="state.loading > 0 || Boolean(state.installing)"
                  @click="install(lc.code)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-5">
        <div class="p-4">
          <!-- -> `mx-auto`, not the `text-center` that was here: preflight makes an img a block, so
                  centring it is a margin question rather than a text-align one -->
          <img src="/_assets/illustrations/undraw_world.svg" class="mx-auto" style="width: 80%" />
          <div class="mt-6 text-center">
            <div class="text-grey-8 dark:text-grey-4">{{ t('admin.locale.contributeHint') }}</div>
            <w-btn
              class="mt-3 acrylic-btn"
              flat
              color="primary"
              icon="la:language"
              :label="t('admin.locale.contribute')"
              :href="siteStore.docsBase + `/dev/translations`"
              target="_blank" />
          </div>
        </div>
      </div>
    </div>
    <input
      type="file"
      ref="localeFileIpt"
      accept=".json,application/json"
      style="display: none"
      @change="installFromFile" />
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed, onMounted, reactive, ref, watch } from 'vue'

import { useDark } from '@/composables/dark'
import { confirm, dialog } from '@/composables/dialog'
import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { loading } from '@/composables/loading'

import LocaleAliasesDialog from '@/components/LocaleAliasesDialog.vue'
import LocaleFetchDialog from '@/components/LocaleFetchDialog.vue'
import { apiErrorMessage, apiFailureMessage } from '@/helpers/apiError'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import { sortBy } from 'es-toolkit/array'

// COMPOSABLES

const dark = useDark()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t, te, locale } = useI18n()

// META

useMeta(() => ({
  title: t('admin.locale.title')
}))

// DATA

const state = reactive({
  loading: 0,
  installing: null,
  deleting: null,
  uploading: false,
  locales: [],
  primary: 'en',
  forcePrefix: false,
  showMenu: true,
  active: []
})

// REFS

const localeFileIpt = ref(null)

// COMPUTED

// -> Installed first, so that the handful of locales this site can actually use is not buried among
//    the fifty-odd it merely could install. Each half keeps the alphabetical order `load` sorted it
//    into.
// -> A locale can only be the fallback for pages this site actually serves, so the choice is the
//    active ones — which are installed by definition, since only an installed locale may be activated
const primaryOptions = computed(() =>
  state.locales.filter((lc) => lc.isInstalled && state.active.includes(lc.code))
)

const orderedLocales = computed(() => [
  ...state.locales.filter((lc) => lc.isInstalled),
  ...state.locales.filter((lc) => !lc.isInstalled)
])

// -> The row the "Available Locales" header sits above; -1 when one of the two halves is empty and
//    there is nothing to head
const dividerIndex = computed(() => {
  const idx = orderedLocales.value.findIndex((lc) => !lc.isInstalled)
  return idx > 0 ? idx : -1
})

// WATCHERS

watch(
  () => adminStore.currentSiteId,
  (newValue) => {
    load()
  }
)
// -> Selecting a primary locale that isn't active yet activates it, since its toggle is disabled
watch(
  () => state.primary,
  (newValue) => {
    if (newValue && !state.active.includes(newValue)) {
      state.active.push(newValue)
    }
  }
)

// METHODS

// -> Through Intl rather than a literal `%`, which goes after a space in French and before the
//    number in Turkish
function formatPercent(value) {
  return new Intl.NumberFormat(locale.value, { style: 'percent' }).format(value / 100)
}

async function load() {
  state.loading++
  loading.show()
  try {
    const [locales, site] = await Promise.all([
      API_CLIENT.get('locales').json(),
      API_CLIENT.get(`sites/${adminStore.currentSiteId}?strict=true`).json()
    ])
    state.locales = sortBy(locales ?? [], ['name', 'nativeName'])
    /*
      Handed on to the two copies of the installed list the rest of the app reads, which were each
      fetched once and never again: the admin header's language menu (so an install shows up there
      without leaving the admin area and coming back) and the site store's, which is what the
      header's label is resolved through (`localeAlias` -- the short code an alias edit changes).
      Every install, upload and alias edit ends in this function, so this is the one place.
    */
    adminStore.applyLocales(locales)
    siteStore.installedLocales = (locales ?? []).filter((lc) => lc.isInstalled)
    state.primary = site?.locales?.primary ?? 'en'
    state.forcePrefix = site?.locales?.forcePrefix ?? false
    state.showMenu = site?.locales?.showMenu ?? true
    state.active = [...(site?.locales?.active ?? [])]
    // -> The primary locale is always active, and its toggle is disabled to keep it that way
    if (!state.active.includes(state.primary)) {
      state.active.push(state.primary)
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.locale.loadFailed'),
      caption: err.message
    })
  }
  loading.hide()
  state.loading--
}

async function save() {
  if (state.loading > 0) {
    return
  }

  state.loading++
  try {
    // -> The primary locale is always active, even if the user just switched to an inactive one
    const active = [...new Set(state.active)]
    if (!active.includes(state.primary)) {
      active.push(state.primary)
    }
    const resp = await API_CLIENT.put(`sites/${adminStore.currentSiteId}`, {
      json: {
        locales: {
          primary: state.primary,
          active,
          forcePrefix: state.forcePrefix,
          showMenu: state.showMenu
        }
      }
    }).json()
    if (!resp?.ok) {
      throw new Error(
        apiFailureMessage(resp, {
          t,
          te,
          prefix: 'admin.locale',
          fallback: 'An unexpected error occured.'
        })
      )
    }
    state.active = active
    notify({
      type: 'positive',
      message: t('admin.locale.saveSuccess')
    })
    await adminStore.fetchSites()
    if (adminStore.currentSiteId === siteStore.id) {
      siteStore.loadSite(window.location.hostname)
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: err.message
    })
  }
  state.loading--
}

function fetchLocales() {
  dialog({
    component: LocaleFetchDialog
  }).onOk(() => {
    load()
  })
}

function editAliases(locale) {
  dialog({
    component: LocaleAliasesDialog,
    componentProps: { locale }
  }).onOk(() => {
    load()
  })
}

async function install(code) {
  if (state.installing) {
    return
  }
  state.installing = code
  try {
    await API_CLIENT.post(`locales/${code}/install`)
    notify({
      type: 'positive',
      message: t('admin.locale.installSuccess')
    })
    await load()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.locale.installFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.installing = null
}

function deleteLocale(locale) {
  if (state.deleting) {
    return
  }
  confirm({
    title: t('admin.locale.delete'),
    icon: 'img:/_assets/icons/fluent-delete-bin.svg',
    // -> Both names, so the locale is recognisable whichever language the reader knows it in --
    //    once where they are the same, which `en` would be and an alias may make any locale
    message: t('admin.locale.deleteConfirm', {
      name:
        locale.name === locale.displayName ? locale.name : `${locale.name} (${locale.displayName})`
    }),
    color: 'negative',
    cancel: true,
    persistent: true
  }).onOk(async () => {
    state.deleting = locale.code
    try {
      const resp = await API_CLIENT.delete(`locales/${locale.code}`).json()
      // -> The API client does not throw on 400, which is what `en` is refused with
      if (resp?.ok === false) {
        throw new Error(resp.message || 'An unexpected error occured.')
      }
      notify({
        type: 'positive',
        message: t('admin.locale.deleteSuccess')
      })
      await load()
    } catch (err) {
      // -> A 409 says what still uses the locale, which is the part the administrator has to act on
      notify({
        type: 'negative',
        message: t('admin.locale.deleteFailed'),
        caption: apiErrorMessage(err)
      })
    }
    state.deleting = null
  })
}

function promptInstallFile() {
  if (state.uploading) {
    return
  }
  // -> Cleared before rather than only after, so that picking the same file twice still fires
  //    `change` -- a failed upload the administrator wants to retry unchanged is the case
  localeFileIpt.value.value = null
  localeFileIpt.value.click()
}

/**
 * Install a locale from one of the published package files, carried in by hand.
 *
 * For a wiki that cannot reach github, where Fetch Updates has nothing to read. The body is the file
 * itself rather than a multipart form, and its NAME travels beside it in the query string because
 * that is what says which locale the strings are: `fr-FR.json` is `fr-FR`. The server is what judges
 * both -- `accept` on the input is a hint to the file picker and nothing more.
 */
async function installFromFile() {
  const file = localeFileIpt.value?.files?.[0]
  if (!file || state.uploading) {
    return
  }
  state.uploading = true
  try {
    const resp = await API_CLIENT.post('locales/upload', {
      searchParams: { fileName: file.name },
      headers: { 'content-type': 'application/json' },
      body: file,
      // -> An upload takes as long as the reader's connection does, so nothing on this side gives up on it
      timeout: false
    }).json()
    // -> The API client does not throw on 400, so a refused file comes back as a parsed error
    if (resp?.ok === false) {
      throw new Error(resp.message || 'An unexpected error occured.')
    }
    notify({
      type: 'positive',
      message: t('admin.locale.installFileSuccess', { code: resp.code })
    })
    await load()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.locale.installFileFailed'),
      caption: apiErrorMessage(err)
    })
  }
  localeFileIpt.value.value = null
  state.uploading = false
}

// MOUNTED

onMounted(() => {
  if (adminStore.currentSiteId) {
    load()
  }
})
</script>
