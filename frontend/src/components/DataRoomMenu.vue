<template>
  <w-menu class="translucent-menu" auto-close anchor="bottom right" self="top right">
    <w-list dense padding style="min-width: 230px">
      <w-item clickable :disabled="dataRoomStore.files.length < 1" @click="download">
        <w-item-section avatar class="!min-w-0 !pr-2">
          <w-icon name="la:file-archive" class="text-blue-7" />
        </w-item-section>
        <w-item-section>{{ t('dataRoom.menu.download') }}</w-item-section>
      </w-item>
      <template v-if="dataRoomStore.canManage">
        <w-separator class="my-1" />
        <w-item clickable @click="rename">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:edit" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.menu.rename') }}</w-item-section>
        </w-item>
        <w-item clickable @click="changeExpiry">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:clock" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.menu.expiry') }}</w-item-section>
        </w-item>
        <!-- -> Still there where the wiki lets no assistant in any more, to take back what was allowed -->
        <w-item
          v-if="dataRoomStore.assistantsAvailable || dataRoomStore.allowAssistants"
          clickable
          @click="toggleAssistants">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="mdi:robot-excited-outline" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{
            dataRoomStore.allowAssistants
              ? t('dataRoom.assistants.block')
              : t('dataRoom.assistants.allow')
          }}</w-item-section>
        </w-item>
        <w-item clickable @click="showActivity">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:list-alt" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.activity.title') }}</w-item-section>
        </w-item>
        <w-item clickable @click="clearSnapshots">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:eraser" class="text-blue-7" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.snapshots.clear') }}</w-item-section>
        </w-item>
        <w-separator class="my-1" />
        <w-item clickable @click="remove">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:trash" class="text-negative" />
          </w-item-section>
          <w-item-section class="text-negative">{{ t('dataRoom.delete.title') }}</w-item-section>
        </w-item>
      </template>
      <!-- -> A signed-in user who came in with a link; a guest without an account has it in their own menu -->
      <template v-if="dataRoomStore.isGuest && userStore.authenticated">
        <w-separator class="my-1" />
        <w-item clickable @click="leave">
          <w-item-section avatar class="!min-w-0 !pr-2">
            <w-icon name="la:sign-out-alt" class="text-negative" />
          </w-item-section>
          <w-item-section>{{ t('dataRoom.leave.action') }}</w-item-section>
        </w-item>
      </template>
    </w-list>
  </w-menu>
</template>

<script setup>
import { defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAttempt, useDownloadDataRoom, useLeaveDataRoom } from '@/composables/dataRoom'
import { confirm, dialog } from '@/composables/dialog'
import { notify } from '@/composables/notify'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

import DataRoomExpiryDialog from '@/components/DataRoomExpiryDialog.vue'
import DataRoomNameDialog from '@/components/DataRoomNameDialog.vue'

/** What can be done with a data room as a whole, most of it by its managers. */

// STORES

const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// METHODS

const attempt = useAttempt()
const download = useDownloadDataRoom()
const leave = useLeaveDataRoom()

function rename() {
  dialog({
    component: DataRoomNameDialog,
    componentProps: {
      title: t('dataRoom.menu.rename'),
      label: t('dataRoom.create.name'),
      value: dataRoomStore.name
    }
  }).onOk((name) => attempt(() => dataRoomStore.update({ name })))
}

function changeExpiry() {
  dialog({ component: DataRoomExpiryDialog })
}

/** Letting assistants in is asked about first, for what it means to the others. Keeping them out is not. */
async function toggleAssistants() {
  if (dataRoomStore.allowAssistants) {
    if (await attempt(() => dataRoomStore.update({ allowAssistants: false }))) {
      notify({ type: 'positive', message: t('dataRoom.assistants.blocked') })
    }
    return
  }
  confirm({
    title: t('dataRoom.assistants.allow'),
    message: t('dataRoom.assistants.allowHint'),
    cancel: true,
    okLabel: t('dataRoom.assistants.allowOk')
  }).onOk(async () => {
    if (await attempt(() => dataRoomStore.update({ allowAssistants: true }))) {
      notify({ type: 'positive', message: t('dataRoom.assistants.allowed') })
    }
  })
}

function showActivity() {
  dialog({ component: defineAsyncComponent(() => import('./DataRoomActivityDialog.vue')) })
}

function clearSnapshots() {
  confirm({
    title: t('dataRoom.snapshots.clear'),
    message: t('dataRoom.snapshots.clearHint'),
    cancel: true,
    okLabel: t('dataRoom.snapshots.clearOk')
  }).onOk(async () => {
    if (await attempt(() => API_CLIENT.delete(dataRoomStore.apiPath('/snapshots')).json())) {
      notify({ type: 'positive', message: t('dataRoom.snapshots.cleared') })
    }
  })
}

function remove() {
  dialog({ component: defineAsyncComponent(() => import('./DataRoomDeleteDialog.vue')) })
}
</script>
