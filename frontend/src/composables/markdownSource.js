import { useI18n } from 'vue-i18n'

import { notify } from '@/composables/notify'
import { dataRoomBlockNotice, fileReference } from '@/helpers/dataRoomRender'
import { renderPermissionsOf, sanitizeRender } from '@/helpers/sanitizeRender'

import { useCommonStore } from '@/stores/common'
import { useDataRoomDocumentStore, useDataRoomStore } from '@/stores/dataRoom'
import { useEditorStore } from '@/stores/editor'
import { useLiveNoteStore } from '@/stores/liveNote'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/**
 * What the Markdown editor is editing: a page, a live note, or a document in a data room.
 *
 * The editor itself is the same for all three. Everything that differs is answered by the object this
 * returns, so that a kind of document is described in one place rather than by a check in each of the
 * twenty places it matters.
 *
 * Call it during `setup()`. The answers are functions wherever they can change while the editor is open.
 *
 * @typedef {object} MarkdownSource
 * @property {object} doc The store holding `content`, `render` and `setRender`.
 * @property {boolean} storesItself Whether the collaboration room is what stores the document. There is
 *   then no save, nothing is ever pending, and the session belongs to the view around the editor, which
 *   keeps it open for its Reader. A page is the one kind that is saved, with a session of its own.
 * @property {() => boolean} isShared Whether the edit goes through a collaboration room at all.
 * @property {() => string} locale What the preview is drawn in.
 * @property {() => boolean} isPreviewCentered Whether the preview is held to the centered measure.
 * @property {boolean} hasActionsRail Whether the page's actions run down beside the preview.
 * @property {boolean} refersToWiki Whether it may name the wiki's pages and files, and so whether the
 *   editor offers to pick one.
 * @property {boolean} hasTitleBar Whether the bar above edits the title, as the document's opening H1.
 * @property {(text: string) => void} setContent Take in what the editor holds.
 * @property {() => Promise<Array<object>>} loadBlocks The site's blocks, as this document may use them.
 * @property {(tag: string) => string} blockNotice What is said over a block that cannot be used.
 * @property {boolean} explainsBlocks Whether a reader is told that as well, and not only an author.
 * @property {() => string} emptyLabel What a reader is shown in place of a document with nothing in it.
 * @property {() => any} revision Changes when the document has to be drawn again although its text is the
 *   same: a data room's files, which it names. Watched.
 * @property {(md: object, text: string, blocks: Array<object>) => string} render Sanitized HTML.
 * @property {?object} uploads How a file brought into the text is stored at once. Null for a page, whose
 *   files wait for the save.
 *
 * @param {{ kind: 'page' } | { kind: 'note', key: string } | { kind: 'dataRoom' }} source
 * @returns {MarkdownSource}
 */
export function useMarkdownSource(source) {
  switch (source.kind) {
    case 'note':
      return noteSource(source.key)
    case 'dataRoom':
      return dataRoomSource()
    default:
      return pageSource()
  }
}

function pageSource() {
  const { t } = useI18n()
  const editorStore = useEditorStore()
  const pageStore = usePageStore()
  const siteStore = useSiteStore()
  const userStore = useUserStore()
  return {
    doc: pageStore,
    storesItself: false,
    /*
      Deliberately narrow. A page being created has no id to gather anyone around yet, and a suggestion
      is one person's private draft of a page they may not write to — the server refuses a room for it,
      and asking for one anyway would only produce a rejected socket on every keystroke of every
      suggestion.
    */
    isShared: () =>
      siteStore.features.collaborativeEditing &&
      userStore.authenticated &&
      editorStore.mode === 'edit' &&
      Boolean(pageStore.id),
    locale: () => pageStore.locale,
    // -> The site theme's own, since this previews how the page will be drawn
    isPreviewCentered: () => siteStore.theme.contentWidth === 'centered',
    hasActionsRail: true,
    refersToWiki: true,
    hasTitleBar: false,
    setContent(content) {
      editorStore.$patch({
        lastChangeTimestamp: Temporal.Now.instant()
      })
      pageStore.$patch({
        content,
        // -> What the author has typed IS the source, whatever the load did or did not deliver; see
        //    the guard in `pageSave`
        contentLoaded: true
      })
    },
    loadBlocks: () => fetchSiteBlocks(siteStore.id),
    blockNotice: () => t('editor.blockNotEnabled'),
    explainsBlocks: false,
    emptyLabel: () => t('liveNote.empty'),
    revision: () => null,
    render: (md, content, blocks) =>
      sanitizeRender(
        // -> The page's own path, because a relative image in the source is relative to the folder it
        //    sits in -- and it is being edited, so it is whatever the path field says right now
        md.render(content, {
          pagePath: pageStore.path,
          pageExtensions: siteStore.pageExtensions
        }),
        // -> Against what this session may embed on the page, which is also what saving it would keep
        {
          permissions: renderPermissionsOf(userStore.pagePermissions),
          blocks,
          blobImages: true
        }
      ),
    uploads: null
  }
}

