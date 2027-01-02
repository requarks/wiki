<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card class="page-save-dialog" style="width: 860px; max-width: 90vw">
      <!--
        One header rather than one per mode: the locale picker sits in it, and three copies of the
        same button is three places to keep in step.
      -->
      <w-card-section class="card-header">
        <w-icon :name="header.icon" size="sm" class="mr-2" />
        <div class="min-w-0">
          <div>{{ t(header.title) }}</div>
          <!-- -> Which folder is being moved -- or, for a selection, how many items: the form below is
                  a destination and nothing else, so without this the dialog never says what it is
                  acting on -->
          <div class="text-caption truncate" v-if="isFolderMode">{{ itemTitle }}</div>
        </div>
        <w-space />
        <!-- -> The same as the tree's right-click New Folder, into the folder being shown, for whoever
                never thinks to right-click a folder to find it -->
        <w-btn
          class="acrylic-btn -my-2"
          flat
          dense
          padding="xs md"
          color="white"
          icon="la:folder-plus"
          no-caps
          :label="t(`common.actions.newFolder`)"
          @click="newFolder(state.currentFolderId)" />
        <!-- -> Only where there is a choice to make: one active locale is most wikis, and a button
                that can only say `en` is noise on all of them -->
        <w-btn
          v-if="siteStore.locales.active.length > 1"
          class="acrylic-btn -my-2 ml-2"
          flat
          dense
          padding="xs md"
          color="white"
          :label="siteStore.localeAlias(state.locale)"
          :aria-label="siteStore.localeAlias(state.locale)">
          <w-tooltip>{{
            t(isAssetMode ? `fileman.assetLocaleHint` : `pageSaveDialog.localeHint`)
          }}</w-tooltip>
          <locale-selector-menu
            :selected="state.locale"
            :navigate="false"
            anchor="bottom right"
            self="top right"
            @select="switchLocale" />
        </w-btn>
      </w-card-section>
      <div class="page-save-dialog-browser flex flex-nowrap">
        <div class="page-save-dialog-tree w-1/3">
          <w-scroll-area style="height: 300px">
            <!-- -> No side padding: the rows carry their own 12px and span the column, as in the
                    File Manager. Padding here would inset the highlight band as well. -->
            <div>
              <tree
                ref="treeComp"
                v-model:selected="state.currentFolderId"
                :nodes="state.treeNodes"
                :roots="state.treeRoots"
                :use-lazy-load="true"
                :context-action-list="[`newFolder`]"
                :display-mode="state.displayMode"
                @lazy-load="treeLazyLoad"
                @context-action="treeContextAction" />
            </div>
          </w-scroll-area>
        </div>
        <div class="w-2/3">
          <!--
            Scrolls on its own, as the tree beside it does: this row is a fixed 300px, and a folder
            with more entries than that holds simply drew straight over the path bar, the two fields
            and the buttons underneath.
          -->
          <w-scroll-area style="height: 300px">
            <w-list class="page-save-dialog-filelist" dense>
              <w-item
                v-for="item of files"
                :key="item.id"
                clickable
                active-class="active"
                :active="item.id === state.currentFileId"
                @click="selectItem(item)">
                <w-item-section side>
                  <w-icon :name="item.icon" size="sm" :style="item.iconStyle" />
                </w-item-section>
                <w-item-section>
                  <w-item-label>{{ item.title }}</w-item-label>
                </w-item-section>
              </w-item>
            </w-list>
          </w-scroll-area>
        </div>
      </div>
      <div class="page-save-dialog-path font-robotomono">{{ currentFolderPath }}</div>
      <!-- -> What is moved here keeps its name, so the links to its pages are the one thing left to ask
              about -- and only when there may be a page in it -->
      <w-list class="py-2" v-if="asksAboutLinks">
        <w-item tag="label">
          <blueprint-icon icon="link" />
          <w-item-section>
            <w-item-label>{{ t(`fileman.bulk.updateLinks`) }}</w-item-label>
            <w-item-label caption>{{
              t(
                props.mode === `moveFolder` || includesFolders
                  ? `fileman.folderUpdateLinksHint`
                  : `pageRenameDialog.updateLinksHint`
              )
            }}</w-item-label>
          </w-item-section>
          <w-item-section avatar>
            <w-toggle v-model="state.updateLinks" :aria-label="t(`fileman.bulk.updateLinks`)" />
          </w-item-section>
        </w-item>
      </w-list>
      <w-list class="py-2" v-if="!isFolderMode">
        <!--
          A folder is named twice over -- what it is called, and the segment its children's paths are
          built from -- so a copy asks for both, the way the create and rename dialogs do. The path
          follows the title until that field is touched, which is what makes `Guides copy` arrive as
          `guides-copy` without anybody typing it.
        -->
        <w-item v-if="isFolderCopyMode">
          <blueprint-icon icon="folder" />
          <w-item-section>
            <w-input
              v-model="state.title"
              :label="t(`fileman.folderTitle`)"
              dense
              autofocus
              @keyup:enter="save" />
          </w-item-section>
        </w-item>
        <!--
          A page has a title and, separately, the path segment it is addressed by; a file has one
          name that is both, so the asset mode asks for that alone.
        -->
        <w-item v-if="!isAssetMode && !isFolderCopyMode">
          <blueprint-icon icon="new-document" />
          <w-item-section>
            <w-input
              v-model="state.title"
              :label="t(`pageSaveDialog.pageTitle`)"
              dense
              autofocus
              @focus="state.currentFileId = null"
              @keyup:enter="save" />
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon :icon="isAssetMode ? `image` : `file-submodule`" />
          <w-item-section>
            <w-input
              v-model="state.path"
              :label="t(pathField.label)"
              :hint="pathField.hint ? t(pathField.hint) : undefined"
              dense
              :autofocus="isAssetMode"
              @focus="onPathFocus"
              @keyup:enter="save" />
          </w-item-section>
        </w-item>
        <!--
          Only when moving a page: the links pointing at it say its old address, and this is whether
          they are rewritten to say the new one. Asked of a rename that keeps the path too, where it
          simply has nothing to do.
        -->
        <w-item v-if="props.mode === `renamePage`" tag="label">
          <blueprint-icon icon="link" />
          <w-item-section>
            <w-item-label>{{ t(`pageRenameDialog.updateLinks`) }}</w-item-label>
            <w-item-label caption>{{ t(`pageRenameDialog.updateLinksHint`) }}</w-item-label>
          </w-item-section>
          <w-item-section avatar>
            <w-toggle v-model="state.updateLinks" :aria-label="t(`pageRenameDialog.updateLinks`)" />
          </w-item-section>
        </w-item>
      </w-list>
      <w-card-actions class="card-actions px-4">
        <w-btn class="acrylic-btn" icon="la:ellipsis-h" color="blue-grey" padding="xs sm" flat>
          <w-tooltip anchor="center right" self="center left">Display Options</w-tooltip>
          <w-menu auto-close anchor="top left" self="bottom left">
            <w-card class="p-2">
              <w-list dense>
                <w-item clickable @click="state.displayMode = `path`">
                  <w-item-section side>
                    <w-icon
                      :name="state.displayMode === `path` ? `la:check-circle` : `la:circle`"
                      :color="state.displayMode === `path` ? `positive` : `grey`"
                      size="xs" />
                  </w-item-section>
                  <w-item-section class="pr-2">{{
                    t('pageSaveDialog.displayModePath')
                  }}</w-item-section>
                </w-item>
                <w-item clickable @click="state.displayMode = `title`">
                  <w-item-section side>
                    <w-icon
                      :name="state.displayMode === `title` ? `la:check-circle` : `la:circle`"
                      :color="state.displayMode === `title` ? `positive` : `grey`"
                      size="xs" />
                  </w-item-section>
                  <w-item-section class="pr-2">{{
                    t('pageSaveDialog.displayModeTitle')
                  }}</w-item-section>
                </w-item>
              </w-list>
            </w-card>
          </w-menu>
        </w-btn>
        <w-space />
        <w-btn
          class="acrylic-btn"
          icon="la:times"
          :label="t(`common.actions.cancel`)"
          color="cancel"
          padding="xs md"
          flat
          @click="onDialogCancel" />
        <w-btn
          icon="la:check"
          :label="t(`common.actions.save`)"
          unelevated
          color="primary"
          padding="xs md"
          @click="save" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { confirm, dialog, dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { computed, onMounted, reactive, ref, watch } from 'vue'

import fileTypes, { pageTypeIcon, unknownFileIcon } from '../helpers/fileTypes'
import { folderIconStyle } from '@/helpers/folderColors'

import FolderCreateDialog from '@/components/FolderCreateDialog.vue'
import LocaleSelectorMenu from '@/components/LocaleSelectorMenu.vue'
import Tree from '@/components/TreeNav.vue'

import { useSiteStore } from '@/stores/site'
import { apiErrorMessage } from '@/helpers/apiError'
import {
  isValidPathSegment,
  normalizeNewPagePath,
  pathSegmentFromTitle,
  pathSegmentToWrite
} from '@/helpers/pagePaths'

// PROPS

const props = defineProps({
  mode: {
    type: String,
    required: false,
    default: 'savePage'
  },
  itemId: {
    type: String,
    required: false,
    default: ''
  },
  folderPath: {
    type: String,
    required: false,
    default: ''
  },
  itemTitle: {
    type: String,
    required: false,
    default: ''
  },
  itemFileName: {
    type: String,
    required: false,
    default: ''
  },
  /**
   * Whether the path name in `itemFileName` was already chosen, so it is kept as it is rather than
   * derived from the title. The title still drives it again once the field is emptied.
   */
  keepPath: {
    type: Boolean,
    required: false,
    default: false
  },
  /**
   * The locale to browse, and — where the mode allows it — the one the page ends up in. The caller's
   * to give: the page view means the page on screen, the file manager means whichever locale it is
   * listing. The site's primary when absent.
   */
  locale: {
    type: String,
    required: false,
    default: null
  },
  /** In `moveItems` mode, whether the items include a page, which is what asks about its links. */
  includesPages: {
    type: Boolean,
    required: false,
    default: false
  },
  /** The same for a folder, whose pages move with it. */
  includesFolders: {
    type: Boolean,
    required: false,
    default: false
  }
})

// EMITS

defineEmits([...dialogComponentEmits])

// DIALOG

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

// STORES

const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  displayMode: 'title',
  locale: props.locale || siteStore.locales.primary,
  currentFolderId: null,
  currentFileId: null,
  isFetching: false,
  treeNodes: {},
  treeRoots: [],
  fileList: [],
  title: '',
  path: '',
  // -> The page's own name in the modes that start from one, kept as it is when asked for again --
  //    see `pathSegmentToWrite`
  currentPath: null,
  typesToFetch: [],
  pathDirty: false,
  updateLinks: true
})

