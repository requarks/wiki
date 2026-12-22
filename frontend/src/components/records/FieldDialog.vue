<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card class="field-dialog">
      <w-card-section class="card-header">
        <w-icon
          :name="FIELD_TYPE_ICONS[editor?.type ?? field?.type ?? `text`]"
          size="sm"
          class="mr-2" />
        <span>{{ field ? t('bases.field.editTitle') : t('bases.field.addTitle') }}</span>
      </w-card-section>
      <w-card-section>
        <field-editor
          ref="editor"
          :table-id="tableId"
          :field="field"
          :after-field-id="afterFieldId"
          :source="source"
          @saved="onDialogOK" />
      </w-card-section>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t('common.actions.cancel')"
          color="cancel"
          padding="xs md"
          @click="onDialogCancel" />
        <w-btn
          unelevated
          :label="field ? t('common.actions.save') : t('bases.field.add')"
          color="primary"
          padding="xs md"
          :disable="!editor?.canSave"
          @click="editor?.save()" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FieldEditor from '@/components/records/FieldEditor.vue'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { FIELD_TYPE_ICONS } from '@/composables/baseRecords'

/**
 * Adding a field to a base table, or changing one, on its own: the form is `FieldEditor.vue`, which
 * `ManageFieldsDialog.vue` draws as well, beside the list of the table's fields.
 *
 * Answers `onOk` with `{ fieldId }` once the change has been made.
 */

defineProps({
  tableId: {
    type: String,
    required: true
  },
  /** The field being changed, or null to add one. */
  field: {
    type: Object,
    default: null
  },
  /** For a new field: the field it goes after, in the table's order. Last when absent. */
  afterFieldId: {
    type: String,
    default: null
  },
  /** The record source, handed over since a dialog is mounted outside the page that provides it. */
  source: {
    type: Object,
    required: true
  }
})

defineEmits([...dialogComponentEmits])

const editor = ref(null)
const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent({
  autofocus: () => editor.value
})

const { t } = useI18n()
</script>

<style lang="scss">
.field-dialog {
  width: 460px;
  max-width: 94vw;
}
</style>
