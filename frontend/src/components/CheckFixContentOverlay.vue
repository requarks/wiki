<template>
  <w-layout view="hHh lpR fFf" container>
    <!-- -> The bar and its progress strip are one header, as in `ImportWikijs2Overlay`, which says why -->
    <w-header class="card-header fixes-header">
      <div class="flex items-center px-4 py-2">
        <w-icon name="img:/_assets/icons/ultraviolet-validation.svg" left size="md" />
        <div>
          <span>{{ t('admin.utilities.checkFixContent') }}</span>
          <div class="text-caption">{{ t('admin.utilities.contentFixes.subtitle') }}</div>
        </div>
        <w-space />
        <w-btn
          class="mr-2"
          flat
          rounded
          color="white"
          :aria-label="t(`common.actions.viewDocs`)"
          icon="la:question-circle"
          :href="siteStore.docsBase + `/admin/utilities`"
          target="_blank"
          type="a" />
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
        :aria-label="t('admin.utilities.contentFixes.progress')" />
    </w-header>
    <w-page-container>
      <w-page class="p-4">
        <div class="grid grid-cols-12 gap-4 items-start">
          <!-- ----------------------- -->
          <!-- What to check -->
          <!-- ----------------------- -->
          <div class="col-span-12 lg:col-span-5 flex flex-col gap-4">
            <w-card class="pb-2">
              <w-card-header>{{ t('admin.utilities.contentFixes.source') }}</w-card-header>
              <w-item>
                <blueprint-icon icon="website" />
                <w-item-section>
                  <w-item-label>{{ t('admin.utilities.contentFixes.site') }}</w-item-label>
                  <w-item-label caption>{{
                    t('admin.utilities.contentFixes.siteHint')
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
                    :aria-label="t('admin.utilities.contentFixes.site')" />
                </w-item-section>
              </w-item>
            </w-card>

            <w-card class="pb-2">
              <w-card-header>{{ t('admin.utilities.contentFixes.whatToFix') }}</w-card-header>
              <!--
                One row a fix, laid out as the site row above it with the checkbox where its icon is,
                so the labels line up. `tag="label"` makes the whole row toggle the box: a label
                forwards its clicks to the button `WCheckbox` renders.
              -->
              <template v-for="(entry, idx) of fixEntries" :key="entry.key">
                <w-separator v-if="idx > 0" class="my-2" inset />
                <w-item :tag="isBusy ? null : 'label'">
                  <w-item-section avatar>
                    <w-checkbox
                      v-model="state.fixes[entry.key]"
                      color="primary"
                      :disabled="isBusy"
                      :aria-label="entry.label" />
                  </w-item-section>
                  <w-item-section>
                    <w-item-label>{{ entry.label }}</w-item-label>
                    <w-item-label caption>{{ entry.hint }}</w-item-label>
                  </w-item-section>
                </w-item>
              </template>
              <div class="px-4 pt-3 pb-2 text-caption text-grey-7 dark:text-grey-5">
                {{ t('admin.utilities.contentFixes.fixesCaption') }}
              </div>
            </w-card>

            <!--
              Spelt out in the slot rather than through `icon`/`label`, for the reason given on the
              2.x import's own button: `WBtn`'s `loading` would hide the label, and the label is what
              says which of the two this button currently does.
            -->
            <w-btn
              unelevated
              size="lg"
              class="w-full"
              :color="isRunning ? 'negative' : 'positive'"
              text-color="white"
              :disabled="state.phase === 'starting' || (!isRunning && !canStart)"
              @click="toggleRun">
              <w-icon :name="isRunning ? 'la:stop-circle' : 'la:play-circle'" class="shrink-0" />
              <span>{{
                isRunning
                  ? t('admin.utilities.contentFixes.stop')
                  : t('admin.utilities.contentFixes.start')
              }}</span>
            </w-btn>
          </div>

          <!-- ----------------------- -->
          <!-- Progress log -->
          <!-- ----------------------- -->
          <div class="col-span-12 lg:col-span-7">
            <w-card>
              <w-card-header>{{ t('admin.utilities.contentFixes.progress') }}</w-card-header>
              <div class="p-4 pt-0">
                <progress-log
                  :entries="state.log"
                  :empty-text="t('admin.utilities.contentFixes.progressEmpty')" />
              </div>
            </w-card>
          </div>
        </div>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import ProgressLog from '@/components/ProgressLog.vue'
import { apiErrorMessage } from '@/helpers/apiError'
import { renderSource } from '@/renderers/source'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'

/**
 * Check a site's pages for what an older wiki left in them, and fix it.
 *
 * What each fix does is the server's to say (`backend/helpers/contentFixes.ts`): this screen only
 * drives the run and renders. `POST /system/content-fixes` lists the pages and hands out the run's id,
 * `preview` says what the fixes would do to a batch of them — the new source included — and each
 * page that changes is rendered here and saved through `PUT /system/content-fixes/:pageId`, which
 * works the fixes out again for itself and takes only the render from this browser. Rendering here is
 * what Rerender All Pages does too, and for the same reason: the renderer is the frontend's.
 *
 * Every save carries the same run id, which is what lets a git storage target publish the whole run
 * as one commit. Stopping is not asking again: what was saved stays saved, and nothing on the server
 * is waiting to be told.
 */

/** Pages checked per request — the most `preview` takes. */
const BATCH_SIZE = 50

/** Lines the log keeps before it starts dropping the oldest routine ones, as for Rerender All Pages. */
const MAX_LOG_LINES = 5000

/** The fixes, in the order they are offered — the server applies them in an order of its own. */
const FIX_KEYS = [
  'tags',
  'admonitions',
  'tabsets',
  'drawio',
  'katex',
  'kroki',
  'mermaid',
  'plantuml'
]

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()

// I18N

const { t, locale } = useI18n()

// DATA

const state = reactive({
  /** Defaults to whichever site the admin area is already pointed at. */
  siteId: adminStore.currentSiteId,
  /** All off: every one of them rewrites pages, and nothing should until somebody says which. */
  fixes: Object.fromEntries(FIX_KEYS.map((key) => [key, false])),
  /** `{ ts, level, message, location?, url? }` — see `ProgressLog`. */
  log: [],
  /** `idle`, `starting`, `running`, then `done`, `stopped` or `failed`. */
  phase: 'idle',
  /** 0..1 */
  progress: 0
})

/** Asked between pages, as in Rerender All Pages: nothing draws it, and the loop reads it at once. */
let stopRequested = false

// COMPUTED

const isRunning = computed(() => state.phase === 'running')

/** Whether the form describes a run in progress, and so has to stay as it is. */
const isBusy = computed(() => state.phase === 'starting' || state.phase === 'running')

/** As for the import: the strip is for watching a run, and for how far a failed one got. */
const showProgress = computed(() => state.phase === 'running' || state.phase === 'failed')

const siteOptions = computed(() =>
  adminStore.sites.map((site) => ({ value: site.id, label: site.title }))
)

const fixEntries = computed(() =>
  FIX_KEYS.map((key) => ({
    key,
    label: t(`admin.utilities.contentFixes.fixes.${key}`),
    hint: t(`admin.utilities.contentFixes.fixes.${key}Hint`)
  }))
)

const selectedFixes = computed(() => FIX_KEYS.filter((key) => state.fixes[key]))

const canStart = computed(() => Boolean(state.siteId) && selectedFixes.value.length > 0)

// METHODS

function close() {
  adminStore.$patch({ overlay: '' })
}

/** Push a line, and hand back the reactive copy of it so a step can finish its own line in place. */
function addLog(level, message, extra = {}) {
  state.log.push({
    ts: Temporal.Now.plainTimeISO().toString({ smallestUnit: 'second' }),
    level,
    message,
    ...extra
  })
  trimLog()
  return state.log.at(-1)
}

/** Drop the oldest routine lines past `MAX_LOG_LINES`, keeping every warning and error. */
function trimLog() {
  while (state.log.length > MAX_LOG_LINES) {
    const idx = state.log.findIndex((entry) => entry.level === 'info' || entry.level === 'success')
    if (idx < 0) {
      return
    }
    state.log.splice(idx, 1)
  }
}

/** One sub-task, as a line finished in place with how it went: `↳ Saving… done in 12 ms`. */
function startStep(message, indent = '  ↳ ') {
  const label = `${indent}${message}…`
  const entry = addLog('info', label)
  const started = performance.now()
  return {
    elapsed: () => Math.round(performance.now() - started),
    finish(detail, level = 'info') {
      entry.level = level
      entry.message = `${label} ${detail}`
    }
  }
}

/** What was done to a page, as its line in the log says it: the reason its version records. */
function fixesDone(applied) {
  const done = applied.map((fix) => t(`admin.utilities.contentFixes.reasons.${fix}`))
  try {
    return new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(done)
  } catch {
    return done.join(', ')
  }
}

/**
 * Render one page here if its source changed, and have the server save it. Never throws: a page that
 * fails is the page's problem, and the rest of the run goes on.
 *
 * @returns `fixed`, `failed` or `skipped`
 */
async function fixPage(page, { runId, siteId, fixes }) {
  addLog('info', fixesDone(page.applied), {
    location: `${page.locale}/${page.path}`,
    url: page.url
  })
  if (page.isEditLocked) {
    addLog('warn', `  ↳ ${t('admin.utilities.contentFixes.logLocked')}`)
    return 'skipped'
  }

  let render
  if (page.content !== undefined) {
    const rendering = startStep(t('admin.utilities.contentFixes.logRendering'))
    try {
      render = await renderSource(page.content, page.config, {
        pagePath: page.path,
        pageExtensions: page.pageExtensions,
        editor: page.editor,
        proseOnly: page.proseOnly
      })
      rendering.finish(t('admin.utilities.contentFixes.logRendered', { ms: rendering.elapsed() }))
    } catch (err) {
      rendering.finish(
        t('admin.utilities.contentFixes.logFailed', { message: err.message }),
        'error'
      )
      return 'failed'
    }
  }

  const saving = startStep(t('admin.utilities.contentFixes.logSaving'))
  try {
    const resp = await API_CLIENT.put(`system/content-fixes/${page.id}`, {
      json: { siteId, runId, fixes, contentHash: page.contentHash, render }
    }).json()
    if (!resp?.changed) {
      saving.finish(t('admin.utilities.contentFixes.logUnchanged'), 'warn')
      return 'skipped'
    }
    saving.finish(t('admin.utilities.contentFixes.logSaved', { ms: saving.elapsed() }))
    return 'fixed'
  } catch (err) {
    const messages = {
      404: 'admin.utilities.contentFixes.logSkippedGone',
      409: 'admin.utilities.contentFixes.logSkippedChanged',
      423: 'admin.utilities.contentFixes.logLocked'
    }
    const key = messages[err.response?.status]
    if (key) {
      saving.finish(t(key), 'warn')
      return 'skipped'
    }
    saving.finish(
      t('admin.utilities.contentFixes.logFailed', { message: apiErrorMessage(err) }),
      'error'
    )
    return 'failed'
  }
}

async function startRun() {
  stopRequested = false
  state.phase = 'starting'
  state.progress = 0
  state.log = []
  const runStarted = performance.now()
  // -> Read once: the form is locked for the run, but the run should not depend on that
  const siteId = state.siteId
  const fixes = [...selectedFixes.value]
  const site = adminStore.sites.find((item) => item.id === siteId)

  try {
    addLog('info', t('admin.utilities.contentFixes.logStarted', { site: site?.title ?? siteId }))
    const listing = startStep(t('admin.utilities.contentFixes.logListing'))
    const resp = await API_CLIENT.post('system/content-fixes', { json: { siteId, fixes } }).json()
    const pages = resp?.pages ?? []
    listing.finish(
      t('admin.utilities.contentFixes.logListed', { pages: pages.length, ms: listing.elapsed() })
    )
    // -> Before anything is saved, so that whoever runs it can stop and look at the rules first
    for (const conflict of resp?.tagRuleConflicts ?? []) {
      addLog('warn', t('admin.utilities.contentFixes.logRuleConflict', conflict))
    }
    state.phase = 'running'

    const run = { runId: resp.runId, siteId, fixes }
    const counts = { fixed: 0, failed: 0, skipped: 0 }
    let checked = 0
    for (let idx = 0; idx < pages.length && !stopRequested; idx += BATCH_SIZE) {
      const batch = pages.slice(idx, idx + BATCH_SIZE)
      const checking = startStep(
        t('admin.utilities.contentFixes.logBatch', {
          from: idx + 1,
          to: idx + batch.length,
          total: pages.length
        }),
        ''
      )
      let previews
      try {
        const preview = await API_CLIENT.post('system/content-fixes/preview', {
          json: { siteId, ids: batch.map((page) => page.id), fixes }
        }).json()
        previews = preview?.pages ?? []
      } catch (err) {
        checking.finish(
          t('admin.utilities.contentFixes.logFailed', { message: apiErrorMessage(err) }),
          'error'
        )
        throw err
      }
      checking.finish(
        t('admin.utilities.contentFixes.logBatchResult', {
          count: previews.length,
          ms: checking.elapsed()
        })
      )
      for (const [pageIdx, page] of previews.entries()) {
        if (stopRequested) {
          break
        }
        counts[await fixPage(page, run)]++
        state.progress = (idx + (batch.length * (pageIdx + 1)) / previews.length) / pages.length
      }
      if (!stopRequested) {
        checked += batch.length
        state.progress = checked / pages.length
      }
    }

    const seconds = Math.round((performance.now() - runStarted) / 100) / 10
    if (checked < pages.length) {
      state.phase = 'stopped'
      addLog(
        'warn',
        t('admin.utilities.contentFixes.logStopped', {
          checked,
          total: pages.length,
          fixed: counts.fixed,
          seconds
        })
      )
    } else {
      state.phase = 'done'
      const total = counts.fixed + counts.failed + counts.skipped
      addLog(
        counts.failed > 0 ? 'warn' : 'success',
        total > 0
          ? t('admin.utilities.contentFixes.logFinished', {
              ...counts,
              total: pages.length,
              seconds
            })
          : t('admin.utilities.contentFixes.logNothing', { total: pages.length, seconds })
      )
    }
  } catch (err) {
    // -> Only the listing and the batches get here: a page of its own never throws out of `fixPage`
    addLog('error', apiErrorMessage(err))
    state.phase = 'failed'
  }
}

/** Takes effect once the page in hand is finished; nothing on the server needs telling. */
function stopRun() {
  stopRequested = true
}

function toggleRun() {
  if (isRunning.value) {
    stopRun()
  } else {
    startRun()
  }
}

// -> Closing the overlay mid-run ends it, rather than leaving a loop fixing pages for nobody
onBeforeUnmount(stopRun)
</script>

<style scoped lang="scss">
/* The header is `ImportWikijs2Overlay`'s, whose comments say why each line is there */
.fixes-header {
  flex-direction: column;
  align-items: stretch;
  position: relative;
}

body.body--light .fixes-header,
body.body--dark .fixes-header {
  border-bottom: 0;
  box-shadow: none;
}

.fixes-header::after {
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

body.body--dark .fixes-header::after {
  background-color: #000;
}
</style>
