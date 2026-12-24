<template>
  <div class="data-room-view" :class="`is-${view}`">
    <!-- -> As an image and never inline, so that a script inside an SVG has nowhere to run -->
    <img v-if="view === `image`" :src="url" :alt="props.file.name" />
    <audio v-else-if="view === `audio`" :src="url" controls />
    <video v-else-if="view === `video`" :src="url" controls />
    <data-room-pdf-view v-else-if="view === `pdf`" :url="url" />
    <data-room-text-view v-else-if="view === `text`" :file="props.file" />
    <data-room-html-view v-else-if="view === `html`" :file="props.file" />
    <div v-else class="data-room-view-card">
      <w-icon :name="fileIcon(props.file)" size="72px" />
      <div class="text-body2 my-4 opacity-70">{{ t('dataRoom.view.none') }}</div>
      <data-room-file-details :file="props.file" />
      <w-btn
        class="mt-6"
        unelevated
        color="primary"
        icon="la:download"
        padding="sm lg"
        :label="t(`common.actions.download`)"
        :href="dataRoomStore.contentUrl(props.file, { download: true })" />
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import { fileIcon, viewOf } from '@/helpers/dataRoomFiles'

import { useDataRoomStore } from '@/stores/dataRoom'

import DataRoomFileDetails from '@/components/DataRoomFileDetails.vue'
import DataRoomHtmlView from '@/components/DataRoomHtmlView.vue'
import DataRoomPdfView from '@/components/DataRoomPdfView.vue'
import LoadingGeneric from '@/components/LoadingGeneric.vue'

/** An uploaded file of a data room, in whatever shows its kind -- or what is known of it, and a download. */

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

// -> Monaco, for the one kind that needs it
const DataRoomTextView = defineAsyncComponent({
  loader: () => import('@/components/DataRoomTextView.vue'),
  loadingComponent: LoadingGeneric
})

const dataRoomStore = useDataRoomStore()

const { t } = useI18n()

const view = computed(() => viewOf(props.file))
const url = computed(() => dataRoomStore.contentUrl(props.file))
</script>

<style lang="scss">
.data-room-view {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;

  &.is-image,
  &.is-audio,
  &.is-video,
  &.is-other {
    align-items: center;
    justify-content: safe center;
    overflow: auto;
    padding: 1.5rem;
  }

  > img,
  > video {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  /* -> The squares a picture with nothing behind it is shown on, so that black on clear is not lost */
  > img {
    background: repeating-conic-gradient(rgb(128 128 128 / 0.18) 0% 25%, transparent 0% 50%) 0 0 /
      20px 20px;
  }

  > audio {
    width: min(100%, 560px);
  }
}

.data-room-view-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: 560px;
  text-align: center;

  @at-root .body--light & {
    color: $grey-9;
  }
  @at-root .body--dark & {
    color: #fff;
  }
}
</style>