/** The image formats a live note takes, as the browser's file picker is to offer them. */
const NOTE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']

function noteSource(key) {
  const { t } = useI18n()
  const commonStore = useCommonStore()
  const liveNoteStore = useLiveNoteStore()
  const siteStore = useSiteStore()
  const userStore = useUserStore()
  return {
    doc: liveNoteStore,
    storesItself: true,
    isShared: () =>
      siteStore.features.collaborativeEditing &&
      siteStore.features.liveNotes &&
      userStore.authenticated,
    // -> A note has no locale, so the interface's: what the person writing it reads the wiki in
    locale: () => commonStore.locale,
    // -> A note is never drawn anywhere but here, and reads best centered
    isPreviewCentered: () => true,
    hasActionsRail: false,
    refersToWiki: true,
    hasTitleBar: true,
    setContent(content) {
      liveNoteStore.content = content
    },
    loadBlocks: () => fetchSiteBlocks(siteStore.id),
    blockNotice: () => t('editor.blockNotEnabled'),
    explainsBlocks: false,
    emptyLabel: () => t('liveNote.empty'),
    revision: () => null,
    render: (md, content, blocks) =>
      sanitizeRender(
        // -> A note sits in no folder, so its relative links are relative to the root
        md.render(content, { pagePath: '', pageExtensions: siteStore.pageExtensions }),
        // -> Never saved, and embeds nothing
        { blocks, blobImages: true }
      ),
    uploads: {
      buttonLabel: () => t('liveNote.insertImage'),
      // -> Only what the picker filters on: the server decides by the bytes
      mimeTypes: NOTE_IMAGE_TYPES,
      /** Anything that is not an image is refused before anything is sent. */
      accept(files) {
        const images = files.filter((file) => file.type.startsWith('image/'))
        if (images.length < files.length) {
          notify({ type: 'warning', message: t('liveNote.imagesOnly') })
        }
        return images
      },
      /** Into a folder of the note's own on the server, that no listing shows (`liveNotes.addImage`). */
      async upload(file) {
        const resp = await API_CLIENT.post(`sites/${siteStore.id}/notes/${key}/images`, {
          headers: { 'content-type': file.type },
          body: file,
          // -> An upload takes as long as the reader's connection does, so nothing on this side gives up on it
          timeout: false
        }).json()
        return { name: file.name, url: resp.url, isImage: true }
      },
      failure: (name) => t('liveNote.imageUploadFailed', { name })
    }
  }
}

function dataRoomSource() {
  const { t } = useI18n()
  const commonStore = useCommonStore()
  const documentStore = useDataRoomDocumentStore()
  const dataRoomStore = useDataRoomStore()
  return {
    doc: documentStore,
    storesItself: true,
    // -> Only ever mounted for somebody who may write in the room, who may have no account
    isShared: () => true,
    locale: () => commonStore.locale,
    isPreviewCentered: () => true,
    hasActionsRail: false,
    // -> An external person has no business with the wiki's tree, and a room has files of its own
    refersToWiki: false,
    hasTitleBar: false,
    setContent(content) {
      documentStore.content = content
    },
    loadBlocks: () => dataRoomStore.loadBlocks(),
    blockNotice: (tag) => dataRoomBlockNotice(tag, t),
    // -> The document came from somebody else, who may have had no way to know
    explainsBlocks: true,
    emptyLabel: () => t('dataRoom.document.empty'),
    revision: () => dataRoomStore.filesRevision,
    render: (md, content, blocks) => dataRoomStore.renderDocument(md, content, blocks, t),
    uploads: {
      buttonLabel: () => t('dataRoom.editor.insertFile'),
      mimeTypes: undefined,
      accept: (files) => files,
      // -> By name rather than by address, so that the document still works once downloaded next to its files
      async upload(file) {
        const added = await dataRoomStore.upload(file)
        return {
          name: added.name,
          url: fileReference(added.name),
          isImage: added.mimeType.startsWith('image/')
        }
      },
      failure: (name) => t('dataRoom.uploadFailed', { name })
    }
  }
}

async function fetchSiteBlocks(siteId) {
  return (await API_CLIENT.get(`sites/${siteId}/blocks`).json()) ?? []
}
