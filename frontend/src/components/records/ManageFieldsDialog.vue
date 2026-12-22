<template>
  <w-dialog v-model="dialogVisible" no-backdrop-dismiss @hide="onDialogHide">
    <w-card class="manage-fields-dialog">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-edit-property.svg" size="sm" class="mr-2" />
        <span>{{ t('bases.field.manage') }}</span>
        <span class="manage-fields-dialog-table">{{ table?.name }}</span>
        <w-space />
        <!-- -> As the Edit Group overlay's; pulled into the header's padding, so it is no taller for it -->
        <w-btn
          class="-my-2"
          push
          color="white"
          text-color="grey-7"
          :aria-label="t('common.actions.close')"
          icon="la:times"
          @click="close">
          <w-tooltip anchor="bottom middle" self="top middle">{{
            t('common.actions.close')
          }}</w-tooltip>
        </w-btn>
      </w-card-section>
      <div class="manage-fields-dialog-body">
        <!-- ----------------------------- -->
        <!-- The fields, in the table's own order -->
        <!-- ----------------------------- -->
        <aside class="manage-fields-dialog-list">
          <div class="manage-fields-dialog-scroll" role="listbox" :aria-label="t('bases.fields')">
            <!-- -> The primary field first, as every view draws it, and never moved from there -->
            <div
              v-if="primary"
              class="manage-fields-dialog-item is-primary"
              :class="{ 'is-selected': selectedId === primary.id }"
              role="option"
              :aria-selected="selectedId === primary.id"
              tabindex="0"
              @click="select(primary.id)"
              @keydown.enter="select(primary.id)">
              <w-icon name="la:star" class="manage-fields-dialog-grip" size="16px" />
              <w-icon :name="FIELD_TYPE_ICONS[primary.type]" size="16px" />
              <span class="manage-fields-dialog-name">{{ primary.name }}</span>
              <w-tooltip>{{ t('bases.field.primary') }}</w-tooltip>
            </div>
            <draggable
              :model-value="others"
              item-key="id"
              handle=".manage-fields-dialog-grip"
              :animation="150"
              @change="onReorder">
              <template #item="{ element }">
                <div
                  class="manage-fields-dialog-item"
                  :class="{ 'is-selected': selectedId === element.id }"
                  role="option"
                  :aria-selected="selectedId === element.id"
                  tabindex="0"
                  @click="select(element.id)"
                  @keydown.enter="select(element.id)">
                  <w-icon
                    name="la:grip-lines"
                    class="manage-fields-dialog-grip is-handle"
                    size="16px" />
                  <w-icon :name="FIELD_TYPE_ICONS[element.type]" size="16px" />
                  <span class="manage-fields-dialog-name">{{ element.name }}</span>
                </div>
              </template>
            </draggable>
            <!-- -> The field being added, until it is -->
            <div
              v-if="adding"
              class="manage-fields-dialog-item is-selected is-draft"
              role="option"
              aria-selected="true">
              <w-icon name="la:plus" class="manage-fields-dialog-grip" size="16px" />
              <w-icon :name="FIELD_TYPE_ICONS[editor?.type ?? `text`]" size="16px" />
              <span class="manage-fields-dialog-name">{{ t('bases.field.newField') }}</span>
            </div>
          </div>
          <div class="manage-fields-dialog-add">
            <w-btn
              unelevated
              dense
              no-caps
              size="13px"
              color="primary"
              class="w-full"
              icon="la:plus"
              :label="t('bases.field.add')"
              :disable="adding"
              @click="startAdding" />
          </div>
        </aside>

        <!-- ----------------------------- -->
        <!-- The selected field's properties -->
        <!-- ----------------------------- -->
        <section class="manage-fields-dialog-props">
          <template v-if="adding || selected">
            <div class="manage-fields-dialog-props-head">
              <w-icon
                :name="FIELD_TYPE_ICONS[editor?.type ?? selected?.type ?? `text`]"
                size="18px" />
              <span class="manage-fields-dialog-props-title">{{
                adding ? t('bases.field.addTitle') : selected.name
              }}</span>
            </div>
            <div v-if="isPrimary" class="manage-fields-dialog-note">
              <w-icon name="la:star" class="manage-fields-dialog-note-star mr-2" size="14px" />{{
                t('bases.field.primaryHint')
              }}
            </div>
            <field-editor
              ref="editor"
              :key="editorKey"
              class="manage-fields-dialog-form"
              :table-id="tableId"
              :field="adding ? null : selected"
              :source="source"
              @saved="onSaved" />
            <div class="manage-fields-dialog-props-actions">
              <w-btn
                v-if="!adding && !isPrimary"
                class="manage-fields-dialog-field-btn is-delete acrylic-btn"
                flat
                padding="0"
                color="negative"
                icon="la:trash"
                :aria-label="t('bases.field.delete')"
                @click="deleteField">
                <w-tooltip>{{ t('bases.field.delete') }}</w-tooltip>
              </w-btn>
              <w-btn
                v-if="!adding && canMakePrimary"
                class="manage-fields-dialog-field-btn is-make-primary acrylic-btn"
                flat
                padding="4px 12px"
                no-caps
                icon="la:star"
                :label="t('bases.field.makePrimary')"
                @click="makePrimary" />
              <w-space />
              <w-btn
                v-if="adding || editor?.dirty"
                class="acrylic-btn"
                flat
                no-caps
                color="grey"
                :label="adding ? t('common.actions.cancel') : t('common.actions.discard')"
                @click="discard" />
              <w-btn
                unelevated
                no-caps
                color="primary"
                :label="adding ? t('bases.field.add') : t('common.actions.save')"
                :disable="!editor?.canSave || (!adding && !editor?.dirty)"
                @click="editor?.save()" />
            </div>
          </template>
        </section>
      </div>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import draggable from 'vuedraggable'

