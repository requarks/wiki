<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 460px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-rename.svg" size="sm" class="mr-2" />
        <span>{{ props.title }}</span>
      </w-card-section>
      <w-form ref="form" class="py-2" @submit="submit">
        <w-item>
          <blueprint-icon icon="rename" />
          <w-item-section>
            <w-input
              ref="field"
              v-model="state.name"
              dense
              :hide-bottom-space="!props.hint"
              no-autofill
              :label="props.label"
              :hint="props.hint"
              :rules="[(val) => val.trim().length > 0 || t(`dataRoom.nameMissing`)]"
              lazy-rules="ondemand" />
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
          :label="props.okLabel ?? t(`common.actions.rename`)"
          color="primary"
          padding="xs md"
          @click="submit" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'

/** Asks for one name: a new document's, a file's, or the data room's own. Answers with it, trimmed. */

const props = defineProps({
  title: {
    type: String,
    required: true
  },
  label: {
    type: String,
    required: true
  },
  hint: {
    type: String,
    default: null
  },
  value: {
    type: String,
    default: ''
  },
  /** What confirms it. Rename when absent. */
  okLabel: {
    type: String,
    default: null
  }
})

defineEmits(dialogComponentEmits)

const field = ref(null)
const form = ref(null)

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent({
  autofocus: () => field.value
})

const { t } = useI18n()

const state = reactive({
  name: props.value
})

async function submit() {
  if (await form.value.validate(true)) {
    onDialogOK(state.name.trim())
  }
}
</script>
