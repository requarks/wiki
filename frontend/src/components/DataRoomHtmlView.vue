<template>
  <div class="data-room-html">
    <div class="data-room-html-bar">
      <w-icon name="la:shield-alt" size="18px" />
      <span class="min-w-0 flex-1">{{
        state.withScripts ? t('dataRoom.view.htmlRunning') : t('dataRoom.view.htmlHint')
      }}</span>
      <w-btn
        v-if="!state.withScripts"
        class="acrylic-btn"
        flat
        no-caps
        dense
        padding="xs sm"
        :color="dark.isActive ? `orange-4` : `orange-10`"
        icon="la:play"
        :label="t(`dataRoom.view.runScripts`)"
        @click="state.withScripts = true" />
    </div>
    <!--
      Somebody else's page, in an origin of its own: `sandbox` without `allow-same-origin`, so nothing
      in it can reach the room, the session or the API. The response carries a sandboxing policy as
      well (`htmlPolicy` in `backend/api/dataRooms.ts`). Never give it `allow-same-origin`: with
      `allow-scripts` that undoes the whole of it.

      Keyed, since a frame's `sandbox` counts only for what it loads afterwards.
    -->
    <iframe
      :key="String(state.withScripts)"
      :title="props.file.name"
      :src="url"
      :sandbox="state.withScripts ? `allow-scripts` : ``"
      referrerpolicy="no-referrer" />
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'

import { useDataRoomStore } from '@/stores/dataRoom'

/**
 * An HTML file of a data room, drawn. Its scripts run when this visitor asks, for this one view: the
 * next time it is opened they are off again.
 */

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

const dataRoomStore = useDataRoomStore()

const { t } = useI18n()

const dark = useDark()

const state = reactive({
  withScripts: false
})

const url = computed(() =>
  dataRoomStore.contentUrl(props.file, state.withScripts ? { scripts: true } : {})
)
</script>

<style scoped lang="scss">
.data-room-html {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;

  &-bar {
    display: flex;
    flex: none;
    align-items: center;
    gap: 10px;
    padding: 6px 16px;
    font-size: 0.8125rem;

    @at-root .body--light & {
      color: $grey-9;
      background-color: $orange-1;
    }
    @at-root .body--dark & {
      color: #fff;
      background-color: color-mix(in srgb, #{$orange-9} 30%, #{$dark-4});
    }
  }

  /* -> White regardless of the theme: a page that sets no background of its own counts on it */
  iframe {
    flex: 1;
    width: 100%;
    border: 0;
    background-color: #fff;
  }
}
</style>