import { positionAt, PRIMARY_FIELD_TYPES } from '@backend/records'

import FieldEditor from '@/components/records/FieldEditor.vue'

import { confirm, dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { FIELD_TYPE_ICONS } from '@/composables/baseRecords'
import { useRecordSource } from '@/composables/recordSource'

/**
 * Every field of a base table in one place: the list on the left, in the table's own order, and the
 * selected field's properties on the right (`FieldEditor.vue`, the form `FieldDialog.vue` draws). So
 * that fields can be added, changed, deleted and put in order without the grid, which is where their
 * column headers offer it — a table read only as a board or a timeline has no column headers.
 *
 * The order here is the TABLE's (`field.move`), which every view follows until it is given an order
 * of its own — a new view starts with none. Dragging a column in the grid orders that view only.
 *
 * What is done in the list — an order, a deletion, a new primary field — is committed at once, as
 * everywhere else in a base. The properties wait for Save, since a change of type converts values.
 * Moving to another field, or closing, with unsaved properties asks first.
 */

const props = defineProps({
  tableId: {
    type: String,
    required: true
  },
  /** The record source, handed over since a dialog is mounted outside the page that provides it. */
  source: {
    type: Object,
    required: true
  }
})

defineEmits([...dialogComponentEmits])

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent()

const { t } = useI18n()
const source = useRecordSource(props.source)

const editor = ref(null)

const table = computed(() => source.tableById(props.tableId))
const primary = computed(
  () => table.value?.fields.find((f) => f.id === table.value.primaryFieldId) ?? null
)
const others = computed(
  () => table.value?.fields.filter((f) => f.id !== table.value.primaryFieldId) ?? []
)

// ----------------------------------------
// Which field is open
// ----------------------------------------

const selectedId = ref(null)
const adding = ref(false)
/** Moved on to fill the form again from the field as it is now: once saved, or changed by others. */
const revision = ref(0)

const selected = computed(() => table.value?.fields.find((f) => f.id === selectedId.value) ?? null)
const isPrimary = computed(() => Boolean(selected.value) && selected.value === primary.value)
const editorKey = computed(() =>
  adding.value ? `new:${revision.value}` : `${selectedId.value}:${revision.value}`
)

const canMakePrimary = computed(
  () => selected.value && !isPrimary.value && PRIMARY_FIELD_TYPES.includes(selected.value.type)
)

/** Runs `then` straight away, or once the reader has agreed to drop what they have not saved. */
function leaveForm(then) {
  if (!editor.value?.dirty) {
    then()
    return
  }
  confirm({
    title: t('bases.field.unsavedTitle'),
    cancel: true,
    message: t('bases.field.unsavedMessage'),
    color: 'negative',
    okLabel: t('common.actions.discardChanges')
  }).onOk(then)
}

function select(id) {
  if (id === selectedId.value && !adding.value) {
    return
  }
  leaveForm(() => {
    adding.value = false
    selectedId.value = id
  })
}

function startAdding() {
  leaveForm(() => {
    adding.value = true
    revision.value++
    nextTick(() => editor.value?.focus())
  })
}

function discard() {
  if (adding.value) {
    adding.value = false
  }
  revision.value++
}

function onSaved({ fieldId }) {
  adding.value = false
  selectedId.value = fieldId
  revision.value++
}

function close() {
  leaveForm(onDialogCancel)
}

// -> The primary field to start with, and again whenever the open one is deleted, here or by others
watch(
  [table, selectedId],
  () => {
    if (!table.value) {
      onDialogCancel()
      return
    }
    if (!selected.value) {
      selectedId.value = primary.value?.id ?? table.value.fields[0]?.id ?? null
    }
  },
  { immediate: true }
)

// -> Changed by somebody else while open: shown as it now is, unless there is something here to keep
watch(
  () => JSON.stringify(selected.value),
  () => {
    if (!adding.value && !editor.value?.dirty) {
      revision.value++
    }
  }
)

// -> No longer allowed to change the structure (the structure lock, say): nothing here would be kept
watch(
  () => source.rights.canEditStructure,
  (can) => {
    if (!can) {
      onDialogCancel()
    }
  }
)

// ----------------------------------------
// What the list does at once
// ----------------------------------------

/**
 * A field dropped elsewhere in the list: placed after the field now above it, and before whatever
 * follows that one in the TABLE's order — which may be the primary field, drawn first here but kept
 * wherever it was in the table. Placed among the others alone, a field could take the primary's own
 * position, and the two be ordered by id once the primary field is another.
 */
function onReorder({ moved }) {
  if (!moved) {
    return
  }
  const id = moved.element.id
  const above = others.value.filter((f) => f.id !== id)[moved.newIndex - 1] ?? null
  const rest = table.value.fields.filter((f) => f.id !== id)
  source.commit([
    {
      op: 'field.move',
      tableId: props.tableId,
      fieldId: id,
      position: positionAt(rest, above ? rest.indexOf(above) : -1)
    }
  ])
}

function makePrimary() {
  const field = selected.value
  leaveForm(() => {
    source.commit([{ op: 'table.update', tableId: props.tableId, primaryFieldId: field.id }])
    revision.value++
  })
}

function deleteField() {
  const field = selected.value
  confirm({
    title: t('bases.field.deleteTitle'),
    cancel: true,
    message: t('bases.field.deleteMessage', { name: field.name }),
    color: 'negative',
    okLabel: t('bases.field.delete')
  }).onOk(() => {
    // -> The next field down takes its place in the form, or the one above when it was the last
    const index = others.value.findIndex((f) => f.id === field.id)
    const next = others.value[index + 1] ?? others.value[index - 1] ?? primary.value
    source.commit([{ op: 'field.delete', tableId: props.tableId, fieldId: field.id }])
    selectedId.value = next?.id ?? null
    revision.value++
  })
}
</script>

<style lang="scss">
.manage-fields-dialog {
  display: flex;
  flex-direction: column;
  width: 820px;
  /* -> The viewport keeps 16px clear on either side (`p-4` in `WDialog.vue`) */
  max-width: calc(100vw - 32px);
  height: min(640px, 90vh);

  &-body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  /* -> Which table, after the title: the dialog is opened from any table's tab, not only the open one */
  &-table {
    min-width: 0;
    margin-left: 8px;
    padding-left: 8px;
    border-left: 1px solid rgba(255, 255, 255, 0.3);
    overflow: hidden;
    font-weight: 400;
    opacity: 0.7;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* -- The list -- */

  &-list {
    display: flex;
    flex: none;
    flex-direction: column;
    width: 260px;
    border-right: 1px solid rgba(128, 128, 128, 0.2);
    background-color: rgba(128, 128, 128, 0.04);
  }
  &-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px;
  }
  &-item {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 8px;
    border-radius: 6px;
    font-size: 0.85rem;
    cursor: pointer;
    user-select: none;

    &:hover {
      background-color: rgba(128, 128, 128, 0.1);
    }
    &:focus-visible {
      outline: 2px solid $primary;
      outline-offset: -2px;
    }
    &.is-selected {
      background-color: rgba($primary, 0.12);
      font-weight: 600;
    }
    &.is-draft {
      cursor: default;
      font-style: italic;
    }
  }
  &-grip {
    flex: none;
    opacity: 0.4;

    &.is-handle {
      cursor: grab;
    }
    .is-primary > & {
      color: $warning;
      opacity: 1;
    }
  }
  &-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-add {
    padding: 4px 8px 8px;
  }

  /* -- The properties -- */

  &-props {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 12px 16px 16px;
  }
  &-props-head {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    margin-bottom: 8px;
  }
  &-props-title {
    min-width: 0;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-note {
    display: flex;
    align-items: center;
    margin-bottom: 12px;
    padding: 8px 12px;
    border-radius: 4px;
    background-color: rgba(128, 128, 128, 0.08);
    font-size: 0.8rem;
  }
  /* -> The primary field's star, as it is drawn in the list */
  &-note-star {
    flex: none;
    color: $warning;
  }
  &-props-actions {
    display: flex;
    /* -> On a phone, Delete, Make Primary, Discard and Save are wider than the pane together */
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 16px;
    padding-top: 12px;
    /* -> The same line as the one between the list and the properties */
    border-top: 1px solid rgba(128, 128, 128, 0.2);
  }
  /* -> What is done to the field itself, its corners as the base toolbar's buttons'; Delete square */
  &-field-btn {
    border-radius: 6px;

    &.is-delete {
      width: 2.572em;
    }
    /* -> Its star as the primary field's is drawn, in the list and in its note */
    &.is-make-primary > * > .w-icon {
      color: $warning;
    }
    /*
      Its label and star smaller, through the span holding them (both are sized in em) rather than
      `size`, which would make the button shorter than Delete beside it: its height is the button's
      own font size, kept at the row's.
    */
    &.is-make-primary > span.relative {
      font-size: 12px;
    }
    /*
      In the light theme, tinted with the grey Discard is rather than with its own dark text, which
      made it the darkest thing in the row. `acrylic-btn` mixes the tint from `--w-btn-color`, which
      WBtn sets inline, so the tint itself is restated -- through `.body--light` to outrank
      `.w-btn.acrylic-btn`.
    */
    @at-root .body--light &.is-make-primary {
      background-color: color-mix(in srgb, var(--color-grey) 10%, transparent);

      @media (hover: hover) {
        &:hover {
          background-color: color-mix(in srgb, var(--color-grey) 30%, transparent);
        }
      }
    }
  }

  /* -> A phone: the list over the properties rather than beside them */
  @media (max-width: $breakpoint-xs-max) {
    height: 90vh;

    &-body {
      flex-direction: column;
    }
    &-list {
      width: auto;
      max-height: 40%;
      border-right: none;
      border-bottom: 1px solid rgba(128, 128, 128, 0.2);
    }
  }
}
</style>