// REFS

const treeComp = ref(null)

// COMPUTED

const header = computed(() => {
  switch (props.mode) {
    case 'duplicatePage': {
      return { icon: 'img:/_assets/icons/color-documents.svg', title: 'pageDuplicateDialog.title' }
    }
    case 'renamePage': {
      return { icon: 'img:/_assets/icons/fluent-rename.svg', title: 'pageRenameDialog.title' }
    }
    // -> Out of the recycle bin, to somewhere other than where it was: that path has been taken
    case 'restorePage': {
      return { icon: 'img:/_assets/icons/fluent-save-as.svg', title: 'fileman.restorePageTo' }
    }
    case 'renameAsset': {
      return { icon: 'img:/_assets/icons/fluent-rename.svg', title: 'fileman.assetRenameMove' }
    }
    case 'moveFolder': {
      return { icon: 'img:/_assets/icons/fluent-folder-tree.svg', title: 'fileman.folderMove' }
    }
    case 'moveItems': {
      return { icon: 'img:/_assets/icons/fluent-folder-tree.svg', title: 'fileman.bulk.moveTitle' }
    }
    case 'duplicateFolder': {
      return { icon: 'img:/_assets/icons/color-documents.svg', title: 'fileman.folderDuplicate' }
    }
    default: {
      return { icon: 'img:/_assets/icons/fluent-save-as.svg', title: 'pageSaveDialog.title' }
    }
  }
})

