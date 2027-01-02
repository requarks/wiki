import { uniqBy } from 'es-toolkit/array'
import { delay } from 'es-toolkit/promise'
import { defineStore } from 'pinia'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as Y from 'yjs'

import { collabUserColor } from '@/composables/collab'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage, isUndecided } from '@/helpers/apiError'
import { applyOp, cellKeysOf, inverseOps } from '@/helpers/baseOps'

import { usePageStore } from './page'
import { useSiteStore } from './site'
import { useUserStore } from './user'

/*
  The base open on the page view: its structure, the records of the tables opened so far, and the
  live session that keeps them current. See `dev/specs/bases.md` §6 and `backend/models/bases.ts`.

  How a change travels:

  - **An edit here is applied at once**, then queued, and sent over REST one batch at a time
    (`POST …/bases/:pageId/changes`) — one at a time so that the server commits them in the order they
    were made. Each batch carries this browser's id and its own number for it (`client`), which the
    server echoes, so that a batch is recognised as ours whether its answer or its broadcast arrives
    first.
  - **Everybody's committed changes arrive on the socket**, numbered (`seq`) without gaps. They are
    applied strictly in order: one that arrives early is held until the ones before it are in, and a
    gap that does not close is filled from `changes?since=`.
  - **A cell this browser has an edit of in flight is ours until that edit is answered.** A change to it
    arriving from somebody else meanwhile is kept aside (`shadow`) rather than drawn — our edit was made
    after what we had seen, and is about to be committed after theirs. If ours is refused, or turns out
    to have changed nothing, theirs is drawn then.
  - **A refused batch reloads the base**, and whatever is still queued is put back on top of it.
  - **A batch nobody answered is kept and sent again** (`holdBatch`): the connection is down, or the
    wiki is restarting. Editing goes on meanwhile, into the queue, which is sent in order once the
    server answers again. It may have committed the batch before the connection dropped, which cannot
    be told from here, so each batch says what the base was at when it was first sent (`since`) and
    the server applies none twice. The queue is in memory only: `PageBase.vue` warns before it is lost.

  Records are kept OUT of Vue's reactivity — a table can hold 20,000 of them, and a deep proxy over
  every cell costs more than drawing them. Each table has a revision number instead
  (`revisions[tableId]`), moved on whenever its records change, which is what a view's computed list
  reads to know it is stale. The structure, which is small, is ordinary reactive state.
*/

/** Delays before reconnecting the socket or sending a batch again, in turn; the last one repeats. */
const RECONNECT_DELAYS = [500, 1000, 2000, 5000, 10000]

/** The same while signed out: only signing in again, in another tab, ends that, and each try says so. */
const SIGNED_OUT_DELAY = 60000

/** How long a change that arrived too early waits for the ones before it before they are fetched. */
const GAP_WAIT = 1500

/** Frame types on the base socket: y-websocket's awareness, and ours. See `core/collab.ts`. */
const MESSAGE_AWARENESS = 1
const MESSAGE_BASE = 2

/** The undo stack's depth. */
const UNDO_LIMIT = 100

/*
  What is not reactive, held per open base. Reset by `close`.
*/
const internal = {
  /** tableId -> Map(recordId -> record) */
  records: new Map(),
  /** What local deletes took away, for an undo that comes before the server's answer. */
  graveyard: new Map(),
  /** Batches waiting to be sent, then the one in flight. */
  queue: [],
  inflight: null,
  /** Cancels the request in flight, for one known to be lost. */
  abort: null,
  /** Waiting to send again what was not answered. Nothing is sent while it runs. */
  retryTimer: null,
  retryAttempt: 0,
  /** What the last refusal said, so that a queue refused batch by batch says it once. */
  lastRefusal: null,
  /** `recordId:fieldId` -> the newest local batch writing it, while that batch is unanswered. */
  pendingCells: new Map(),
  /** `recordId:fieldId` -> `{ value }` from somebody else, held while our own edit is pending. */
  shadow: new Map(),
  /** Changes that arrived ahead of one still missing, by seq. */
  buffer: new Map(),
  gapTimer: null,
  undo: [],
  redo: [],
  socket: null,
  reconnectTimer: null,
  reconnectAttempt: 0,
  doc: null,
  awareness: null,
  clientId: crypto.randomUUID(),
  clientSeq: 0,
  /** References waiting to be named, and the timer that sends them. */
  unresolved: { users: new Set(), pages: new Set() },
  resolveTimer: null,
  /**
   * The comment counts announced since the counts were last asked for, by record id: newer than the
   * answer on its way, which must not undo them. A new map per request, which is also what tells an
   * answer that a later request has replaced it.
   */
  announcedCounts: null,
  /** Whether the socket has joined before, so that joining again is known for a reconnection. */
  hasJoined: false,
  /** A reload in progress, so that two reasons for one do not make two. */
  reloading: null,
  closed: true,
  /** The page view's translator, handed over by `PageBase.vue`: stores have none of their own. */
  t: (key) => key
}

