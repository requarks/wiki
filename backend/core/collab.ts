import { sql } from 'drizzle-orm'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as syncProtocol from 'y-protocols/sync'
import * as Y from 'yjs'

import { createChannel } from '../helpers/pubsub.ts'
import { openBlob, sealBlob } from '../helpers/sealedBlob.ts'

import type { WebSocket } from 'ws'

/**
 * Live collaborative editing.
 *
 * A room is one page being edited by more than one person at a time. It holds a Yjs document — the
 * markdown source as a `Y.Text`, the header fields as a `Y.Map` — and the awareness state that carries
 * everyone's cursor and identity. Clients speak the y-websocket protocol to it, which is why the
 * message framing below is byte-compatible with `y-websocket`'s client rather than something of our
 * own: the browser side is that library, unmodified.
 *
 * **A room is not storage.** Nothing here is ever written back to the page — saving is still an
 * explicit act, `PATCH /pages/:id` as it always was, and a room that empties out takes any unsaved text
 * with it exactly as closing the editor always has. What a room adds is that the text survives *one*
 * participant leaving, because the others are still holding it.
 *
 * ## Across instances
 *
 * Rooms live in memory, so two people served by different instances would otherwise never meet. Their
 * updates are relayed over postgres LISTEN/NOTIFY on a channel of this module's own, separate from the
 * `wiki` channel that carries the general event bus: these are frequent, binary, and worthless a
 * second after they are sent, and none of that describes an event bus message.
 *
 * NOTIFY caps a payload at 8000 bytes, so a relayed message is base64'd and split into chunks that fit
 * — see {@link relay}. Chunks of one message arrive in order, postgres guaranteeing that much per
 * connection.
 *
 * ## Where a room's starting state comes from
 *
 * This is the one genuinely delicate part. A Yjs document cannot simply be seeded twice: two instances
 * that each insert the page's text into their own replica produce two *different* sets of operations
 * that both say "insert this text", and merging those replicas concatenates them — the document ends
 * up holding the page twice. So a room being created asks the cluster first ({@link peerState}) and
 * only falls back to the stored page when nobody answers.
 *
 * Two instances cold-starting the same room in the same instant would still both fall back, so that
 * seed is made *deterministic*: it is built in a scratch document pinned to client id 0, and two seeds
 * of identical text therefore produce byte-identical operations, which merge as one. That is also what
 * lets a client reconnect after a network blip and push back the edits it made while it was away — its
 * local copy of the seed is the same seed a freshly created room builds.
 *
 * ## Rooms that store themselves
 *
 * A live note's room and a data room document's ARE storage. Neither has a save: the room writes its
 * document out as it changes, through the {@link RoomStore} it was opened with, and starts from what
 * was stored rather than from a seed.
 *
 * ## Live notes
 *
 * A live note (`models/liveNotes.ts`) has no save: its room
 * writes its document to the note as it changes — {@link PERSIST_DELAY} after the last edit, and
 * at least every {@link PERSIST_MAX_WAIT} while edits keep coming — and once more when the last
 * participant leaves, before the room is dropped. It starts from that stored document rather than from
 * a seed, which is what keeps a reconnecting client's offline edits mergeable after the room was gone.
 * A note room's id is the note's id with {@link NOTE_ROOM_PREFIX} in front, so it can never be taken
 * for a page's.
 *
 * ## Bases
 *
 * A base's room (`models/bases.ts`) holds no document at all. A base is stored in the database and
 * changed only through `bases.commit`, over REST; its room is where a committed change is fanned out
 * to everybody with the base open — {@link baseChanged}, relayed to the other instances like any
 * message — and where their presence travels, as awareness. So it never syncs, never seeds and never
 * persists: a client loads the base over REST and joins the room to hear what changes after. Its
 * messages are JSON in a frame of their own type ({@link MESSAGE_NOTICE}). Everybody joins read-only,
 * since nothing a client sends of a document is wanted.
 *
 * ## Presence
 *
 * **The server says who somebody is**, in every kind of room. What a browser announces about itself is
 * whatever it likes, and it is drawn in everybody else's: a member's {@link RoomIdentity} is written
 * over what they send, and of the colour only a colour is kept ({@link stampAwareness}). A guest of the
 * wiki has no identity and so shares no presence — except in a data room, where the room gives them one.
 *
 * ## Data rooms
 *
 * Two kinds (`models/dataRooms.ts`). `dataRoom:<id>` is one per data room, for presence and for the
 * notice that something in it changed, and holds no document, like a base's. `dataRoomFile:<id>` is
 * one per open document, which stores itself like a live note's. What sets both apart:
 *
 * - **What is relayed is encrypted** with the data room's key, since a NOTIFY is a SQL statement and
 *   can be logged like one (`RoomTarget.relayKey`). A notice carries nothing, and is not.
 * - **Rights can run out by themselves**, when the room or a pass expires, so the keepalive checks
 *   `validUntil` and closes the socket. Every other change of rights closes them all with 4409
 *   ({@link dataRoomAccessChanged}): browsers reconnect at once, and the handshake decides again. One
 *   that comes while a socket is still being decided about is noticed by `accessEpoch`.
 * - **Rights can also change outside the room**: somebody logs out, is disabled, or leaves a group. That
 *   ends their session and nothing says so here, so the keepalive asks again
 *   (`RoomMember.isStillAllowed`), and they are out within {@link PING_INTERVAL}.
 * - **Whoever is on the other end may mean harm**, so what they can send is limited: see
 *   {@link MemberBudget}, {@link stampAwareness} and `RoomTarget.maxBytes`. All three hold in every kind
 *   of room, the last in every one with a document.
 */

/** y-websocket message types. The values are that protocol's, not ours. */
const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
/** Ours, not y-websocket's: a base's changes and a data room's notices, as JSON. Only sent, never read. */
const MESSAGE_NOTICE = 2

/** The notice that a record's discussion changed, which not everybody in a base's room may be sent. */
const BASE_COMMENTS_NOTICE = 'comments'

const NOTIFY_CHANNEL = 'wiki_collab'

/**
 * Base64 characters per NOTIFY payload. Postgres refuses a payload over 8000 bytes, and the JSON
 * envelope around the chunk fits comfortably in the slack this leaves.
 */
const RELAY_CHUNK_SIZE = 5000

/** How long a half-assembled relay message waits for the rest of its chunks before being dropped. */
const RELAY_REASSEMBLY_TIMEOUT = 10 * 1000

/**
 * How long a new room waits for a peer to hand over the state it already has, before seeding itself
 * from the stored page. Only paid when this instance does not already have the room open, and skipped
 * entirely when no other instance is running — which is the ordinary case.
 */
const PEER_STATE_TIMEOUT = 500

/** How long the "is anyone else running?" answer is trusted before it is looked up again. */
const PEER_PRESENCE_TTL = 15 * 1000

/** Keepalive interval. An idle websocket is what a reverse proxy cuts first. */
const PING_INTERVAL = 30 * 1000

/** How long a room that stores itself waits after the last edit before writing to the database. */
const PERSIST_DELAY = 2 * 1000

/** The longest one goes unwritten while somebody is typing into it without pause. */
export const PERSIST_MAX_WAIT = 10 * 1000

/**
 * What may be waiting from a socket nobody has decided about yet. Its first messages are a handshake
 * and a cursor; one full frame (`maxPayload` in `index.ts`) leaves room for an edit made meanwhile.
 */
const MAX_PENDING_BYTES = 5 * 1024 * 1024

/**
 * What one socket may send, in any room: this much at once, and this much a second after that. Far
 * above what a browser does, which repeats every cursor it hears of back to the server.
 */
const MEMBER_BURST = { bytes: 20 * 1024 * 1024, messages: 3000 }
const MEMBER_RATE = { bytes: 1024 * 1024, messages: 500 }

/** How many sockets one person may have open on a data room, on this instance: two per tab. */
const MAX_SOCKETS_PER_PERSON = 40

/**
 * And everybody who came in by one link together. Whoever holds a link is as many people as they
 * open browsers, so a limit on each of them is no limit on the link: this is the one that is.
 */
const MAX_SOCKETS_PER_PASS = 200

/** The largest presence message and single state, and the client ids of one socket. */
const MAX_AWARENESS_BYTES = 64 * 1024
const MAX_AWARENESS_STATE_LENGTH = 4096
const MAX_AWARENESS_CLIENTS = 8

