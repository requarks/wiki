<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 520px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-security-lock.svg" size="sm" class="mr-2" />
        <span>{{ t('common.createPage.dataRoom') }}</span>
      </w-card-section>
      <!-- -> What a room is and is not, before anything is put in one -->
      <w-card-section class="text-body2 pb-0">{{ t('dataRoom.create.promise') }}</w-card-section>
      <w-form ref="form" class="py-2" @submit="create">
        <w-item>
          <blueprint-icon icon="lock" />
          <w-item-section>
            <w-input
              ref="field"
              v-model="state.name"
              dense
              no-autofill
              :label="t(`dataRoom.create.name`)"
              :hint="t(`dataRoom.create.nameHint`)"
              :rules="[(val) => val.trim().length > 0 || t(`dataRoom.nameMissing`)]"
              lazy-rules="ondemand" />
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="schedule" top />
          <w-item-section>
            <data-room-expiry-field v-model="state.expiresAt" />
          </w-item-section>
        </w-item>
      </w-form>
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
          :label="t(`common.actions.create`)"
          color="primary"
          padding="xs md"
          :disabled="state.expiresAt === undefined"
          @click="create" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'

import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'

import DataRoomExpiryField from '@/components/DataRoomExpiryField.vue'

/** A new data room, and straight into it, by a page load: see `isDataRoomPath` in `helpers/pagePaths.js`. */

defineEmits(dialogComponentEmits)

const field = ref(null)
const form = ref(null)

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent({
  autofocus: () => field.value
})

const accessStore = useDataRoomAccessStore()

const { t } = useI18n()

const state = reactive({
  name: '',
  expiresAt: undefined
})

async function create() {
  if (state.expiresAt === undefined || !(await form.value.validate(true))) {
    return
  }
  loading.show()
  try {
    const key = await accessStore.create({ name: state.name.trim(), expiresAt: state.expiresAt })
    onDialogOK()
    window.location.assign(`/p/${key}`)
  } catch (err) {
    notify({
      type: 'negative',
      message: t('dataRoom.create.failed'),
      caption: apiErrorMessage(err)
    })
  } finally {
    loading.hide()
  }
}
</script>