/** Whether this is browsing for somewhere to put a file rather than a page. */
const isAssetMode = computed(() => props.mode === 'renameAsset')

/**
 * Whether this is picking a destination and nothing else. A folder keeps its own name and title when
 * it moves -- renaming one is its own dialog -- so there is no field to fill in, and the browser is
 * the whole of the form. The same for a File Manager selection (`moveItems`), every item of which
 * keeps its name.
 */
const isFolderMode = computed(() => ['moveFolder', 'moveItems'].includes(props.mode))

/** Whether pages may move with what is being moved, which is what asks about the links to them. */
const asksAboutLinks = computed(
  () =>
    props.mode === 'moveFolder' ||
    (props.mode === 'moveItems' && (props.includesPages || props.includesFolders))
)

/**
 * Whether a folder is being copied, which asks for a destination AND a name: the copy is a new folder
 * and needs one of its own, defaulted to the source's with `copy` on the end.
 */
const isFolderCopyMode = computed(() => props.mode === 'duplicateFolder')

/** What the one field every mode shares is asking for. */
const pathField = computed(() => {
  if (isAssetMode.value) {
    return { label: 'fileman.assetFileName', hint: 'fileman.assetFileNameHint' }
  }
  if (isFolderCopyMode.value) {
    return { label: 'fileman.folderFileName', hint: 'fileman.folderFileNameHint' }
  }
  return { label: 'pageSaveDialog.pathName', hint: null }
})