/** What a live note's room id starts with — the rest is the note's id. */
const NOTE_ROOM_PREFIX = 'note:'

/** What a base's room id starts with — the rest is the base's id. */
const BASE_ROOM_PREFIX = 'base:'

/** What a data room's own room id starts with, and what one of its documents' does. */
const DATA_ROOM_PREFIX = 'dataRoom:'
const DATA_ROOM_FILE_PREFIX = 'dataRoomFile:'

/**
 * Marks a document or awareness change as having arrived over the relay, so that applying it here does
 * not send it straight back out to the instance it came from.
 */
const RELAYED = Symbol('collabRelayed')

interface CollabConn {
  /** Awareness client ids this socket is responsible for, so a disconnect can retract exactly those. */
  clients: Set<number>
  /** Every client id it ever brought into the room. See {@link stampAwareness}. */
  claimed: Set<number>
  /** Answered the last keepalive ping. */
  alive: boolean
  /**
   * Who is on the other end — what a live note records as having written into it. Null for a guest
   * reading a live note, who is always `readOnly` and so never writes anything to record.
   */
  userId: string | null
  /**
   * May read the room and not write to it: in a live note, anybody who may not write in it — a reader
   * of a locked note, an account without `write:notes`, a guest. Their edits are dropped here rather
   * than trusted to the editor to have been read-only.
   */
  readOnly: boolean
  /** One of a live note's owners, whom changing its access never disconnects. See `noteAccessChanged`. */
  manager: boolean
  /** How this socket's edits are recorded, in whatever form the room's store takes one. */
  author: string | null
  /** May read the discussions of a base's records. See `baseCommentsChanged`. */
  readsComments: boolean
  /** Who the server says this is. Null for a guest of the wiki, whose awareness is dropped. */
  identity: RoomIdentity | null
  /** When the rights this socket was opened with run out by themselves. */
  validUntil: Date | null
  /** See {@link RoomMember}. */
  isStillAllowed: (() => Promise<boolean>) | null
  /** What it may still send. */
  budget: MemberBudget
  /** The link they came into a data room by, if they did. See {@link RoomMember}. */
  passId: string | null
}

/** A bucket that every message takes from and time refills. */
interface MemberBudget {
  bytes: number
  messages: number
  refilledAt: number
}

/** A participant as the others are shown them: what the server writes as `user` in their awareness. */
export interface RoomIdentity {
  id: string
  name: string
  hasAvatar: boolean
  isGuest: boolean
}

/** Who a socket joining a room is, and what they may do in it — decided by the caller. */
export interface RoomMember {
  userId: string | null
  readOnly?: boolean
  manager?: boolean
  /** Whether they may be told that a base's record was commented on. */
  readsComments?: boolean
  /** Defaults to `userId`. */
  author?: string | null
  /** Who the others are shown. Null for somebody who shares no presence. */
  identity: RoomIdentity | null
  validUntil?: Date | null
  /** Whether they could still open this socket as they did. Asked at every keepalive. */
  isStillAllowed?: () => Promise<boolean>
  /**
   * The link somebody came into a data room by, whose sockets are counted together as well as each
   * person's ({@link MAX_SOCKETS_PER_PASS}). Never sent to anybody.
   */
  passId?: string | null
}

/** Where a room that stores itself is kept. */
export interface RoomStore {
  /** What it is, as a failure to write it is logged. */
  label: string
  /** The document it starts from, or null for one nobody has typed into yet. */
  load(): Promise<Uint8Array | null>
  persist(change: {
    /** The room's whole document, `Y.encodeStateAsUpdate`. */
    update: Uint8Array
    /** Who typed into it since the last persist, and which of them last. */
    authors: string[]
    lastAuthor: string | null
    /** The room is closing. */
    final: boolean
  }): Promise<{
    /** When to persist again although nobody types. See `PersistResult` in `models/liveNotes.ts`. */
    revisionDueAt: number | null
    /** What it is stored in has no space left, so nobody may go on writing. */
    isFull?: boolean
  }>
}

/** What a room is gathered around: a page being edited, a live note, a base, or part of a data room. */
export interface RoomTarget {
  kind: 'page' | 'note' | 'base' | 'dataRoom' | 'dataRoomFile'
  id: string
  siteId: string
  /** The data room a document is in, so that what happens to the one reaches the other. */
  dataRoomId?: string
  /** Set for a room that stores itself. */
  store?: RoomStore
  /** What this room's traffic between instances is encrypted with. */
  relayKey?: Buffer
  /** How large its document may become, with everything Yjs keeps about it. For a room that has one. */
  maxBytes?: number
}

/** What a room that stores itself carries on top of an ordinary one: its write-back. */
interface StoredRoomState extends RoomStore {
  /** Who has typed into this room since its last persist. */
  pendingAuthors: Set<string>
  /** Which of them typed most recently — the last editor, once written. */
  lastAuthor: string | null
  /** The debounced persist, and when the first edit it is holding was made. */
  persistTimer: NodeJS.Timeout | null
  firstUnpersistedAt: number | null
  /** A persist arranged for when the next revision falls due. See `PersistResult.revisionDueAt`. */
  revisionTimer: NodeJS.Timeout | null
  /** The persist in flight, so that they run one at a time and closing can wait for the last. */
  writing: Promise<void>
  /** Something was typed into this room since its last persist. */
  dirty: boolean
  /** Something typed on another instance reached it since then, which may not be stored yet. */
  relayed: boolean
  /** The last persist left a revision for this room to take when its interval is up. */
  revisionDue: boolean
}

interface CollabSession {
  /** The room this socket ended up in, or null while it is still being decided. */
  room: CollabRoom | null
  /** Frames that arrived before there was a room to hand them to. */
  pending: Uint8Array[]
  pendingBytes: number
  /** `accessEpoch` as the socket opened, which is before anybody looked at what it may do. */
  accessEpoch: number
}

interface CollabRoom {
  /** What the relay addresses it by. See {@link roomIdOf}. */
  id: string
  target: RoomTarget
  /** Set for a room that stores itself, and only for one. */
  stored: StoredRoomState | null
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  conns: Map<WebSocket, CollabConn>
  /** Resolves once the document holds its starting state and clients may be synced against it. */
  ready: Promise<void>
  /** Whether this room is still filling itself, i.e. has nothing worth handing to a peer yet. */
  provisional: boolean
  /** At least how large the document is: everything it was sent, until it is measured again. */
  bytes: number
}

interface SaveInfo {
  versionDate: string
  authorId: string
  authorName: string
  /** The version the save recorded, which the room's text is based on from here on. */
  versionId: string | null
}

interface RelayEnvelope {
  /** Instance the message came from. */
  i: string
  /** Room: a page id, or another kind's id behind its prefix. */
  r: string
  t: 'update' | 'awareness' | 'hello' | 'state' | 'resync' | 'saved' | 'deleted' | 'access' | 'base'
  /** Payload: base64 (of JSON, for `base`), JSON for `saved`, absent for `hello`. */
  p?: string
  /** Instance this is addressed to, when it is a reply rather than a broadcast. */
  to?: string
  /** Chunking: message id, chunk index, chunk count. Absent on a message that fits in one. */
  m?: string
  c?: number
  n?: number
}

interface PartialRelay {
  parts: (string | undefined)[]
  remaining: number
  timer: NodeJS.Timeout
}

/**
 * A websocket frame as bytes, whatever shape `ws` handed it over in.
 *
 * A fragmented message arrives as an array of buffers, and a whole one as a single `Buffer` — which is
 * a view into a larger pool, so its offset and length matter. The result is a view over that same
 * memory and is only safe to read during the event that delivered it; anything held on to has to be
 * copied first.
 */
function toBytes(data: unknown): Uint8Array {
  if (Array.isArray(data)) {
    return new Uint8Array(Buffer.concat(data))
  }
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  return new Uint8Array(data as ArrayBuffer)
}

/**
 * The editors whose source is not text, and whose shared document the server therefore cannot build.
 *
 * A room holds the header fields for every editor, and the `content` text for the ones that edit one.
 * Markdown and AsciiDoc are bound straight to that text. The Visual editor is not — a ProseMirror
 * document is a tree, shared as a `Y.XmlFragment` — but its SOURCE is still the markdown in `content`,
 * so seeding the text costs nothing and the two live side by side.
 *
 * Excalidraw is the case where seeding it is wrong rather than merely unused. Its source is a JSON
 * scene, routinely tens of kilobytes of it, and putting that in a `Y.Text` nobody binds would push a
 * dead copy of the whole drawing through the sync, through the relay and into every participant — a
 * second representation of the page, growing with it, that no client ever reads. So the room gets the
 * header fields and nothing else, and the drawing is seeded by the first browser in, the way the
 * Visual editor seeds its fragment. See `editor/excalidraw/collab.js`.
 */
