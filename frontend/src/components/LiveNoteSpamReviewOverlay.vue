<template>
  <w-layout view="hHh lpR fFf" container>
    <w-header class="card-header">
      <div class="flex flex-1 items-center px-4 py-2">
        <w-icon name="img:/_assets/icons/ultraviolet-scan.svg" left size="md" />
        <div>
          <span>{{ t('admin.utilities.liveNoteSpam') }}</span>
          <div class="text-caption">
            {{ t('admin.utilities.liveNoteSpamReview.subtitle') }}
          </div>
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
    </w-header>
    <w-page-container>
      <w-page class="p-4 flex flex-col gap-4">
        <!-- ----------------------- -->
        <!-- Report of the last purge -->
        <!-- ----------------------- -->
        <w-card v-if="state.report">
          <w-card-header>{{ t('admin.utilities.liveNoteSpamReview.reportTitle') }}</w-card-header>
          <w-card-section class="pt-0">
            <p class="text-body2 mb-2">{{ state.report.summary }}</p>
            <p v-if="state.report.failedNotes > 0" class="text-body2 text-negative mb-2">
              {{
                t(
                  'admin.utilities.liveNoteSpamReview.failedNotes',
                  { count: state.report.failedNotes },
                  state.report.failedNotes
                )
              }}
            </p>
            <pre class="spam-report" v-text="state.report.text" />
          </w-card-section>
          <w-card-actions>
            <w-btn
              flat
              color="grey"
              padding="xs md"
              :label="t('common.actions.close')"
              @click="dismissReport" />
            <w-space />
            <w-btn
              class="acrylic-btn"
              flat
              icon="la:copy"
              color="primary"
              padding="xs md"
              :label="t('common.actions.copy')"
              @click="copyReport" />
            <w-btn
              unelevated
              icon="la:download"
              color="primary"
              padding="xs md"
              :label="t('common.actions.download')"
              @click="downloadReport" />
          </w-card-actions>
        </w-card>

        <!-- ----------------------- -->
        <!-- Which site, what is marked, and what to do with it -->
        <!-- ----------------------- -->
        <w-card>
          <div class="flex flex-wrap items-center gap-2 px-4 py-3">
            <!--
              The overlay's own choice rather than the sidebar's, which it only starts from: the
              review is about one site's notes, and changing site here should not move the rest of
              the admin area with it.
            -->
            <w-select
              v-model="state.siteId"
              class="spam-site-select"
              :options="adminStore.sites"
              option-value="id"
              option-label="title"
              emit-value
              map-options
              options-dense
              dense
              hide-bottom-space
              :disable="state.purging"
              :aria-label="t('admin.utilities.liveNoteSpamReview.site')" />
            <w-separator vertical class="mx-2" />
            <w-icon name="la:flag" :class="markedCount > 0 ? 'text-negative' : 'text-grey'" />
            <strong>{{
              t(
                'admin.utilities.liveNoteSpamReview.markedCount',
                { count: markedCount },
                markedCount
              )
            }}</strong>
            <w-btn
              v-if="markedCount > 0"
              flat
              size="sm"
              color="grey"
              :label="t('common.actions.clear')"
              @click="clearMarks" />
            <w-space />
            <w-btn
              class="acrylic-btn"
              flat
              icon="la:trash-alt"
              color="negative"
              :disabled="markedCount < 1 || state.purging"
              :label="t('admin.utilities.liveNoteSpamReview.deleteNotes')"
              @click="purge(false)" />
            <w-btn
              unelevated
              icon="la:user-slash"
              color="negative"
              :disabled="markedCount < 1 || state.purging"
              :label="t('admin.utilities.liveNoteSpamReview.deleteNotesBan')"
              @click="purge(true)" />
          </div>
        </w-card>

        <!-- ----------------------- -->
        <!-- Notes -->
        <!-- ----------------------- -->
        <w-banner
          v-if="state.notes.length < 1 && !state.loading"
          rounded
          :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
          {{ t('admin.utilities.liveNoteSpamReview.none') }}
        </w-banner>
        <w-card v-else>
          <w-table
            :rows="state.notes"
            :columns="columns"
            row-key="id"
            flat
            :loading="state.loading"
            :row-class="rowClass">
            <template #body-cell-title="props">
              <w-td :props="props">
                <span v-if="props.value" class="font-medium break-words">{{ props.value }}</span>
                <span v-else class="text-grey italic">{{
                  t('admin.utilities.liveNoteSpamReview.untitled')
                }}</span>
              </w-td>
            </template>
            <template #body-cell-excerpt="props">
              <w-td :props="props">
                <!--
                  Plain text, never rendered: what is being judged may be anything at all, and a
                  link in it should be read, not followed.
                -->
                <button
                  type="button"
                  class="note-excerpt"
                  :title="t('admin.utilities.liveNoteSpamReview.viewContent')"
                  @click="viewContent(props.row)">
                  {{ props.value }}
                </button>
              </w-td>
            </template>
            <template #body-cell-creator="props">
              <w-td :props="props">
                <template v-if="props.value">
                  <div class="flex items-center gap-1">
                    <strong class="break-words">{{ props.value.name }}</strong>
                    <w-chip
                      v-if="!props.value.isActive"
                      square
                      size="sm"
                      color="grey-7"
                      text-color="white"
                      :label="t('admin.utilities.liveNoteSpamReview.inactive')" />
                  </div>
                  <small class="text-grey break-all">{{ props.value.email }}</small>
                </template>
                <span v-else class="text-grey italic">{{
                  t('admin.utilities.liveNoteSpamReview.accountGone')
                }}</span>
              </w-td>
            </template>
            <template #body-cell-path="props">
              <w-td :props="props">
                <span class="font-mono text-sm break-all">{{ props.value }}</span>
              </w-td>
            </template>
            <template #body-cell-createdAt="props">
              <w-td :props="props">
                <div>{{ userStore.formatDateTime(t, props.value) }}</div>
                <small class="text-grey">{{ relativeDate(props.value) }}</small>
              </w-td>
            </template>
            <template #body-cell-actions="props">
              <w-td :props="props">
                <w-btn
                  v-if="state.marked[props.row.id]"
                  unelevated
                  size="sm"
                  color="negative"
                  icon="la:flag"
                  :label="t('admin.utilities.liveNoteSpamReview.marked')"
                  :aria-pressed="true"
                  @click="toggleMark(props.row)" />
                <w-btn
                  v-else
                  class="acrylic-btn"
                  flat
                  size="sm"
                  color="negative"
                  icon="la:flag"
                  :label="t('admin.utilities.liveNoteSpamReview.markAsSpam')"
                  :aria-pressed="false"
                  @click="toggleMark(props.row)" />
              </w-td>
            </template>
          </w-table>
        </w-card>
        <div v-if="totalPages > 1" class="flex items-center justify-center">
          <w-pagination
            v-model="state.page"
            :max="totalPages"
            :max-pages="9"
            boundary-numbers
            direction-links />
        </div>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, onMounted, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { fileSave } from 'browser-fs-access'

