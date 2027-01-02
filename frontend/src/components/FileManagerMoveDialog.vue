<template>
  <w-dialog v-model="dialogVisible" max-width="850px" @hide="onDialogHide">
    <w-card style="min-width: 550px">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-document-in-folder.svg" size="sm" class="mr-2" />
        <span>{{ t(`fileman.dropMove.title`) }}</span>
      </w-card-section>
      <w-card-section>
        <div class="text-body2">
          <!-- -> One item by name; a selection by how many, since a list of names is no question -->
          <i18n-t
            :keypath="
              items.length > 1 ? `fileman.dropMove.confirmMany` : `fileman.dropMove.confirm`
            ">
            <template #name>
              <strong>{{ items[0]?.title }}</strong>
            </template>
            <template #items>
              <strong>{{ t(`fileman.itemCount`, { count: items.length }, items.length) }}</strong>
            </template>
            <template #destination>
              <strong>{{ folderTitle ?? t(`fileman.dropMove.root`) }}</strong>
            </template>
          </i18n-t>
        </div>
        <div class="text-caption text-grey mt-2">/{{ folderPath ? `${folderPath}/` : `` }}</div>
        <div v-if="hasFolders" class="text-caption text-grey mt-2">
          {{
            t(items.length > 1 ? `fileman.dropMove.folderHintMany` : `fileman.dropMove.folderHint`)
          }}
        </div>
      </w-card-section>
      <!-- -> The same choice, and the same default, the Rename / Move Page dialog offers -->
      <w-list v-if="hasLinks">
        <w-item tag="label">
          <blueprint-icon icon="link" />
          <w-item-section>
            <w-item-label>{{ t(updateLinksLabel) }}</w-item-label>
            <w-item-label caption>{{
              t(hasFolders ? `fileman.folderUpdateLinksHint` : `pageRenameDialog.updateLinksHint`)
            }}</w-item-label>
          </w-item-section>
          <w-item-section avatar>
            <w-toggle v-model="state.updateLinks" :aria-label="t(updateLinksLabel)" />
          </w-item-section>
        </w-item>
      </w-list>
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
          :label="t(`common.actions.move`)"
          color="primary"
          padding="xs md"
          @click="confirm" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
/*
  Asks before a drop in the File Manager moves anything. It only asks: the move itself is the File
  Manager's to make, since what it refreshes afterwards depends on what moved.
*/
import { useI18n } from 'vue-i18n'
import { computed, reactive } from 'vue'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'

// PROPS

const props = defineProps({
  /**
   * What is being moved: one row, or every row of a selection dragged together, each as
   * `{ type, title }`. The types decide what else there is to say or ask.
   */
  items: {
    type: Array,
    required: true
  },
  /** The destination's title, or null for the root. */
  folderTitle: {
    type: String,
    default: null
  },
  /** The destination's path, empty for the root. */
  folderPath: {
    type: String,
    default: ''
  }
})

// EMITS

defineEmits([...dialogComponentEmits])

// DIALOG

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  updateLinks: true
})

// COMPUTED

const hasFolders = computed(() => props.items.some((item) => item.type === 'folder'))

/** Whether a page may move with this, on its own or inside a folder, and so the links to it break. */
const hasLinks = computed(() => props.items.some((item) => item.type !== 'asset'))

const updateLinksLabel = computed(() =>
  props.items.length > 1 || hasFolders.value
    ? 'fileman.bulk.updateLinks'
    : 'pageRenameDialog.updateLinks'
)

// METHODS

function confirm() {
  onDialogOK(hasLinks.value ? { updateLinks: state.updateLinks } : {})
}
</script>
