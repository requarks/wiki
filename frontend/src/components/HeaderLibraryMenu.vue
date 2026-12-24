<template>
  <w-menu class="translucent-menu" auto-close anchor="bottom right" self="top right">
    <w-list padding>
      <!--
        -> Whoever may put a file somewhere: `write:assets` outright, or `write:pages` for an author
           whose rules cover the pages but not the assets beside them, since the editor sends them here
           to insert an image. Every folder and every file is checked again by the endpoints behind
           the manager, which answer per path, so this decides only whether the door is shown.
      -->
      <w-item v-if="canUseFileManager" clickable @click="openFileManager">
        <blueprint-icon icon="live-folder" />
        <w-item-section class="pr-2">{{ t('fileman.title') }}</w-item-section>
      </w-item>
      <!--
        -> Where the site has a glossary and this session may read it in at least one locale --
           `read:glossary` ignores the path, so the answer does not change from page to page and is
           asked once (`stores/glossary.js`).
      -->
      <w-item v-if="glossaryStore.isAvailable" clickable @click="openGlossary">
        <blueprint-icon icon="parchment" />
        <w-item-section class="pr-2">{{ t('common.header.glossary') }}</w-item-section>
      </w-item>
      <w-item clickable to="/_tags" @click="emit('navigate')">
        <blueprint-icon icon="tags" />
        <w-item-section class="pr-2">{{ t('tags.title') }}</w-item-section>
      </w-item>
      <!-- -> Only with a row to follow it: the one below closes the group above either way -->
      <w-separator v-if="canUseDataRooms || liveNoteStore.canRead" class="my-2" inset />
      <!-- -> The data rooms this account is in, for any account: who may create one is another matter -->
      <w-item v-if="canUseDataRooms" clickable to="/_rooms" @click="emit('navigate')">
        <blueprint-icon icon="lock" />
        <w-item-section class="pr-2">{{ t('dataRoom.list.title') }}</w-item-section>
      </w-item>
      <!--
        -> The notes this browser opened recently (`/_notes`), for whoever may open notes here: the
           site has them and this session holds `read:notes`. The header asks that answer at boot
           (`liveNoteStore.ensureAccess` in `HeaderNav`), which is the only place this menu is mounted.
      -->
      <w-item v-if="liveNoteStore.canRead" clickable to="/_notes" @click="emit('navigate')">
        <blueprint-icon icon="note" />
        <w-item-section class="pr-2">{{ t('common.header.notes') }}</w-item-section>
      </w-item>
      <w-separator class="my-2" inset />
      <!--
        -> For everyone, as Tags is: the tools run in the browser and need nothing of the wiki. The
           one that does (broken links) is listed only to an account, and answered by the server.
      -->
      <w-item clickable @click="openTools">
        <blueprint-icon icon="administrative-tools" />
        <w-item-section class="pr-2">{{ t('tools.title') }}</w-item-section>
      </w-item>
    </w-list>
  </w-menu>
</template>

<script setup>
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useGlossaryStore } from '@/stores/glossary'
import { useLiveNoteStore } from '@/stores/liveNote'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/**
 * The header's Library menu: the File Manager, the Glossary and the Tags page, then data rooms and
 * recent live notes, then the Tools overlay.
 *
 * Its own component, like `PageNewMenu`, because it is opened from two places -- the folder button on
 * a wide header, and a submenu of the overflow menu below 900px. `navigate` is emitted as a row acts,
 * so that a menu holding this one as a submenu can close itself too.
 */

// EMITS

const emit = defineEmits(['navigate'])

// STORES

const dataRoomAccessStore = useDataRoomAccessStore()
const glossaryStore = useGlossaryStore()
const liveNoteStore = useLiveNoteStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// COMPUTED

const canUseFileManager = computed(
  () => userStore.can('write:assets') || userStore.can('write:pages')
)
const canUseDataRooms = computed(() => dataRoomAccessStore.isEnabled && userStore.authenticated)

// WATCHERS

// -> Asked again whenever the answer could have changed: see `accessKey`
watch(
  () => glossaryStore.accessKey,
  () => {
    glossaryStore.ensureAccess()
  },
  { immediate: true }
)

// METHODS

/*
  `navigate` first: the manager is a full-screen overlay, and a parent menu teleported to the body
  outranks it -- so the parent has to be gone before the panel opens.
*/
function openFileManager() {
  emit('navigate')
  siteStore.openFileManager()
}

function openGlossary() {
  emit('navigate')
  siteStore.openGlossary()
}

function openTools() {
  emit('navigate')
  siteStore.openTools()
}
</script>
