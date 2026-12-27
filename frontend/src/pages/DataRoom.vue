<template>
  <w-page
    class="flex h-full min-h-0 flex-col"
    :class="{ 'has-notice': dataRoomStore.status === `ready` && dataRoomStore.expiresSoon }">
    <data-room-entry
      v-if="state.secret || dataRoomStore.status !== `ready`"
      v-show="!isBusy"
      :key="`${route.params.roomKey}:${dataRoomStore.status}`"
      :status="dataRoomStore.status"
      :secret="state.secret"
      :needs-password="state.needsPassword"
      :is-dead-link="state.isDeadLink"
      @entered="onEntered" />
    <div v-if="isBusy" class="page-placeholder">
      <w-spinner color="primary" size="48px" />
    </div>
    <template v-else-if="dataRoomStore.status === `ready` && !state.secret">
      <div v-if="dataRoomStore.expiresSoon" class="data-room-notice">
        <w-icon name="la:clock" size="18px" />
        <span class="min-w-0 flex-1">{{
          t('dataRoom.expiry.banner', {
            date: userStore.formatDateTime(t, dataRoomStore.expiresAt)
          })
        }}</span>
        <w-btn
          v-if="dataRoomStore.canManage"
          class="acrylic-btn"
          flat
          no-caps
          dense
          padding="xs sm"
          color="primary"
          :label="t(`dataRoom.expiry.extend`)"
          @click="changeExpiry" />
      </div>
      <template v-if="file">
        <div class="data-room-bar">
          <w-icon class="flex-none" :name="fileIcon(file)" size="28px" />
          <div class="min-w-0 flex-1">
            <h2 class="data-room-bar-name truncate">{{ file.name }}</h2>
            <div class="text-caption truncate opacity-60">{{ changedLabel }}</div>
          </div>
          <w-badge
            v-if="connectionLabel"
            :color="collabStore.status === `connecting` ? `grey-7` : `negative`"
            :label="connectionLabel" />
          <w-tabs
            v-if="canSwitchMode"
            :model-value="isEditing ? `editor` : `reader`"
            no-caps
            inline-label
            dense
            :aria-label="t(`liveNote.mode.title`)"
            @update:model-value="setMode">
            <w-tab
              name="editor"
              icon="la:pen"
              :label="isAtLeast1200 ? t(`liveNote.mode.editor`) : null"
              :aria-label="t(`liveNote.mode.editor`)" />
            <w-tab
              name="reader"
              icon="la:book-open"
              :label="isAtLeast1200 ? t(`liveNote.mode.reader`) : null"
              :aria-label="t(`liveNote.mode.reader`)" />
          </w-tabs>
          <w-btn
            v-if="hasFileButtons"
            class="acrylic-btn flex-none"
            flat
            icon="la:link"
            :color="dark.isActive ? `indigo-4` : `indigo`"
            :aria-label="t(`dataRoom.file.copyLink`)"
            @click="copyLink(file)">
            <w-tooltip>{{ t('dataRoom.file.copyLink') }}</w-tooltip>
          </w-btn>
          <w-btn
            v-if="hasFileButtons"
            class="acrylic-btn flex-none"
            flat
            icon="la:download"
            :color="dark.isActive ? `indigo-4` : `indigo`"
            :aria-label="t(`common.actions.download`)"
            :href="dataRoomStore.contentUrl(file, { download: true })">
            <w-tooltip>{{ t('common.actions.download') }}</w-tooltip>
          </w-btn>
          <w-btn
            class="acrylic-btn flex-none"
            flat
            icon="la:ellipsis-v"
            :color="dark.isActive ? `indigo-4` : `indigo`"
            :aria-label="t(`dataRoom.fileMenu`, { name: file.name })">
            <data-room-file-menu :file="file" :beside-buttons="hasFileButtons" />
          </w-btn>
        </div>
        <!-- -> Keyed by whether it may be written in as well: that is decided as the session opens -->
        <data-room-document
          v-if="file.kind === `document`"
          :key="`${file.id}:${dataRoomStore.canWrite}:${state.openings}`"
          :file="file"
          :is-editing="isEditing"
          @reopen="reopen" />
        <!-- -> Its checksum too: an assistant can change the text of an upload that is open -->
        <data-room-file-view v-else :key="`${file.id}:${file.sha256}`" :file="file" />
      </template>
      <div v-else class="page-placeholder">
        <w-icon
          class="page-placeholder-icon"
          :name="route.params.fileId ? `la:file-excel` : `la:folder-open`" />
        <div class="text-h6">{{ emptyTitle }}</div>
        <div class="text-body2 mt-1 max-w-md opacity-60">{{ emptyHint }}</div>
      </div>
    </template>
  </w-page>
