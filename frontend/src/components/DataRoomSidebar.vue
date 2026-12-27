<template>
  <div class="data-room-sidebar">
    <div v-if="dataRoomStore.canWrite" class="px-3 pt-3">
      <w-btn
        class="w-full"
        unelevated
        no-caps
        color="primary"
        icon="la:plus"
        :label="t(`dataRoom.add.action`)">
        <w-menu class="translucent-menu" auto-close fit>
          <w-list padding>
            <w-item clickable @click="newDocument">
              <blueprint-icon icon="markdown" />
              <w-item-section>{{ t('dataRoom.add.document') }}</w-item-section>
            </w-item>
            <w-separator class="my-2" inset />
            <w-item clickable @click="pickFiles">
              <blueprint-icon icon="upload-to-the-cloud" />
              <w-item-section>{{ t('dataRoom.add.upload') }}</w-item-section>
            </w-item>
            <w-item clickable @click="uploadByCommand">
              <blueprint-icon icon="run-command" />
              <w-item-section>{{ t('dataRoom.add.command') }}</w-item-section>
            </w-item>
            <w-separator class="my-2" inset />
            <w-item clickable @click="requestFiles">
              <blueprint-icon icon="inbox" />
              <w-item-section>{{ t('dataRoom.add.request') }}</w-item-section>
            </w-item>
          </w-list>
        </w-menu>
      </w-btn>
      <input ref="filePicker" type="file" multiple class="hidden" @change="onFilesPicked" />
    </div>
    <!-- -> Once there is something to look through -->
    <div v-if="dataRoomStore.files.length > 7" class="px-3 pt-3">
      <w-input
        v-model="state.filter"
        dense
        clearable
        hide-bottom-space
        :placeholder="t(`dataRoom.filter`)"
        :aria-label="t(`dataRoom.filter`)">
        <template #prepend><w-icon class="opacity-50" name="la:search" size="18px" /></template>
      </w-input>
    </div>
    <nav class="data-room-files" :aria-label="t(`dataRoom.files`)">
      <div v-for="upload of dataRoomStore.uploads" :key="upload.id" class="data-room-upload">
        <w-spinner v-if="!upload.error" color="primary" size="18px" />
        <w-icon v-else class="text-negative" name="la:exclamation-circle" size="18px" />
        <div class="min-w-0 flex-1">
          <div class="truncate">{{ upload.name }}</div>
          <div class="text-caption" :class="upload.error ? `text-negative` : `opacity-60`">
            {{ upload.error || t('dataRoom.uploading') }}
          </div>
        </div>
        <w-btn
          v-if="upload.error"
          flat
          round
          dense
          size="sm"
          icon="la:times"
          :aria-label="t(`common.actions.close`)"
          @click="dataRoomStore.dismissUpload(upload.id)" />
      </div>
      <div
        v-if="shown.length < 1 && dataRoomStore.uploads.length < 1"
        class="text-caption px-3 py-2 opacity-60">
        {{ state.filter ? t('dataRoom.filterNone') : t('dataRoom.noFiles') }}
      </div>
      <div
        v-for="file of shown"
        :key="file.id"
        class="data-room-file"
        :class="{ 'is-active': file.id === route.params.fileId }">
        <router-link
          :to="dataRoomStore.fileUrl(file)"
          :aria-current="file.id === route.params.fileId ? `page` : null">
          <w-icon :name="fileIcon(file)" size="20px" />
          <span class="data-room-file-name">
            <span class="truncate" :title="file.name">{{ file.name }}</span>
            <!-- -> A file from outside is one to look at twice before opening it elsewhere -->
            <span v-if="file.addedBy.kind === `guest`" class="data-room-file-guest">
              {{ t('dataRoom.fromGuest', { name: personName(file.addedBy) }) }}
            </span>
          </span>
          <w-icon
            v-if="file.id === dataRoomStore.startFileId"
            class="flex-none opacity-60"
            name="la:home"
            size="16px"
            role="img"
            :title="t(`dataRoom.file.startPage`)"
            :aria-label="t(`dataRoom.file.startPage`)" />
          <span class="data-room-file-people">
            <span
              v-for="person of readersOf(file)"
              :key="person.id"
              :style="{ backgroundColor: person.color }"
              :title="person.name" />
          </span>
        </router-link>
        <w-btn
          class="data-room-file-menu"
          flat
          round
          dense
          size="sm"
          icon="la:ellipsis-v"
          :aria-label="t(`dataRoom.fileMenu`, { name: file.name })">
          <data-room-file-menu :file="file" />
        </w-btn>
      </div>
    </nav>
    <div class="data-room-footer">
      <div class="flex justify-between">
        <span>{{
          t('dataRoom.spaceUsed', {
            used: size(dataRoomStore.size),
            total: size(dataRoomStore.maxSize)
          })
        }}</span>
        <span v-if="usedRatio >= 0.9" class="text-negative"
          >{{ Math.round(usedRatio * 100) }}%</span
        >
      </div>
      <w-linear-progress
        class="mt-1"
        rounded
        size="4px"
        :color="usedRatio >= 0.9 ? `negative` : `primary`"
        :value="usedRatio" />
      <!-- -> A manager changes it from here; for anybody else it is only said -->
      <component
        :is="dataRoomStore.canManage ? `button` : `div`"
        class="data-room-expiry"
        :class="{
          'text-negative': dataRoomStore.expiresSoon,
          'w-unstyled': dataRoomStore.canManage
        }"
        :type="dataRoomStore.canManage ? `button` : null"
        @click="dataRoomStore.canManage && changeExpiry()">
        <w-icon name="la:clock" size="16px" />
        <span>{{ expiryLabel }}</span>
      </component>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { filesize } from 'filesize'

