<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 540px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-delete-bin.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.delete.title') }}</span>
      </w-card-section>
      <w-card-section class="text-body2">
        <div>{{ t('dataRoom.delete.confirm') }}</div>
        <!-- -> "No traces" is true of the wiki and not of everything around it, so it is not what this says -->
        <div class="mt-3">{{ t('dataRoom.delete.remains') }}</div>
        <ul class="mt-1 list-disc pl-5">
          <li>{{ t('dataRoom.delete.remainsAudit') }}</li>
          <li>{{ t('dataRoom.delete.remainsBackups') }}</li>
          <li>{{ t('dataRoom.delete.remainsCopies') }}</li>
        </ul>
        <w-btn
          v-if="dataRoomStore.files.length > 0"
          class="acrylic-btn mt-4"
          flat
          no-caps
          icon="la:file-archive"
          color="primary"
          :label="t(`dataRoom.menu.download`)"
          @click="download" />
      </w-card-section>
      <w-item>
        <blueprint-icon icon="rename" />
        <w-item-section>
          <w-input
            v-model="state.typed"
            dense
            hide-bottom-space
            no-autofill
            :label="t(`dataRoom.delete.typeName`, { name: dataRoomStore.name })"
            @keyup:enter="remove" />
        </w-item-section>
      </w-item>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t(`common.actions.cancel`)"
          color="cancel"
          padding="xs md"
          @click="onDialogCancel" />
        <w-btn
          unelevated
          :label="t(`common.actions.delete`)"
          color="negative"
          padding="xs md"
          :disabled="!isConfirmed"
          @click="remove" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAttempt, useDownloadDataRoom } from '@/composables/dataRoom'
import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'

import { useDataRoomStore } from '@/stores/dataRoom'

/** Deletes the open data room, once its name has been typed. Says what outlives it. */

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

const dataRoomStore = useDataRoomStore()

const { t } = useI18n()

const attempt = useAttempt()
const download = useDownloadDataRoom()

const state = reactive({
  typed: ''
})

const isConfirmed = computed(
  () => state.typed.trim().toLowerCase() === dataRoomStore.name.trim().toLowerCase()
)

async function remove() {
  if (isConfirmed.value && (await attempt(() => dataRoomStore.remove()))) {
    onDialogOK()
  }
}
</script>