</template>

<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useDark } from '@/composables/dark'
import { useCopyFileLink } from '@/composables/dataRoom'
import { dialog } from '@/composables/dialog'
import { useMeta } from '@/composables/meta'
import { useMinWidth } from '@/composables/screen'
import { fileIcon, personName } from '@/helpers/dataRoomFiles'
import { pendingSecret } from '@/helpers/dataRoomSecret'
import { relativeDate } from '@/helpers/datetime'

import { useCollabStore } from '@/stores/collab'
import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

import DataRoomDocument from '@/components/DataRoomDocument.vue'
import DataRoomEntry from '@/components/DataRoomEntry.vue'
import DataRoomExpiryDialog from '@/components/DataRoomExpiryDialog.vue'
import DataRoomFileMenu from '@/components/DataRoomFileMenu.vue'

/**
 * A data room, at `/p/<key>` and `/p/<key>/<file>`: a place to share files and write documents with
 * people of the wiki and people outside it, that is no part of the wiki's content and is deleted when
 * its time is up. `dev/specs/data-rooms.md` is the design, `models/dataRooms.ts` the server's half.
 *
 * This view decides whether there is a room to show, and shows the file the URL names. The list of
 * files and the bar over it are the layout's (`layouts/DataRoomLayout.vue`), and everything known of the
 * room is in `stores/dataRoom.js`.
 */

// -> Its viewers bring a good deal along, and a document needs none of them
const DataRoomFileView = defineAsyncComponent(() => import('@/components/DataRoomFileView.vue'))

// STORES

const collabStore = useCollabStore()
const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

// DARK MODE

const dark = useDark()

// ROUTER

const route = useRoute()
const router = useRouter()

// I18N

const { t } = useI18n()

const copyLink = useCopyFileLink()

// DATA

const state = reactive({
  /** Trying the secret of a link that was just opened. */
  isEntering: false,
  /** That secret, when it is right and only a name or a password is missing. */
  secret: null,
  needsPassword: false,
  isDeadLink: false,
  /** Counted so that a document can be opened afresh. */
  openings: 0
})

/** Guards against a slow answer for a room the visitor has already left. */
let arrival = 0

// META

useMeta(() => ({
  title:
    dataRoomStore.status === 'ready'
      ? (file.value?.name ?? dataRoomStore.name)
      : t('dataRoom.title')
}))

// COMPUTED

const isAtLeast600 = useMinWidth(600)
const isAtLeast1200 = useMinWidth(1200)

const isBusy = computed(() => state.isEntering || dataRoomStore.status === 'loading')

const file = computed(
  () => dataRoomStore.files.find((entry) => entry.id === route.params.fileId) ?? null
)

/** As on a live note: whoever may write has the editor, except on a phone, which has no room for one. */
const canSwitchMode = computed(
  () => file.value?.kind === 'document' && dataRoomStore.canWrite && isAtLeast600.value
)
const isEditing = computed(() => canSwitchMode.value && route.query.mode !== 'reader')

/** An upload is there to be passed on or taken as it is. A document is worked on, and has both in its menu. */
const hasFileButtons = computed(() => file.value?.kind === 'upload')

const changedLabel = computed(() =>
  t('dataRoom.file.changedBy', {
    name: personName(file.value.changedBy),
    when: relativeDate(file.value.updatedAt)
  })
)

/** Only while the document's own room is not answering: what is typed then is not stored yet. */
const connectionLabel = computed(() => {
  if (file.value?.kind !== 'document') {
    return ''
  }
  switch (collabStore.status) {
    case 'connecting':
      return t('liveNote.status.connecting')
    case 'disconnected':
      return t('liveNote.status.disconnected')
    default:
      return ''
  }
})

const emptyTitle = computed(() => {
  if (route.params.fileId) {
    return t('dataRoom.empty.fileGone')
  }
  return dataRoomStore.files.length > 0 ? t('dataRoom.empty.pick') : t('dataRoom.empty.room')
})
const emptyHint = computed(() => {
  if (route.params.fileId || dataRoomStore.files.length > 0) {
    return ''
  }
  return dataRoomStore.canWrite ? t('dataRoom.empty.roomHint') : t('dataRoom.empty.roomHintViewer')
})

