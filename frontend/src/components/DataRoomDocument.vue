<template>
  <div class="data-room-document">
    <div v-if="collabStore.closeCode === DATA_ROOM_FULL" class="page-placeholder">
      <w-icon class="page-placeholder-icon" name="la:exclamation-triangle" />
      <div class="text-h6">{{ t('dataRoom.document.full') }}</div>
      <div class="text-body2 mt-1 max-w-md opacity-60">{{ t('dataRoom.document.fullHint') }}</div>
    </div>
    <!-- -> The editor reads the site's markdown settings as it mounts -->
    <div v-else-if="!editorStore.configIsLoaded" class="page-placeholder">
      <w-spinner color="primary" size="48px" />
    </div>
    <editor-markdown v-else-if="props.isEditing" :source="SOURCE" />
    <markdown-reader v-else :source="SOURCE" :can-write="dataRoomStore.canWrite" />
  </div>
</template>

<script setup>
import { defineAsyncComponent, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  DATA_ROOM_FULL,
  DATA_ROOM_TOO_LARGE,
  dataRoomSession,
  startCollabSession,
  stopCollabSession
} from '@/composables/collab'
import { notify } from '@/composables/notify'

import { useCollabStore } from '@/stores/collab'
import { useDataRoomDocumentStore, useDataRoomStore } from '@/stores/dataRoom'
import { useEditorStore } from '@/stores/editor'
import { useSiteStore } from '@/stores/site'

import LoadingGeneric from '@/components/LoadingGeneric.vue'
import MarkdownReader from '@/components/MarkdownReader.vue'

/**
 * A document of a data room, in the editor or the Reader, and the collaboration session both read it
 * from. The session is open for as long as this is mounted, so switching between them is no
 * reconnection. One document each: the page keys this by the file.
 */

const props = defineProps({
  file: {
    type: Object,
    required: true
  },
  /** In the editor rather than the Reader. */
  isEditing: {
    type: Boolean,
    default: false
  }
})

/** `reopen`: this document's session is over, and it has to be mounted again to go on. */
const emit = defineEmits(['reopen'])

const SOURCE = Object.freeze({ kind: 'dataRoom' })

// -> It carries Monaco, which somebody reading has no use for
const EditorMarkdown = defineAsyncComponent({
  loader: () => import('@/components/EditorMarkdown.vue'),
  loadingComponent: LoadingGeneric
})

// STORES

const collabStore = useCollabStore()
const dataRoomStore = useDataRoomStore()
const documentStore = useDataRoomDocumentStore()
const editorStore = useEditorStore()
const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// SESSION

// -> During setup rather than on mount, so that it is there for the view inside as it mounts
documentStore.$reset()
startCollabSession(
  dataRoomSession(siteStore.id, dataRoomStore.key, props.file.id, dataRoomStore.selfIdentity())
)
if (!editorStore.configIsLoaded) {
  editorStore.fetchConfigs().catch(() => {})
}

/*
  Refused for good: the document was deleted, or this visitor is out of the room. The room's own answer
  says which. Two reasons are about the document instead. One that has grown too large is opened again as
  the server has it, since nothing typed after the edit it refused would reach anybody.
*/
watch(
  () => collabStore.status,
  (status) => {
    if (status !== 'denied' || collabStore.closeCode === DATA_ROOM_FULL) {
      return
    }
    if (collabStore.closeCode === DATA_ROOM_TOO_LARGE) {
      notify({
        type: 'negative',
        message: t('dataRoom.document.tooLarge'),
        caption: t('dataRoom.document.tooLargeHint')
      })
      emit('reopen')
      return
    }
    dataRoomStore.refresh()
  }
)

// -> Before the unmount and not after it: by then the next document has opened a session of its own
onBeforeUnmount(() => {
  stopCollabSession()
  documentStore.$reset()
})
</script>

<style lang="scss">
.data-room-document {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
}

/*
  The styles somebody put in a document reach no further than the pane it is drawn in. Without this,
  one element placed `fixed` could be drawn over the whole room, as a sign-in form say.
*/
.data-room-document .page-container-scrl,
.data-room-document .editor-markdown-preview-content {
  contain: paint;
}

/* -> What a render says in place of a picture that is not the room's: see `helpers/dataRoomRender.js` */
.data-room-blocked {
  display: inline-block;
  padding: 0.375rem 0.75rem;
  border: 1px dashed rgb(0 0 0 / 0.3);
  border-radius: 4px;
  font-size: 0.875em;
  opacity: 0.8;

  @at-root .body--dark & {
    border-color: rgb(255 255 255 / 0.35);
  }

  code {
    overflow-wrap: anywhere;
  }
}
</style>
