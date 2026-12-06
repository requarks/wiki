<template>
  <div class="tool-stack">
    <div class="tool-row">
      <w-btn
        unelevated
        no-caps
        color="primary"
        icon="la:sync"
        :label="state.loaded ? t(`tools.brokenLinks.rescan`) : t(`tools.brokenLinks.scan`)"
        :loading="state.loading"
        @click="scan" />
      <!-- -> Only where there is a choice to make, as in the glossary -->
      <w-select
        v-if="localeOptions.length > 2"
        v-model="state.locale"
        class="tool-broken-locale"
        dense
        emit-value
        map-options
        :options="localeOptions"
        :aria-label="t(`tools.brokenLinks.locale`)" />
      <w-space />
      <div v-if="state.loaded" class="text-body2 opacity-70">
        {{
          t('tools.brokenLinks.summary', {
            links: t('tools.brokenLinks.linkCount', { count: linkCount }, linkCount),
            pages: t('tools.brokenLinks.pageCount', { count: shown.length }, shown.length)
          })
        }}
      </div>
    </div>

    <div class="text-caption opacity-70">{{ t('tools.brokenLinks.scope') }}</div>

    <div v-if="state.error" class="tool-error">{{ state.error }}</div>

    <div v-else-if="state.loaded && shown.length < 1" class="tool-card tool-broken-none">
      <w-icon name="la:check-circle" size="40px" class="text-positive" />
      <div class="text-body1 mt-2">{{ t('tools.brokenLinks.none') }}</div>
    </div>

    <div v-for="pg of shown" :key="pg.id" class="tool-card">
      <div class="tool-broken-page">
        <w-icon class="tool-broken-page-icon" size="24px" :name="pg.icon || `la:file-alt`" />
        <div class="min-w-0 flex-1">
          <div class="tool-broken-page-title">{{ pg.title }}</div>
          <div class="tool-broken-page-path">{{ pg.url }}</div>
        </div>
        <w-btn
          flat
          round
          dense
          icon="la:eye"
          color="primary"
          :aria-label="t(`tools.brokenLinks.view`)"
          @click="viewPage(pg)">
          <w-tooltip>{{ t('tools.brokenLinks.view') }}</w-tooltip>
        </w-btn>
        <w-btn
          flat
          round
          dense
          icon="la:pen"
          color="primary"
          :aria-label="t(`common.actions.edit`)"
          @click="editPage(pg)">
          <w-tooltip>{{ t('common.actions.edit') }}</w-tooltip>
        </w-btn>
      </div>
      <ul class="tool-broken-links">
        <li v-for="link of pg.links" :key="link.href">
          <w-icon name="la:unlink" class="text-negative shrink-0" />
          <code class="tool-broken-href">{{ link.href }}</code>
          <span class="tool-broken-kind">{{ t(`tools.brokenLinks.kind.${link.kind}`) }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { apiErrorMessage } from '@/helpers/apiError'

import { useSiteStore } from '@/stores/site'

/**
 * The broken links of every page on this site the reader may edit: what each page draws as a red
 * link, gathered in one list so they can be fixed without hunting for them.
 *
 * The one tool that asks the server -- `GET /sites/:siteId/pages/brokenLinks`, which decides which
 * pages are listed (`write:pages` on each). The scan runs once when the tool opens and again on demand.
 */

// STORES

const siteStore = useSiteStore()

// ROUTER

const router = useRouter()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  pages: [],
  /** The locale shown, or empty for all of them. */
  locale: '',
  loading: false,
  loaded: false,
  error: ''
})

// COMPUTED

/** "All locales", then each locale with a page in the answer. */
const localeOptions = computed(() => [
  { label: t('tools.brokenLinks.allLocales'), value: '' },
  ...[...new Set(state.pages.map((pg) => pg.locale))].map((locale) => ({
    label: siteStore.localeAlias(locale),
    value: locale
  }))
])

const shown = computed(() =>
  state.locale ? state.pages.filter((pg) => pg.locale === state.locale) : state.pages
)

const linkCount = computed(() => shown.value.reduce((sum, pg) => sum + pg.links.length, 0))

// METHODS

async function scan() {
  state.loading = true
  state.error = ''
  try {
    // -> A site-wide query, which on a large wiki takes longer than ky's 10-second default
    state.pages = await API_CLIENT.get(`sites/${siteStore.id}/pages/brokenLinks`, {
      timeout: 60000
    }).json()
    if (state.locale && !state.pages.some((pg) => pg.locale === state.locale)) {
      state.locale = ''
    }
    state.loaded = true
  } catch (err) {
    state.error = apiErrorMessage(err, t('tools.brokenLinks.failed'))
  } finally {
    state.loading = false
  }
}

function viewPage(pg) {
  router.push(pg.url)
  siteStore.$patch({ overlay: '' })
}

function editPage(pg) {
  // -> `/_edit` is an app route and carries no prefix, so the locale travels as a query, as the File
  //    Manager sends it
  router.push({ path: `/_edit/${pg.path}`, query: { locale: pg.locale } })
  siteStore.$patch({ overlay: '' })
}

// MOUNTED

onMounted(scan)
</script>

<style lang="scss" scoped>
.tool-broken-locale {
  min-width: 160px;
}

.tool-broken-none {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 2rem;
  text-align: center;
}

.tool-broken-page {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.tool-broken-page-icon {
  flex-shrink: 0;
  opacity: 0.7;
}

.tool-broken-page-title {
  font-weight: 600;
  word-break: break-word;
}

.tool-broken-page-path {
  font-size: 0.8rem;
  opacity: 0.6;
  word-break: break-all;
}

.tool-broken-links {
  margin: 0.75rem 0 0;
  padding: 0.75rem 0 0;
  border-top: 1px solid rgba(0, 0, 0, 0.08);
  list-style: none;

  .body--dark & {
    border-top-color: rgba(255, 255, 255, 0.1);
  }

  li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;

    & + li {
      margin-top: 0.4rem;
    }
  }
}

.tool-broken-href {
  min-width: 0;
  font-family: var(--font-mono, monospace);
  font-size: 0.85rem;
  word-break: break-all;
}

.tool-broken-kind {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 0.75rem;
  opacity: 0.55;
}
</style>