// WATCHERS

// -> The room in the URL, and a link opened in a tab that is in the room already
watch(() => route.params.roomKey, arrive, { immediate: true })
watch(pendingSecret, (found) => {
  if (found) {
    arrive()
  }
})

/*
  Entering the room itself rather than one of its files, which is when its start page is shown. Only then:
  whoever is here with nothing open, their file deleted say, is not moved anywhere. Replaced, so that
  going back leaves the room instead of returning here.
*/
watch(
  () => dataRoomStore.status,
  (status) => {
    if (status !== 'ready' || route.params.fileId) {
      return
    }
    const startPage = dataRoomStore.files.find((entry) => entry.id === dataRoomStore.startFileId)
    if (startPage) {
      router.replace(dataRoomStore.fileUrl(startPage))
    }
  }
)

// -> Which file is open, for the dots beside it in everybody else's list
watch(
  () => route.params.fileId,
  (fileId) => dataRoomStore.showOpenFile(fileId),
  { immediate: true }
)

// METHODS

/** Mount the document again, with a session of its own. */
function reopen() {
  state.openings++
}

/**
 * Into the room the URL names, with the secret of the link that brought the visitor here if there is
 * one. The room is asked for first: somebody who is in it already has no use for the link, unless it
 * would let them write where so far they only read.
 */
async function arrive() {
  const key = route.params.roomKey
  // -> The route changing to somewhere else entirely, a moment before this view goes
  if (!key) {
    return
  }
  const token = ++arrival
  const found = pendingSecret.value?.key === key ? pendingSecret.value : null
  pendingSecret.value = null
  Object.assign(state, { isEntering: Boolean(found), secret: null, isDeadLink: false })
  await dataRoomStore.open(key)
  if (token !== arrival || !found) {
    return
  }
  if (dataRoomStore.status === 'refused' || dataRoomStore.role === 'viewer') {
    try {
      await dataRoomStore.enter(key, { secret: found.secret })
      if (token === arrival) {
        await dataRoomStore.open(key)
      }
    } catch (err) {
      if (token === arrival) {
        // -> Of no matter to somebody who is in the room without it, unless the link is right and has a
        //    password: it may let them write, which is said only once they are in
        const isOut = dataRoomStore.status === 'refused'
        state.needsPassword = err.data?.error === 'dataRoomPasswordRequired'
        state.secret =
          state.needsPassword || (isOut && err.data?.error === 'dataRoomNameRequired')
            ? found.secret
            : null
        state.isDeadLink = isOut && !state.secret
      }
    }
  }
  if (token === arrival) {
    state.isEntering = false
  }
}

function onEntered() {
  state.secret = null
  state.isDeadLink = false
  dataRoomStore.open(route.params.roomKey)
}

/** Into the editor or the Reader. Replaced rather than pushed, as on a live note. */
function setMode(next) {
  const query = { ...route.query }
  if (next === 'reader') {
    query.mode = 'reader'
  } else {
    delete query.mode
  }
  router.replace({ path: route.path, query, hash: route.hash })
}

function changeExpiry() {
  dialog({ component: DataRoomExpiryDialog })
}

onBeforeUnmount(() => {
  arrival++
  dataRoomStore.close()
})
</script>

<style scoped lang="scss">
$bar-height: 64px;
$notice-height: 44px;

/* -> What stands over a document, which the editor subtracts from the window */
.has-notice {
  --editor-bar-height: #{$bar-height + $notice-height};
}

/* -> As tall as `--editor-bar-height` is in `DataRoomLayout.vue` */
.data-room-bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  height: $bar-height;
  padding: 0 12px 0 16px;

  @at-root .body--light & {
    color: $grey-9;
    background-color: #fff;
    border-bottom: 1px solid $grey-4;
  }
  @at-root .body--dark & {
    color: #fff;
    background-color: $dark-3;
    border-bottom: 1px solid $dark-2;
  }

  &-name {
    margin: 0;
    font-size: 1.0625rem;
    font-weight: 500;
    line-height: 1.4;
  }
}

.data-room-notice {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  height: $notice-height;
  padding: 0 16px;
  font-size: 0.8125rem;
  line-height: 1.3;

  @at-root .body--light & {
    color: $grey-9;
    background-color: $orange-1;
  }
  @at-root .body--dark & {
    color: #fff;
    background-color: color-mix(in srgb, #{$orange-9} 30%, #{$dark-4});
  }
}
</style>
