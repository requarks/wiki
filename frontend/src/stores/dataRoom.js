import { defineStore } from 'pinia'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'

import { throttle } from 'es-toolkit/function'

import {
  DATA_ROOM_REJOIN,
  DATA_ROOM_SOCKET,
  collabUserColor,
  renewPresence
} from '@/composables/collab'
import { answered } from '@/helpers/apiError'
import { renderDataRoomDocument } from '@/helpers/dataRoomRender'

import { useCollabStore } from './collab'
import { useSiteStore } from './site'
import { useUserStore } from './user'

/** Frame type of the room's own notices, on the socket that is otherwise presence. See `core/collab.ts`. */
const MESSAGE_NOTICE = 2

/** The room's socket, and the document y-websocket wants one for. Nothing is ever in it. */
let provider = null
let presenceDoc = null

/** The file this visitor has open, for whichever socket is telling. */
let openFile = null

/** Counts the rooms opened, so that an answer about one that was left is recognized. */
let visit = 0

const NO_ROOM = {
  id: '',
  key: '',
  name: '',
  role: null,
  mayWrite: false,
  canManage: false,
  isGuest: false,
  person: null,
  createdAt: null,
  expiresAt: null,
  /** The file shown to whoever enters without a link to another one, or null. */
  startFileId: null,
  /** Whether a manager lets AI assistants act here, and whether the wiki lets them into any room. */
  allowAssistants: false,
  assistantsAvailable: false,
  size: 0,
  maxSize: 0,
  files: []
}

/**
 * The document that is open in a data room: what the live note store is to a note, and no more than the
 * Markdown editor needs of one. See `dataRoomSource` in `composables/markdownSource.js`.
 */
export const useDataRoomDocumentStore = defineStore('dataRoomDocument', {
  state: () => ({
    content: '',
    render: ''
  }),
  actions: {
    setRender(html) {
      this.render = html
    }
  }
})

/**
 * The data room that is open, if one is: its files, who is in it, and what this visitor may do there.
 *
 * What it says is kept current by the room's own socket, which carries who is here and one kind of
 * notice: that something changed, upon which the room is read again. The notice never says what, so
 * there is one way of learning anything about a room and the server decides it each time.
 *
 * The visitor may have no account. Nothing here may be asked of a route that wants one.
 */