/** Encode an unsigned varint, as lib0 writes one. */
function writeVarUint(bytes, value) {
  while (value > 0x7f) {
    bytes.push((value & 0x7f) | 0x80)
    value = Math.floor(value / 128)
  }
  bytes.push(value & 0x7f)
}

/** Decode an unsigned varint at `offset`, as `[value, nextOffset]`. */
function readVarUint(bytes, offset) {
  let value = 0
  let multiplier = 1
  while (offset < bytes.length) {
    const byte = bytes[offset++]
    value += (byte & 0x7f) * multiplier
    if (byte < 0x80) {
      break
    }
    multiplier *= 128
  }
  return [value, offset]
}

export const useBaseStore = defineStore('base', {
  state: () => ({
    siteId: null,
    pageId: null,
    baseId: null,
    /** `loading`, `connecting`, `live`, `offline`, `deleted`, `forbidden` or `error`. */
    status: 'idle',
    seq: 0,
    /**
     * When the last change was made and by whom, `{ at, userId }`: what the page is "last modified"
     * by while it is open, moved on as changes arrive. Null for a base nobody has changed yet.
     */
    lastChange: null,
    tables: [],
    rights: { canEdit: false, canEditStructure: false, canManage: false, canReadHistory: false },
    structureLocked: false,
    editLocked: false,
    /** tableId -> revision, moved on whenever that table's records change. */
    revisions: {},
    loadedTables: [],
    /** Batches queued or in flight, for the saving indicator. */
    pendingCount: 0,
    /** The last batch sent went unanswered: it and those after it wait here, and are sent again. */
    unreachable: false,
    undoDepth: 0,
    redoDepth: 0,
    /** userId -> `{ name, hasAvatar, isActive }`, as far as resolved. */
    users: {},
    /** pageId -> `{ status, title, path, locale, icon }`, as far as resolved. */
    pages: {},
    /** Every other browser tab with the base open: `{ clientId, user }`. `people` is per person. */
    peers: [],
    /** recordId -> how many comments it has, for those that have any. */
    commentCounts: {},
    /** recordId -> how often its discussion was announced as changed, which the open record follows. */
    commentRevisions: {},
    /** Moved on when any discussion may have changed unannounced: the connection was lost for a while. */
    commentsEpoch: 0
  }),
  getters: {
    tableById: (state) => (id) => state.tables.find((t) => t.id === id) ?? null,
    /**
     * Whether the records of this base are discussed, as far as this reader is concerned: the site's
     * comments are the wiki's own, the base takes them, and the reader may read them.
     */
    showsComments: (state) => {
      const pageStore = usePageStore()
      const siteStore = useSiteStore()
      const userStore = useUserStore()
      return (
        Boolean(state.pageId) &&
        state.pageId === pageStore.id &&
        siteStore.comments.isBuiltIn &&
        pageStore.allowComments &&
        userStore.pagePermissions.includes('read:comments')
      )
    },
    /** How many comments a record has, which is what the views mark it with. */
    commentCountOf() {
      return (recordId) => (this.showsComments ? (this.commentCounts[recordId] ?? 0) : 0)
    },
    isLoaded: (state) => (tableId) => state.loadedTables.includes(tableId),
    /**
     * Who else has the base open: one entry per person rather than per tab, which is what the header
     * shows. Two tabs are still one face, and the reader's own other tabs are not somebody else.
     */
    people: (state) => {
      const self = useUserStore().id
      return uniqBy(
        state.peers.filter((peer) => peer.user.id !== self),
        (peer) => peer.user.id
      )
    }
  },
  actions: {
    // ----------------------------------------
    // Opening and closing
    // ----------------------------------------

    /** The translator for the few strings this store says itself. */
    setTranslator(t) {
      internal.t = t
    },

    /** Load a base and start following it. */
    async open({ siteId, pageId, tableId = null }) {
      this.close()
      internal.closed = false
      this.$patch({ siteId, pageId, status: 'loading' })
      try {
        const data = await API_CLIENT.get(`sites/${siteId}/bases/${pageId}`, {
          searchParams: tableId ? { tables: tableId } : {},
          timeout: 60000
        }).json()
        // -> Closed or reopened on another base while this was loading
        if (internal.closed || this.pageId !== pageId) {
          return
        }
        this.adoptSnapshot(data)
        this.connect()
      } catch (err) {
        const status = err.response?.status
        this.status = status === 404 ? 'deleted' : status === 403 ? 'forbidden' : 'error'
        if (!status || status >= 500) {
          console.warn(err)
        }
      }
    },

    /** Stop following the base and forget it. */
    close() {
      internal.closed = true
      this.disconnect()
      clearTimeout(internal.gapTimer)
      clearTimeout(internal.resolveTimer)
      clearTimeout(internal.retryTimer)
      Object.assign(internal, {
        records: new Map(),
        graveyard: new Map(),
        queue: [],
        inflight: null,
        abort: null,
        retryTimer: null,
        retryAttempt: 0,
        lastRefusal: null,
        pendingCells: new Map(),
        shadow: new Map(),
        buffer: new Map(),
        undo: [],
        redo: [],
        unresolved: { users: new Set(), pages: new Set() },
        reloading: null,
        announcedCounts: null,
        hasJoined: false
      })
      this.$reset()
    },

    /** Take a snapshot from the server as the state, and put any unsent local edits back on top. */
    adoptSnapshot(data) {
      const userStore = useUserStore()
      for (const [tableId, list] of Object.entries(data.records ?? {})) {
        internal.records.set(tableId, new Map(list.map((record) => [record.id, record])))
      }
      // -> A table no longer there is no longer loaded
      const tableIds = new Set(data.tables.map((t) => t.id))
      for (const id of internal.records.keys()) {
        if (!tableIds.has(id)) {
          internal.records.delete(id)
        }
      }
      const revisions = { ...this.revisions }
      for (const id of internal.records.keys()) {
        revisions[id] = (revisions[id] ?? 0) + 1
      }
      this.$patch({
        baseId: data.baseId,
        seq: data.seq,
        lastChange: data.lastChange ?? null,
        tables: data.tables,
        rights: data.rights ?? this.rights,
        structureLocked: data.structureLocked,
        editLocked: data.editLocked ?? this.editLocked,
        loadedTables: [...internal.records.keys()],
        revisions,
        status: this.status === 'live' ? 'live' : 'connecting'
      })
      if (data.lastChange?.userId) {
        this.requestNames({ users: [data.lastChange.userId] })
      }
      // -> Changes the snapshot already holds are not applied again
      for (const seq of internal.buffer.keys()) {
        if (seq <= data.seq) {
          internal.buffer.delete(seq)
        }
      }
      // -> Local edits not yet answered are drawn over what the server sent
      for (const batch of [internal.inflight, ...internal.queue].filter(Boolean)) {
        for (const op of batch.ops) {
          applyOp(this.localState(), op, { userId: userStore.id })
        }
      }
      this.syncLoaded()
      this.collectReferences([...internal.records.keys()])
      this.drainBuffer()
    },

    /** The view of the state `applyOp` works on. */
    localState() {
      const store = this
      return {
        get tables() {
          return store.tables
        },
        set tables(value) {
          store.tables = value
        },
        records: internal.records,
        graveyard: internal.graveyard
      }
    },

    /**
     * The records of a table, in the table's own order (by position). Reads the table's revision, so a
     * computed built on it is recomputed when they change.
     */
    recordsOf(tableId) {
      void this.revisions[tableId]
      const records = internal.records.get(tableId)
      if (!records) {
        return []
      }
      return [...records.values()].sort((a, b) =>
        a.position === b.position ? (a.id < b.id ? -1 : 1) : a.position < b.position ? -1 : 1
      )
    },

    /** One record, as it stands. */
    recordById(tableId, recordId) {
      void this.revisions[tableId]
      return internal.records.get(tableId)?.get(recordId) ?? null
    },

    /** Make sure a table's records are loaded, along with every table already loaded, as of one seq. */
    async ensureTable(tableId) {
      if (internal.records.has(tableId)) {
        return
      }
      await this.reload([tableId])
    },

    /**
     * Load the structure and the loaded tables again, plus any asked for, as of the server's latest
     * change. What a refused batch, a bulk change, a long gap and a table being opened all come to.
     */
    async reload(extraTableIds = []) {
      if (internal.reloading) {
        await internal.reloading
        if (extraTableIds.every((id) => internal.records.has(id))) {
          return
        }
      }
      const tableIds = [...new Set([...internal.records.keys(), ...extraTableIds])]
      internal.reloading = (async () => {
        try {
          const data = await API_CLIENT.get(`sites/${this.siteId}/bases/${this.pageId}`, {
            searchParams: { tables: tableIds.join(',') || 'none' },
            timeout: 60000
          }).json()
          if (!internal.closed) {
            this.adoptSnapshot(data)
            // -> What was reloaded may have brought deleted records back, and their comments with them
            if (extraTableIds.length < 1) {
              this.loadCommentCounts()
            }
          }
        } catch (err) {
          const status = err.response?.status
          if (status === 404) {
            this.status = 'deleted'
          } else {
            notify({ type: 'negative', message: apiErrorMessage(err) })
          }
        } finally {
          internal.reloading = null
        }
      })()
      await internal.reloading
    },

    /** A reload that cannot be one already under way, which may have been read before what is missing. */
    async reloadAnew() {
      await internal.reloading
      await this.reload()
    },

    /**
     * Tell the views that tables' records changed. Also where a table inserted by an operation, here
     * or by somebody else, becomes loaded: it starts with no records, and nothing will load it.
     */
    bump(tableIds) {
      const revisions = { ...this.revisions }
      for (const id of tableIds) {
        revisions[id] = (revisions[id] ?? 0) + 1
      }
      this.revisions = revisions
      this.syncLoaded()
    },

    /** `loadedTables` as the records held say, which `applyOp` adds to when it inserts a table. */
    syncLoaded() {
      if (internal.records.size !== this.loadedTables.length) {
        this.loadedTables = [...internal.records.keys()]
      }
    },

    /**
     * Whether a record is still only here: added or restored by a change the server has not answered,
     * so that nothing can be asked about it yet. Reads `pendingCount`, which moves as it answers.
     */
    isUnsaved(recordId) {
      return (
        this.pendingCount > 0 &&
        [internal.inflight, ...internal.queue].some((batch) =>
          batch?.ops.some(
            (op) =>
              (op.op === 'record.insert' && op.recordId === recordId) ||
              (op.op === 'record.restore' && op.recordIds.includes(recordId))
          )
        )
      )
    },

    // ----------------------------------------
    // Comments
    // ----------------------------------------

    /** Ask how many comments each record has. Kept current afterwards by what the socket announces. */
    async loadCommentCounts() {
      if (!this.showsComments || internal.closed) {
        return
      }
      const announced = new Map()
      internal.announcedCounts = announced
      try {
        const { counts } = await API_CLIENT.get(
          `sites/${this.siteId}/pages/${this.pageId}/comments/counts`
        ).json()
        if (internal.announcedCounts === announced) {
          this.commentCounts = { ...counts, ...Object.fromEntries(announced) }
        }
      } catch (err) {
        // -> The records are all there without them
        console.warn(`Could not count the comments of this base: ${err.message}`)
      }
    },

    /** The discussion of a record changed, here or anywhere else. */
    noteComments({ recordId, count }) {
      internal.announcedCounts?.set(recordId, count)
      this.commentCounts[recordId] = count
      this.commentRevisions[recordId] = (this.commentRevisions[recordId] ?? 0) + 1
    },

    // ----------------------------------------
    // Changing
    // ----------------------------------------

    /**
     * Make a change: apply it here at once and send it. `kind` says whether it is an edit, an undo or a
     * redo, which decides which stack its inverse goes on once the server has answered.
     */
    commit(ops, { kind = 'do' } = {}) {
      if (!ops?.length || !this.rights.canEdit) {
        return
      }
      const userStore = useUserStore()
      const touched = new Set()
      for (const op of ops) {
        // -> What cannot be applied here (a conversion) is reloaded once the server has done it
        for (const id of applyOp(this.localState(), op, {
          userId: userStore.id,
          at: new Date().toISOString()
        })) {
          if (!id.startsWith('*reload:')) {
            touched.add(id)
          }
        }
      }
      this.bump([...touched])
      const batch = { clientSeq: ++internal.clientSeq, ops, kind }
      for (const key of cellKeysOf(ops)) {
        internal.pendingCells.set(key, batch.clientSeq)
      }
      internal.queue.push(batch)
      this.pendingCount = internal.queue.length + (internal.inflight ? 1 : 0)
      if (kind === 'do') {
        internal.redo = []
        this.redoDepth = 0
      }
      this.collectReferences([...touched])
      this.pump()
    },

    /** Send the next batch, if none is in flight and none is waiting to be sent again. */
    async pump() {
      if (
        internal.inflight ||
        internal.retryTimer ||
        internal.queue.length < 1 ||
        internal.closed
      ) {
        return
      }
      const batch = internal.queue.shift()
      const isRepeat = batch.since !== undefined
      batch.since ??= this.seq
      batch.isStranded = false
      internal.inflight = batch
      internal.abort = new AbortController()
      let change = null
      let failure = null
      try {
        change = await answered(
          API_CLIENT.post(`sites/${this.siteId}/bases/${this.pageId}/changes`, {
            json: {
              ops: batch.ops,
              client: { id: internal.clientId, seq: batch.clientSeq, since: batch.since }
            },
            timeout: false,
            signal: internal.abort.signal
          })
        )
      } catch (err) {
        failure = err
      }
      // -> The base was closed meanwhile, and perhaps another one opened: the batch went with it
      if (internal.inflight !== batch) {
        return
      }
      if (failure && isUndecided(failure)) {
        this.holdBatch(batch, failure)
        return
      }
      if (this.unreachable) {
        this.unreachable = false
        // -> The server is back, so there is no point in the socket waiting out its own delay
        this.reconnectNow()
      }
      internal.retryAttempt = 0
      try {
        this.settleBatch(batch, change)
        if (failure) {
          const message = apiErrorMessage(failure)
          if (message !== internal.lastRefusal) {
            notify({ type: 'negative', message })
            internal.lastRefusal = message
          }
          internal.inflight = null
          await this.reloadAnew()
        } else if (change.ops) {
          internal.lastRefusal = null
          this.receiveChange(change)
          this.recordUndo(batch, change)
        } else if (isRepeat) {
          // -> Committed the first time, most likely, as some change among those missed since: what it
          //    came to, and what became of it after, is the server's to say
          internal.inflight = null
          await this.reloadAnew()
        }
      } finally {
        if (internal.inflight === batch) {
          internal.inflight = null
        }
        this.pendingCount = internal.queue.length + (internal.inflight ? 1 : 0)
        if (this.pendingCount < 1) {
          internal.lastRefusal = null
        }
        this.pump()
      }
    },

    /** Put a batch nobody answered back at the head of the queue, and try it again in a while. */
    holdBatch(batch, err) {
      internal.inflight = null
      internal.queue.unshift(batch)
      this.unreachable = true
      const wait =
        err.response?.status === 401
          ? SIGNED_OUT_DELAY
          : RECONNECT_DELAYS[Math.min(internal.retryAttempt, RECONNECT_DELAYS.length - 1)]
      internal.retryAttempt++
      internal.retryTimer = setTimeout(() => this.sendNow(), wait)
    },

    /**
     * Send what is waiting without waiting any longer: its delay is over, or there is a sign that the
     * server can be reached. A request that was in flight as the connection dropped may hang for
     * minutes before the browser gives up on it, so it is given up here and sent again.
     */
    sendNow() {
      clearTimeout(internal.retryTimer)
      internal.retryTimer = null
      if (internal.inflight?.isStranded) {
        internal.abort.abort()
      }
      this.pump()
    },

    /** The browser is back on a network: try everything that is waiting for one. */
    networkReturned() {
      this.sendNow()
      if (internal.reconnectTimer) {
        this.reconnectNow()
      }
    },

    /**
     * Wait for what was changed here to be saved, for a while at most. Answers whether all of it is,
     * and at once that it is not when the server cannot be reached.
     */
    async whenSaved(wait = 3000) {
      const deadline = Date.now() + wait
      while (this.pendingCount > 0 && !this.unreachable && Date.now() < deadline) {
        await delay(50)
      }
      return this.pendingCount < 1
    },

    /**
     * A batch has been answered — committed, or refused (`change` null). Its cells stop being pending,
     * and any that it did not end up changing show what somebody else wrote meanwhile.
     */
    settleBatch(batch, change) {
      const applied = new Set(change?.ops ? cellKeysOf(change.ops) : [])
      const redraw = new Map()
      for (const key of cellKeysOf(batch.ops)) {
        if (internal.pendingCells.get(key) !== batch.clientSeq) {
          continue
        }
        internal.pendingCells.delete(key)
        const held = internal.shadow.get(key)
        internal.shadow.delete(key)
        if (held && !applied.has(key)) {
          redraw.set(key, held)
        }
      }
      if (redraw.size < 1) {
        return
      }
      const touched = new Set()
      for (const [key, held] of redraw) {
        const [recordId, fieldId] = key.split(':')
        for (const [tableId, records] of internal.records) {
          const record = records.get(recordId)
          if (!record) {
            continue
          }
          if (fieldId === '$position') {
            records.set(recordId, { ...record, position: held.value })
          } else {
            const cells = { ...record.cells }
            if (held.value === null || held.value === undefined) {
              delete cells[fieldId]
            } else {
              cells[fieldId] = held.value
            }
            records.set(recordId, { ...record, cells })
          }
          touched.add(tableId)
        }
      }
      this.bump([...touched])
    },

    /** The inverse of an answered batch onto the right stack. */
    recordUndo(batch, change) {
      if (!change?.ops?.length) {
        return
      }
      const entry = { ops: inverseOps(change.ops), applied: change.ops }
      if (batch.kind === 'undo') {
        internal.redo.push(entry)
      } else {
        internal.undo.push(entry)
        if (internal.undo.length > UNDO_LIMIT) {
          internal.undo.shift()
        }
      }
      this.undoDepth = internal.undo.length
      this.redoDepth = internal.redo.length
    },

    /**
     * Undo the last change made here, leaving alone any cell somebody else has changed since. Not while
     * changes wait to be sent: a change can be undone once it is answered, so this would undo an
     * older one than the last.
     */
    undo() {
      this.step(internal.undo, 'undo')
    },

    redo() {
      this.step(internal.redo, 'redo')
    },

    /**
     * Revert a change from the history — anybody's — with the same care as an undo: a cell changed by
     * somebody since is left as they left it. A new change, like any other, and undoable itself.
     */
    revert(appliedOps) {
      this.commitInverse({ ops: inverseOps(appliedOps), applied: appliedOps }, 'do')
    },

    step(stack, kind) {
      if (this.unreachable) {
        return
      }
      const entry = stack.pop()
      this.undoDepth = internal.undo.length
      this.redoDepth = internal.redo.length
      if (!entry) {
        return
      }
      this.commitInverse(entry, kind)
    },

    commitInverse(entry, kind) {
      // -> What each cell was left at by the change being undone; a cell no longer holding that was
      //    changed by somebody since, and undoing it would undo their edit
      const expected = new Map()
      for (const op of entry.applied) {
        if (op.op === 'record.update') {
          for (const [fieldId, value] of Object.entries(op.cells)) {
            expected.set(`${op.recordId}:${fieldId}`, { tableId: op.tableId, value })
          }
        }
      }
      let skipped = 0
      const ops = []
      for (const op of entry.ops) {
        if (op.op !== 'record.update') {
          ops.push(op)
          continue
        }
        const cells = {}
        for (const [fieldId, value] of Object.entries(op.cells)) {
          const key = `${op.recordId}:${fieldId}`
          const want = expected.get(key)
          const current = internal.records.get(op.tableId)?.get(op.recordId)?.cells[fieldId] ?? null
          if (want && JSON.stringify(current) !== JSON.stringify(want.value ?? null)) {
            skipped++
            continue
          }
          cells[fieldId] = value
        }
        if (Object.keys(cells).length > 0) {
          ops.push({ ...op, cells })
        }
      }
      if (skipped > 0) {
        notify({
          type: 'warning',
          message: internal.t('bases.undoSkipped', { count: skipped }, skipped)
        })
      }
      this.commit(ops, { kind })
    },

    // ----------------------------------------
    // Receiving
    // ----------------------------------------

    /** A committed change, from the socket, from a commit's answer, or from a gap being filled. */
    receiveChange(change) {
      if (change.seq <= this.seq) {
        return
      }
      if (change.seq > this.seq + 1) {
        internal.buffer.set(change.seq, change)
        this.scheduleGapFill()
        return
      }
      this.applyChange(change)
      this.drainBuffer()
    },

    applyChange(change) {
      const own = change.client?.id === internal.clientId
      const touched = new Set()
      const reloads = new Set()
      this.noteChange(change)
      if (change.bulk && !change.ops) {
        // -> Too big to be sent: what it touched is reloaded, which brings `seq` along
        this.seq = change.seq
        this.reload()
        return
      }
      for (const op of change.ops ?? []) {
        let effective = op
        if (op.op === 'record.update' || op.op === 'record.move') {
          effective = this.withoutPending(op, change, own)
          if (!effective) {
            continue
          }
        }
        for (const id of applyOp(this.localState(), effective, {
          userId: change.userId,
          at: change.at
        })) {
          if (id.startsWith('*reload:')) {
            reloads.add(id.slice(8))
          } else {
            touched.add(id)
          }
        }
      }
      this.seq = change.seq
      this.bump([...touched])
      this.collectReferences([...touched])
      if (reloads.size > 0 || change.bulk) {
        this.reload()
      } else if (change.ops?.some((op) => op.op === 'record.restore')) {
        this.loadCommentCounts()
      }
    },

    /** A change applied is the base's last: when, and by whom, named once it is resolved. */
    noteChange(change) {
      this.lastChange = { at: change.at, userId: change.userId ?? null }
      if (change.userId) {
        this.requestNames({ users: [change.userId] })
      }
    },

    /**
     * An incoming update with the cells this browser has an unanswered edit of taken out — kept aside,
     * to be drawn if our edit comes to nothing. Our own committed change is never held back.
     */
    withoutPending(op, change, own) {
      const batchSeq = own ? change.client.seq : null
      if (op.op === 'record.move') {
        const key = `${op.recordId}:$position`
        const pending = internal.pendingCells.get(key)
        if (pending !== undefined && pending !== batchSeq) {
          internal.shadow.set(key, { value: op.position })
          return null
        }
        return op
      }
      const cells = {}
      for (const [fieldId, value] of Object.entries(op.cells)) {
        const key = `${op.recordId}:${fieldId}`
        const pending = internal.pendingCells.get(key)
        if (pending !== undefined && pending !== batchSeq) {
          internal.shadow.set(key, { value })
          continue
        }
        cells[fieldId] = value
      }
      return Object.keys(cells).length > 0 ? { ...op, cells } : null
    },

    drainBuffer() {
      while (internal.buffer.has(this.seq + 1)) {
        const next = internal.buffer.get(this.seq + 1)
        internal.buffer.delete(this.seq + 1)
        this.applyChange(next)
      }
      if (internal.buffer.size === 0) {
        clearTimeout(internal.gapTimer)
        internal.gapTimer = null
      }
    },

    scheduleGapFill() {
      if (internal.gapTimer) {
        return
      }
      internal.gapTimer = setTimeout(() => {
        internal.gapTimer = null
        this.fillGap()
      }, GAP_WAIT)
    },

    /**
     * Fetch the changes after the last one applied, or reload when there are too many — or when they
     * are not this reader's to see, which takes `read:history`.
     */
    async fillGap() {
      if (internal.closed || !this.pageId) {
        return
      }
      try {
        const data = await API_CLIENT.get(`sites/${this.siteId}/bases/${this.pageId}/changes`, {
          searchParams: { since: this.seq }
        }).json()
        if (!data.complete) {
          await this.reloadAnew()
          return
        }
        for (const change of data.changes) {
          this.receiveChange(change)
        }
      } catch (err) {
        if (err.response?.status === 404) {
          this.status = 'deleted'
        }
      }
    },

    // ----------------------------------------
    // The socket
    // ----------------------------------------

    connect() {
      if (internal.closed || internal.socket) {
        return
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/_collab/${this.siteId}/bases/${this.pageId}`
      )
      socket.binaryType = 'arraybuffer'
      internal.socket = socket
      this.ensureAwareness()

      socket.addEventListener('message', (event) => this.onFrame(new Uint8Array(event.data)))
      socket.addEventListener('close', (event) => {
        if (internal.socket !== socket) {
          return
        }
        internal.socket = null
        if (internal.inflight) {
          internal.inflight.isStranded = true
        }
        this.forgetPeers()
        if (internal.closed) {
          return
        }
        if (event.code === 4404) {
          this.status = 'deleted'
          return
        }
        if (event.code === 4403 || event.code === 4401) {
          this.status = 'offline'
          return
        }
        this.status = 'offline'
        const wait =
          RECONNECT_DELAYS[Math.min(internal.reconnectAttempt, RECONNECT_DELAYS.length - 1)]
        internal.reconnectAttempt++
        internal.reconnectTimer = setTimeout(() => this.reconnectNow(), wait)
      })
    },

    reconnectNow() {
      clearTimeout(internal.reconnectTimer)
      internal.reconnectTimer = null
      this.connect()
    },

    disconnect() {
      clearTimeout(internal.reconnectTimer)
      internal.reconnectTimer = null
      if (internal.awareness) {
        awarenessProtocol.removeAwarenessStates(
          internal.awareness,
          [internal.doc.clientID],
          'local'
        )
        internal.awareness.destroy()
        internal.doc.destroy()
        internal.awareness = null
        internal.doc = null
      }
      if (internal.socket) {
        const socket = internal.socket
        internal.socket = null
        socket.close()
      }
    },

    onFrame(bytes) {
      const [type, offset] = readVarUint(bytes, 0)
      if (type === MESSAGE_BASE) {
        const [length, start] = readVarUint(bytes, offset)
        let message
        try {
          message = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + length)))
        } catch {
          return
        }
        this.onMessage(message)
      } else if (type === MESSAGE_AWARENESS && internal.awareness) {
        const [length, start] = readVarUint(bytes, offset)
        awarenessProtocol.applyAwarenessUpdate(
          internal.awareness,
          bytes.subarray(start, start + length),
          'remote'
        )
      }
    },

    onMessage(message) {
      switch (message.t) {
        case 'joined':
          this.status = 'live'
          internal.reconnectAttempt = 0
          // -> Whatever was committed between the load and the join, or while disconnected
          this.fillGap()
          this.sendNow()
          this.announcePresence()
          if (internal.hasJoined) {
            this.commentsEpoch++
          }
          internal.hasJoined = true
          break
        case 'change':
          this.receiveChange(message)
          break
        case 'comments':
          this.noteComments(message)
          break
        case 'settings': {
          const patch = {}
          if (message.structureLocked !== undefined) {
            patch.structureLocked = message.structureLocked
          }
          if (message.editLocked !== undefined) {
            patch.editLocked = message.editLocked
          }
          this.$patch(patch)
          // -> What may be done follows from both locks, so the server says again
          this.reload()
          break
        }
      }
    },

    send(bytes) {
      if (internal.socket?.readyState === WebSocket.OPEN) {
        internal.socket.send(new Uint8Array(bytes))
      }
    },

    // ----------------------------------------
    // Presence
    // ----------------------------------------

    ensureAwareness() {
      if (internal.awareness) {
        return
      }
      const userStore = useUserStore()
      internal.doc = new Y.Doc()
      internal.awareness = new awarenessProtocol.Awareness(internal.doc)
      /*
        The whole state at once, and all of it: who this is, for everybody else's header. A guest's
        stays null -- a guest shares no presence.
      */
      internal.awareness.setLocalState(
        userStore.authenticated
          ? {
              user: {
                id: userStore.id,
                name: userStore.name,
                hasAvatar: userStore.hasAvatar,
                color: collabUserColor(userStore.id)
              }
            }
          : null
      )
      internal.awareness.on('update', ({ added, updated, removed }, origin) => {
        if (origin === 'local') {
          this.sendAwareness([...added, ...updated, ...removed])
        }
      })
      internal.awareness.on('change', () => this.refreshPeers())
    },

    /**
     * Our state, on joining -- with its clock moved on. The server still holds the clock of the state it
     * dropped when our last socket closed, and y-protocols ignores a state at a clock it has seen.
     * `setLocalState` moves it on and sends it through the `update` handler above. A guest has none.
     */
    announcePresence() {
      const state = internal.awareness?.getLocalState()
      if (state) {
        internal.awareness.setLocalState({ ...state })
      }
    },

    /**
     * Everybody else's state, as the socket closes: the server sends whoever is still here on joining
     * again, and anybody who left meanwhile would otherwise linger here until their state timed out --
     * beside their own new tab, if they reloaded. Their clocks go too, or the states the server sends
     * would be ignored as already seen.
     */
    forgetPeers() {
      if (internal.awareness) {
        const others = [...internal.awareness.getStates().keys()].filter(
          (clientId) => clientId !== internal.doc.clientID
        )
        awarenessProtocol.removeAwarenessStates(internal.awareness, others, 'remote')
        for (const clientId of others) {
          internal.awareness.meta.delete(clientId)
        }
      }
      this.peers = []
    },

    sendAwareness(clients = null) {
      if (!internal.awareness) {
        return
      }
      const ids = clients ?? [internal.doc.clientID]
      const update = awarenessProtocol.encodeAwarenessUpdate(internal.awareness, ids)
      const bytes = []
      writeVarUint(bytes, MESSAGE_AWARENESS)
      writeVarUint(bytes, update.length)
      this.send([...bytes, ...update])
    },

    refreshPeers() {
      if (!internal.awareness) {
        return
      }
      const own = internal.doc.clientID
      const peers = []
      for (const [clientId, state] of internal.awareness.getStates()) {
        if (clientId === own || !state?.user) {
          continue
        }
        peers.push({ clientId, user: state.user })
      }
      this.peers = peers
    },

    // ----------------------------------------
    // Names of users and pages
    // ----------------------------------------

    /** Queue the users and pages the records of some tables mention, to be named. */
    collectReferences(tableIds) {
      for (const tableId of tableIds) {
        const table = this.tableById(tableId)
        const records = internal.records.get(tableId)
        if (!table || !records) {
          continue
        }
        const refFields = table.fields.filter((f) => f.type === 'user' || f.type === 'page')
        for (const record of records.values()) {
          for (const id of [record.createdBy, record.updatedBy]) {
            if (id && !this.users[id]) {
              internal.unresolved.users.add(id)
            }
          }
          for (const field of refFields) {
            const value = record.cells[field.id]
            const target = field.type === 'user' ? 'users' : 'pages'
            for (const id of Array.isArray(value) ? value : value ? [value] : []) {
              if (!this[target][id]) {
                internal.unresolved[target].add(id)
              }
            }
          }
        }
      }
      this.scheduleResolve()
    },

    /** Name these ids too, as a picker does once something is chosen. */
    requestNames({ users = [], pages = [] }) {
      users.forEach((id) => !this.users[id] && internal.unresolved.users.add(id))
      pages.forEach((id) => !this.pages[id] && internal.unresolved.pages.add(id))
      this.scheduleResolve()
    },

    scheduleResolve() {
      if (
        internal.resolveTimer ||
        internal.unresolved.users.size + internal.unresolved.pages.size < 1
      ) {
        return
      }
      internal.resolveTimer = setTimeout(() => this.resolveReferences(), 50)
    },

    async resolveReferences() {
      internal.resolveTimer = null
      const users = [...internal.unresolved.users].slice(0, 5000)
      const pages = [...internal.unresolved.pages].slice(0, 5000)
      users.forEach((id) => internal.unresolved.users.delete(id))
      pages.forEach((id) => internal.unresolved.pages.delete(id))
      if (users.length + pages.length < 1 || !this.pageId) {
        return
      }
      try {
        const data = await API_CLIENT.post(`sites/${this.siteId}/bases/${this.pageId}/resolve`, {
          json: { users, pages }
        }).json()
        this.users = { ...this.users, ...data.users }
        // -> An id the server knows nothing of is a user who has gone
        for (const id of users) {
          if (!this.users[id]) {
            this.users = {
              ...this.users,
              [id]: { name: '', hasAvatar: false, isActive: false, missing: true }
            }
          }
        }
        this.pages = { ...this.pages, ...data.pages }
      } catch (err) {
        console.warn(err)
      }
      this.scheduleResolve()
    },

    /** What a user or page id is shown as. */
    nameOf(kind, id) {
      const t = internal.t
      if (kind === 'user') {
        const user = this.users[id]
        return user ? user.name || t('bases.unknownUser') : '…'
      }
      const page = this.pages[id]
      if (!page) {
        return '…'
      }
      if (page.status === 'ok') {
        return page.title
      }
      return page.status === 'restricted' ? t('bases.restrictedPage') : t('bases.missingPage')
    },

    // ----------------------------------------
    // Settings
    // ----------------------------------------

    async setStructureLock(locked) {
      try {
        await API_CLIENT.put(`sites/${this.siteId}/bases/${this.pageId}/structure-lock`, {
          json: { locked }
        })
        this.structureLocked = locked
      } catch (err) {
        notify({ type: 'negative', message: apiErrorMessage(err) })
      }
    }
  }
})

/** The site the base is on, for components that build URLs. */
export function baseApiPath(store, suffix = '') {
  return `sites/${store.siteId ?? useSiteStore().id}/bases/${store.pageId}${suffix}`
}
