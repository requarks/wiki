<template>
  <w-menu class="translucent-menu" auto-close anchor="bottom right" self="top right">
    <w-list padding>
      <!--
        The editors this site writes pages with, in the order the store lists them -- which is where
        the rule lives, so that what can be created here and what a search can be filtered by cannot
        drift apart. Each still carries its own icon and wording: `redirect` makes a redirection
        rather than a page, and both Markdown and Visual say which of the two they open.

        Narrowed by `only` where a caller has a reason to offer fewer -- see the prop.
      -->
      <template v-for="editor of entries" :key="editor">
        <!-- -> Where the editors that write an article end; see `dividedAt` -->
        <w-separator v-if="editor === dividedAt" class="my-2" inset />
        <!-- -> Not an editor: a note is not a page, and opens at a URL of its own -- see `newLiveNote` -->
        <w-item v-if="editor === LIVE_NOTE" clickable @click="newLiveNote">
          <blueprint-icon icon="note" />
          <w-item-section class="pr-2">{{ t('common.createPage.liveNote') }}</w-item-section>
        </w-item>
        <!-- -> Nor is a data room, which is a place of its own rather than a page -->
        <w-item v-else-if="editor === DATA_ROOM" clickable @click="newDataRoom">
          <blueprint-icon icon="lock" />
          <w-item-section class="pr-2">{{ t('common.createPage.dataRoom') }}</w-item-section>
        </w-item>
        <w-item v-else clickable @click="create(editor)">
          <blueprint-icon :icon="EDITOR_ICONS[editor]" />
          <w-item-section class="pr-2">{{ t(`common.createPage.${editor}`) }}</w-item-section>
        </w-item>
      </template>
      <!--
        After the editors rather than among them: a template is a page in one of them already, so this
        is a second way to start any of the above rather than another kind of page. Only where there
        are editors on offer -- a menu of notes and rooms alone has none to start a template in.
      -->
      <template v-if="offeredEditors.length > 0">
        <w-separator class="my-2" inset />
        <w-item clickable @click="createFromTemplate">
          <blueprint-icon icon="template" />
          <w-item-section class="pr-2">{{ t('common.createPage.fromTemplate') }}</w-item-section>
        </w-item>
      </template>
      <template v-if="props.hideAssetBtn === false && !sharedOnly">
        <w-separator class="my-2" inset />
        <w-item clickable @click="openFileManager">
          <blueprint-icon icon="add-image" />
          <w-item-section class="pr-2">{{ t('common.createPage.uploadAsset') }}</w-item-section>
        </w-item>
      </template>
      <template v-if="props.showNewFolder">
        <w-separator class="my-2" inset />
        <w-item clickable @click="newFolder">
          <blueprint-icon icon="add-folder" />
          <w-item-section class="pr-2">{{ t('common.actions.newFolder') }}</w-item-section>
        </w-item>
      </template>
    </w-list>
  </w-menu>
</template>

<script setup>
import { computed, defineAsyncComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialog } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { useNewLiveNote } from '@/composables/newLiveNote'
import { notify } from '@/composables/notify'
import { templateErrorMessage } from '@/helpers/pageTemplates'
/*
  The icons, shared with the other two screens that offer editors. WHICH are offered, and in what
  order, is still `siteStore.activeEditors` alone. The wording lives in the locale file as
  `common.createPage.<editor>`, keyed by the same ids, so an editor added to that list needs an icon
  there and a string there.
*/
import { EDITOR_ICONS } from '@/helpers/editors'

import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useEditorStore } from '@/stores/editor'
import { useLiveNoteStore } from '@/stores/liveNote'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/** The menu's two entries that are not editors, listed among them by these names. */
const LIVE_NOTE = 'liveNote'
const DATA_ROOM = 'dataRoom'

/**
 * The editors each of the two is placed after, besides the ones that write an article: a data room after
 * a base and a blog, and a live note after a board as well. Those are made deliberately, where a note is
 * quick to start and throw away.
 */
const AHEAD_OF_DATA_ROOM = ['base', 'blog']
const AHEAD_OF_LIVE_NOTE = [...AHEAD_OF_DATA_ROOM, 'feedback']

// PROPS

const props = defineProps({
  hideAssetBtn: {
    type: Boolean,
    default: false
  },
  showNewFolder: {
    type: Boolean,
    default: false
  },
  basePath: {
    type: String,
    default: null
  },
  /**
   * Offer only these editors, where the menu is opened somewhere that not every kind of page makes
   * sense — a blog's New Post button, which wants the editors that write an article and not the ones
   * that write a redirection or a second blog.
   *
   * A filter over `siteStore.activeEditors` rather than a list drawn instead of it, so a site that
   * has switched an editor off still does not see it here. Empty means no restriction, which is what
   * every other caller wants.
   */
  only: {
    type: Array,
    default: () => []
  },
  /**
   * The locale to write the new page in. The page store's current one when absent, which is right
   * from the page view and wrong from the file manager -- there the reader is looking at whichever
   * locale the picker is on, not at the page behind the overlay.
   */
  locale: {
    type: String,
    default: null
  },
  /**
   * Offer New Live Note and New Data Room as well. Only the header's menus do: neither belongs to a
   * folder or a blog, so they have no place in a menu opened on one -- the file manager's, or a blog's
   * New Post.
   */
  offerShared: {
    type: Boolean,
    default: false
  }
})

// EMITS

const emit = defineEmits(['newFolder', 'newPage'])

// STORES

