<template>
  <!-- -> Dropping is taken anywhere on the page: a browser left to itself opens the file in its place -->
  <w-layout
    class="data-room-upload-page"
    @dragover.prevent="state.isDragging = canSend"
    @dragleave="onDragLeave"
    @drop.prevent="onDrop">
    <w-header class="site-header-wrap">
      <div class="site-header bg-header text-on-header">
        <w-toolbar class="flex-nowrap" style="height: 64px">
          <w-avatar v-if="siteStore.logoText" size="34px" square>
            <img :src="`/_site/current/logo`" alt="" />
          </w-avatar>
          <img v-else :src="`/_site/current/logo`" :alt="siteStore.title" style="height: 34px" />
          <div v-if="siteStore.logoText" class="text-h6 ml-3 truncate">{{ siteStore.title }}</div>
        </w-toolbar>
      </div>
    </w-header>
    <w-page-container>
      <w-page>
        <div v-if="state.status === `loading`" class="p-16 text-center">
          <w-spinner color="primary" size="40px" />
        </div>
        <div v-else class="data-room-upload-body">
          <w-card class="data-room-upload-card">
            <img :src="`/_assets/icons/${heading.icon}.svg`" alt="" width="72" height="72" />
            <h1 class="text-h6 mt-4">{{ heading.title }}</h1>
            <p class="text-body2 mt-2 opacity-70">{{ heading.hint }}</p>

            <template v-if="state.status === `open`">
              <div class="data-room-upload-drop" :class="{ 'is-over': state.isDragging }">
                <w-btn
                  unelevated
                  color="primary"
                  icon="la:cloud-upload-alt"
                  padding="sm lg"
                  :label="t(`dataRoom.upload.choose`)"
                  @click="filePicker.click()" />
                <div class="text-caption mt-2 opacity-60">{{ t('dataRoom.upload.drop') }}</div>
              </div>
              <input ref="filePicker" type="file" multiple class="hidden" @change="onPicked" />
              <ul class="data-room-upload-facts text-caption">
                <li v-for="fact of facts" :key="fact">{{ fact }}</li>
              </ul>
            </template>

            <div v-if="state.files.length > 0" class="data-room-upload-files" aria-live="polite">
              <div v-for="file of state.files" :key="file.id">
                <w-spinner v-if="file.status === `sending`" color="primary" size="20px" />
                <w-icon
                  v-else
                  :name="STATUS_ICONS[file.status].name"
                  :class="STATUS_ICONS[file.status].class"
                  size="20px" />
                <div class="min-w-0 flex-1">
                  <div class="truncate" :title="file.name">{{ file.name }}</div>
                  <div
                    class="text-caption"
                    :class="file.status === `failed` ? `text-negative` : `opacity-60`">
                    {{ statusLabel(file) }}
                  </div>
                </div>
              </div>
            </div>
          </w-card>
        </div>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import { filesize } from 'filesize'

import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage } from '@/helpers/apiError'
import { uploadSecret } from '@/helpers/dataRoomSecret'

import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/**
 * Where somebody outside answers a request for files, at `/p/<key>/upload#<secret>`: they send files to
 * a data room, and are told nothing of it, not even its name. The secret is all this page goes by. Who
 * is signed in, and whether they are in the room, makes no difference.
 *
 * It keeps clear of `stores/dataRoom.js`, which is the room's and brings the collaboration code along.
 */

const STATUS_ICONS = {
  waiting: { name: 'la:clock', class: 'opacity-60' },
  sent: { name: 'la:check-circle', class: 'text-positive' },
  failed: { name: 'la:exclamation-circle', class: 'text-negative' }
}

// STORES

const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const route = useRoute()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('dataRoom.upload.title'),
  titleTemplate: (title) => `${title} - ${siteStore.title}`
}))

// DATA

const state = reactive({
  /**
   * - `loading`
   * - `open` — files can be sent
   * - `complete` — as many as the link takes were sent, the last of them from here
   * - `closed` — the link does not work, or no longer. The server does not say why
   * - `error` — anything else; `errorMessage` says what
   */
  status: 'loading',
  errorMessage: '',
  /** What the server says of the request: `{ name, uploadsLeft, expiresAt, maxFileSize }`. */
  request: null,
  /** Every file picked, as `{ id, name, status, error }`: `waiting`, `sending`, `sent` or `failed`. */
  files: [],
  isDragging: false
})

const filePicker = ref(null)

/** The files still to send. Out of `state`, which would wrap them in proxies a form does not take. */
let queue = []
let isSending = false

/** Guards against an answer about a link that another one has replaced. */
let visit = 0

// COMPUTED

const canSend = computed(() => state.status === 'open')

const heading = computed(() => {
  switch (state.status) {
    case 'open':
      return {
        icon: 'ultraviolet-upload-to-the-cloud',
        title: t('dataRoom.upload.title'),
        hint: t('dataRoom.upload.hint', { site: siteStore.title })
      }
    case 'complete':
      return {
        icon: 'ultraviolet-upload-to-the-cloud',
        title: t('dataRoom.upload.complete'),
        hint: t('dataRoom.upload.completeHint')
      }
    case 'closed':
      return {
        icon: 'ultraviolet-expired',
        title: t('dataRoom.upload.closed'),
        hint: t('dataRoom.entry.deadLink')
      }
    default:
      return {
        icon: 'ultraviolet-expired',
        title: t('dataRoom.upload.failed'),
        hint: state.errorMessage
      }
  }
})