const currentFolderPath = computed(() => {
  const folderNode = state.currentFolderId ? state.treeNodes[state.currentFolderId] : null
  if (!folderNode?.fileName) {
    return '/'
  }
  return folderNode.folderPath
    ? `/${folderNode.folderPath}/${folderNode.fileName}/`
    : `/${folderNode.fileName}/`
})

const files = computed(() => {
  return state.fileList.map((f) => {
    switch (f.type) {
      case 'folder': {
        f.icon = fileTypes.folder.icon
        f.iconStyle = folderIconStyle(f.hue)
        break
      }
      case 'page': {
        f.icon = pageTypeIcon(f.pageType, f.isFeedbackIdea)
        break
      }
      case 'asset': {
        f.icon = fileTypes[f.fileExt]?.icon ?? unknownFileIcon
        break
      }
    }
    return f
  })
})

// WATCHERS

watch(
  () => state.currentFolderId,
  async (newValue) => {
    await loadTree({ parentId: newValue })
  }
)

watch(
  () => state.title,
  (newValue) => {
    if (state.pathDirty && !state.path) {
      state.pathDirty = false
    }
    if (!state.pathDirty) {
      state.path = pathSegmentFromTitle(newValue)
    }
  }
)

// METHODS

/** Typing in the path field takes over from the tree selection that was driving it. */
function onPathFocus() {
  state.pathDirty = true
  state.currentFileId = null
}

