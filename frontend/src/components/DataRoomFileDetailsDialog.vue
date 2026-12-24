<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 560px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon :name="fileIcon(props.file)" size="sm" class="mr-2" />
        <span class="truncate">{{ t('dataRoom.file.details') }}</span>
      </w-card-section>
      <w-card-section><data-room-file-details :file="props.file" /></w-card-section>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          unelevated
          :label="t(`common.actions.close`)"
          color="primary"
          padding="xs md"
          @click="onDialogCancel" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { fileIcon } from '@/helpers/dataRoomFiles'

import DataRoomFileDetails from '@/components/DataRoomFileDetails.vue'

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent()

const { t } = useI18n()
</script>
