<template>
  <!--
    `main-overlay` for the backdrop and the panel the manager is drawn to fill, so that it looks the
    same as when it is the overlay. Those rules ship with `MainOverlayDialog`, which every screen that
    can open a picker already mounts. Persistent for the same reason as there: the manager has its own
    Close, and Escape is the key its search and menus answer to.
  -->
  <w-dialog
    v-model="dialogVisible"
    class="main-overlay"
    persistent
    full-width
    full-height
    @hide="onDialogHide">
    <file-manager
      picker
      :start-folder="folderPath"
      :accept="accept"
      @pick="onDialogOK"
      @close="onDialogCancel" />
  </w-dialog>
</template>

<script setup>
import { defineAsyncComponent } from 'vue'

import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'

import LoadingGeneric from '@/components/LoadingGeneric.vue'

/**
 * The file manager as a picker, stacked over whatever asked for a file rather than replacing it.
 *
 * For a form that needs one file and has state of its own to come back to -- a block's props, filled
 * in on the block picker, which is itself the overlay the manager would otherwise be opened as. The
 * answer is the item the manager lists, as `onOk`'s payload; closing without one is a cancel.
 *
 *   dialog({ component: FilePickerDialog, componentProps: { folderPath } }).onOk((item) => ...)
 *
 * The item is always a file (`type: 'asset'`), and one `accept` takes when it is given: the manager
 * refuses anything else with the picker left open, and dims what it would refuse.
 */

defineProps({
  /** The folder to open on, slash-separated and empty for the site root. Null for the default. */
  folderPath: {
    type: String,
    default: null
  },
  /** What may be picked, as a `file` block prop's `accept` -- see `fileAccepted`. Null takes any file. */
  accept: {
    type: String,
    default: null
  }
})

defineEmits([...dialogComponentEmits])

const FileManager = defineAsyncComponent({
  loader: () => import('@/components/FileManager.vue'),
  loadingComponent: LoadingGeneric
})

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()
</script>