async function save() {
  // -> Nothing to validate: the destination is whatever folder the browser is open on, and the site
  //    root is a real answer
  if (isFolderMode.value) {
    onDialogOK({
      locale: state.locale,
      folderPath: currentFolderPath.value.slice(1, -1),
      ...(asksAboutLinks.value ? { updateLinks: state.updateLinks } : {})
    })
    return
  }
  /*
    A folder is held to what a folder is held to everywhere else: a title that is shown, and a path
    segment that every page underneath is addressed through. The server checks both again, and it is
    the one that decides whether the name is free where the copy is going.
  */
  if (isFolderCopyMode.value) {
    if (!state.title?.trim()) {
      notify({ type: 'negative', message: t('fileman.folderTitleMissing') })
      return
    }
    state.path = normalizeNewPagePath(state.path)
    if (!isValidPathSegment(state.path)) {
      notify({ type: 'negative', message: t('fileman.folderFileNameInvalid') })
      return
    }
    onDialogOK({
      locale: state.locale,
      folderPath: currentFolderPath.value.slice(1, -1),
      pathName: state.path,
      title: state.title.trim()
    })
    return
  }
  /*
    A file name is not a slug: it keeps its extension, which is what decides the type the file is
    served as, so the page rules below -- which refuse a dot -- cannot be applied to it. Held to what
    the rename dialog it replaces asked for, and left to the server to sanitize beyond that; the
    stored name comes back on the response.
  */
  if (isAssetMode.value) {
    const name = state.path?.trim() ?? ''
    if (name.length < 2 || !name.includes('.')) {
      notify({
        type: 'negative',
        message: t('fileman.renameAssetInvalid')
      })
      return
    }
    onDialogOK({
      locale: state.locale,
      folderPath: currentFolderPath.value.slice(1, -1),
      fileName: name
    })
    return
  }
  if (!state.title?.trim()) {
    notify({
      type: 'negative',
      message: t('pageSaveDialog.titleMissing')
    })
    return
  }
  // -> A path is a URL: casing, spaces and underscores are corrected rather than refused, the way the
  //    server does it, and the field is left showing what will actually be saved
  state.path = pathSegmentToWrite(state.path, state.currentPath)
  if (state.path !== state.currentPath && !isValidPathSegment(state.path)) {
    notify({
      type: 'negative',
      message: t('pageSaveDialog.pathInvalid')
    })
    return
  }
  onDialogOK({
    title: state.title.trim(),
    locale: state.locale,
    path:
      currentFolderPath.value.length > 1
        ? `${currentFolderPath.value.substring(1)}${state.path}`
        : state.path,
    // -> Only meaningful to a move, and only offered by the rename mode
    ...(props.mode === 'renamePage' ? { updateLinks: state.updateLinks } : {})
  })
}

/**
 * Browse another locale.
 *
 * Back to its root: the folder that was open belongs to the tree being left, and a folder id from it
 * would list somebody else's contents under this locale's name.
 */
async function switchLocale(locale) {
  if (locale === state.locale) {
    return
  }
  state.locale = locale
  state.treeNodes = {}
  state.treeRoots = []
  state.currentFolderId = null
  state.currentFileId = null
  state.fileList = []
  treeComp.value?.resetLoaded()
  await loadTree({ initLoad: true })
}

async function treeLazyLoad(nodeId, isCurrent, { done }) {
  await loadTree({ parentId: nodeId })
  done()
}

/**
 * Loads one folder into the tree, and — when that folder is the selected one — into the file list.
 *
 * `initLoad` asks for the folders above the one being listed as well, so that opening the dialog on a
 * page buried a few levels down draws its whole branch from a single request. Those extra entries come
 * back flagged `isAncestor` and belong in the tree only, never in the file list.
 */