import { useDark } from '@/composables/dark'
import { confirm, dialog } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { copyToClipboard } from '@/helpers/clipboard'
import { relativeDate } from '@/helpers/datetime'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import PageVersionSourceDialog from '@/components/PageVersionSourceDialog.vue'

/**
 * Review a site's live notes for spam, and delete what is marked — banning whoever created it, if
 * asked.
 *
 * The notes are listed newest first, a page at a time, from `GET …/notes/_review`. Marks are kept
 * here rather than on the server, keyed by note id and carried across pages, so a moderator can go
 * through several pages and act once. The purge (`POST …/notes/_review/purge`) answers with what it
 * did, and that becomes the report shown at the top: a plain text record of every note deleted and
 * every account banned, with the addresses the audit log has seen it use, for blocking the same
 * people in other systems.
 *
 * Which site is reviewed is picked here, starting from the admin area's current one. The routes take
 * `manage:system`, since the listing carries every note's key — see the live notes rule.
 */

// COMPOSABLES

const dark = useDark()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// CONSTANTS

const PAGE_SIZE = 25

// DATA

const state = reactive({
  /** The site being reviewed. Starts as the admin area's current one, then is the overlay's own. */
  siteId: adminStore.currentSiteId,
  notes: [],
  total: 0,
  page: 1,
  loading: false,
  purging: false,
  /** The notes marked as spam, by id: `{ id, title, path, creator }`, on any page. */
  marked: {},
  /** The last purge's report: `{ summary, text, failedNotes, fileName }`, until it is closed. */
  report: null
})

// COMPUTED

const siteId = computed(() => state.siteId)

const siteTitle = computed(
  () => adminStore.sites.find((site) => site.id === siteId.value)?.title ?? ''
)

const totalPages = computed(() => Math.max(1, Math.ceil(state.total / PAGE_SIZE)))

const markedCount = computed(() => Object.keys(state.marked).length)