const CANVAS_EDITORS = new Set(['excalidraw'])

/** The key a room is held and relayed under. A page's is its id, for `pageSaved` to find it by. */
function roomIdOf(target: RoomTarget): string {
  switch (target.kind) {
    case 'note':
      return `${NOTE_ROOM_PREFIX}${target.id}`
    case 'base':
      return `${BASE_ROOM_PREFIX}${target.id}`
    case 'dataRoom':
      return `${DATA_ROOM_PREFIX}${target.id}`
    case 'dataRoomFile':
      return `${DATA_ROOM_FILE_PREFIX}${target.id}`
    default:
      return target.id
  }
}

/** Whether a room holds no document at all: only presence, and what the server has to say. */
function isNoticeRoom(target: RoomTarget): boolean {
  return target.kind === 'base' || target.kind === 'dataRoom'
}

/** Where a live note keeps itself. */
function noteStore(noteId: string): RoomStore {
  return {
    label: `live note ${noteId}`,
    load: () => WIKI.models.liveNotes.loadState(noteId),
    persist: ({ update, authors, lastAuthor, final }) =>
      WIKI.models.liveNotes.persist({
        id: noteId,
        update,
        authorIds: authors,
        lastEditorId: lastAuthor,
        final
      })
  }
}

/**
 * An awareness update as a member may send it: their own identity written over the one it claims, and
 * only states that are theirs — a client id already held by somebody else is left out, since sending
 * one with a later clock is how a cursor would be taken over or made to vanish.
 *
 * And no more of them than a browser has: a state too large to be a cursor, a client id past the first
 * few, or the removal of one that is not there is left out as well. Every id ever announced is
 * remembered for as long as the room is open, and every state goes to everybody in it.
 *
 * Read and written by hand, in the format of `y-protocols/awareness`: its `modifyAwarenessUpdate`
 * changes a state but cannot drop one, nor say whose it is.
 */
function stampAwareness(
  awareness: awarenessProtocol.Awareness,
  update: Uint8Array,
  identity: RoomIdentity,
  claimed: Set<number>
): Uint8Array {
  const decoder = decoding.createDecoder(update)
  const kept: { clientId: number; clock: number; state: Record<string, any> | null }[] = []
  const count = decoding.readVarUint(decoder)
  for (let index = 0; index < count; index++) {
    const clientId = decoding.readVarUint(decoder)
    const clock = decoding.readVarUint(decoder)
    const encoded = decoding.readVarString(decoder)
    const current = awareness.getStates().get(clientId)
    const owner = current?.user?.id
    if (
      encoded.length > MAX_AWARENESS_STATE_LENGTH ||
      (owner !== undefined && owner !== identity.id)
    ) {
      continue
    }
    const state = JSON.parse(encoded)
    if (state === null) {
      if (current) {
        kept.push({ clientId, clock, state })
      }
      continue
    }
    if (!current && !claimed.has(clientId)) {
      if (claimed.size >= MAX_AWARENESS_CLIENTS) {
        continue
      }
      claimed.add(clientId)
    }
    // -> The colour ends up in a stylesheet in everybody else's browser, so only a colour gets through
    const color = /^#[0-9a-f]{6}$/i.test(state.user?.color ?? '') ? state.user.color : null
    kept.push({ clientId, clock, state: { ...state, user: { ...identity, color } } })
  }
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, kept.length)
  for (const { clientId, clock, state } of kept) {
    encoding.writeVarUint(encoder, clientId)
    encoding.writeVarUint(encoder, clock)
    encoding.writeVarString(encoder, JSON.stringify(state))
  }
  return encoding.toUint8Array(encoder)
}

/** Take a message out of a member's budget. False when there is not enough left for it. */
function spend(budget: MemberBudget, bytes: number): boolean {
  const now = Date.now()
  const seconds = (now - budget.refilledAt) / 1000
  budget.refilledAt = now
  budget.bytes = Math.min(MEMBER_BURST.bytes, budget.bytes + seconds * MEMBER_RATE.bytes) - bytes
  budget.messages =
    Math.min(MEMBER_BURST.messages, budget.messages + seconds * MEMBER_RATE.messages) - 1
  return budget.bytes >= 0 && budget.messages >= 0
}

/**
 * Whether a sync message may add to a document. Asking for it does not, nor does answering that there is
 * nothing it is missing, which is what every browser does on joining: refused, somebody opening a
 * document that is at its limit would be sent out before they had read it.
 */
function carriesEdits(message: Uint8Array): boolean {
  // -> The message's type, the sync step's, and an update of two bytes behind its length
  return message[1] !== syncProtocol.messageYjsSyncStep1 && message.byteLength > 5
}

/** What a relayed payload is bound to when it is encrypted: the room it is about. */
function relayContext(roomId: string): string {
  return `relay|${roomId}`
}

/** Whether a room is a data room's own, or one of its documents'. */
function isDataRoomId(roomId: string): boolean {
  return roomId.startsWith(DATA_ROOM_PREFIX) || roomId.startsWith(DATA_ROOM_FILE_PREFIX)
}

/** A server message as the frame it travels to the browser in. */
function noticeFrame(message: unknown): Uint8Array {
  const encoder = encoding.createEncoder()
  encoding.writeVarUint(encoder, MESSAGE_NOTICE)
  encoding.writeVarString(encoder, JSON.stringify(message))
  return encoding.toUint8Array(encoder)
}

/**
 * The state a room starts from when it has to build one itself, as a Yjs update.
 *
 * Built in a scratch document whose client id is pinned to 0, so that the bytes depend on nothing but
 * the page — see the note at the top of this file on why that matters.
 */
function buildSeed(page: {
  editor?: string | null
  content?: string | null
  title?: string | null
  description?: string | null
  icon?: string | null
  versionId?: string | null
}): Uint8Array {
  const seed = new Y.Doc()
  seed.clientID = 0
  seed.transact(() => {
    if (!CANVAS_EDITORS.has(page.editor ?? '')) {
      seed.getText('content').insert(0, page.content ?? '')
    }
    const props = seed.getMap('props')
    props.set('title', page.title ?? '')
    props.set('description', page.description ?? '')
    props.set('icon', page.icon ?? '')
    // -> What a save from this room is made against, until one is saved: see `lastSave`
    seed.getMap('meta').set('versionId', page.versionId ?? null)
  })
  const update = Y.encodeStateAsUpdate(seed)
  seed.destroy()
  return update
}

/**
 * Tell a room that its page was saved -- when it was saved by somebody in it.
 *
 * A save from outside, by somebody whose connection is down or through the API, stored a text that is
 * not the room's. Announced, it would have everybody's editor call unsaved changes saved, and have the
 * room's next save count as made against a version it has never seen, and so replace it unasked. Left
 * out, that next save is refused and its author asked (`assertNothingUndone` in `models/pages.ts`).
 *
 * Asked of the awareness states, which cover the members on every instance.
 */
function recordSave(room: CollabRoom, info: SaveInfo): void {
  const states = [...room.awareness.getStates().values()]
  if (states.some((state) => state?.user?.id === info.authorId)) {
    room.doc.getMap('meta').set('lastSave', info)
  }
}

/**
 * The relay's connection: a client of its own rather than the event bus's, since these messages are
 * far more frequent than events are, and a slow consumer on one channel should not hold up the other.
 *
 * Every message sent on it starts in a Yjs handler that cannot wait for postgres, and a single edit can
 * produce several — see `publish`.
 */
const channel = createChannel({
  channel: NOTIFY_CHANNEL,
  role: 'COLLAB',
  label: 'collaboration relay',
  onNotification(payload) {
    try {
      WIKI.collab.receiveRelay(JSON.parse(payload) as RelayEnvelope)
    } catch (err: any) {
      WIKI.logger.warn(`Malformed collaboration relay message: ${err.message}`)
    }
  },
  onResubscribe: () => WIKI.collab.resyncRooms()
})