async function loadTree({ parentId = null, parentPath = null, initLoad = false }) {
  if (state.isFetching) {
    return
  }
  state.isFetching = true
  if (!parentId) {
    parentId = null
  }
  const isCurrentFolder = parentId === state.currentFolderId
  if (isCurrentFolder) {
    state.currentFileId = null
    state.fileList = []
  }
  try {
    const items = await API_CLIENT.get(`sites/${siteStore.id}/tree`, {
      searchParams: {
        locale: state.locale,
        ...(parentId ? { parentId } : {}),
        ...(parentPath ? { parentPath } : {}),
        ...(state.typesToFetch?.length > 0 ? { types: state.typesToFetch.join(',') } : {}),
        includeAncestors: initLoad,
        includeRootFolders: initLoad
      }
    }).json()
    if (items?.length > 0) {
      const newTreeRoots = []
      for (const item of items) {
        switch (item.type) {
          case 'folder': {
            // -> Tree Nodes
            state.treeNodes[item.id] = {
              folderPath: item.folderPath,
              fileName: item.fileName,
              title: item.title,
              hue: item.hue,
              children: state.treeNodes[item.id]?.children ?? []
            }

            // -> Set Ancestors / Tree Roots
            if (item.folderPath) {
              let folderParentId = parentId
              if (!folderParentId) {
                const parentFolderParts = item.folderPath.split('/')
                const parentFolder = items.find(
                  (i) =>
                    i.folderPath === parentFolderParts.slice(0, -1).join('/') &&
                    i.fileName === parentFolderParts.at(-1)
                )
                folderParentId = parentFolder?.id
              }
              if (
                item.id !== folderParentId &&
                !state.treeNodes[folderParentId]?.children?.includes(item.id)
              ) {
                state.treeNodes[folderParentId]?.children?.push(item.id)
              }
            } else {
              newTreeRoots.push(item.id)
            }

            // -> File List
            if (isCurrentFolder && !item.isAncestor) {
              state.fileList.push({
                id: item.id,
                type: 'folder',
                title: item.title,
                fileName: item.fileName,
                hue: item.hue
              })
            }
            break
          }
          case 'page': {
            if (isCurrentFolder) {
              state.fileList.push({
                id: item.id,
                type: 'page',
                title: item.title,
                pageType: item.editor || 'markdown',
                isFeedbackIdea: item.isFeedbackIdea ?? false,
                folderPath: item.folderPath,
                fileName: item.fileName,
                createdAt: item.createdAt,
                updatedAt: item.updatedAt
              })
            }
            break
          }
          // -> Only the asset mode asks for these, and it asks for them so that the folder being
          //    picked shows the files already in it -- which is where a name clash becomes visible
          case 'asset': {
            if (isCurrentFolder) {
              state.fileList.push({
                id: item.id,
                type: 'asset',
                title: item.title,
                fileExt: item.fileExt,
                folderPath: item.folderPath,
                fileName: item.fileName
              })
            }
            break
          }
        }
      }
      if (newTreeRoots.length > 0) {
        state.treeRoots = newTreeRoots
      }
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('pageSaveDialog.loadFailed'),
      caption: apiErrorMessage(err, 'An unexpected error occured.')
    })
  }
  if (parentId) {
    treeComp.value?.setLoaded(parentId)
  }
  state.isFetching = false
}

function treeContextAction(nodeId, action) {
  switch (action) {
    case 'newFolder': {
      newFolder(nodeId)
      break
    }
  }
}

function selectItem(item) {
  // -> A folder is somewhere to save into, not something to overwrite
  if (item.type === 'folder') {
    state.currentFolderId = item.id
    treeComp.value?.setOpened(item.id)
    return
  }
  state.currentFileId = item.id
  state.pathDirty = true
  state.title = item.title
  state.path = item.fileName
}

function newFolder(parentId) {
  dialog({
    component: FolderCreateDialog,
    componentProps: {
      parentId,
      locale: state.locale
    }
  }).onOk(() => {
    loadTree({ parentId })
  })
}

/**
 * The page permissions the session holds at a path, in the locale being browsed. Asked directly
 * rather than through the user store, whose `pagePermissions` describe the page on screen and are
 * not this dialog's to replace. Nothing on a failure, so a question that went unanswered offers
 * nothing rather than everything.
 */
async function permissionsAt(path) {
  try {
    return await API_CLIENT.post(`sites/${siteStore.id}/pages/userPermissions`, {
      json: { path, locale: state.locale }
    }).json()
  } catch {
    return []
  }
}

/** The slash path a folder's own children are addressed under. */
function folderPathOfNode(node) {
  return node.folderPath ? `${node.folderPath}/${node.fileName}` : node.fileName
}

/** The id of an already-loaded folder, addressed the way a path addresses it. */
function findFolderIdByPath(path) {
  if (!path) {
    return null
  }
  const entry = Object.entries(state.treeNodes).find(([, node]) => folderPathOfNode(node) === path)
  return entry?.[0] ?? null
}

/**
 * A page being saved into folders that do not exist yet -- somebody followed a link to `foo/bar/abc`
 * and neither `foo` nor `bar` is there. The browser can only open on a folder that exists, so the
 * author is asked whether to create the missing ones first rather than having the page quietly
 * offered the root instead.
 *
 * One request creates the whole branch: the server fills in every missing folder above the one
 * asked for, each titled with its own path name, which is all anybody has said about it so far.
 *
 * Only offered to an author who could go through with it: `write:pages` where the page is going,
 * since folders made for a page that cannot then be saved there are litter, and `write:pages` or
 * `manage:pages` on the folder, which is what the server asks of whoever creates one. Both asked in
 * the locale being browsed, which is the one the page will be written in. The server checks both
 * again regardless.
 *
 * @param {string} folderPath The folder the page is meant to go in.
 * @param {string} pageName The page's own path name inside it.
 * @returns {Promise<string|null>} The folder to open the browser on: the one asked for once it has
 *   been created, otherwise the deepest of its ancestors that does exist (null for the root).
 */