const columns = computed(() => [
  {
    label: t('admin.utilities.liveNoteSpamReview.field.title'),
    align: 'left',
    field: 'title',
    name: 'title',
    style: 'width: 200px'
  },
  {
    label: t('admin.utilities.liveNoteSpamReview.field.content'),
    align: 'left',
    field: 'excerpt',
    name: 'excerpt'
  },
  {
    label: t('admin.utilities.liveNoteSpamReview.field.user'),
    align: 'left',
    field: 'creator',
    name: 'creator',
    style: 'width: 220px'
  },
  {
    label: t('admin.utilities.liveNoteSpamReview.field.path'),
    align: 'left',
    field: notePath,
    name: 'path',
    style: 'width: 200px'
  },
  {
    label: t('admin.utilities.liveNoteSpamReview.field.createdAt'),
    align: 'left',
    field: 'createdAt',
    name: 'createdAt',
    style: 'width: 180px'
  },
  {
    label: '',
    align: 'right',
    field: 'id',
    name: 'actions',
    style: 'width: 180px; white-space: nowrap'
  }
])

// METHODS

function close() {
  adminStore.$patch({ overlay: '' })
}

function notePath(note) {
  return `/n/${note.key}`
}

function rowClass(note) {
  return state.marked[note.id] ? 'spam-row--marked' : ''
}

