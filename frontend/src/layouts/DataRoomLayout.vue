<template>
  <!--
    A data room's own shell: no site navigation, no search, no menus of the wiki. Its header and sidebar
    are the room's, and are there only once the visitor is in it.
  -->
  <w-layout
    class="data-room"
    @dragenter="onDragOver"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop">
    <w-header class="site-header-wrap">
      <data-room-header :can-toggle-files="isOpen && !isWide" @toggle-files="toggleFiles" />
    </w-header>
    <w-drawer
      v-if="isOpen"
      class="data-room-drawer"
      :model-value="isWide || state.filesOpen"
      :width="290"
      :overlay-below="DRAWER_BELOW"
      @update:model-value="state.filesOpen = $event">
      <data-room-sidebar />
    </w-drawer>
    <w-page-container>
      <router-view />
    </w-page-container>
    <!-- -> What the Markdown editor opens: the block picker, the table editor, a block's content editor -->
    <main-overlay-dialog />
    <!-- -> Over everything and out of the pointer's way, so that the drop still lands on what is under it -->
    <div v-if="state.isDragging" class="data-room-drop" aria-hidden="true">
      <div>
        <w-icon name="la:cloud-upload-alt" size="48px" />
        <div class="text-h6 mt-2">{{ t('dataRoom.dropHere') }}</div>
      </div>
    </div>
  </w-layout>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import { useMeta } from '@/composables/meta'
import { useMinWidth } from '@/composables/screen'

import DataRoomHeader from '@/components/DataRoomHeader.vue'
import DataRoomSidebar from '@/components/DataRoomSidebar.vue'
import MainOverlayDialog from '@/components/MainOverlayDialog.vue'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useSiteStore } from '@/stores/site'

/** Below this the list of files is a drawer over the page. */
const DRAWER_BELOW = 900

// STORES

const dataRoomStore = useDataRoomStore()
const siteStore = useSiteStore()

// ROUTER

const route = useRoute()

// I18N

const { t } = useI18n()

// META

// -> The page supplies the title half
useMeta(() => {
  const siteTitle = siteStore.title
  return {
    titleTemplate: (title) => (title ? `${title} - ${siteTitle}` : siteTitle)
  }
})

// DATA

const state = reactive({
  /** The drawer, where it is one. */
  filesOpen: false,
  isDragging: false
})

// COMPUTED

const isWide = useMinWidth(DRAWER_BELOW)
const isOpen = computed(() => dataRoomStore.status === 'ready')

// WATCHERS

// -> A file was picked, which is behind the drawer
watch(
  () => route.path,
  () => {
    state.filesOpen = false
  }
)

// METHODS

function toggleFiles() {
  state.filesOpen = !state.filesOpen
}

function carriesFiles(event) {
  return isOpen.value && [...(event.dataTransfer?.types ?? [])].includes('Files')
}

/*
  Files dropped anywhere in the room are added to it. The editor has claimed the event by the time it
  gets here (`preventDefault`) when it is over the text, where a drop also writes a reference to the file.

  Claimed for a visitor who may not write as well, and nothing done with it: a browser left to itself
  opens the file in place of the room.
*/
function onDragOver(event) {
  if (!carriesFiles(event)) {
    return
  }
  state.isDragging = dataRoomStore.canWrite && !event.defaultPrevented
  event.preventDefault()
}

function onDragLeave(event) {
  // -> Out of the window, rather than from one element of the room onto another
  if (!event.relatedTarget) {
    state.isDragging = false
  }
}

function onDrop(event) {
  state.isDragging = false
  if (!carriesFiles(event) || event.defaultPrevented) {
    return
  }
  event.preventDefault()
  if (dataRoomStore.canWrite) {
    dataRoomStore.uploadAll([...event.dataTransfer.files])
  }
}
</script>

<style lang="scss">
/* -> The window behind the shell in the dark theme, which every page-shaped layout declares for itself;
      see `VersionLayout.vue` */
body.body--dark {
  background-color: $dark-6;
}

.data-room {
  /* -> The bar over a document, which is this tall rather than a page header's height: the editor's
        stylesheet subtracts it from the window */
  --editor-bar-height: 64px;
}

.data-room-drawer {
  @at-root .body--light & {
    background-color: $grey-1;
    border-inline-end: 1px solid $grey-4;
  }
  @at-root .body--dark & {
    background-color: $dark-4;
    border-inline-end: 1px solid $dark-2;
  }
}

.data-room-drop {
  position: fixed;
  inset: 64px 0 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 3px dashed var(--color-primary);
  color: #fff;
  background-color: rgb(0 0 0 / 0.55);
  text-align: center;
  pointer-events: none;
}
</style>