async function offerMissingFolders(folderPath, pageName) {
  const parts = folderPath.split('/')
  let existingDepth = parts.length - 1
  while (existingDepth > 0 && !findFolderIdByPath(parts.slice(0, existingDepth).join('/'))) {
    existingDepth--
  }
  const nearestId = findFolderIdByPath(parts.slice(0, existingDepth).join('/'))
  const missing = parts.slice(existingDepth)

  const [atPage, atFolder] = await Promise.all([
    permissionsAt(pageName ? `${folderPath}/${pageName}` : folderPath),
    permissionsAt(folderPath)
  ])
  const mayCreateFolder = atFolder.includes('write:pages') || atFolder.includes('manage:pages')
  if (!atPage.includes('write:pages') || !mayCreateFolder) {
    return nearestId
  }

  const accepted = await new Promise((resolve) => {
    confirm({
      title: t('pageSaveDialog.missingFoldersTitle', missing.length),
      icon: 'img:/_assets/icons/fluent-folder-tree.svg',
      message: t('pageSaveDialog.missingFolders', { folders: `/${folderPath}/` }, missing.length),
      cancel: true,
      okLabel: t('pageSaveDialog.missingFoldersCreate', missing.length),
      cancelLabel: t('pageSaveDialog.missingFoldersSkip')
    })
      .onOk(() => resolve(true))
      .onCancel(() => resolve(false))
  })
  if (!accepted) {
    return nearestId
  }

  let folder
  try {
    const resp = await API_CLIENT.post(`sites/${siteStore.id}/tree/folders`, {
      json: {
        parentPath: parts.slice(0, -1).join('/') || null,
        pathName: parts.at(-1),
        title: parts.at(-1),
        locale: state.locale
      }
    }).json()
    // -> The API client does not throw on 400, so a refused name comes back as a parsed error
    if (resp?.ok === false) {
      throw new Error(resp.message || 'An unexpected error occured.')
    }
    folder = resp.folder
  } catch (err) {
    notify({
      type: 'negative',
      message: t('pageSaveDialog.missingFoldersFailed'),
      caption: apiErrorMessage(err)
    })
    return nearestId
  }
  /*
    The new branch, ancestors included, so that the tree can draw it open down to the new folder.
    Addressed as the server filed it rather than as it was asked for: a name is normalized for writing
    on the way in, and the path this came from was only normalized for a lookup -- `foo_bar` arrives
    as `foo-bar`.
  */
  await loadTree({ parentPath: folderPathOfNode(folder), initLoad: true })
  return state.treeNodes[folder.id] ? folder.id : nearestId
}

// MOUNTED