export default {
  rooms: new Map<string, CollabRoom>(),
  /** Chunked relay messages still waiting for the rest of themselves, keyed by sender and message id. */
  partials: new Map<string, PartialRelay>(),
  /** Rooms this instance is waiting on a peer's state for, by page id. */
  awaitingState: new Map<string, (update: Uint8Array) => void>(),
  relaySeq: 0,
  peerPresence: { known: false, checkedAt: 0 },
  pingTimer: null as NodeJS.Timeout | null,
  /**
   * Goes up whenever somebody's access to a data room changes, here or on another instance. A socket
   * is in no room while its rights are being looked up and the room is being set up, so closing the
   * sockets that are in one would miss it: it compares this instead, on joining.
   */
  accessEpoch: 0,

  /** Open the relay connection. */
  async init(): Promise<void> {
    await channel.open()

    this.pingTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const [conn, state] of room.conns) {
          // -> A socket whose peer stopped answering is dropped by the `close` handler that
          //    `terminate()` triggers, which is also what takes its cursor off everyone's screen
          if (!state.alive) {
            conn.terminate()
            continue
          }
          // -> A data room or a pass that ran out: nobody changed anything, so nothing else closes it
          if (state.validUntil && state.validUntil.getTime() <= Date.now()) {
            conn.close(4409, 'Access has expired')
            continue
          }
          if (state.isStillAllowed) {
            void this.recheck(conn, state.isStillAllowed)
          }
          state.alive = false
          try {
            conn.ping()
          } catch {}
        }
      }
    }, PING_INTERVAL)

    WIKI.logger.info('Collaborative editing initialized successfully: [ OK ]')
  },

  /** Close a socket whose member could no longer open it, to be decided again. */
  async recheck(conn: WebSocket, isStillAllowed: () => Promise<boolean>): Promise<void> {
    try {
      if (!(await isStillAllowed())) {
        conn.close(4409, 'Access has changed')
      }
    } catch (err: any) {
      // -> The database is away, and is asked again at the next keepalive
      WIKI.logger.warn(`Could not check a collaboration socket again: ${err.message}`)
    }
  },

  async shutdown(): Promise<void> {
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    for (const partial of this.partials.values()) {
      clearTimeout(partial.timer)
    }
    this.partials.clear()
    /*
      Rooms that store themselves write out before their sockets go: what one holds past its last
      persist is otherwise only in the browsers, and those are about to be told to go elsewhere.
    */
    await Promise.all(
      [...this.rooms.values()]
        .filter((room) => room.stored)
        .map((room) => this.persistRoom(room, true))
    )
    for (const room of this.rooms.values()) {
      if (room.stored) {
        this.cancelPersistTimers(room.stored)
      }
      for (const conn of room.conns.keys()) {
        conn.close(1001, 'Server is shutting down')
      }
      room.awareness.destroy()
      room.doc.destroy()
    }
    this.rooms.clear()
    await channel.close()
  },

  /**
   * Whether another instance is currently running.
   *
   * Asked so that the single-instance case — very much the common one — does not spend
   * {@link PEER_STATE_TIMEOUT} waiting for an answer that cannot come. Instances are not registered
   * anywhere, so this reads what the admin area's instance list reads: our own connections name
   * themselves in `pg_stat_activity`.
   */
  async hasPeers(): Promise<boolean> {
    const now = Date.now()
    if (now - this.peerPresence.checkedAt < PEER_PRESENCE_TTL) {
      return this.peerPresence.known
    }
    const ownName = `Wiki.js - ${WIKI.INSTANCE_ID}:COLLAB`
    try {
      const result = await WIKI.db.execute(
        sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
              AND application_name LIKE 'Wiki.js - %:COLLAB'
              AND application_name <> ${ownName} LIMIT 1`
      )
      this.peerPresence = { known: result.rows.length > 0, checkedAt: now }
    } catch (err: any) {
      // -> Assume company: waiting 500ms is a far smaller mistake than duplicating a page's text
      WIKI.logger.warn(`Could not determine whether other instances are running: ${err.message}`)
      this.peerPresence = { known: true, checkedAt: now }
    }
    return this.peerPresence.known
  },

  /**
   * Start listening to a socket before anything is known about it.
   *
   * Called the instant the socket opens, and synchronously — the client does not wait to be welcomed.
   * y-websocket sends its first sync message immediately, while the route is still away asking the
   * database whether this user may edit this page at all, and an event nobody is listening for is
   * simply gone. That one message is the whole handshake: miss it and the client sits there holding an
   * empty document, because it is never going to ask twice.
   *
   * So the frames are collected here and replayed by {@link join} once there is a room to put them to.
   */
  capture(conn: WebSocket): CollabSession {
    const session: CollabSession = {
      room: null,
      pending: [],
      pendingBytes: 0,
      accessEpoch: this.accessEpoch
    }
    conn.on('message', (data: unknown) => {
      // -> A socket that was refused, or told to come back, can go on sending until it is gone
      if (conn.readyState !== conn.OPEN) {
        return
      }
      const message = toBytes(data)
      if (session.room) {
        this.onMessage(session.room, conn, message)
        return
      }
      session.pendingBytes += message.byteLength
      if (session.pendingBytes > MAX_PENDING_BYTES) {
        session.pending = []
        conn.terminate()
        return
      }
      // -> Copied, not referenced: `toBytes` hands back a view into a buffer `ws` owns, which is
      //    only good for the length of this event
      session.pending.push(new Uint8Array(message))
    })
    conn.on('close', () => {
      if (session.room) {
        this.onClose(session.room, conn)
      }
    })
    conn.on('error', (err: Error) => {
      WIKI.logger.debug(`Collaboration socket error: ${err.message}`)
    })
    return session
  },

  /**
   * Put a socket into a page's or a note's room, syncing it against whatever state that room holds.
   *
   * The caller is responsible for having decided that this user may edit what the room is about — see
   * `controllers/collab.ts`. Nothing below re-checks it.
   */
  async join(
    conn: WebSocket,
    target: RoomTarget,
    session: CollabSession,
    member: RoomMember
  ): Promise<void> {
    const roomId = roomIdOf(target)
    /*
      Asked for repeatedly, because a room can be dropped while this socket was waiting for it: another
      socket that gave up during the same setup takes the still-empty room down with it. Joining that
      one would put this editor in a room nothing else can find.
    */
    let room = await this.ensureRoom(target)
    for (let attempt = 0; this.rooms.get(roomId) !== room && attempt < 3; attempt++) {
      room = await this.ensureRoom(target)
    }

    // -> The socket may well have gone away while the room was being set up
    if (conn.readyState !== conn.OPEN) {
      this.closeRoomIfEmpty(room)
      return
    }
    // -> Nothing is awaited from here until the socket is in the room, so it is caught either way
    if (target.dataRoomId && session.accessEpoch !== this.accessEpoch) {
      conn.close(4409, 'Access to this data room has changed')
      this.closeRoomIfEmpty(room)
      return
    }
    if (target.dataRoomId) {
      const open = this.socketsOf(target.dataRoomId, member)
      if (open.person >= MAX_SOCKETS_PER_PERSON || open.pass >= MAX_SOCKETS_PER_PASS) {
        conn.close(1013, 'Too many connections to this data room')
        this.closeRoomIfEmpty(room)
        return
      }
    }

    const state: CollabConn = {
      clients: new Set(),
      claimed: new Set(),
      alive: true,
      userId: member.userId,
      readOnly: member.readOnly ?? false,
      manager: member.manager ?? false,
      readsComments: member.readsComments ?? false,
      author: member.author === undefined ? member.userId : member.author,
      identity: member.identity,
      validUntil: member.validUntil ?? null,
      isStillAllowed: member.isStillAllowed ?? null,
      budget: { ...MEMBER_BURST, refilledAt: Date.now() },
      passId: member.passId ?? null
    }
    room.conns.set(conn, state)
    conn.on('pong', () => {
      state.alive = true
    })
    session.room = room

    // -> Sync step 1: what this room has, so the client can say what it is missing. A room with no
    //    document to sync says it is ready instead, and the client asks for what it missed over REST
    if (isNoticeRoom(target)) {
      this.send(conn, noticeFrame({ t: 'joined' }))
    } else {
      const syncEncoder = encoding.createEncoder()
      encoding.writeVarUint(syncEncoder, MESSAGE_SYNC)
      syncProtocol.writeSyncStep1(syncEncoder, room.doc)
      this.send(conn, encoding.toUint8Array(syncEncoder))
    }

    // -> And everyone already in the room, so their cursors are there from the first frame
    const states = room.awareness.getStates()
    if (states.size > 0) {
      const awarenessEncoder = encoding.createEncoder()
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS)
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, [...states.keys()])
      )
      this.send(conn, encoding.toUint8Array(awarenessEncoder))
    }

    for (const message of session.pending) {
      // -> One of them may have had the socket closed
      if (conn.readyState !== conn.OPEN) {
        break
      }
      this.onMessage(room, conn, message)
    }
    session.pending = []
  },

  /**
   * The room for a page or a note, creating and populating it if this instance does not have it open.
   *
   * Concurrent joiners share one room *and one initialization*: the room goes into the map before it
   * has any state, and `ready` is what everything else waits on.
   */
  async ensureRoom(target: RoomTarget): Promise<CollabRoom> {
    const roomId = roomIdOf(target)
    const existing = this.rooms.get(roomId)
    if (existing) {
      await existing.ready
      return existing
    }

    const doc = new Y.Doc()
    const awareness = new awarenessProtocol.Awareness(doc)
    // -> The server is not a participant. Left as it comes, its own empty state would show up in the
    //    room as a cursor nobody owns, and be relayed to every other instance as one.
    awareness.setLocalState(null)

    const store = target.kind === 'note' ? noteStore(target.id) : target.store
    const room: CollabRoom = {
      id: roomId,
      target,
      stored: store
        ? {
            ...store,
            pendingAuthors: new Set(),
            lastAuthor: null,
            persistTimer: null,
            firstUnpersistedAt: null,
            revisionTimer: null,
            writing: Promise.resolve(),
            dirty: false,
            relayed: false,
            revisionDue: false
          }
        : null,
      doc,
      awareness,
      conns: new Map(),
      ready: Promise.resolve(),
      provisional: true,
      bytes: 0
    }
    this.rooms.set(roomId, room)

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeUpdate(encoder, update)
      const message = encoding.toUint8Array(encoder)
      for (const conn of room.conns.keys()) {
        this.send(conn, message)
      }
      if (origin === RELAYED) {
        // -> What is typed here is counted as it comes in, in `onMessage`
        room.bytes += update.byteLength
        // -> The room's own starting state arrives this way too, and is what was just read
        if (room.stored && !room.provisional) {
          room.stored.relayed = true
        }
      } else {
        this.relay(
          { r: room.id, t: 'update', p: Buffer.from(update).toString('base64') },
          room.target.relayKey
        )
        /*
          A stored room writes back what was typed into it HERE. An update relayed from another
          instance is that instance's to write, and the room's own starting state is what was just read.
        */
        if (room.stored) {
          const author = room.conns.get(origin as WebSocket)?.author
          if (author) {
            room.stored.pendingAuthors.add(author)
            room.stored.lastAuthor = author
          }
          this.schedulePersist(room)
        }
      }
    })

    awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown
      ) => {
        const changed = [...added, ...updated, ...removed]
        // -> Remember whose cursors these are, so that a disconnect can retract exactly them
        const owner = room.conns.get(origin as WebSocket)
        if (owner) {
          /*
            `updated` too: a client that reconnects keeps its id, and the server still holds that id's
            clock, so its state comes back as updated rather than added. Taken from any other socket
            still holding it -- one not yet found dead -- whose close would otherwise retract it from
            under the live one.
          */
          for (const clientId of [...added, ...updated]) {
            if (!owner.clients.has(clientId)) {
              for (const other of room.conns.values()) {
                other.clients.delete(clientId)
              }
              owner.clients.add(clientId)
            }
          }
          for (const clientId of removed) {
            owner.clients.delete(clientId)
          }
        }
        const update = awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
        const encoder = encoding.createEncoder()
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
        encoding.writeVarUint8Array(encoder, update)
        const message = encoding.toUint8Array(encoder)
        for (const conn of room.conns.keys()) {
          this.send(conn, message)
        }
        if (origin !== RELAYED) {
          // -> The key is handed over, since a room being closed is out of the map before its sockets are
          this.relay(
            { r: room.id, t: 'awareness', p: Buffer.from(update).toString('base64') },
            room.target.relayKey
          )
        }
      }
    )

    room.ready = this.initRoom(room)
    await room.ready
    return room
  },

  /**
   * Fill a newly created room with the state it should start from: a peer's copy if the cluster
   * already has this page open, and the stored page if not.
   */
  async initRoom(room: CollabRoom): Promise<void> {
    // -> Nothing to start from: what the room is about is in the database
    if (isNoticeRoom(room.target)) {
      room.provisional = false
      return
    }
    try {
      /*
        A stored room starts from what it stored, peer or no peer. Unlike a seed, that is the same
        document every room of this note or file has ever held — so merging it under a peer's copy adds nothing
        that copy is missing and duplicates nothing it has, and covers a peer that is behind the
        database because the instance that wrote it last has since gone.
      */
      if (room.stored) {
        const stored = await room.stored.load()
        if (stored) {
          Y.applyUpdate(room.doc, stored, RELAYED)
        }
      }
      const fromPeer = (await this.hasPeers()) ? await this.peerState(room.id) : null
      if (fromPeer) {
        Y.applyUpdate(room.doc, fromPeer, RELAYED)
        if (room.stored) {
          room.stored.relayed = true
        }
      } else if (!room.stored) {
        const page = await WIKI.models.pages.getPage({
          siteId: room.target.siteId,
          id: room.target.id,
          withContent: true
        })
        // -> A page that went away between the permission check and here leaves an empty room, which
        //    the first disconnect clears away again
        Y.applyUpdate(room.doc, buildSeed(page ?? {}), RELAYED)
      }
    } catch (err: any) {
      WIKI.logger.warn(`Failed to initialize the collaboration room ${room.id}: ${err.message}`)
    } finally {
      room.provisional = false
      this.awaitingState.delete(room.id)
    }
  },

  /** Ask the cluster for a room's current state, resolving to null if nobody answers in time. */
  peerState(roomId: string): Promise<Uint8Array | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.awaitingState.delete(roomId)
        resolve(null)
      }, PEER_STATE_TIMEOUT)
      this.awaitingState.set(roomId, (update) => {
        clearTimeout(timer)
        this.awaitingState.delete(roomId)
        resolve(update)
      })
      this.relay({ r: roomId, t: 'hello' })
    })
  },

  onMessage(room: CollabRoom, conn: WebSocket, message: Uint8Array): void {
    const budget = room.conns.get(conn)?.budget
    if (budget && !spend(budget, message.byteLength)) {
      // -> Not one of ours, so the browser comes back by itself after a while
      conn.close(1013, 'Too many messages')
      return
    }
    try {
      const decoder = decoding.createDecoder(message)
      const encoder = encoding.createEncoder()
      switch (decoding.readVarUint(decoder)) {
        case MESSAGE_SYNC: {
          if (isNoticeRoom(room.target)) {
            break
          }
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          if (room.conns.get(conn)?.readOnly) {
            // -> Asking for the document is all a reader may do; what they send of it is dropped
            if (decoding.readVarUint(decoder) === syncProtocol.messageYjsSyncStep1) {
              syncProtocol.readSyncStep1(decoder, encoder, room.doc)
            }
          } else if (carriesEdits(message) && !this.hasSpaceFor(room, message)) {
            // -> Closed rather than ignored: every later edit of theirs builds on the one left out
            conn.close(4413, 'This document is too large')
            return
          } else {
            // -> The socket is the origin, which is how the awareness bookkeeping above knows whose
            //    cursors an update carries
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn)
          }
          if (encoding.length(encoder) > 1) {
            this.send(conn, encoding.toUint8Array(encoder))
          }
          break
        }
        case MESSAGE_AWARENESS: {
          const state = room.conns.get(conn)
          // -> A guest following along shares no presence
          if (!state?.identity) {
            break
          }
          const update = decoding.readVarUint8Array(decoder)
          if (update.byteLength > MAX_AWARENESS_BYTES) {
            break
          }
          awarenessProtocol.applyAwarenessUpdate(
            room.awareness,
            stampAwareness(room.awareness, update, state.identity, state.claimed),
            conn
          )
          break
        }
      }
    } catch (err: any) {
      WIKI.logger.warn(
        `Failed to handle a collaboration message in room ${room.id}: ${err.message}`
      )
    }
  },

  /**
   * Whether a room's document may take one more message, which is counted if so.
   *
   * What it was sent adds up to more than it is, so it is measured once that passes the limit. It has
   * to come out well below, or a document kept just under its limit would be measured at every key.
   */
  hasSpaceFor(room: CollabRoom, message: Uint8Array): boolean {
    const { maxBytes } = room.target
    if (maxBytes && room.bytes + message.byteLength > maxBytes) {
      room.bytes = Y.encodeStateAsUpdate(room.doc).byteLength
      if (room.bytes + message.byteLength > maxBytes * 0.95) {
        return false
      }
    }
    room.bytes += message.byteLength
    return true
  },

  onClose(room: CollabRoom, conn: WebSocket): void {
    const state = room.conns.get(conn)
    room.conns.delete(conn)
    if (state && state.clients.size > 0) {
      // -> Announced as an awareness change, which is what takes the avatar out of the header and the
      //    cursor out of the text for everyone else, here and on every other instance
      awarenessProtocol.removeAwarenessStates(room.awareness, [...state.clients], null)
    }
    this.closeRoomIfEmpty(room)
  },

  /**
   * Drop a room nobody on this instance is in.
   *
   * Immediately, with no grace period: an editor closed without saving has always lost its unsaved
   * text, and a room outliving its last participant would quietly resurrect it on the next visit.
   * Discarding an edit is that same act and needs nothing of its own — the socket closes and the state
   * goes with it.
   *
   * Peers are not told. A room elsewhere is a replica in its own right whose participants are still
   * editing; this instance simply asks for their state again next time someone here opens the page.
   *
   * A room that stores itself is the exception to "immediately": it writes itself out first — see
   * {@link closeStoredRoom}.
   */
  closeRoomIfEmpty(room: CollabRoom): void {
    if (room.conns.size > 0 || this.rooms.get(room.id) !== room) {
      return
    }
    if (room.stored) {
      void this.closeStoredRoom(room)
      return
    }
    this.dropRoom(room)
  },

  dropRoom(room: CollabRoom): void {
    if (room.stored) {
      this.cancelPersistTimers(room.stored)
    }
    this.rooms.delete(room.id)
    room.awareness.destroy()
    room.doc.destroy()
  },

  // ----------------------------------------
  // Rooms that store themselves
  // ----------------------------------------

  /**
   * Close a room once what it holds is stored.
   *
   * It stays in the map while the last write is in flight, so that somebody opening the same thing in
   * that moment joins the room holding the latest text rather than a new one built from a database
   * that does not have it yet — and if anybody did, the room is theirs and stays.
   */
  async closeStoredRoom(room: CollabRoom): Promise<void> {
    this.cancelPersistTimers(room.stored!)
    await this.persistRoom(room, true)
    if (room.conns.size > 0 || this.rooms.get(room.id) !== room) {
      return
    }
    this.dropRoom(room)
  },

  /**
   * Arrange for a room to be written: {@link PERSIST_DELAY} after this edit, unless edits have been
   * arriving for long enough that {@link PERSIST_MAX_WAIT} comes first.
   */
  schedulePersist(room: CollabRoom): void {
    const stored = room.stored!
    stored.dirty = true
    const now = Date.now()
    stored.firstUnpersistedAt ??= now
    if (stored.persistTimer) {
      clearTimeout(stored.persistTimer)
    }
    const wait = Math.min(
      PERSIST_DELAY,
      Math.max(0, stored.firstUnpersistedAt + PERSIST_MAX_WAIT - now)
    )
    stored.persistTimer = setTimeout(() => {
      stored.persistTimer = null
      void this.persistRoom(room)
    }, wait)
  },

  /**
   * Write a room into its store — see `liveNotes.persist` and `dataRooms.persistDocument` for what
   * each does with it.
   *
   * Writes are chained, one at a time per room: two in flight would each read the stored state before
   * the other wrote it. A write with nothing to do is skipped, which is most of what a room that only
   * ever received relayed edits does — those are the instance where they were typed's to write. A data
   * room's document is the exception: whoever reads it here must not be given what was already taken
   * out of it elsewhere, so a write that is asked for stores those edits too.
   *
   * @param final The room is closing, so a revision is taken now if anything changed since the last.
   */
  persistRoom(room: CollabRoom, final = false): Promise<void> {
    const stored = room.stored
    if (!stored) {
      return Promise.resolve()
    }
    if (stored.persistTimer) {
      clearTimeout(stored.persistTimer)
      stored.persistTimer = null
    }
    stored.firstUnpersistedAt = null
    stored.writing = stored.writing.then(async () => {
      const relayed = stored.relayed && room.target.kind === 'dataRoomFile'
      if (!stored.dirty && !relayed && !stored.revisionDue) {
        return
      }
      const authors = [...stored.pendingAuthors]
      const lastAuthor = stored.lastAuthor
      stored.pendingAuthors.clear()
      stored.lastAuthor = null
      stored.dirty = false
      stored.relayed = false
      try {
        const { revisionDueAt, isFull } = await stored.persist({
          update: Y.encodeStateAsUpdate(room.doc),
          authors,
          lastAuthor,
          final
        })
        if (isFull) {
          // -> What they wrote is stored; joining again is refused until there is space (`controllers/collab.ts`)
          for (const [conn, state] of room.conns) {
            if (!state.readOnly) {
              conn.close(4414, 'This data room is full')
            }
          }
        }
        if (stored.revisionTimer) {
          clearTimeout(stored.revisionTimer)
          stored.revisionTimer = null
        }
        stored.revisionDue = revisionDueAt !== null
        if (revisionDueAt !== null && !final) {
          stored.revisionTimer = setTimeout(
            () => {
              stored.revisionTimer = null
              void this.persistRoom(room)
            },
            Math.max(0, revisionDueAt - Date.now())
          )
        }
      } catch (err: any) {
        /*
          Kept for the next write: what failed to be stored is still in the room, and so is the list
          of who typed it. Not retried on a timer of its own — the next edit schedules one, and the
          room closing makes a final attempt.
        */
        for (const author of authors) {
          stored.pendingAuthors.add(author)
        }
        // -> Unless somebody has typed since, in which case they are the last editor now
        stored.lastAuthor ??= lastAuthor
        stored.dirty = true
        WIKI.logger.warn(`Failed to store ${stored.label}: ${err.message}`)
      }
    })
    return stored.writing
  },

  cancelPersistTimers(stored: StoredRoomState): void {
    if (stored.persistTimer) {
      clearTimeout(stored.persistTimer)
      stored.persistTimer = null
    }
    if (stored.revisionTimer) {
      clearTimeout(stored.revisionTimer)
      stored.revisionTimer = null
    }
  },

  /**
   * Drop a room whose note or file is gone, WITHOUT the write closing one normally ends with -- there
   * is nothing left to write to -- and close its sockets.
   */
  dropDeletedRoom(roomId: string, reason: string): void {
    const room = this.rooms.get(roomId)
    if (!room?.stored) {
      return
    }
    const stored = room.stored
    this.cancelPersistTimers(stored)
    // -> A write still queued finds nothing to do; one already under way finds no row, and stops
    stored.dirty = false
    stored.relayed = false
    stored.revisionDue = false
    // -> Out of the map first, so the closes below do not go looking for it to close it again
    this.rooms.delete(roomId)
    for (const conn of room.conns.keys()) {
      conn.close(4404, reason)
    }
    // -> Not destroyed from under a write that is still reading it
    void stored.writing.finally(() => {
      room.awareness.destroy()
      room.doc.destroy()
    })
  },

  // ----------------------------------------
  // Live notes
  // ----------------------------------------

  /**
   * A note was deleted: close its room here and on every other instance.
   *
   * The room's sockets are closed with 4404, which the browser hands to the page as final (see
   * `connection-close` in `composables/collab.js`): the note view asks for the note again, and finds
   * it gone.
   */
  noteDeleted(noteId: string): void {
    const roomId = `${NOTE_ROOM_PREFIX}${noteId}`
    this.dropDeletedRoom(roomId, 'This note has been deleted')
    this.relay({ r: roomId, t: 'deleted' })
  },

  /**
   * A note's access changed: everybody in it who is not one of its owners is disconnected, here and on
   * every other instance, with 4409. Their rights may have gone up as well as down, and the handshake is
   * the one place rights are decided -- so they reconnect, the note view asks for the note again
   * (`pages/LiveNote.vue`), and they rejoin as whatever they now are, or are told the note is private.
   * The owners' own sessions are not touched.
   */
  noteAccessChanged(noteId: string): void {
    const roomId = `${NOTE_ROOM_PREFIX}${noteId}`
    this.disconnectNonManagers(roomId)
    this.relay({ r: roomId, t: 'access' })
  },

  disconnectNonManagers(roomId: string): void {
    const room = this.rooms.get(roomId)
    if (room?.target.kind !== 'note') {
      return
    }
    for (const [conn, state] of room.conns) {
      if (!state.manager) {
        conn.close(4409, 'Access to this note has changed')
      }
    }
  },

  // ----------------------------------------
  // Bases
  // ----------------------------------------

  /**
   * A base committed a change: to everybody with it open, here and on every other instance. Sent as it
   * is applied, or for a bulk change as the tables to reload. Never awaited, for the reason `publish`
   * says: the commit is done, and a slow relay must not hold its answer up.
   */
  baseChanged(baseId: string, change: Record<string, any>): void {
    const message = change.bulk
      ? {
          t: 'change',
          seq: change.seq,
          userId: change.userId,
          at: change.at,
          bulk: true,
          tableIds: change.tableIds ?? [],
          client: change.client
        }
      : { t: 'change', ...change }
    this.broadcastBase(baseId, message)
  },

  /** A base's settings changed — its structure lock, its page's edit lock — and every client redraws. */
  baseSettingsChanged(baseId: string, settings: Record<string, unknown>): void {
    this.broadcastBase(baseId, { t: 'settings', ...settings })
  },

  /**
   * The discussion of a record changed. Not a change to the base: it has no `seq` and is in no history.
   * Only to those who may read comments there, since the rest of the room joined on `read:pages` alone.
   */
  baseCommentsChanged(baseId: string, info: { recordId: string; count: number }): void {
    this.broadcastBase(baseId, { t: BASE_COMMENTS_NOTICE, ...info })
  },

  /** A base's page went to the recycle bin: everybody in its room is told, and let go. */
  baseDeleted(baseId: string): void {
    const roomId = `${BASE_ROOM_PREFIX}${baseId}`
    this.closeNoticeRoom(roomId, 4404, 'This base has been deleted')
    this.relay({ r: roomId, t: 'deleted' })
  },

  broadcastBase(baseId: string, message: Record<string, unknown>): void {
    const roomId = `${BASE_ROOM_PREFIX}${baseId}`
    const room = this.rooms.get(roomId)
    if (room) {
      this.sendNotice(room, message)
    }
    this.relay({ r: roomId, t: 'base', p: JSON.stringify(message) })
  },

  /** A notice to a room, held back from whoever may not know of it. */
  sendNotice(room: CollabRoom, message: Record<string, unknown>): void {
    const frame = noticeFrame(message)
    for (const [conn, state] of room.conns) {
      if (message.t !== BASE_COMMENTS_NOTICE || state.readsComments) {
        this.send(conn, frame)
      }
    }
  },

  sendToRoom(room: CollabRoom, frame: Uint8Array): void {
    for (const conn of room.conns.keys()) {
      this.send(conn, frame)
    }
  },

  closeNoticeRoom(roomId: string, code: number, reason: string): void {
    const room = this.rooms.get(roomId)
    if (!room) {
      return
    }
    this.rooms.delete(roomId)
    for (const conn of room.conns.keys()) {
      conn.close(code, reason)
    }
    room.awareness.destroy()
    room.doc.destroy()
  },

  // ----------------------------------------
  // Data rooms
  // ----------------------------------------

  /**
   * Something about a data room changed: its files, its name, its expiry. Everybody in it reads it
   * again. The notice says no more than that, so it needs no key and gives nothing away.
   */
  dataRoomChanged(dataRoomId: string): void {
    const roomId = `${DATA_ROOM_PREFIX}${dataRoomId}`
    const room = this.rooms.get(roomId)
    if (room) {
      this.sendToRoom(room, noticeFrame({ t: 'changed' }))
    }
    this.relay({ r: roomId, t: 'base', p: JSON.stringify({ t: 'changed' }) })
  },

  /** Who may enter a data room, or until when, changed: every socket is closed, to be decided again. */
  dataRoomAccessChanged(dataRoomId: string): void {
    const roomId = `${DATA_ROOM_PREFIX}${dataRoomId}`
    this.disconnectDataRoom(dataRoomId)
    this.relay({ r: roomId, t: 'access' })
  },

  /** A data room was deleted: everybody in it, and in any of its documents, is told and let go. */
  dataRoomDeleted(dataRoomId: string): void {
    this.dropDataRoom(dataRoomId)
    this.relay({ r: `${DATA_ROOM_PREFIX}${dataRoomId}`, t: 'deleted' })
  },

  /** One document of a data room was deleted. */
  dataRoomFileDeleted(fileId: string): void {
    const roomId = `${DATA_ROOM_FILE_PREFIX}${fileId}`
    this.dropDeletedRoom(roomId, 'This file has been deleted')
    this.relay({ r: roomId, t: 'deleted' })
  },

  /**
   * A document was changed by the server rather than in an editor, and is stored already. Applied to
   * the room holding it here, if there is one, and to those on the other instances either way.
   */
  dataRoomDocumentEdited(fileId: string, update: Uint8Array, relayKey: Buffer): void {
    const roomId = `${DATA_ROOM_FILE_PREFIX}${fileId}`
    const room = this.rooms.get(roomId)
    if (room) {
      // -> As if relayed, since there is nothing left to store or to pass on but by the line below
      Y.applyUpdate(room.doc, update, RELAYED)
    }
    this.relay({ r: roomId, t: 'update', p: Buffer.from(update).toString('base64') }, relayKey)
  },

  /** Store what has been typed into a document here and not written yet, so that a reader finds it. */
  async flushDataRoomFile(fileId: string): Promise<void> {
    const room = this.rooms.get(`${DATA_ROOM_FILE_PREFIX}${fileId}`)
    if (room) {
      await this.persistRoom(room)
    }
  },

  /** The same for every document of a data room that is open here. */
  async flushDataRoom(dataRoomId: string): Promise<void> {
    await Promise.all(this.roomsOfDataRoom(dataRoomId).map((room) => this.persistRoom(room)))
  },

  /** The rooms of a data room that are open here: its own, and one per open document. */
  roomsOfDataRoom(dataRoomId: string): CollabRoom[] {
    return [...this.rooms.values()].filter((room) => room.target.dataRoomId === dataRoomId)
  },

  /**
   * How many sockets are open on a data room and its documents, on this instance: a person's own, and
   * those of everybody who came in by the link they did. None for the latter where they are a member.
   */
  socketsOf(
    dataRoomId: string,
    { identity, passId }: RoomMember
  ): { person: number; pass: number } {
    const open = this.roomsOfDataRoom(dataRoomId).flatMap((room) => [...room.conns.values()])
    return {
      person: open.filter((state) => state.identity?.id === identity?.id).length,
      pass: passId ? open.filter((state) => state.passId === passId).length : 0
    }
  },

  disconnectDataRoom(dataRoomId: string): void {
    this.accessEpoch++
    for (const room of this.roomsOfDataRoom(dataRoomId)) {
      for (const conn of room.conns.keys()) {
        conn.close(4409, 'Access to this data room has changed')
      }
    }
  },

  dropDataRoom(dataRoomId: string): void {
    this.accessEpoch++
    for (const room of this.roomsOfDataRoom(dataRoomId)) {
      if (room.stored) {
        this.dropDeletedRoom(room.id, 'This data room has been deleted')
      } else {
        this.closeNoticeRoom(room.id, 4404, 'This data room has been deleted')
      }
    }
  },

  /**
   * Tell everyone editing a page that it has just been saved.
   *
   * Written into the document rather than sent as a message of its own, so that it reaches the other
   * instances the way an edit does and a client joining a moment later sees the same thing. Nothing
   * about the text changes — this only tells the other editors that what they are looking at is now
   * what is stored, and their Save button can go quiet.
   *
   * Only for a save made from the room: see `recordSave`.
   *
   * The save does not necessarily land on an instance that has the room, so an instance without one
   * passes the news along instead.
   */
  pageSaved(pageId: string, info: SaveInfo): void {
    const room = this.rooms.get(pageId)
    if (room) {
      recordSave(room, info)
    } else {
      this.relay({ r: pageId, t: 'saved', p: JSON.stringify(info) })
    }
  },

  // ----------------------------------------
  // Relay
  // ----------------------------------------

  /**
   * Publish a message to the other instances, split into chunks postgres will accept.
   *
   * @param relayKey What to encrypt the payload with, where it has to be. The room's own by default
   */
  relay(message: Omit<RelayEnvelope, 'i'>, relayKey?: Buffer): void {
    // -> Not queued for later while the connection is being replaced: an update is worthless a second
    //    after it was made, and `resyncRooms` carries over what was missed as one state per room
    if (!channel.connected) {
      return
    }
    const envelope: RelayEnvelope = { ...message, i: WIKI.INSTANCE_ID }
    if (envelope.t === 'base' && envelope.p) {
      // -> As the binary kinds are, so that a chunk is as many bytes as it is characters: JSON grows
      //    when it is quoted again in the envelope, past what postgres accepts
      envelope.p = Buffer.from(envelope.p).toString('base64')
    }
    const sealKey = relayKey ?? this.rooms.get(message.r)?.target.relayKey
    if (!sealKey && envelope.p && envelope.t !== 'base' && isDataRoomId(envelope.r)) {
      // -> Never sent in the clear, regardless of how it came to be without its key
      return
    }
    if (sealKey && envelope.p && envelope.t !== 'base') {
      envelope.p = sealBlob(
        sealKey,
        Buffer.from(envelope.p, 'base64'),
        relayContext(envelope.r)
      ).toString('base64')
    }
    const payload = envelope.p
    if (!payload || payload.length <= RELAY_CHUNK_SIZE) {
      this.publish(envelope)
      return
    }
    const count = Math.ceil(payload.length / RELAY_CHUNK_SIZE)
    const messageId = `${this.relaySeq++}`
    for (let index = 0; index < count; index++) {
      this.publish({
        ...envelope,
        p: payload.slice(index * RELAY_CHUNK_SIZE, (index + 1) * RELAY_CHUNK_SIZE),
        m: messageId,
        c: index,
        n: count
      })
    }
  },

  /**
   * Send one envelope to the other instances, behind whatever is already going out.
   *
   * Never awaited — every caller is a Yjs handler reacting to an edit or a cursor moving, and a
   * keystroke cannot wait for a round trip to postgres. `helpers/pubsub.ts` is what makes that safe on
   * a single client, which a burst of updates or one chunked message would otherwise breach.
   */
  publish(envelope: RelayEnvelope): void {
    channel.send(JSON.stringify(envelope))
  },

  /**
   * Bring every room back in step with the cluster after the relay's connection was lost and replaced.
   *
   * Whatever was typed on either side in the meantime never crossed, so each open room sends its whole
   * state, and each instance holding the same room merges it and answers with its own (`resync` in
   * {@link receiveRelay}). Merging two states of one room duplicates nothing: they share its starting
   * state, peer-handed or the deterministic seed, and what follows is operations both sides can apply
   * in any order.
   */
  resyncRooms(): void {
    for (const room of this.rooms.values()) {
      // -> A base's clients notice the gap themselves, by `seq`, and ask for what they missed. A data
      //    room's own has no document either
      if (room.provisional || isNoticeRoom(room.target)) {
        continue
      }
      this.relay({
        r: room.id,
        t: 'resync',
        p: Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64')
      })
    }
  },

  receiveRelay(envelope: RelayEnvelope): void {
    if (envelope.i === WIKI.INSTANCE_ID) {
      return
    }
    if (envelope.to && envelope.to !== WIKI.INSTANCE_ID) {
      return
    }
    if (envelope.m !== undefined && envelope.n !== undefined) {
      const assembled = this.reassemble(envelope)
      if (assembled === null) {
        return
      }
      envelope.p = assembled
    }
    /*
      What a data room relays is encrypted, and only an instance with the same room open can read it or
      has any use for it. The prefix decides rather than whether a key is there, so that a payload in
      the clear is never taken for one of a data room's.
    */
    if (isDataRoomId(envelope.r)) {
      if (envelope.p && envelope.t !== 'base') {
        const relayKey = this.rooms.get(envelope.r)?.target.relayKey
        if (!relayKey) {
          return
        }
        envelope.p = openBlob(
          relayKey,
          Buffer.from(envelope.p, 'base64'),
          relayContext(envelope.r)
        ).toString('base64')
      }
    }
    switch (envelope.t) {
      case 'hello': {
        // -> Somewhere else is opening this page and has nothing yet. Only a room that is past its own
        //    setup is worth answering with; one still filling itself would hand over an empty document.
        const room = this.rooms.get(envelope.r)
        if (!room || room.provisional) {
          return
        }
        this.relay({
          r: envelope.r,
          t: 'state',
          to: envelope.i,
          p: Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64')
        })
        break
      }
      case 'state': {
        const waiting = this.awaitingState.get(envelope.r)
        if (!waiting) {
          // -> Too late to be adopted, and merging it now is exactly the duplication this handshake
          //    exists to avoid. See the note at the top of this file.
          WIKI.logger.debug(
            `Ignoring a late collaboration state for page ${envelope.r} from instance ${envelope.i}`
          )
          return
        }
        waiting(Buffer.from(envelope.p ?? '', 'base64'))
        break
      }
      case 'resync': {
        // -> A peer is back from losing its connection. Take what it has, then hand back what it
        //    missed; a room still filling itself has nothing to give and is about to ask anyway
        const room = this.rooms.get(envelope.r)
        if (!room || room.provisional) {
          return
        }
        Y.applyUpdate(room.doc, Buffer.from(envelope.p ?? '', 'base64'), RELAYED)
        this.relay({
          r: envelope.r,
          t: 'update',
          to: envelope.i,
          p: Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64')
        })
        break
      }
      case 'update': {
        const room = this.rooms.get(envelope.r)
        if (room) {
          Y.applyUpdate(room.doc, Buffer.from(envelope.p ?? '', 'base64'), RELAYED)
        }
        break
      }
      case 'awareness': {
        const room = this.rooms.get(envelope.r)
        if (room) {
          awarenessProtocol.applyAwarenessUpdate(
            room.awareness,
            Buffer.from(envelope.p ?? '', 'base64'),
            RELAYED
          )
        }
        break
      }
      case 'deleted': {
        if (envelope.r.startsWith(BASE_ROOM_PREFIX)) {
          this.closeNoticeRoom(envelope.r, 4404, 'This base has been deleted')
        } else if (envelope.r.startsWith(DATA_ROOM_PREFIX)) {
          this.dropDataRoom(envelope.r.slice(DATA_ROOM_PREFIX.length))
        } else if (envelope.r.startsWith(DATA_ROOM_FILE_PREFIX)) {
          this.dropDeletedRoom(envelope.r, 'This file has been deleted')
        } else {
          this.dropDeletedRoom(envelope.r, 'This note has been deleted')
        }
        break
      }
      case 'base': {
        const room = this.rooms.get(envelope.r)
        if (room && envelope.p) {
          const message = Buffer.from(envelope.p, 'base64').toString()
          this.sendNotice(room, JSON.parse(message))
        }
        break
      }
      case 'access': {
        if (envelope.r.startsWith(DATA_ROOM_PREFIX)) {
          this.disconnectDataRoom(envelope.r.slice(DATA_ROOM_PREFIX.length))
        } else {
          this.disconnectNonManagers(envelope.r)
        }
        break
      }
      case 'saved': {
        const room = this.rooms.get(envelope.r)
        if (room && envelope.p) {
          recordSave(room, JSON.parse(envelope.p) as SaveInfo)
        }
        break
      }
    }
  },

  /** Collect a chunked message, returning the whole payload once the last chunk lands. */
  reassemble(envelope: RelayEnvelope): string | null {
    const key = `${envelope.i}:${envelope.m}`
    let partial = this.partials.get(key)
    if (!partial) {
      partial = {
        parts: Array.from({ length: envelope.n! }),
        remaining: envelope.n!,
        timer: setTimeout(() => {
          // -> An instance that died mid-message would otherwise leave its chunks here for good
          this.partials.delete(key)
        }, RELAY_REASSEMBLY_TIMEOUT)
      }
      this.partials.set(key, partial)
    }
    if (partial.parts[envelope.c!] !== undefined) {
      return null
    }
    partial.parts[envelope.c!] = envelope.p ?? ''
    partial.remaining--
    if (partial.remaining > 0) {
      return null
    }
    clearTimeout(partial.timer)
    this.partials.delete(key)
    return partial.parts.join('')
  },

  send(conn: WebSocket, message: Uint8Array): void {
    if (conn.readyState !== conn.OPEN) {
      return
    }
    try {
      conn.send(message)
    } catch {
      conn.close()
    }
  }
}