async function load() {
  if (!siteId.value) {
    return
  }
  state.loading = true
  try {
    const resp = await API_CLIENT.get(`sites/${siteId.value}/notes/_review`, {
      searchParams: { page: state.page, limit: PAGE_SIZE }
    }).json()
    state.notes = resp?.notes ?? []
    state.total = resp?.total ?? 0
    // -> A purge can leave the page past the end; step back to the last one that has anything
    if (state.notes.length < 1 && state.page > 1 && state.total > 0) {
      state.page = totalPages.value
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.utilities.liveNoteSpamReview.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading = false
}

function toggleMark(note) {
  if (state.marked[note.id]) {
    delete state.marked[note.id]
  } else {
    state.marked[note.id] = {
      id: note.id,
      title: note.title,
      path: notePath(note),
      creator: note.creator
    }
  }
}

function clearMarks() {
  state.marked = {}
}

async function viewContent(note) {
  loading.show()
  try {
    const resp = await API_CLIENT.get(`sites/${siteId.value}/notes/_review/${note.id}`).json()
    dialog({
      component: PageVersionSourceDialog,
      componentProps: {
        title: resp.title || t('admin.utilities.liveNoteSpamReview.untitled'),
        content: resp.content ?? '',
        date: userStore.formatDateTime(t, resp.createdAt)
      }
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.utilities.liveNoteSpamReview.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  loading.hide()
}

/**
 * Delete every marked note, and with `banUsers` deactivate the accounts that created them. Confirmed
 * first, and coloured as a destruction: neither a note nor its history can be brought back.
 */
function purge(banUsers) {
  const notes = Object.values(state.marked)
  const count = notes.length
  const users = new Set(notes.flatMap((note) => (note.creator ? [note.creator.id] : []))).size
  confirm({
    title: banUsers
      ? t('admin.utilities.liveNoteSpamReview.deleteNotesBan')
      : t('admin.utilities.liveNoteSpamReview.deleteNotes'),
    message: banUsers
      ? t('admin.utilities.liveNoteSpamReview.confirmDeleteBan', { count, users }, count)
      : t('admin.utilities.liveNoteSpamReview.confirmDelete', { count }, count),
    caption: banUsers
      ? t('admin.utilities.liveNoteSpamReview.confirmBanWarn')
      : t('admin.utilities.liveNoteSpamReview.confirmDeleteWarn'),
    cancel: true,
    persistent: true,
    color: 'negative',
    okLabel: t('common.actions.proceed')
  }).onOk(async () => {
    state.purging = true
    loading.show()
    try {
      // -> No timeout: each note's images are deleted from wherever the site stores them
      const resp = await API_CLIENT.post(`sites/${siteId.value}/notes/_review/purge`, {
        json: { noteIds: notes.map((note) => note.id), banUsers },
        timeout: false
      }).json()
      state.report = buildReport(resp, banUsers)
      state.marked = {}
      notify({ type: 'positive', message: state.report.summary })
      await load()
    } catch (err) {
      notify({
        type: 'negative',
        message: t('admin.utilities.liveNoteSpamReview.purgeFailed'),
        caption: apiErrorMessage(err)
      })
    }
    loading.hide()
    state.purging = false
  })
}

/**
 * The purge's answer as a plain text record. Instants are written in UTC, as ISO 8601, so the report
 * reads the same wherever it is pasted; fields are separated by ` | ` so a line is easy to split.
 */
function buildReport(resp, banUsers) {
  const deleted = resp?.deletedNotes ?? []
  const banned = resp?.bannedUsers ?? []
  const skipped = resp?.skippedUsers ?? []
  const now = Temporal.Now.instant()
  const stamp = now.toString({ smallestUnit: 'second' })
  const utc = (iso) => Temporal.Instant.from(iso).toString({ smallestUnit: 'second' })
  // -> Put together here: a `|` inside a message is vue-i18n's plural separator
  const legend = (fields) =>
    `# ${fields.map((field) => t(`admin.utilities.liveNoteSpamReview.report.col.${field}`)).join(' | ')}`

  const lines = [
    t('admin.utilities.liveNoteSpamReview.report.heading'),
    `${t('admin.utilities.liveNoteSpamReview.report.site')}: ${siteTitle.value} (${siteId.value})`,
    `${t('admin.utilities.liveNoteSpamReview.report.date')}: ${stamp}`,
    `${t('admin.utilities.liveNoteSpamReview.report.by')}: ${userStore.name} <${userStore.email}>`,
    '',
    `${t('admin.utilities.liveNoteSpamReview.report.deletedNotes')} (${deleted.length})`,
    legend(['path', 'title', 'createdUtc']),
    ...deleted.map((note) => `${note.path} | ${note.title || '-'} | ${utc(note.createdAt)}`)
  ]
  if (banUsers) {
    lines.push(
      '',
      `${t('admin.utilities.liveNoteSpamReview.report.bannedUsers')} (${banned.length})`,
      legend(['id', 'name', 'email', 'ips']),
      ...banned.map(
        (user) => `${user.id} | ${user.name} | ${user.email} | ${user.ips?.join(', ') || '-'}`
      )
    )
    if (skipped.length > 0) {
      lines.push(
        '',
        `${t('admin.utilities.liveNoteSpamReview.report.skippedUsers')} (${skipped.length})`,
        ...skipped.map(
          (user) =>
            `${user.id} | ${user.name} | ${user.email} | ${t(`admin.utilities.liveNoteSpamReview.skipReason.${user.reason}`)}`
        )
      )
    }
  }

  const summary = banUsers
    ? t(
        'admin.utilities.liveNoteSpamReview.purgedBan',
        { count: deleted.length, users: banned.length },
        deleted.length
      )
    : t('admin.utilities.liveNoteSpamReview.purged', { count: deleted.length }, deleted.length)

  return {
    summary,
    text: `${lines.join('\n')}\n`,
    failedNotes: resp?.failedNotes ?? 0,
    fileName: `live-note-spam-${stamp.replaceAll(':', '-')}.txt`
  }
}

function dismissReport() {
  state.report = null
}

async function copyReport() {
  try {
    await copyToClipboard(state.report.text)
    notify({ type: 'positive', message: t('admin.utilities.liveNoteSpamReview.reportCopied') })
  } catch (err) {
    notify({ type: 'negative', message: err.message })
  }
}

async function downloadReport() {
  try {
    await fileSave(new Blob([state.report.text], { type: 'text/plain' }), {
      fileName: state.report.fileName,
      extensions: ['.txt']
    })
  } catch (err) {
    // -> Dismissing the save picker is not a failure
    if (err.name !== 'AbortError') {
      notify({ type: 'negative', message: err.message })
    }
  }
}

// WATCHERS

watch(() => state.page, load)

// -> Marks belong to the site they were made on, and so does the page number. The report stays: it
//    names its own site, and may not have been saved yet
watch(siteId, () => {
  state.marked = {}
  if (state.page === 1) {
    load()
  } else {
    state.page = 1
  }
})

// MOUNTED

onMounted(load)
</script>

<style scoped lang="scss">
.spam-site-select {
  min-width: 220px;
}

.note-excerpt {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.8125rem;
  line-height: 1.4;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    color: $primary;
    text-decoration: underline;
  }
}

:deep(.spam-row--marked) {
  background-color: rgb(193 0 21 / 0.07);
}

body.body--dark :deep(.spam-row--marked) {
  background-color: rgb(255 82 82 / 0.12);
}

.spam-report {
  max-height: 40vh;
  overflow: auto;
  padding: 0.75rem 1rem;
  border-radius: 4px;
  background-color: $dark-6;
  color: #fff;
  font-family: 'Roboto Mono', monospace;
  font-size: 0.8rem;
  line-height: 1.5;
  white-space: pre;
}
</style>