onMounted(async () => {
  let fPath = props.folderPath
  let fName = props.itemFileName
  if (props.itemFileName?.includes('/')) {
    const fParts = props.itemFileName.split('/')
    fPath = fParts.slice(0, -1).join('/')
    fName = fParts.at(-1)
  }
  switch (props.mode) {
    case 'savePage':
    case 'duplicatePage': {
      state.typesToFetch = ['folder', 'page']
      state.pathDirty = props.keepPath
      break
    }
    case 'renamePage':
    case 'restorePage': {
      state.typesToFetch = ['folder', 'page']
      state.pathDirty = true
      state.currentPath = fName || null
      break
    }
    /*
      Assets rather than pages in the file list: this is browsing for a folder to put a file in, and
      what is worth seeing there is the other files already in it. `pathDirty` because an asset has
      no title of its own to derive a name from -- the two are the same string.
    */
    case 'renameAsset': {
      state.typesToFetch = ['folder', 'asset']
      state.pathDirty = true
      break
    }
    // -> Folders alone: the answer being picked is which one to move into, and a listing of the pages
    //    beside it is not part of that question
    case 'moveFolder':
    case 'moveItems': {
      state.typesToFetch = ['folder']
      state.pathDirty = true
      break
    }
    case 'duplicateFolder': {
      state.typesToFetch = ['folder']
      break
    }
  }
  /*
    A copy is offered the source's name with `copy` on the end, which the path field then slugs into
    `guides-copy`. Set before the watcher can see it -- it only follows the title while the path has
    not been touched, and this is one write, not a typed one.
  */
  state.title = isFolderCopyMode.value ? `${props.itemTitle} copy` : props.itemTitle || ''
  state.path = isFolderCopyMode.value ? `${fName}-copy` : fName || ''
  await loadTree({
    parentPath: fPath,
    initLoad: true
  })
  // -> A page that lives in a subfolder opens the browser on that subfolder rather than on the root.
  //    The initial request asked for the ancestors too, so the whole branch is already here.
  let startFolderId = findFolderIdByPath(fPath)
  if (fPath && !startFolderId && props.mode === 'savePage') {
    startFolderId = await offerMissingFolders(fPath, fName)
    // -> The first listing was of a folder that is not there, and so empty. Opening on a folder
    //    reloads the list through the watcher, but staying on the root has to ask for it again
    if (!startFolderId) {
      await loadTree({})
    }
  }
  if (startFolderId) {
    // -> The folder's own path rather than `fPath`, which it is not when the browser fell back to the
    //    nearest existing ancestor or the server normalized the name of a folder it just created
    const parts = folderPathOfNode(state.treeNodes[startFolderId]).split('/')
    for (let i = 1; i <= parts.length; i++) {
      const ancestorId = findFolderIdByPath(parts.slice(0, i).join('/'))
      if (ancestorId) {
        treeComp.value?.setOpened(ancestorId)
      }
    }
    state.currentFolderId = startFolderId
  }
})
</script>

<style lang="scss">
@use 'sass:color';

.page-save-dialog {
  /*
    The header draws its separator as an OUTSET box-shadow, which is painted with the header's own
    background -- and a later sibling's background is painted after it. So the tinted tree column
    covered that 1px line while the untinted file list left it showing, and the two columns looked as
    though they started at different heights.

    Positioning the header puts it above both: a positioned element paints over its in-flow siblings,
    so the line survives across the full width.
  */
  .card-header {
    position: relative;
  }

  &-browser {
    height: 300px;
    max-height: 90vh;
    /* -> Belt and braces with the scroll areas inside: whatever either column ends up holding, the
          browser cannot spill over the fields and buttons below it */
    overflow: hidden;
    border-bottom: 1px solid #fff;

    @at-root .body--light & {
      border-bottom-color: $blue-grey-1;
    }
    @at-root .body--dark & {
      border-bottom-color: $dark-3;
    }
  }

  /*
    Tinted so the tree reads as a column of its own rather than running into the file list beside it.

    This was a `> .col-4` rule, which the layout migration left pointing at a class that no longer
    exists -- the columns are Tailwind fractions now -- so the pane had been plain white since.
  */
  &-tree {
    @at-root .body--light & {
      background-color: $blue-grey-1;
    }
    @at-root .body--dark & {
      background-color: $dark-4;
    }
  }

  &-filelist {
    padding: 8px 12px;

    > .w-item {
      padding: 4px 6px;
      border-radius: 4px;

      &.active {
        background-color: var(--color-primary);
        color: #fff;

        .fileman-filelist-label .w-item-label--caption {
          color: rgba(255, 255, 255, 0.7);
        }

        .fileman-filelist-side .text-caption {
          color: rgba(255, 255, 255, 0.7);
        }
      }
    }
  }

  &-path {
    padding: 5px 16px;
    font-size: 12px;
    border-bottom: 1px solid #fff;

    @at-root .body--light & {
      background-color: color.adjust($blue-grey-1, $lightness: 4%);
      border-bottom-color: $blue-grey-1;
      color: $blue-grey-9;
    }
    @at-root .body--dark & {
      background-color: color.adjust($dark-4, $lightness: -1%);
      border-bottom-color: $dark-1;
      color: $blue-grey-3;
    }
  }
}
</style>
