<template>
  <w-layout view="hHh lpR fFf" container>
    <!-- -> The bar and its progress strip are one header, as in `ImportWikijs2Overlay`, which says why -->
    <w-header class="card-header import-header">
      <div class="flex items-center px-4 py-2">
        <w-icon name="img:/_assets/icons/ultraviolet-database-restore.svg" left size="md" />
        <div>
          <span>{{ t('admin.utilities.importMediawiki') }}</span>
          <div class="text-caption">{{ t('admin.utilities.mediawikiImport.subtitle') }}</div>
        </div>
        <w-space />
        <w-btn-group push>
          <w-btn
            push
            color="white"
            text-color="grey-7"
            :label="t(`common.actions.close`)"
            :aria-label="t(`common.actions.close`)"
            icon="la:times"
            @click="close" />
        </w-btn-group>
      </div>
      <w-linear-progress
        v-if="showProgress"
        size="10px"
        :striped="isRunning"
        :color="state.phase === 'failed' ? 'negative' : 'positive'"
        :value="state.progress"
        :aria-label="t('admin.utilities.mediawikiImport.progress')" />
    </w-header>
    <w-page-container ref="pageContainer">
      <w-page class="p-4">
        <div class="grid grid-cols-12 gap-4 items-start">
          <!-- ----------------------- -->
          <!-- What to import -->
          <!-- ----------------------- -->
          <div class="col-span-12 lg:col-span-5 flex flex-col gap-4">
            <w-card class="pb-2">
              <w-card-header>{{ t('admin.utilities.mediawikiImport.source') }}</w-card-header>
              <w-item>
                <blueprint-icon icon="website" />
                <w-item-section>
                  <w-item-label>{{ t('admin.utilities.mediawikiImport.targetSite') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.mediawikiImport.targetSiteHint')
                  }}</w-item-label>
                </w-item-section>
                <w-item-section side>
                  <w-select
                    dense
                    emit-value
                    map-options
                    style="min-width: 200px"
                    v-model="state.siteId"
                    :options="siteOptions"
                    :disabled="isBusy"
                    :aria-label="t('admin.utilities.mediawikiImport.targetSite')" />
                </w-item-section>
              </w-item>
              <w-item>
                <blueprint-icon icon="archive-folder" />
                <w-item-section>
                  <w-item-label>{{
                    state.sourceName || t('admin.utilities.mediawikiImport.noSource')
                  }}</w-item-label>
                  <w-item-label caption>{{ sourceCaption }}</w-item-label>
                </w-item-section>
              </w-item>
              <!-- -> The dump on its own, or with the images folder in a ZIP or a folder: whichever is to hand -->
              <div class="flex flex-wrap justify-end gap-2 px-4 pb-2">
                <w-btn
                  class="acrylic-btn"
                  flat
                  color="primary"
                  icon="la:file-code"
                  :label="t('admin.utilities.mediawikiImport.selectFile')"
                  :disabled="isBusy"
                  @click="pickFile" />
                <w-btn
                  class="acrylic-btn"
                  flat
                  color="primary"
                  icon="la:folder-open"
                  :label="t('admin.utilities.mediawikiImport.selectFolder')"
                  :disabled="isBusy"
                  @click="pickFolder" />
              </div>
            </w-card>

            <!-- -> Everything below is about a dump, so it waits for one to be read -->
            <template v-if="state.index">
              <w-card class="pb-2">
                <w-card-header>{{ t('admin.utilities.mediawikiImport.namespaces') }}</w-card-header>
                <div class="px-4 pb-2 text-caption text-grey-7 dark:text-grey-5">
                  {{ t('admin.utilities.mediawikiImport.namespacesHint') }}
                </div>
                <div
                  v-for="ns of state.namespaces"
                  :key="ns.id"
                  class="flex items-start gap-x-3 px-4 py-1">
                  <w-checkbox
                    v-model="ns.include"
                    color="primary"
                    class="mt-1"
                    :disabled="isBusy"
                    :aria-label="namespaceLabel(ns)" />
                  <div class="min-w-0 flex-1">
                    <div class="truncate">
                      {{ namespaceLabel(ns) }}
                    </div>
                    <div class="text-caption text-grey-7 dark:text-grey-5">
                      {{ describeNamespace(ns) }}
                    </div>
                  </div>
                </div>
                <w-separator class="my-2" />
                <w-item>
                  <blueprint-icon icon="tree-structure" />
                  <w-item-section>
                    <w-item-label>{{ t('admin.utilities.mediawikiImport.prefix') }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.mediawikiImport.prefixHint')
                    }}</w-item-label>
                    <w-item-label v-if="prefixProblem" caption class="text-negative">{{
                      prefixProblem
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <w-input
                      v-model="state.prefix"
                      dense
                      style="width: 180px"
                      spellcheck="false"
                      autocomplete="off"
                      :placeholder="t('admin.utilities.mediawikiImport.siteRoot')"
                      :disabled="isBusy"
                      :aria-label="t('admin.utilities.mediawikiImport.prefix')">
                      <template #prepend>
                        <span class="text-grey-6">/</span>
                      </template>
                    </w-input>
                  </w-item-section>
                </w-item>
              </w-card>

              <w-card class="pb-2">
                <w-card-header>{{
                  t('admin.utilities.mediawikiImport.whatToImport')
                }}</w-card-header>
                <!-- -> Pages are the root of the elbow rather than a choice, as in the other imports -->
                <div class="flex flex-col gap-4 px-4 pt-1 pb-3 sm:flex-row sm:items-start">
                  <div class="flex flex-col gap-3 sm:shrink-0">
                    <w-checkbox
                      :model-value="true"
                      color="primary"
                      disabled
                      :label="t('admin.utilities.mediawikiImport.pages')" />
                    <div
                      v-for="(entry, idx) of contentEntries"
                      :key="entry.key"
                      :class="[
                        'content-child',
                        idx === contentEntries.length - 1 ? 'content-child--last' : ''
                      ]">
                      <w-checkbox
                        v-model="state.content[entry.key]"
                        color="primary"
                        :label="entry.label"
                        :disabled="isBusy" />
                    </div>
                  </div>
                  <w-banner
                    dense
                    class="bg-blue-1 text-blue-9 sm:ml-auto sm:max-w-[50%] sm:flex-1 dark:bg-blue-9/30 dark:text-blue-2">
                    <template #avatar>
                      <w-icon name="la:info-circle" size="20px" />
                    </template>
                    {{ t('admin.utilities.mediawikiImport.differencesNote') }}
                  </w-banner>
                </div>
              </w-card>

              <w-card class="pb-2">
                <w-card-header>{{ t('admin.utilities.mediawikiImport.authors') }}</w-card-header>
                <div class="px-4 pb-2 text-caption text-grey-7 dark:text-grey-5">
                  {{ t('admin.utilities.mediawikiImport.authorsHint') }}
                </div>
                <div
                  v-if="authors.length < 1"
                  class="px-4 py-2 text-caption text-grey-7 dark:text-grey-5">
                  {{ t('admin.utilities.mediawikiImport.authorsEmpty') }}
                </div>
                <template v-else>
                  <w-separator />
                  <w-list separator class="authors-list">
                    <div
                      v-for="author of authors"
                      :key="author.id"
                      class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                      <div class="min-w-0 flex-1">
                        <div class="flex min-w-0 items-baseline gap-1.5">
                          <span class="min-w-0 truncate">{{ author.name || author.id }}</span>
                          <template v-if="author.name || author.email">
                            <span
                              class="text-caption text-grey-7 dark:text-grey-5"
                              aria-hidden="true"
                              >·</span
                            >
                            <span
                              class="text-caption text-grey-7 dark:text-grey-5 min-w-0 shrink-[4] truncate"
                              >{{ author.email || author.id }}</span
                            >
                          </template>
                        </div>
                        <div class="text-caption text-grey-7 dark:text-grey-5">
                          {{ describeCounts(author) }}
                        </div>
                      </div>
                      <!-- -> Who the author becomes here; on a phone the row wraps and it would point at nothing -->
                      <span
                        class="hidden text-grey-5 opacity-60 sm:inline-flex dark:text-grey-6"
                        aria-hidden="true">
                        <w-icon name="la:angle-right" size="20px" />
                      </span>
                      <div class="flex flex-wrap items-center justify-end gap-2">
                        <span
                          v-if="state.authorMap[author.id]"
                          class="inline-flex items-center gap-1 text-body2 font-medium text-primary dark:text-blue-4">
                          <w-icon name="la:user-check" size="18px" />{{
                            state.authorMap[author.id].name
                          }}
                        </span>
                        <span v-else class="text-caption text-grey-7 dark:text-grey-5">{{
                          t('admin.utilities.mediawikiImport.authorUnmapped')
                        }}</span>
                        <w-btn
                          class="acrylic-btn"
                          flat
                          dense
                          color="primary"
                          icon="la:pen"
                          :disabled="isBusy"
                          :aria-label="pickLabel(author)"
                          @click="pickAuthor(author)">
                          <w-tooltip>{{ pickLabel(author) }}</w-tooltip>
                        </w-btn>
                        <w-btn
                          v-if="state.authorMap[author.id]"
                          class="acrylic-btn"
                          flat
                          dense
                          color="grey"
                          icon="la:times"
                          :disabled="isBusy"
                          :aria-label="t('admin.utilities.mediawikiImport.authorClear')"
                          @click="clearAuthor(author)">
                          <w-tooltip>{{
                            t('admin.utilities.mediawikiImport.authorClear')
                          }}</w-tooltip>
                        </w-btn>
                      </div>
                    </div>
                  </w-list>
                  <w-separator />
                </template>
              </w-card>

              <w-card class="pb-2">
                <w-card-header>{{ t('admin.utilities.mediawikiImport.options') }}</w-card-header>
                <w-item tag="label">
                  <blueprint-icon icon="duplicate" />
                  <w-item-section>
                    <w-item-label>{{
                      t('admin.utilities.mediawikiImport.overwrite')
                    }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.mediawikiImport.overwriteHint')
                    }}</w-item-label>
                    <w-item-label caption class="text-deep-orange-9 dark:text-deep-orange-4">{{
                      t('admin.utilities.mediawikiImport.overwriteWarning')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section avatar>
                    <w-toggle
                      v-model="state.overwrite"
                      color="negative"
                      :disabled="isBusy"
                      checked-icon="la:check"
                      unchecked-icon="la:times"
                      :aria-label="t('admin.utilities.mediawikiImport.overwrite')" />
                  </w-item-section>
                </w-item>
                <w-item tag="label">
                  <blueprint-icon icon="advance" />
                  <w-item-section>
                    <w-item-label>{{
                      t('admin.utilities.mediawikiImport.redirects')
                    }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.mediawikiImport.redirectsHint')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section avatar>
                    <w-toggle
                      v-model="state.redirects"
                      :disabled="isBusy"
                      checked-icon="la:check"
                      unchecked-icon="la:times"
                      :aria-label="t('admin.utilities.mediawikiImport.redirects')" />
                  </w-item-section>
                </w-item>
                <w-item>
                  <blueprint-icon icon="markdown" />
                  <w-item-section>
                    <w-item-label>{{
                      t('admin.utilities.mediawikiImport.conversion')
                    }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.mediawikiImport.conversionHint')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <w-select
                      dense
                      emit-value
                      map-options
                      style="min-width: 220px"
                      v-model="state.htmlConversion"
                      :options="conversionOptions"
                      :disabled="isBusy"
                      :aria-label="t('admin.utilities.mediawikiImport.conversion')" />
                  </w-item-section>
                </w-item>
                <w-item>
                  <blueprint-icon icon="pen" />
                  <w-item-section>
                    <w-item-label>{{ t('admin.utilities.mediawikiImport.editor') }}</w-item-label>
                    <w-item-label caption>{{
                      t('admin.utilities.mediawikiImport.editorHint')
                    }}</w-item-label>
                  </w-item-section>
                  <w-item-section side>
                    <w-select
                      dense
                      emit-value
                      map-options
                      style="min-width: 220px"
                      v-model="pageEditor"
                      :options="editorOptions"
                      :disabled="isBusy || state.htmlConversion === 'html'"
                      :aria-label="t('admin.utilities.mediawikiImport.editor')" />
                  </w-item-section>
                </w-item>
              </w-card>
            </template>

            <!-- -> Spelt out in the slot, as in the 2.x import: the label is what says what is happening -->
            <w-btn
              unelevated
              size="lg"
              class="w-full"
              color="positive"
              text-color="white"
              :disabled="!canStart || isBusy"
              @click="startImport">
              <w-spinner v-if="isRunning" size="1.2em" />
              <w-icon v-else name="la:play-circle" class="shrink-0" />
              <span>{{
                isRunning
                  ? t('admin.utilities.mediawikiImport.inProgress')
                  : t('admin.utilities.mediawikiImport.start')
              }}</span>
            </w-btn>
          </div>

          <!-- ----------------------- -->
          <!-- Progress log -->
          <!-- ----------------------- -->
          <div class="col-span-12 lg:col-span-7">
            <w-card>
              <w-card-header>{{ t('admin.utilities.mediawikiImport.progress') }}</w-card-header>
              <div class="p-4 pt-0">
                <progress-log
                  :entries="state.log"
                  :empty-text="t('admin.utilities.mediawikiImport.progressEmpty')" />
              </div>
            </w-card>
          </div>
        </div>
      </w-page>
    </w-page-container>

    <input
      type="file"
      ref="fileIpt"
      accept=".xml,.gz,.zip,application/xml,text/xml,application/gzip,application/zip"
      style="display: none"
      @change="onFilePicked" />
    <input
      type="file"
      ref="folderIpt"
      webkitdirectory
      multiple
      style="display: none"
      @change="onFolderPicked" />
  </w-layout>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import ProgressLog from '@/components/ProgressLog.vue'
import UserSearchDialog from '@/components/UserSearchDialog.vue'
import { dialog } from '@/composables/dialog'
import { scrollBehavior } from '@/helpers/motion'
import { prefixError } from '@/helpers/pagePaths'

import { useAdminStore } from '@/stores/admin'

/**
 * Import a MediaWiki XML dump into a site on this instance.
 *
 * The operator hands over the dump — the XML, gzipped or not, or a ZIP or a folder holding it beside
 * the wiki's `images/` directory — and it is read straight away (`helpers/mediawikiSource.js`), because
 * everything else on this screen is about what is IN it: which namespaces there are, where the wiki
 * goes, and who wrote what — MediaWiki's accounts do not come over, and a dump carries no addresses to
 * match them by, so each user name is pointed at an account here or left to whoever runs the import.
 * Then Start posts it through the import session routes (`helpers/mediawikiImport.js`). Both helpers
 * are lazily imported, as the other imports' are.
 *
 * The layout is the DokuWiki import's, `ImportDokuwikiOverlay`.
 */

// STORES

const adminStore = useAdminStore()

// I18N

const { t } = useI18n()

// DATA

const fileIpt = ref(null)
const folderIpt = ref(null)

/** The open source. Not reactive: it holds the dump and a handle on every file beside it. */
let source = null

/** What was read from it, kept out of `state` so Vue does not make a proxy of every page in it. */
let index = null

const state = reactive({
  siteId: adminStore.currentSiteId,
  sourceName: '',
  sourceKind: '',
  /** Set once the source has been read: `{ pages, files }`, shallow on purpose. */
  index: null,
  /** `describeNamespaces`, each with `include`. */
  namespaces: [],
  prefix: '',
  /** MediaWiki user name → `{ id, name }` of the account here it is mapped onto. */
  authorMap: {},
  content: {
    history: true,
    assets: true
  },
  overwrite: false,
  /** Whether a redirect becomes a redirection page at its own path; links to it go to its target regardless. */
  redirects: true,
  htmlConversion: 'markdown',
  /** `visual` or `markdown`. Raw HTML is always `markdown`, which `pageEditor` shows. */
  editor: 'visual',
  log: [],
  /** `idle`, `reading` (the source), `running` (the import), `done` or `failed`. */
  phase: 'idle',
  progress: 0
})

/** `helpers/mediawikiImport.js`, once the lazy chunk has arrived with the source read. */
const helpers = shallowRef(null)

// COMPUTED

const isRunning = computed(() => state.phase === 'running')
const isBusy = computed(() => state.phase === 'running' || state.phase === 'reading')
const showProgress = computed(
  () => state.phase === 'running' || state.phase === 'failed' || state.phase === 'reading'
)

const siteOptions = computed(() =>
  adminStore.sites.map((site) => ({ value: site.id, label: site.title }))
)

const conversionOptions = computed(() => [
  { value: 'markdown', label: t('admin.utilities.mediawikiImport.conversionMarkdown') },
  { value: 'html', label: t('admin.utilities.mediawikiImport.conversionHtml') }
])

const editorOptions = computed(() => [
  { value: 'visual', label: t('admin.utilities.mediawikiImport.editorVisual') },
  { value: 'markdown', label: t('admin.utilities.mediawikiImport.editorMarkdown') }
])

/** The editor pages land in: raw HTML has only the one that can hold it. */
const pageEditor = computed({
  get: () => (state.htmlConversion === 'html' ? 'markdown' : state.editor),
  set: (value) => {
    state.editor = value
  }
})

const contentEntries = computed(() => [
  { key: 'history', label: t('admin.utilities.mediawikiImport.history') },
  { key: 'assets', label: t('admin.utilities.mediawikiImport.files') }
])

const sourceCaption = computed(() => {
  if (state.phase === 'reading') {
    return t('admin.utilities.mediawikiImport.reading')
  }
  if (!state.index) {
    return t('admin.utilities.mediawikiImport.sourceHint')
  }
  return t('admin.utilities.mediawikiImport.sourceSummary', {
    pages: state.index.pages,
    files: state.index.files
  })
})

const includedNamespaces = computed(() => state.namespaces.filter((ns) => ns.include))

const prefixProblem = computed(() => {
  const problem = prefixError(state.prefix)
  return problem ? t(`admin.utilities.mediawikiImport.prefix_${problem}`) : ''
})

/** Who wrote what in the namespaces ticked, recomputed as they are ticked and unticked. */
const authors = computed(() => {
  if (!state.index || !helpers.value) {
    return []
  }
  return helpers.value.describeAuthors(
    index,
    includedNamespaces.value.map((ns) => ns.id),
    { assets: state.content.assets }
  )
})

const canStart = computed(
  () =>
    Boolean(state.index && state.siteId) &&
    includedNamespaces.value.length > 0 &&
    !prefixProblem.value
)

// METHODS

function close() {
  adminStore.$patch({ overlay: '' })
}

function pickFile() {
  fileIpt.value?.click()
}

function pickFolder() {
  folderIpt.value?.click()
}

async function onFilePicked() {
  const file = fileIpt.value?.files?.[0] ?? null
  if (fileIpt.value) {
    fileIpt.value.value = null
  }
  if (file) {
    await readSource(file, file.name, 'file')
  }
}

async function onFolderPicked() {
  const files = [...(folderIpt.value?.files ?? [])]
  if (folderIpt.value) {
    folderIpt.value.value = null
  }
  if (files.length > 0) {
    const name = (files[0].webkitRelativePath || files[0].name).split('/')[0]
    await readSource(files, name, 'folder')
  }
}

async function readSource(input, name, kind) {
  await closeSource()
  state.sourceName = name
  state.sourceKind = kind
  state.index = null
  state.namespaces = []
  state.authorMap = {}
  state.log = []
  state.progress = 0
  state.phase = 'reading'
  addLog('info', t('admin.utilities.mediawikiImport.logReading', { name }))

  try {
    const [{ openSource, readIndex }, planner] = await Promise.all([
      import('@/helpers/mediawikiSource'),
      import('@/helpers/mediawikiImport')
    ])
    helpers.value = planner
    source = await openSource(input)
    index = await readIndex(source, {
      onProgress: (value) => {
        state.progress = value
      }
    })
    state.namespaces = planner.describeNamespaces(index)
    state.index = {
      sitename: index.sitename,
      pages: state.namespaces.reduce((sum, ns) => sum + ns.pages, 0),
      files: index.files.size
    }
    addLog(
      'info',
      t('admin.utilities.mediawikiImport.logRead', {
        name: index.sitename || name,
        pages: state.index.pages,
        files: index.files.size,
        namespaces: state.namespaces.length
      })
    )
    if (source.media.size < 1 && [...index.files.values()].some((file) => !file.page)) {
      addLog('warn', t('admin.utilities.mediawikiImport.logNoImages'))
    }
    if (![...index.pages.values()].some((page) => page.revisions.length > 1)) {
      addLog('info', t('admin.utilities.mediawikiImport.logCurrentOnly'))
    }
    state.phase = 'idle'
  } catch (err) {
    addLog('error', err.message)
    await closeSource()
    state.phase = 'failed'
  }
}

function namespaceLabel(ns) {
  return ns.id === 0 ? t('admin.utilities.mediawikiImport.mainNamespace') : ns.name
}

function describeNamespace(ns) {
  return [
    t('admin.utilities.mediawikiImport.countPages', { count: ns.pages }),
    ns.redirects > 0 && t('admin.utilities.mediawikiImport.countRedirects', { count: ns.redirects })
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The pencil's words: choosing an account, or changing the one already chosen. */
function pickLabel(author) {
  return state.authorMap[author.id]
    ? t('admin.utilities.mediawikiImport.authorChange')
    : t('admin.utilities.mediawikiImport.authorChoose')
}

function pickAuthor(author) {
  dialog({
    component: UserSearchDialog,
    componentProps: {
      title: t('admin.utilities.mediawikiImport.pickAuthorTitle', {
        name: author.name || author.id
      }),
      single: true,
      excludeSystem: true
    }
  }).onOk((users) => {
    const user = users?.[0]
    if (user) {
      state.authorMap[author.id] = { id: user.id, name: user.name }
    }
  })
}

function clearAuthor(author) {
  delete state.authorMap[author.id]
}

function describeCounts(author) {
  return [
    author.pages && t('admin.utilities.mediawikiImport.countPages', { count: author.pages }),
    author.versions &&
      t('admin.utilities.mediawikiImport.countVersions', { count: author.versions }),
    author.files && t('admin.utilities.mediawikiImport.countFiles', { count: author.files })
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The overlay's scrolling box -- `WPageContainer`, not the page inside it. */
const pageContainer = ref(null)

/**
 * Back to the top of the overlay, where the progress bar and the start of the log are: the button
 * that starts an import is at the bottom of the form, and a long form leaves both out of view, so
 * the import would start without anything visibly happening.
 */
function scrollToTop() {
  pageContainer.value?.$el?.scrollTo({ top: 0, behavior: scrollBehavior() })
}

/**
 * Run the import. A failure unlocks the form: pages are matched by path and revisions keyed by a
 * derived id, so starting again after fixing what went wrong carries on rather than duplicating.
 */
async function startImport() {
  state.phase = 'running'
  scrollToTop()
  state.progress = 0
  addLog('info', t('admin.utilities.mediawikiImport.logStarted'))
  try {
    await helpers.value.runMediawikiImport({
      source,
      index,
      namespaces: includedNamespaces.value.map((ns) => ns.id),
      prefix: state.prefix,
      redirects: state.redirects,
      siteId: state.siteId,
      includes: [
        'pages',
        ...contentEntries.value.map((entry) => entry.key).filter((key) => state.content[key])
      ],
      overwrite: state.overwrite,
      htmlConversion: state.htmlConversion,
      editor: pageEditor.value,
      users: Object.entries(state.authorMap).map(([sourceId, user]) => ({
        sourceId,
        userId: user.id
      })),
      log: addLog,
      onProgress: (value) => {
        state.progress = value
      }
    })
    state.phase = 'done'
  } catch (err) {
    addLog('error', err.message)
    state.phase = 'failed'
  }
}

async function closeSource() {
  if (source) {
    await source.close()
    source = null
  }
  index = null
}

/** Add a line to the log. `ProgressLog` keeps the panel at the bottom as it grows. */
function addLog(level, message) {
  state.log.push({
    ts: Temporal.Now.plainTimeISO().toString({ smallestUnit: 'second' }),
    level,
    message
  })
}

onBeforeUnmount(() => {
  closeSource()
})
</script>

<style scoped lang="scss">
/* The header and the elbow are `ImportWikijs2Overlay`'s, whose comments say why each line is there */
.import-header {
  flex-direction: column;
  align-items: stretch;
  position: relative;
}

body.body--light .import-header,
body.body--dark .import-header {
  border-bottom: 0;
  box-shadow: none;
}

.import-header::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background-color: $dark-6;
  transform: scaleY(calc(1 / var(--w-dpr, 1)));
  transform-origin: bottom;
}

body.body--dark .import-header::after {
  background-color: #000;
}

.content-child {
  --tree-line: rgb(0 0 0 / 0.16);

  position: relative;
  padding-left: 28px;

  &::before,
  &::after {
    content: '';
    position: absolute;
    left: 9px;
    background-color: var(--tree-line);
  }

  &::before {
    top: -12px;
    width: 1px;
    height: calc(100% + 12px);
  }

  &::after {
    top: 50%;
    width: 13px;
    height: 1px;
  }
}

.content-child--last::before {
  height: calc(50% + 12px);
}

body.body--dark .content-child {
  --tree-line: rgb(255 255 255 / 0.2);
}

/* -> A large wiki has hundreds of authors; the list scrolls rather than pushing Start off the page */
.authors-list {
  max-height: 360px;
  overflow-y: auto;
}
</style>
