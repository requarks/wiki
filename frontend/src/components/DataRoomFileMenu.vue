<template>
  <w-menu class="translucent-menu" auto-close anchor="bottom right" self="top right">
    <w-list dense padding style="min-width: 200px">
      <w-item v-if="!props.besideButtons" clickable @click="copyLink(props.file)">
        <w-item-section avatar class="!min-w-0 !pr-2">
          <w-icon name="la:link" class="text-blue-7" />
        </w-item-section>
        <w-item-section>{{ t('dataRoom.file.copyLink') }}</w-item-section>
      </w-item>
      <w-item v-if="!props.besideButtons" clickable @click="download">
        <w-item-section avatar class="!min-w-0 !pr-2">
          <w-icon name="la:download" class="text-blue-7" />
        </w-item-section>
        <w-item-section>{{ t('common.actions.download') }}</w-item-section>
      </w-item>
      <w-item clickable @click="showDetails">
        <w-item-section avatar class="!min-w-0 !pr-2">
          <w-icon name="la:info-circle" class="text-blue-7" />
        </w-item-section>
        <w-item-section>{{ t('dataRoom.file.details') }}</w-item-section>
      </w-item>
      <template v-if="dataRoomStore.canWrite">
        <w-separator class="my-1" />
        <w-item v-if="props.file.kind === `document`" clickable @click="showSnapshots">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:history" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.snapshots.title') }}</w-item-section>
        </w-item>
        <w-item v-if="isStartPage || canBeStartPage(props.file)" clickable @click="toggleStartPage">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:home" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{
            isStartPage ? t('dataRoom.file.unsetStartPage') : t('dataRoom.file.setStartPage')
          }}</w-item-section>
        </w-item>
        <w-item clickable @click="rename">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:edit" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('common.actions.rename') }}</w-item-section>
        </w-item>
        <w-item clickable @click="remove">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:trash" class="text-negative" />
          </w-item-section>
          <w-item-section class="text-negative">{{ t('common.actions.delete') }}</w-item-section>
        </w-item>
      </template>
    </w-list>
  </w-menu>
</template>

<script setup>
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useAttempt, useCopyFileLink } from '@/composables/dataRoom'
import { confirm, dialog } from '@/composables/dialog'
import { canBeStartPage, extensionOf } from '@/helpers/dataRoomFiles'

import { useDataRoomStore } from '@/stores/dataRoom'

import DataRoomFileDetailsDialog from '@/components/DataRoomFileDetailsDialog.vue'
import DataRoomNameDialog from '@/components/DataRoomNameDialog.vue'

/** What can be done with one file of a data room: from its row in the sidebar, and from the bar over it. */

const props = defineProps({
  file: {
    type: Object,
    required: true
  },
  /** Where buttons beside the menu already copy the file's link and download it. */
  besideButtons: {
    type: Boolean,
    default: false
  }
})

// STORES

const dataRoomStore = useDataRoomStore()

// ROUTER

const route = useRoute()
const router = useRouter()

// I18N

const { t } = useI18n()

// COMPUTED

const isStartPage = computed(() => dataRoomStore.startFileId === props.file.id)

// METHODS

const attempt = useAttempt()
const copyLink = useCopyFileLink()

/** By the browser rather than fetched here first, so that a large file shows its own progress. */
function download() {
  const link = document.createElement('a')
  link.href = dataRoomStore.contentUrl(props.file, { download: true })
  link.download = props.file.name
  link.click()
}

function showDetails() {
  dialog({ component: DataRoomFileDetailsDialog, componentProps: { file: props.file } })
}

function showSnapshots() {
  dialog({
    component: defineAsyncComponent(() => import('./DataRoomSnapshotsDialog.vue')),
    componentProps: { file: props.file }
  })
}

function toggleStartPage() {
  attempt(() => dataRoomStore.setStartPage(isStartPage.value ? null : props.file))
}

function rename() {
  const { file } = props
  dialog({
    component: DataRoomNameDialog,
    componentProps: {
      title: t('dataRoom.file.rename'),
      label: t('dataRoom.file.name'),
      hint: t('dataRoom.file.renameHint'),
      value: file.name
    }
  }).onOk((name) => {
    // -> A name typed without the extension keeps the one the file has, which is what decides how it opens
    const extension = extensionOf(file.name)
    const wanted = extension && !extensionOf(name) ? `${name}.${extension}` : name
    if (wanted !== file.name) {
      attempt(() => dataRoomStore.renameFile(file, wanted))
    }
  })
}

function remove() {
  const { file } = props
  confirm({
    title: t('dataRoom.file.delete'),
    icon: 'img:/_assets/icons/fluent-delete-bin.svg',
    message: t('dataRoom.file.deleteConfirm', { name: file.name }),
    caption: t('dataRoom.file.deleteHint'),
    cancel: true,
    color: 'negative',
    okLabel: t('common.actions.delete')
  }).onOk(async () => {
    const isOpen = route.params.fileId === file.id
    if ((await attempt(() => dataRoomStore.deleteFile(file))) && isOpen) {
      router.replace(`/p/${dataRoomStore.key}`)
    }
  })
}
</script>