import { useAttempt } from '@/composables/dataRoom'
import { dialog } from '@/composables/dialog'
import { fileIcon, personName } from '@/helpers/dataRoomFiles'
import { daysUntil } from '@/helpers/datetime'

import { useDataRoomStore } from '@/stores/dataRoom'

import DataRoomCommandUploadDialog from '@/components/DataRoomCommandUploadDialog.vue'
import DataRoomExpiryDialog from '@/components/DataRoomExpiryDialog.vue'
import DataRoomFileMenu from '@/components/DataRoomFileMenu.vue'
import DataRoomFileRequestDialog from '@/components/DataRoomFileRequestDialog.vue'
import DataRoomNameDialog from '@/components/DataRoomNameDialog.vue'

/**
 * The files of a data room, who has each of them open, and what is left of its space and its time.
 */

// STORES

const dataRoomStore = useDataRoomStore()

// ROUTER

const route = useRoute()
const router = useRouter()

// I18N

const { t } = useI18n()

// DATA

const attempt = useAttempt()

const state = reactive({
  filter: ''
})

const filePicker = ref(null)

// COMPUTED

const shown = computed(() => {
  const query = (state.filter ?? '').trim().toLowerCase()
  return query
    ? dataRoomStore.files.filter((file) => file.name.toLowerCase().includes(query))
    : dataRoomStore.files
})

const usedRatio = computed(() =>
  dataRoomStore.maxSize > 0 ? Math.min(1, dataRoomStore.size / dataRoomStore.maxSize) : 0
)

const expiryLabel = computed(() =>
  dataRoomStore.expiresAt
    ? t('dataRoom.expiry.deleted', { when: daysUntil(dataRoomStore.expiresAt) })
    : t('dataRoom.expiry.never')
)

// METHODS

function size(bytes) {
  return filesize(bytes, { round: 0, standard: 'jedec' })
}

/** Who else has a file open. The visitor's own dot would only say what the highlight already does. */
function readersOf(file) {
  return dataRoomStore.people.filter((person) => !person.isSelf && person.files.includes(file.id))
}

function newDocument() {
  dialog({
    component: DataRoomNameDialog,
    componentProps: {
      title: t('dataRoom.add.document'),
      label: t('dataRoom.add.documentName'),
      hint: t('dataRoom.add.documentHint'),
      value: t('dataRoom.add.documentDefault'),
      okLabel: t('common.actions.create')
    }
  }).onOk((name) =>
    attempt(async () => {
      const file = await dataRoomStore.addFile(/\.md$/i.test(name) ? name : `${name}.md`, '')
      await router.push(dataRoomStore.fileUrl(file))
    })
  )
}

function pickFiles() {
  filePicker.value.click()
}

function onFilesPicked(event) {
  const files = [...event.target.files]
  // -> So that picking the same file again is a change
  event.target.value = ''
  dataRoomStore.uploadAll(files)
}

function requestFiles() {
  dialog({ component: DataRoomFileRequestDialog })
}

function uploadByCommand() {
  dialog({ component: DataRoomCommandUploadDialog })
}

function changeExpiry() {
  dialog({ component: DataRoomExpiryDialog })
}
</script>

<style scoped lang="scss">
.data-room-sidebar {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;

  @at-root .body--light & {
    color: $grey-9;
  }
  @at-root .body--dark & {
    color: #fff;
  }
}

.data-room-files {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.75rem 0.5rem;
}

.data-room-upload {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px 6px 10px;
  font-size: 0.875rem;
}

/* -> The link and the menu button side by side: a button inside a link is not one a keyboard reaches */
.data-room-file {
  position: relative;
  display: flex;
  align-items: center;
  padding-inline-end: 4px;
  border-radius: 6px;

  &:hover {
    background-color: rgb(0 0 0 / 0.05);

    @at-root .body--dark & {
      background-color: rgb(255 255 255 / 0.07);
    }
  }

  &.is-active {
    background-color: color-mix(in srgb, var(--color-primary) 14%, transparent);
    font-weight: 500;

    @at-root .body--dark & {
      background-color: color-mix(in srgb, var(--color-primary) 38%, transparent);
    }
  }

  > a {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 10px;
    min-width: 0;
    padding: 7px 4px 7px 10px;
    border-radius: 6px;
    color: inherit;
    font-size: 0.875rem;
    text-decoration: none;

    &:focus-visible {
      outline: 2px solid var(--color-primary);
      outline-offset: -2px;
    }
  }

  &-name {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  &-guest {
    overflow: hidden;
    font-size: 0.6875rem;
    font-weight: 400;
    opacity: 0.65;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &-people {
    display: flex;
    flex: none;
    gap: 3px;

    > span {
      width: 8px;
      height: 8px;
      border-radius: 9999px;
    }
  }

  /* -> There for a pointer over the row, a keyboard on it, and always on a touch screen */
  &-menu {
    flex: none;
    /* -> `round` is kept for the square box it gives the button, and only its corners are changed */
    border-radius: 4px;
    opacity: 0.55;

    @media (hover: hover) {
      opacity: 0;
    }
  }

  &:hover &-menu,
  &:focus-within &-menu {
    opacity: 1;
  }
}

.data-room-footer {
  flex: none;
  padding: 0.75rem;
  border-top: 1px solid rgb(0 0 0 / 0.1);
  font-size: 0.8125rem;

  @at-root .body--dark & {
    border-top-color: rgb(255 255 255 / 0.12);
  }
}

.data-room-expiry {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  margin-top: 0.5rem;
  text-align: start;
}
button.data-room-expiry {
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }
}
</style>
