<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 460px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/ultraviolet-timer.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.menu.expiry') }}</span>
      </w-card-section>
      <w-card-section class="text-body2 pb-0">
        {{
          dataRoomStore.expiresAt
            ? t('dataRoom.expiry.current', {
                date: userStore.formatDateTime(t, dataRoomStore.expiresAt)
              })
            : t('dataRoom.expiry.currentNever')
        }}
      </w-card-section>
      <w-item>
        <blueprint-icon icon="schedule" top />
        <w-item-section>
          <data-room-expiry-field v-if="state.isReady" v-model="state.expiresAt" />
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
          :label="t(`common.actions.save`)"
          color="primary"
          padding="xs md"
          :disabled="state.expiresAt === undefined"
          @click="save" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAttempt } from '@/composables/dataRoom'
import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useUserStore } from '@/stores/user'

import DataRoomExpiryField from '@/components/DataRoomExpiryField.vue'

/** When the open data room is deleted, changed by one of its managers. */

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

const accessStore = useDataRoomAccessStore()
const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

const { t } = useI18n()

const attempt = useAttempt()

const state = reactive({
  isReady: false,
  expiresAt: undefined
})

onMounted(async () => {
  // -> What the site allows, which nothing in a room has had to know so far
  await accessStore.ensure()
  state.isReady = true
})

async function save() {
  if (await attempt(() => dataRoomStore.update({ expiresAt: state.expiresAt }))) {
    onDialogOK()
  }
}
</script>