export const useDataRoomStore = defineStore('dataRoom', {
  state: () => ({
    ...NO_ROOM,
    /**
     * - `loading`
     * - `ready` — in the room
     * - `refused` — no such room, or not for this visitor. The server does not say which
     * - `ended` — it was open, and then deleted, expired, or this visitor was removed from it
     * - `error` — anything else; `errorMessage` says what
     */
    status: 'loading',
    errorMessage: '',
    /** Whether the socket is up: who is here, and hearing of changes. */
    isLive: false,
    /** Everybody in the room, by person: `files` is what each of them has open. */
    people: [],
    /** Uploads under way or failed, as `{ id, name, error }`. */
    uploads: []
  }),
  getters: {
    /** Whether anything in the room may be changed: a read-only site stops everybody, and says so. */
    canWrite: (state) => state.mayWrite && useSiteStore().effectiveMaintenance !== 'readonly',
    /** What a document is drawn from besides its text. Changes with the files, and with nothing else. */
    filesRevision: (state) =>
      state.files
        .map((file) =>
          // -> What a document says is not drawn in another, while an upload may be a picture in it
          [file.id, file.name, file.kind === 'upload' ? file.sha256 : ''].join(':')
        )
        .join('\n'),
    /** Whether the room is in its last week. */
    expiresSoon: (state) =>
      Boolean(state.expiresAt) &&
      Temporal.Now.instant().until(Temporal.Instant.from(state.expiresAt)).total('hours') < 7 * 24,
    /** Everybody in the room, whoever is typing in the document this visitor has open marked so. */
    peopleHere: (state) => {
      const typing = new Set(
        useCollabStore()
          .people.filter((person) => person.typing)
          .map((person) => person.id)
      )
      return state.people.map((person) => ({ ...person, typing: typing.has(person.id) }))
    }
  },
  actions: {
    // ----------------------------------------
    // The room
    // ----------------------------------------

    /** The address of the open room's API, or of something under it. */
    apiPath(path = '') {
      return `sites/${useSiteStore().id}/datarooms/${this.key}${path}`
    },
    /** Open the room behind a key. `status` says how it went. */
    async open(key) {
      this.close()
      const token = ++visit
      this.$patch({ key, status: 'loading' })
      try {
        const room = await API_CLIENT.get(this.apiPath()).json()
        if (token === visit) {
          this.applyRoom(room)
          this.status = 'ready'
          this.connect()
        }
      } catch (err) {
        if (token !== visit) {
          return
        }
        if (err.response?.status === 404) {
          this.status = 'refused'
        } else {
          this.$patch({ status: 'error', errorMessage: err.data?.message || err.message })
        }
      }
    },
    applyRoom(room) {
      this.$patch((state) => {
        state.id = room.id
        state.name = room.name
        state.role = room.role
        state.mayWrite = room.canWrite
        state.canManage = room.canManage
        state.isGuest = room.isGuest
        state.person = room.person
        state.createdAt = room.createdAt
        state.expiresAt = room.expiresAt
        state.startFileId = room.startFileId
        state.allowAssistants = room.allowAssistants
        state.assistantsAvailable = room.assistantsAvailable
        state.size = room.size
        state.maxSize = room.maxSize
        state.files = room.files.toSorted((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        )
      })
    },
    /** Read the room again. Out of it for good is an answer too, and ends the visit. */
    async refresh() {
      const token = visit
      if (this.status !== 'ready') {
        return
      }
      try {
        const room = await API_CLIENT.get(this.apiPath()).json()
        if (token === visit) {
          this.applyRoom(room)
        }
      } catch (err) {
        if (token !== visit) {
          return
        }
        if (err.response?.status === 404) {
          this.end()
        } else {
          console.warn(`Failed to refresh the data room: ${err.message}`)
        }
      }
    },
    /** The room is gone, or this visitor is out of it. Nothing of it stays behind on screen. */
    end() {
      const { key } = this
      this.close()
      this.$patch({ key, status: 'ended' })
    },
    close() {
      visit++
      this.disconnect()
      this.$patch((state) => {
        Object.assign(state, structuredClone(NO_ROOM), {
          status: 'loading',
          errorMessage: '',
          uploads: []
        })
      })
      useDataRoomDocumentStore().$reset()
    },
    /** Come in with a link's secret, and its password if it has one. Throws an `Error` carrying the server's `data`. */
    async enter(key, { secret, password, name }) {
      await answered(
        API_CLIENT.post(`sites/${useSiteStore().id}/datarooms/${key}/enter`, {
          json: {
            secret,
            ...(password ? { password } : {}),
            ...(name ? { name } : {})
          }
        })
      )
    },
    async leave() {
      await API_CLIENT.post(this.apiPath('/leave')).json()
      this.end()
    },
    async update(changes) {
      await answered(API_CLIENT.patch(this.apiPath(), { json: changes }))
      await this.refresh()
    },
    async remove() {
      await API_CLIENT.delete(this.apiPath()).json()
      this.end()
    },

    // ----------------------------------------
    // Files
    // ----------------------------------------

    /**
     * Where a file's bytes are. An upload that is replaced gets another address, or a browser would go on
     * showing the picture it has: by when it changed, since a checksum in a log says which file it is.
     */
    contentUrl(file, params = {}) {
      const query = new URLSearchParams({
        ...params,
        ...(file.kind === 'upload' ? { v: Date.parse(file.updatedAt) } : {})
      }).toString()
      return `/_api/${this.apiPath(`/files/${file.id}/content`)}${query ? `?${query}` : ''}`
    },
    /** Where a file is opened in the room: what is copied as its link, and no secret in it. */
    fileUrl(file) {
      return `/p/${this.key}/${file.id}`
    },
    /**
     * Add a file, a document included: an empty `.md` is how a new one is made. Answers with the file
     * as the room has it, whose name may differ from the one asked for.
     *
     * The name goes in a header, encoded since a header is Latin-1, and never in the address: a query
     * string is written to every access log on the way.
     */
    async addFile(name, body) {
      const resp = await answered(
        API_CLIENT.post(this.apiPath('/files'), {
          headers: {
            'content-type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(name)
          },
          body,
          // -> An upload takes as long as the visitor's connection does
          timeout: false
        })
      )
      await this.refresh()
      return resp.file
    },
    /** `addFile`, listed in the sidebar while it is under way, and for as long as it has failed. */
    async upload(file) {
      const id = crypto.randomUUID()
      this.uploads.push({ id, name: file.name, error: '' })
      try {
        const added = await this.addFile(file.name, file)
        this.dismissUpload(id)
        return added
      } catch (err) {
        const entry = this.uploads.find((upload) => upload.id === id)
        if (entry) {
          entry.error = err.data?.message || err.message
        }
        throw err
      }
    },
    /** One after the other, each saying for itself how it went. */
    async uploadAll(files) {
      for (const file of files) {
        await this.upload(file).catch(() => {})
      }
    },
    /**
     * Make a token that adds files to the room from a command line, as this visitor: as many as
     * `uploads` says, or any number with null. With `overwrite`, a file replaces the one of its name.
     * Answers with it and when it expires; it cannot be read again.
     */
    createUploadToken({ uploads, minutes, overwrite }) {
      return answered(
        API_CLIENT.post(this.apiPath('/upload-tokens'), { json: { uploads, minutes, overwrite } })
      )
    },
    /** Request files from somebody outside. Answers as above, the token being what goes in their link. */
    createFileRequest({ name, uploads, minutes }) {
      return answered(
        API_CLIENT.post(this.apiPath('/file-requests'), { json: { name, uploads, minutes } })
      )
    },
    dismissUpload(id) {
      this.uploads = this.uploads.filter((upload) => upload.id !== id)
    },
    async renameFile(file, name) {
      await answered(API_CLIENT.patch(this.apiPath(`/files/${file.id}`), { json: { name } }))
      await this.refresh()
    },
    /** Show a file first to whoever enters the room, or none with null. */
    async setStartPage(file) {
      await answered(
        API_CLIENT.put(this.apiPath('/start-page'), { json: { fileId: file?.id ?? null } })
      )
      await this.refresh()
    },
    async deleteFile(file) {
      await API_CLIENT.delete(this.apiPath(`/files/${file.id}`)).json()
      await this.refresh()
    },

    // ----------------------------------------
    // Documents
    // ----------------------------------------

    /** The blocks a document here may use, which are not all of the site's. */
    async loadBlocks() {
      return (await API_CLIENT.get(this.apiPath('/blocks')).json()) ?? []
    },
    renderDocument(md, content, blocks, t) {
      return renderDataRoomDocument(md, content, {
        blocks,
        files: this.files,
        contentUrl: (file) => this.contentUrl(file),
        fileUrl: (file) => this.fileUrl(file),
        t
      })
    },

    // ----------------------------------------
    // Who is here
    // ----------------------------------------

    connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      presenceDoc = new Y.Doc()
      provider = new WebsocketProvider(
        `${protocol}//${window.location.host}/_collab`,
        `${useSiteStore().id}/datarooms/${this.key}`,
        presenceDoc,
        DATA_ROOM_SOCKET
      )
      provider.messageHandlers[MESSAGE_NOTICE] = () => this.onNotice()
      renewPresence(provider)
      provider.awareness.setLocalStateField('user', {
        ...this.selfIdentity(),
        color: collabUserColor(this.person.id)
      })
      provider.awareness.setLocalStateField('file', openFile)
      provider.awareness.on('change', () => this.refreshPeople())
      provider.on('connection-close', (event) => {
        this.isLive = false
        /*
          4404 is out of the room, which reading it again confirms. Any other of the server's own is a
          refusal reconnecting would only repeat, except the one: access changed, and every socket was
          closed to be decided again -- which the provider does by itself, and `joined` reads the room.
        */
        if (event?.code >= 4000 && event.code !== DATA_ROOM_REJOIN) {
          provider.shouldConnect = false
          this.refresh()
        }
      })
      this.refreshPeople()
    },
    disconnect() {
      if (provider) {
        provider.awareness.setLocalState(null)
        provider.destroy()
        presenceDoc.destroy()
        provider = null
        presenceDoc = null
      }
      this.$patch({ isLive: false, people: [] })
    },
    /**
     * The room has something to say: that this browser has joined, or that something changed. Which of
     * the two makes no difference. Joining is a reason to read the room as well, for whatever changed
     * between reading it and this, or while cut off.
     */
    onNotice() {
      this.isLive = true
      refreshSoon(this)
    },
    /** Say which file this visitor has open, for the dots beside it in everybody's list. */
    showOpenFile(fileId) {
      openFile = fileId || null
      provider?.awareness.setLocalStateField('file', openFile)
    },
    /** This visitor as the others see them. The server stamps the same over whatever is announced. */
    selfIdentity() {
      const { person } = this
      return {
        id: person.id,
        name: person.label ? `${person.name} (${person.label})` : person.name,
        hasAvatar: person.kind === 'user' && useUserStore().hasAvatar,
        isGuest: person.kind === 'guest'
      }
    },
    refreshPeople() {
      if (!provider) {
        return
      }
      const people = new Map()
      for (const state of provider.awareness.getStates().values()) {
        const { user, file } = state ?? {}
        if (!user?.id) {
          continue
        }
        const known = people.get(user.id) ?? {
          id: user.id,
          name: user.name || '',
          hasAvatar: Boolean(user.hasAvatar),
          isGuest: Boolean(user.isGuest),
          color: collabUserColor(user.id),
          isSelf: user.id === this.person?.id,
          files: []
        }
        if (file && !known.files.includes(file)) {
          known.files.push(file)
        }
        people.set(user.id, known)
      }
      this.people = [...people.values()].toSorted((a, b) => Number(b.isSelf) - Number(a.isSelf))
    }
  }
})

/** A burst of changes, somebody uploading twenty files say, is a read or two rather than twenty. */
const refreshSoon = throttle((store) => store.refresh(), 500)