const dataRoomAccessStore = useDataRoomAccessStore()
const editorStore = useEditorStore()
const liveNoteStore = useLiveNoteStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// LIVE NOTES

const { createLiveNote } = useNewLiveNote()

// COMPUTED

/**
 * Whether this menu is open to somebody who may create live notes or data rooms and write no page
 * anywhere: the header's New button is shown to them for those alone, so the editors and the upload are
 * left out.
 */
const sharedOnly = computed(() => props.offerShared && !userStore.can('write:pages'))

/**
 * What this menu actually offers: the site's editors, narrowed by `only` where one was given.
 *
 * None while an editor is open. Starting a page from inside one reused the open editor, which kept
 * the page it was holding -- its text, its collaborative room -- so a new page is started from a
 * page instead. The header hides its New button then; this covers the file manager's, opened from
 * the editor to insert an asset, which is left with New Folder.
 */
const offeredEditors = computed(() => {
  if (sharedOnly.value || editorStore.isActive) {
    return []
  }
  return props.only.length > 0
    ? siteStore.activeEditors.filter((editor) => props.only.includes(editor))
    : siteStore.activeEditors
})

/**
 * Whether New Live Note and New Data Room may be listed: where the caller asked for them, and not from
 * inside an editor. Each is then offered to somebody who may create one on this site -- `write:notes` and
 * `write:datarooms`, which each access answer only reports on a site that has the feature (and
 * collaborative editing with it), and never for a guest. The answers are fetched by the header that opens
 * this menu (`HeaderNav`), which shows its button on them.
 */
const offersShared = computed(() => props.offerShared && !editorStore.isActive)

/**
 * Everything the menu lists, in order: the editors on offer, with New Data Room after New Blog and New
 * Live Note after New Feedback Board.
 *
 * Placed by the editors around them rather than by an index, because which of them a site has on is the
 * store's answer: see {@link placeAfter}.
 */
const entries = computed(() => {
  let list = offeredEditors.value
  if (offersShared.value && dataRoomAccessStore.canCreate) {
    list = placeAfter(list, DATA_ROOM, AHEAD_OF_DATA_ROOM)
  }
  if (offersShared.value && liveNoteStore.canCreate) {
    list = placeAfter(list, LIVE_NOTE, [...AHEAD_OF_LIVE_NOTE, DATA_ROOM])
  }
  return list
})

/**
 * The editor the divider is drawn above, or null where there is nothing to divide.
 *
 * It separates the editors that put an author in front of a blank article from the ones that write a
 * settings document instead -- a blog, a redirection -- because those are a different kind of thing
 * to be choosing between. `siteStore.articleEditors` is where that partition lives; it is the
 * server's own, and the blog's New Post button is drawn from the same answer.
 *
 * Read off the list rather than fixed at a position, since which editors a site has on is the
 * store's answer and this menu can be narrowed further by `only`. The first offered editor that is
 * not an article editor -- and only when something above it was one, so the divider can never open
 * the menu.
 *
 * Null for a menu that is all of one kind: a blog's New Post button offers article editors and
 * nothing else, and a site with every article editor switched off has nothing above the line.
 */
const dividedAt = computed(() => {
  const offered = entries.value
  // -> A live note or a data room is not an article either, so on a site with no blog it is what opens the section
  const first = offered.findIndex((editor) => !siteStore.articleEditors.includes(editor))
  return first > 0 ? offered[first] : null
})

// METHODS

/**
 * The list with an entry added after every article editor and the ones named in `ahead`, and before
 * whatever follows them in the store's order: a redirection, and the experimental editors.
 */
function placeAfter(list, entry, ahead) {
  const at = list.findIndex(
    (item) => !ahead.includes(item) && !siteStore.articleEditors.includes(item)
  )
  return at < 0 ? [...list, entry] : list.toSpliced(at, 0, entry)
}

async function create(editor) {
  loading.show()
  emit('newPage')
  await pageStore.pageCreate({ editor, basePath: props.basePath, locale: props.locale })
  loading.hide()
}

/**
 * A new page from a template, picked from a dialog listing the ones this reader may use.
 *
 * The page goes where one from the editors above would -- `basePath`, else beside the page being
 * read -- and in the same locale, whose templates are the ones listed. `newPage` is only emitted
 * once a template is picked, since it is what closes a caller like the file manager, and backing out
 * of the dialog should leave it where it was.
 */
function createFromTemplate() {
  const locale = props.locale || pageStore.locale
  dialog({
    component: defineAsyncComponent(() => import('./PageTemplateDialog.vue')),
    componentProps: { locale, only: props.only }
  }).onOk(async (template) => {
    loading.show()
    emit('newPage')
    try {
      await pageStore.pageFromTemplate({ template: template.id, basePath: props.basePath, locale })
    } catch (err) {
      notify({
        type: 'negative',
        message: t('editor.template.failed'),
        caption: templateErrorMessage(err, t)
      })
    } finally {
      loading.hide()
    }
  })
}

/** A new live note, and straight into it -- see `composables/newLiveNote.js`. */
function newLiveNote() {
  emit('newPage')
  createLiveNote()
}

/** Asks what to call it first, and goes there by a page load: see `DataRoomCreateDialog.vue`. */
function newDataRoom() {
  emit('newPage')
  dialog({ component: defineAsyncComponent(() => import('./DataRoomCreateDialog.vue')) })
}

function openFileManager() {
  siteStore.openFileManager()
}

function newFolder() {
  emit('newFolder')
}
</script>