const facts = computed(() => {
  const { name, uploadsLeft, expiresAt, maxFileSize } = state.request
  return [
    t('dataRoom.upload.sentAs', { name }),
    ...(uploadsLeft === null ? [] : [t('dataRoom.upload.filesLeft', uploadsLeft)]),
    t('dataRoom.upload.maxSize', { size: size(maxFileSize) }),
    t('dataRoom.upload.until', { date: userStore.formatDateTime(t, expiresAt) })
  ]
})

// WATCHERS

// -> Another link can be pasted into a tab that is here already
watch([() => route.params.roomKey, uploadSecret], open, { immediate: true })

// METHODS

function size(bytes) {
  return filesize(bytes, { round: 0, standard: 'jedec' })
}

function statusLabel(file) {
  switch (file.status) {
    case 'waiting':
      return t('dataRoom.upload.waiting')
    case 'sending':
      return t('dataRoom.uploading')
    case 'sent':
      return t('dataRoom.upload.sent')
    default:
      return file.error
  }
}

function apiPath() {
  return `sites/${siteStore.id}/datarooms/${route.params.roomKey}/upload`
}

/** In a header, for the reason it was after the `#`: an address is logged. */
function headers() {
  return { 'x-upload-token': uploadSecret.value.secret }
}

async function open() {
  const token = ++visit
  queue = []
  Object.assign(state, { status: 'loading', request: null, files: [] })
  if (!route.params.roomKey || uploadSecret.value?.key !== route.params.roomKey) {
    state.status = 'closed'
    return
  }
  try {
    const request = await answered(API_CLIENT.get(apiPath(), { headers: headers() }))
    if (token === visit) {
      Object.assign(state, { status: 'open', request })
    }
  } catch (err) {
    if (token === visit) {
      state.status = err.response?.status === 404 ? 'closed' : 'error'
      state.errorMessage = apiErrorMessage(err)
    }
  }
}

function onPicked(event) {
  const files = [...event.target.files]
  // -> So that picking the same file again is a change
  event.target.value = ''
  add(files)
}

function onDragLeave(event) {
  // -> Out of the window, rather than from one element of the page onto another
  if (!event.relatedTarget) {
    state.isDragging = false
  }
}

function onDrop(event) {
  state.isDragging = false
  if (canSend.value) {
    add([...event.dataTransfer.files])
  }
}

function add(files) {
  const { maxFileSize } = state.request
  for (const file of files) {
    const id = crypto.randomUUID()
    const isTooLarge = file.size > maxFileSize
    state.files.push({
      id,
      name: file.name,
      status: isTooLarge ? 'failed' : 'waiting',
      error: isTooLarge ? t('dataRoom.upload.tooLarge', { size: size(maxFileSize) }) : ''
    })
    if (!isTooLarge) {
      queue.push({ id, file })
    }
  }
  send()
}

/** One after the other, each saying for itself how it went, and one notice for all that were sent. */
async function send() {
  if (isSending) {
    return
  }
  isSending = true
  const sent = []
  while (queue.length > 0) {
    const token = visit
    const { id, file } = queue.shift()
    const entry = state.files.find((candidate) => candidate.id === id)
    if (!canSend.value) {
      Object.assign(entry, { status: 'failed', error: t('dataRoom.upload.tooMany') })
      continue
    }
    entry.status = 'sending'
    try {
      const body = new FormData()
      body.append('file', file, file.name)
      await answered(
        API_CLIENT.post(apiPath(), {
          headers: headers(),
          body,
          // -> An upload takes as long as the visitor's connection does
          timeout: false
        })
      )
      entry.status = 'sent'
      sent.push(file.name)
      if (
        token === visit &&
        state.request.uploadsLeft !== null &&
        --state.request.uploadsLeft < 1
      ) {
        state.status = 'complete'
      }
    } catch (err) {
      const isClosed = err.response?.status === 404
      Object.assign(entry, {
        status: 'failed',
        error: isClosed ? t('dataRoom.upload.tooMany') : apiErrorMessage(err)
      })
      if (token === visit && isClosed) {
        state.status = 'closed'
      }
    }
  }
  isSending = false
  if (sent.length > 0) {
    notify({
      type: 'positive',
      message: t('dataRoom.upload.sentNotice', { name: sent[0], count: sent.length }, sent.length)
    })
  }
}
</script>

<style lang="scss">
/* -> As `DataRoomLayout.vue`, which this page does without */
body.body--dark {
  background-color: $dark-6;
}
</style>

<style scoped lang="scss">
.data-room-upload-body {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 8vh 16px;
}

.data-room-upload-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 520px;
  max-width: 100%;
  padding: 2.5rem 2rem;
  text-align: center;

  h1,
  p {
    margin-bottom: 0;
  }
}

.data-room-upload-drop {
  width: 100%;
  margin-top: 1.5rem;
  padding: 1.75rem 1rem;
  border: 2px dashed color-mix(in srgb, currentColor 25%, transparent);
  border-radius: 8px;

  &.is-over {
    border-color: var(--color-primary);
    background-color: color-mix(in srgb, var(--color-primary) 10%, transparent);
  }
}

.data-room-upload-facts {
  margin: 1rem 0 0;
  padding: 0;
  list-style: none;
  opacity: 0.7;
}

.data-room-upload-files {
  width: 100%;
  margin-top: 1.5rem;
  text-align: start;

  > div {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 4px;
    border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  }
}
</style>
