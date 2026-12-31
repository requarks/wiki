import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt,
  timingSafeEqual
} from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'

import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql
} from 'drizzle-orm'
import mime from 'mime'
import * as Y from 'yjs'

import {
  dataRoomActivity as activityTable,
  dataRoomFileChunks as chunksTable,
  dataRoomFiles as filesTable,
  dataRoomGuests as guestsTable,
  dataRoomMembers as membersTable,
  dataRoomPasses as passesTable,
  dataRoomSnapshots as snapshotsTable,
  dataRoomUploadTokens as uploadTokensTable,
  dataRooms as roomsTable,
  groups as groupsTable,
  settings as settingsTable,
  users as usersTable
} from '../db/schema.ts'
import { PERSIST_MAX_WAIT } from '../core/collab.ts'
import { MissingInstanceKeyError, instanceKey, preferredKeyId } from '../core/dataRoomKeys.ts'
import { CustomError, MAX_PATH_SEGMENT_BYTES } from '../helpers/common.ts'
import { SEALED_KEY_LENGTH, openBlob, sealBlob } from '../helpers/sealedBlob.ts'

import type { RoomStore } from '../core/collab.ts'
import type { DataRoomKeySettings } from '../core/dataRoomKeys.ts'
import type { ContentRange, ContentRangeSelection } from './assets.ts'
import type { AccessActor } from './groups.ts'
import type { Via } from '../helpers/via.ts'

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: string,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number }
) => Promise<Buffer>

/**
 * What a room's URL is made of: `/p/<key>`, exactly this many letters and digits (190 bits). The
 * length is part of the format: anything else under `/p/` is a page path. Mirrored by `isDataRoomUrl`
 * in `helpers/common.ts` and `isDataRoomPath` in the frontend's `helpers/pagePaths.js`.
 */
const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
export const DATA_ROOM_KEY_LENGTH = 32
export const DATA_ROOM_KEY_PATTERN = /^[A-Za-z0-9]{32}$/

/** An upload is stored in pieces of this many bytes, each encrypted by itself. */
const CHUNK_SIZE = 1024 * 1024

/** The largest markdown file taken as a document edited live. A longer one is kept as an upload. */
const MAX_DOCUMENT_BYTES = 1024 * 1024

/**
 * The largest uploaded text {@link DataRooms.editFile} changes, where the wiki accepts larger files: it
 * is whole in memory while it is, several times over.
 */
const MAX_EDITED_BYTES = 25 * 1024 * 1024

/** The largest text file of a room that is changed, or read as text, without a person: what may be uploaded. */
export function maxTextBytes(): number {
  return Math.min(MAX_EDITED_BYTES, WIKI.config.security?.uploadMaxFileSize ?? 10485760)
}

/**
 * How large a document may grow while it is edited, with what Yjs keeps about every edit. The largest
 * message a socket takes (`maxPayload` in `index.ts`): one past it could never be sent back by a
 * browser that was away.
 */
export const MAX_DOCUMENT_STATE_BYTES = 5 * 1024 * 1024

export const MAX_FILES = 1000
const MAX_MEMBERS = 200
const MAX_PASSES = 100

/** How many upload tokens of a room may stand at a time, commands and requests for files together. */
const MAX_UPLOAD_TOKENS = 100

/** The longest a command works for, and a request, which waits on somebody else. */
export const MAX_UPLOAD_TOKEN_MINUTES = 24 * 60
export const MAX_FILE_REQUEST_MINUTES = 30 * 24 * 60

/**
 * How many people may be in a room by one link at a time. Whoever holds a link comes in as somebody new
 * from every browser they open it in, and everything counted per person would otherwise be theirs as
 * many times over as they cared to. Past it, the entry that has gone unused longest makes room, once it
 * has for {@link GUEST_IDLE_MS}; with none that old, nobody else comes in by that link.
 */
const MAX_GUESTS_PER_PASS = 100
const GUEST_IDLE_MS = 24 * 60 * 60 * 1000

/** The shortest gap between two snapshots of a document, and how long one is kept. */
const SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000
export const SNAPSHOT_TTL_HOURS = 24

/**
 * The most snapshots kept of one document. Past either, no more are taken until older ones go: what a
 * document said before somebody ruined it is worth more than what it said since. A restore may go to
 * twice as many, since it would otherwise replace a text that is kept nowhere.
 */
const MAX_SNAPSHOTS = 200
const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024

/**
 * How many characters finding the passages of one change may go through, a text being gone through once
 * for each: about a second. Fifty passages of a text of 5 MB.
 */
const MAX_SEARCHED_CHARS = 256 * 1024 * 1024

/** How many entries of its log a room answers with, the newest first. */
const MAX_LISTED_ACTIVITY = 500

/** How often the same person opening a room, or editing a document, is worth an entry in its log. */
const OPEN_LOG_INTERVAL_MS = 60 * 60 * 1000
const EDIT_LOG_INTERVAL_MS = 10 * 60 * 1000

/**
 * The blocks a document in a data room cannot use, regardless of what the site has switched on.
 *
 * The first five load from somewhere else as they are drawn, and most of them send what they draw
 * there. The last two show content of the wiki, which a room has no part in and whose readers may not
 * all be allowed to see. A block that somebody imported is not listed, and does not have to be: the
 * room's own policy (`security.dataRoomPolicy`) keeps it from loading anything from outside.
 */
const EXCLUDED_BLOCKS = new Set([
  'drawio',
  'kroki',
  'map',
  'plantuml',
  'youtube',
  'include',
  'index'
])

/** The shortest password somebody may choose for a pass. A generated one is longer. */
export const MIN_PASS_PASSWORD_LENGTH = 12

const DAY_MS = 24 * 60 * 60 * 1000

/** How many days before a room expires its managers are told, the first notice first. */
const EXPIRY_NOTICE_DAYS = [7, 1] as const

export const DATA_ROOM_ROLES = ['viewer', 'editor', 'manager'] as const
export type DataRoomRole = (typeof DATA_ROOM_ROLES)[number]

export type DataRoomRow = typeof roomsTable.$inferSelect
type DataRoomFileRow = typeof filesTable.$inferSelect
/** An upload's row, as what stores its bytes needs it. */
type StoredUpload = Pick<DataRoomFileRow, 'id' | 'size' | 'digest' | 'contentId' | 'updatedAt'>

/** A site's `config.dataRooms`. */
export interface DataRoomSiteSettings {
  defaultLifetimeDays: number
  maxLifetimeDays: number
  allowNeverExpire: boolean
  /** In bytes. */
  maxRoomSize: number
}

/** Who is asking. Built from a request by `requesterOf` in `api/dataRooms.ts`. */
export interface DataRoomRequester {
  userId: string | null
  actor: AccessActor
  /** The rooms' guest entries this session came in with. */
  guestIds: string[]
  /**
   * What it came with. A `session` is a person in a browser. An `assistant` is a tool of the MCP server
   * acting for its token's owner, which only a room that allows it lets in. A `key` is an API key or a
   * personal access token on the API, which no room does.
   */
  kind: 'session' | 'assistant' | 'key'
}

export interface DataRoomRights {
  role: DataRoomRole
  write: boolean
  manage: boolean
  /** When these rights run out by themselves: the room's expiry, or the pass's if it is sooner. */
  validUntil: Date | null
  /** The entry of the pass they rest on; null for a member. */
  guestId: string | null
  /** That pass, which everybody who came in by the same link shares; null for a member. */
  passId: string | null
  /**
   * When that pass was made, for somebody here by one: what a document said before then was never
   * shared with them ({@link DataRooms.listSnapshots}). Null for a member.
   */
  since: Date | null
}

/**
 * Somebody in a room, as everybody else in it sees them. `label` is the pass an external person came
 * in with: their name is whatever they typed, and the label is what a manager vouched for.
 */
export interface DataRoomPerson {
  kind: 'user' | 'guest'
  id: string
  name: string
  label: string | null
  /**
   * There when an AI assistant acted for them. Part of who did something rather than read off
   * `currentVia()`: a tool that asks for a document to be stored first stores what people typed in it.
   */
  via?: Via
}

/**
 * A change to a file's text: replacements, each of a passage that is there exactly once, or a whole
 * new text for the one that was there at `expectedUpdatedAt`.
 */
export type DataRoomTextChange =
  | { edits: { oldText: string; newText: string }[] }
  | { content: string; expectedUpdatedAt: string }

export interface DataRoomFile {
  id: string
  kind: 'document' | 'upload'
  name: string
  mimeType: string
  size: number
  sha256: string | null
  /** Which of the stored chunks are its bytes, for an upload. */
  contentId: string | null
  addedBy: DataRoomPerson
  changedBy: DataRoomPerson
  createdAt: string
  updatedAt: string
}

export interface DataRoomMember {
  kind: 'user' | 'group'
  id: string
  role: DataRoomRole
}

/** An upload token that still works, as `dataRooms.findUploadToken` reads it. */
export interface DataRoomUploadToken {
  id: string
  /** How many more files it adds, or null for any number. */
  uploadsLeft: number | null
  /** Whether a file replaces the one that has its name. */
  overwrite: boolean
  expiresAt: Date
  /** Whoever made it, as `dataRooms.rightsFor` asks about them. */
  maker: DataRoomRequester
  /** Who a request for files was made to, or null for a command, which adds files as its maker. */
  recipient: DataRoomPerson | null
}

export const DATA_ROOM_ACTIVITY = [
  'create',
  'open',
  'enter',
  'addFile',
  'editFile',
  'replaceFile',
  'renameFile',
  'deleteFile',
  'restoreFile',
  'setStartPage',
  'clearStartPage',
  'clearHistory',
  'share',
  'addPass',
  'revokePass',
  'addUploadToken',
  'addReplaceToken',
  'addFileRequest',
  'revokeFileRequest',
  'renameRoom',
  'changeExpiry',
  'allowAssistants',
  'blockAssistants'
] as const
type ActivityAction = (typeof DATA_ROOM_ACTIVITY)[number]

/** The one answer for a key that names nothing, a room that is gone, and one the asker is not in. */
export function dataRoomNotFound(): CustomError {
  return new CustomError(
    'dataRoomNotFound',
    'This data room does not exist, or you do not have access.',
    404
  )
}

/**
 * The one answer for an upload token that cannot be used, regardless of the reason: never made, used up,
 * expired, the room gone, or its maker out of it.
 */
export function uploadTokenInvalid(): CustomError {
  return new CustomError(
    'dataRoomUploadTokenInvalid',
    'This upload link or command does not work, or no longer does. A new one has to be made in the data room.',
    404
  )
}

function fileNotFound(): CustomError {
  return new CustomError('dataRoomFileNotFound', 'This file does not exist.', 404)
}

function roomFull(): CustomError {
  return new CustomError('dataRoomFull', 'There is not enough space left in this room.', 413)
}

/** Refuse to make a file larger than one may be. One that already is may still get smaller. */
function assertEditedSize(before: number, after: number, limit: number): void {
  if (after > limit && after > before) {
    throw new CustomError(
      'dataRoomEditTooLarge',
      `The file would be larger than ${sizeLabel(limit)}, which is as large as one may become this way.`,
      413
    )
  }
}

/** A document's text in bytes once replacements are made in it, without making them. */
function editedSize(text: string, edits: TextEdit[]): number {
  return edits.reduce(
    (size, { index, length, insert }) =>
      size + Buffer.byteLength(insert) - Buffer.byteLength(text.slice(index, index + length)),
    Buffer.byteLength(text)
  )
}

function sizeLabel(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.floor(bytes / 1024)} KB`
    : `${Math.floor(bytes / 1024 / 1024)} MB`
}

function digestOf(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

/** One line of text somebody typed, made safe to store and show; empty when nothing is left of it. */
function cleanText(value: string, maxLength: number): string {
  return (
    value
      .normalize('NFC')
      // -> Control characters, and the ones that reorder or hide the text around them
      .replaceAll(/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength)
      .trim()
  )
}

/**
 * A file's name in a room: the name it came with, less any directory and what a file system refuses.
 * Nothing like the names `assets.sanitizeFileName` makes, since nothing here becomes a path — a file
 * downloaded from a room is called what it was called when it went in.
 */
export function cleanFileName(value: string): string {
  const base = path.posix.basename(value.replaceAll('\\', '/'))
  const name = cleanText(base.replaceAll(/[/:*?"<>|]/g, '-'), 1000).replace(/^\.+/, '')
  if (Buffer.byteLength(name, 'utf8') <= MAX_PATH_SEGMENT_BYTES) {
    return name
  }
  const ext = path.posix.extname(name).slice(0, 20)
  let stem = name.slice(0, name.length - path.posix.extname(name).length)
  while (Buffer.byteLength(stem + ext, 'utf8') > MAX_PATH_SEGMENT_BYTES) {
    stem = [...stem].slice(0, -1).join('')
  }
  return stem.trimEnd() + ext
}

/** `name`, or the first `name-1.ext` that no file in the room has, regardless of case. */
function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((entry) => entry.toLowerCase()))
  if (!used.has(name.toLowerCase())) {
    return name
  }
  const ext = path.posix.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let index = 1; ; index++) {
    const candidate = `${stem}-${index}${ext}`
    if (!used.has(candidate.toLowerCase())) {
      return candidate
    }
  }
}

export function isMarkdownName(name: string): boolean {
  return /\.(md|markdown)$/i.test(name)
}

/** What bytes say as UTF-8, to the letter, or null for bytes that are not text. */
export function plainTextOf(data: Buffer): string | null {
  if (data.includes(0)) {
    return null
  }
  try {
    // -> A byte order mark is kept, so that text that is changed and written back still has it
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    return null
  }
}

/** The text of a markdown file, or null for bytes that are not text or are too many of them. */
function markdownOf(name: string, data: Buffer): string | null {
  if (!isMarkdownName(name) || data.length > MAX_DOCUMENT_BYTES) {
    return null
  }
  return (
    plainTextOf(data)
      ?.replace(/^\ufeff/, '')
      .replaceAll(/\r\n?/g, '\n') ?? null
  )
}

/** One replacement in a document's text. */
interface TextEdit {
  index: number
  length: number
  insert: string
}

/**
 * Where a document's text points at the file called `from`, rewritten to point at `to`. Only a link's
 * or an image's own destination, `](name)` or `](<name>)`, percent-encoded or not.
 *
 * The pattern has to stay linear in the length of the text, which is whatever somebody in a room
 * wrote: without `<` left out of the second class, `](<` over and over takes a minute per megabyte.
 */
export function referenceEdits(text: string, from: string, to: string): TextEdit[] {
  const edits: TextEdit[] = []
  const insert = encodeURIComponent(to).replaceAll(/[()]/g, (char) =>
    char === '(' ? '%28' : '%29'
  )
  for (const match of text.matchAll(/\]\((<[^<>\n]*>|[^)\s]+)/g)) {
    const raw = match[1]!
    const bare = raw.startsWith('<') ? raw.slice(1, -1) : raw
    let decoded = bare
    try {
      decoded = decodeURIComponent(bare)
    } catch {
      // -> A stray `%`, so the name is what is written
    }
    if (decoded.replace(/^\.\//, '').toLowerCase() === from.toLowerCase()) {
      edits.push({ index: match.index + 2, length: raw.length, insert })
    }
  }
  return edits
}

/**
 * As many replacements as a shared document takes in a moment, each being an edit of its own in it: a
 * hundred thousand of them take half a minute. More become one, from the first to the last, which costs
 * whoever has the document open their place in it.
 */
const MAX_EDITS = 500

function boundedEdits(text: string, edits: TextEdit[]): TextEdit[] {
  if (edits.length <= MAX_EDITS) {
    return edits
  }
  return replacementEdit(text, applyTextEdits(text, edits))
}

/** A text with replacements made in it. They must not overlap. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const parts: string[] = []
  let position = 0
  for (const edit of edits.toSorted((a, b) => a.index - b.index)) {
    parts.push(text.slice(position, edit.index), edit.insert)
    position = edit.index + edit.length
  }
  parts.push(text.slice(position))
  return parts.join('')
}

function isHighSurrogate(text: string, index: number): boolean {
  const code = text.charCodeAt(index)
  return code >= 0xd800 && code <= 0xdbff
}

/**
 * The one replacement that turns a text into another, leaving what they share at either end alone.
 *
 * Never from or to the middle of a surrogate pair: Yjs puts a replacement character in place of either
 * half, so changing one emoji for another that starts the same would lose both.
 */
export function replacementEdit(from: string, to: string): TextEdit[] {
  if (from === to) {
    return []
  }
  let start = 0
  while (start < from.length && start < to.length && from[start] === to[start]) {
    start++
  }
  if (start > 0 && isHighSurrogate(from, start - 1)) {
    start--
  }
  let end = 0
  while (
    end < from.length - start &&
    end < to.length - start &&
    from[from.length - 1 - end] === to[to.length - 1 - end]
  ) {
    end++
  }
  // -> What they share starts with the second half of a pair whose first half they do not
  if (end > 0 && end < from.length && isHighSurrogate(from, from.length - end - 1)) {
    end--
  } else if (end > 0 && end < to.length && isHighSurrogate(to, to.length - end - 1)) {
    end--
  }
  return [
    { index: start, length: from.length - start - end, insert: to.slice(start, to.length - end) }
  ]
}

/**
 * The first two places a passage is at in a text, which may overlap.
 *
 * Not `indexOf`, which takes a minute and a half to look for some passages in 10 MB: how long that takes
 * is up to whoever wrote the two. This goes through the text once, regardless of what they say
 * (Knuth, Morris and Pratt).
 */
export function placesOf(text: string, passage: string): number[] {
  const { length } = passage
  const codes = new Uint16Array(length)
  for (let index = 0; index < length; index++) {
    codes[index] = passage.charCodeAt(index)
  }
  // -> How much of the passage's start each part of it ends in: where to go on from when the next differs
  const fallback = new Uint32Array(length)
  for (let index = 1, matched = 0; index < length; index++) {
    while (matched > 0 && codes[index] !== codes[matched]) {
      matched = fallback[matched - 1]!
    }
    if (codes[index] === codes[matched]) {
      matched++
    }
    fallback[index] = matched
  }
  const places: number[] = []
  for (let index = 0, matched = 0; index < text.length && places.length < 2; index++) {
    const code = text.charCodeAt(index)
    while (matched > 0 && code !== codes[matched]) {
      matched = fallback[matched - 1]!
    }
    if (code === codes[matched]) {
      matched++
    }
    if (matched === length) {
      places.push(index - length + 1)
      matched = fallback[matched - 1]!
    }
  }
  return places
}

/**
 * What a change does to a text, as replacements in the text as it is.
 *
 * @param updatedAt When the text was last changed, which a whole new one is checked against
 * @throws CustomError for a passage that is not there or not only once, and for a text that has
 *   changed since: the message is for whoever sent the change to act on
 */
export function textChangeEdits(
  text: string,
  updatedAt: Date,
  change: DataRoomTextChange
): TextEdit[] {
  if ('content' in change) {
    if (updatedAt.getTime() !== Date.parse(change.expectedUpdatedAt)) {
      throw new CustomError(
        'dataRoomFileChanged',
        `The file has changed since ${change.expectedUpdatedAt}. It was last changed at ${updatedAt.toISOString()}: read it again.`,
        409
      )
    }
    return replacementEdit(text, change.content)
  }
  if (change.edits.length * text.length > MAX_SEARCHED_CHARS) {
    throw new CustomError(
      'dataRoomTooManyEdits',
      `This file is too long for that many edits at once. Make at most ${Math.floor(MAX_SEARCHED_CHARS / text.length)} at a time.`
    )
  }
  const found = change.edits
    .map(({ oldText, newText }, position) => {
      const [index, another] = placesOf(text, oldText)
      if (index === undefined) {
        throw new CustomError(
          'dataRoomEditNotFound',
          `Edit ${position + 1}: the text to replace is not in the file. Read it again and copy the passage exactly.`
        )
      }
      if (another !== undefined) {
        throw new CustomError(
          'dataRoomEditAmbiguous',
          `Edit ${position + 1}: the text to replace is in the file more than once. Include more of the text around it.`
        )
      }
      return { index, oldText, newText, position }
    })
    .toSorted((a, b) => a.index - b.index)
  for (const [position, edit] of found.entries()) {
    const next = found[position + 1]
    if (next && edit.index + edit.oldText.length > next.index) {
      throw new CustomError(
        'dataRoomEditsOverlap',
        `Edits ${edit.position + 1} and ${next.position + 1} change the same passage. Make them one edit.`
      )
    }
  }
  // -> Only what differs, so that a colleague typing in the same passage keeps their place
  return found.flatMap(({ index, oldText, newText }) =>
    replacementEdit(oldText, newText).map((edit) => ({ ...edit, index: index + edit.index }))
  )
}

/** What a sealed column is bound to. Changing one makes every value already stored unreadable. */
const contextOf = {
  roomKey: (id: string) => `dataRooms|${id}|wrappedKey`,
  roomName: (id: string) => `dataRooms|${id}|name`,
  passLabel: (id: string) => `dataRoomPasses|${id}|label`,
  guestName: (id: string) => `dataRoomGuests|${id}|name`,
  uploadTokenName: (id: string) => `dataRoomUploadTokens|${id}|name`,
  file: (id: string, column: 'name' | 'state' | 'digest' | 'addedBy' | 'changedBy') =>
    `dataRoomFiles|${id}|${column}`,
  chunk: (contentId: string, index: number) => `dataRoomFileChunks|${contentId}|${index}|data`,
  snapshot: (id: string) => `dataRoomSnapshots|${id}|content`,
  activity: (id: string) => `dataRoomActivity|${id}|entry`
}

function rank(role: DataRoomRole): number {
  return DATA_ROOM_ROLES.indexOf(role)
}

function linkSecretHash(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/** A pass's password, hashed. The salt is the pass's own id. */
async function passwordHash(passId: string, password: string): Promise<string> {
  const hash = await scryptAsync(password.normalize('NFC'), `dataRoomPass|${passId}`, 32, {
    N: 2 ** 15,
    r: 8,
    p: 3,
    maxmem: 128 * 1024 * 1024
  })
  return hash.toString('hex')
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Whoever last opened a room or edited a file, and when that was logged. Per instance. */
const recentlyLogged = new Map<string, number>()

/** Whether something that happens all the time is due another entry in a room's log. */
function isLogDue(key: string, intervalMs: number): boolean {
  const now = Date.now()
  if (now - (recentlyLogged.get(key) ?? 0) < intervalMs) {
    return false
  }
  if (recentlyLogged.size > 10_000) {
    recentlyLogged.clear()
  }
  recentlyLogged.set(key, now)
  return true
}

/**
 * Data rooms model
 *
 * A data room is a temporary, private space where a few people, inside and outside the organisation,
 * work on sensitive files together: markdown documents edited live, and uploads. It is not part of the
 * wiki. It has no page, no path a page rule could match, no search entry and no copy in a storage
 * target, and **this file is the only thing that reads or writes its tables**, which is what keeps it so.
 *
 * **Being in the room is the only way in.** {@link DataRooms.rightsFor} is the one place that is
 * decided, and every route and both sockets ask it. No page rule and no global permission opens a room,
 * `manage:system` included: an administrator lists rooms and deletes them ({@link DataRooms.listAll}),
 * and that is all. The key in the URL is an address, not a credential. A room that does not exist, one
 * that is gone and one the asker is not in are the same answer, {@link dataRoomNotFound}.
 *
 * **Everything written down is encrypted**, under a key of the room's own that is itself encrypted
 * under the installation's (`core/dataRoomKeys.ts`). An instance that lacks the right instance key
 * answers 503 for that room and never makes up for it; expiry and deletion need no key.
 *
 * **Nothing is kept longer than the room.** Deleting a file deletes it; the snapshots of one that changed last a
 * day; and a document is stored re-encoded, so that text deleted from it is not still there in its
 * stored state ({@link DataRooms.persistDocument}). Everything cascades from the `dataRooms` row, so
 * deleting a room is one statement. What outlives it is the audit log, which has the room's id and
 * never its name or what was in it.
 */
class DataRooms {
  // ----------------------------------------
  // The site
  // ----------------------------------------

  /** Whether a site has data rooms: `features.dataRooms`, which needs `collaborativeEditing` too. */
  isEnabled(siteId: string): boolean {
    const site = WIKI.sites[siteId]
    const features = site?.config?.features
    return Boolean(site?.isEnabled && features?.dataRooms && features?.collaborativeEditing)
  }

  /**
   * The site has no data rooms any more: whoever is in one is let go, on every instance, and is refused
   * as they come back. Nothing is deleted.
   */
  async disconnectSite(siteId: string): Promise<void> {
    const rooms = await WIKI.db
      .select({ id: roomsTable.id })
      .from(roomsTable)
      .where(eq(roomsTable.siteId, siteId))
    for (const room of rooms) {
      WIKI.collab.dataRoomAccessChanged(room.id)
    }
  }

  settingsFor(siteId: string): DataRoomSiteSettings {
    return WIKI.sites[siteId]!.config.dataRooms
  }

  /** Whether somebody may create a room: signed in, with `write:datarooms` in the primary locale. */
  mayCreate(requester: DataRoomRequester, siteId: string): boolean {
    return (
      requester.kind === 'session' &&
      requester.userId !== null &&
      WIKI.models.groups.checkLocaleAccess(
        requester.actor,
        'write:datarooms',
        siteId,
        WIKI.sites[siteId]?.config?.locales?.primary
      )
    )
  }

  /**
   * An expiry as it is stored, from what was asked for: null for never, where the site allows it, and
   * otherwise a moment to come, no further than the site's maximum. One up to a day past it is taken as
   * the maximum, since a date picked in a browser means the end of that day.
   */
  private checkExpiry(siteId: string, value: string | null): Date | null {
    const settings = this.settingsFor(siteId)
    if (value === null) {
      if (!settings.allowNeverExpire) {
        throw new CustomError(
          'dataRoomExpiryRequired',
          'Data rooms on this site must have an expiry date.'
        )
      }
      return null
    }
    const at = Temporal.Instant.from(value).epochMilliseconds
    const now = Date.now()
    const latest = now + settings.maxLifetimeDays * DAY_MS
    if (at <= now || at > latest + DAY_MS) {
      throw new CustomError(
        'dataRoomExpiryInvalid',
        `The expiry date must be in the next ${settings.maxLifetimeDays} days.`
      )
    }
    return new Date(Math.min(at, latest))
  }

  private checkName(value: string): string {
    const name = cleanText(value, 120)
    if (!name) {
      throw new CustomError('dataRoomNameInvalid', 'A data room needs a name.')
    }
    return name
  }

  // ----------------------------------------
  // Keys
  // ----------------------------------------

  isValidKey(key: string): boolean {
    return DATA_ROOM_KEY_PATTERN.test(key)
  }

  private generateKey(): string {
    let key = ''
    for (let index = 0; index < DATA_ROOM_KEY_LENGTH; index++) {
      key += KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]
    }
    return key
  }

  /** A room's own key. Refused with 503 when this instance does not hold the one it is wrapped under. */
  roomKey(room: Pick<DataRoomRow, 'id' | 'wrappedKey' | 'instanceKeyId'>): Buffer {
    try {
      return openBlob(instanceKey(room.instanceKeyId), room.wrappedKey, contextOf.roomKey(room.id))
    } catch (err: any) {
      if (err instanceof MissingInstanceKeyError) {
        WIKI.logger.error(
          `Cannot open data room ${room.id}: ${err.message} Restart it with the key file the other instances use.`
        )
        throw new CustomError(
          'dataRoomKeyMissing',
          'This data room cannot be opened right now. Contact an administrator.',
          503
        )
      }
      throw err
    }
  }

  private roomName(room: DataRoomRow, key: Buffer): string {
    return openBlob(key, room.name, contextOf.roomName(room.id)).toString('utf8')
  }

  // ----------------------------------------
  // Rooms
  // ----------------------------------------

  /** Create a room. Its creator is its first manager. */
  async create({
    siteId,
    creator,
    name,
    expiresAt
  }: {
    siteId: string
    creator: DataRoomPerson
    name: string
    /** Null for never; absent for the site's default. */
    expiresAt?: string | null
  }): Promise<DataRoomRow> {
    const id = randomUUID()
    const cleanName = this.checkName(name)
    const expiry =
      expiresAt === undefined
        ? new Date(Date.now() + this.settingsFor(siteId).defaultLifetimeDays * DAY_MS)
        : this.checkExpiry(siteId, expiresAt)
    const key = randomBytes(SEALED_KEY_LENGTH)
    return WIKI.db.transaction(async (trx) => {
      /*
        The active instance key is read here, under a share lock held to the end, rather than off the
        loaded configuration: `rotateInstanceKey` updates this row first and then moves the rooms along,
        so a room is either created before that update and moved, or after it and under the new key.
      */
      const [row] = await trx
        .select({ value: settingsTable.value })
        .from(settingsTable)
        .where(eq(settingsTable.key, 'dataRooms'))
        .for('share')
      const settings = (row?.value ?? {}) as DataRoomKeySettings
      const activeKeyId = settings.activeKeyId ?? ''
      let wrappedKey: Buffer
      try {
        wrappedKey = sealBlob(instanceKey(activeKeyId, settings), key, contextOf.roomKey(id))
      } catch (err: any) {
        if (err instanceof MissingInstanceKeyError) {
          WIKI.logger.error(`Cannot create a data room: ${err.message}`)
          throw new CustomError(
            'dataRoomKeyMissing',
            'Data rooms cannot be created right now. Contact an administrator.',
            503
          )
        }
        throw err
      }
      const [room] = await trx
        .insert(roomsTable)
        .values({
          id,
          siteId,
          key: this.generateKey(),
          name: sealBlob(key, cleanName, contextOf.roomName(id)),
          wrappedKey,
          instanceKeyId: activeKeyId,
          creatorId: creator.id,
          expiresAt: expiry
        })
        .returning()
      await trx
        .insert(membersTable)
        .values({ roomId: id, userId: creator.id, role: 'manager' satisfies DataRoomRole })
      await this.log(room!, key, creator, 'create', {}, trx)
      return room!
    })
  }

  /** A room by its URL, or null — for a key that has the wrong shape as much as an unknown one. */
  async getByKey(siteId: string, key: string): Promise<DataRoomRow | null> {
    if (!this.isValidKey(key)) {
      return null
    }
    const [room] = await WIKI.db
      .select()
      .from(roomsTable)
      .where(and(eq(roomsTable.siteId, siteId), eq(roomsTable.key, key)))
      .limit(1)
    return room ?? null
  }

  /** Whether the wiki has an AI assistant work in any room at all: Admin → MCP. */
  private assistantsAvailable(): boolean {
    return WIKI.models.mcp.isEnabled() && WIKI.models.mcp.isGroupEnabled('dataRooms')
  }

  /**
   * What somebody may do in a room, or null when they may not enter it. The one place that is decided.
   *
   * A member by name, through a group, or by a pass, whichever gives the higher role. Read every time
   * rather than remembered, so that taking access away takes effect on the next request. An expired
   * room or pass lets nobody in from that exact moment, although the row is deleted within the hour.
   */
  async rightsFor(room: DataRoomRow, requester: DataRoomRequester): Promise<DataRoomRights | null> {
    const now = new Date()
    if (
      requester.kind === 'key' ||
      (requester.kind === 'assistant' && !(room.allowAssistants && this.assistantsAvailable())) ||
      !this.isEnabled(room.siteId) ||
      (room.expiresAt && room.expiresAt <= now)
    ) {
      return null
    }

    interface Ground {
      role: DataRoomRole
      until: Date | null
      guest: { id: string; passId: string; since: Date } | null
    }
    let best: Ground | null = null
    const consider = (ground: Ground) => {
      if (!best || rank(ground.role) > rank(best.role)) {
        best = ground
      }
    }

    if (requester.userId) {
      // -> The guests group is what an anonymous request acts for, and can never be a member
      const groupIds = requester.actor.groupIds.filter(
        (id) => id !== WIKI.data.systemIds.guestsGroupId
      )
      const memberships = await WIKI.db
        .select({ role: membersTable.role })
        .from(membersTable)
        .where(
          and(
            eq(membersTable.roomId, room.id),
            or(
              eq(membersTable.userId, requester.userId),
              groupIds.length > 0 ? inArray(membersTable.groupId, groupIds) : undefined
            )
          )
        )
      for (const membership of memberships) {
        consider({ role: membership.role as DataRoomRole, until: null, guest: null })
      }
    }

    if (requester.userId || requester.guestIds.length > 0) {
      const entries = await WIKI.db
        .select({
          id: guestsTable.id,
          passId: passesTable.id,
          role: passesTable.role,
          expiresAt: passesTable.expiresAt,
          createdAt: passesTable.createdAt
        })
        .from(guestsTable)
        .innerJoin(passesTable, eq(passesTable.id, guestsTable.passId))
        .where(
          and(
            eq(guestsTable.roomId, room.id),
            or(isNull(passesTable.expiresAt), gt(passesTable.expiresAt, now)),
            or(
              requester.userId ? eq(guestsTable.userId, requester.userId) : undefined,
              requester.guestIds.length > 0
                ? inArray(guestsTable.id, requester.guestIds)
                : undefined
            )
          )
        )
      for (const entry of entries) {
        consider({
          role: entry.role as DataRoomRole,
          until: entry.expiresAt,
          guest: { id: entry.id, passId: entry.passId, since: entry.createdAt }
        })
      }
    }

    // -> Read back through a cast: TypeScript does not see the assignment inside the closure
    const found = best as Ground | null
    if (!found) {
      return null
    }
    const limits = [room.expiresAt, found.until].filter((at) => at !== null)
    return {
      role: found.role,
      write: found.role !== 'viewer',
      manage: found.role === 'manager',
      validUntil:
        limits.length > 0 ? new Date(Math.min(...limits.map((at) => at.getTime()))) : null,
      guestId: found.guest?.id ?? null,
      passId: found.guest?.passId ?? null,
      since: found.guest?.since ?? null
    }
  }

  /** Who a requester is to the others in the room: their account, or the name they came in with. */
  async personFor(
    room: DataRoomRow,
    requester: DataRoomRequester,
    rights: DataRoomRights
  ): Promise<DataRoomPerson> {
    if (requester.userId) {
      const [user] = await WIKI.db
        .select({ name: usersTable.name })
        .from(usersTable)
        .where(eq(usersTable.id, requester.userId))
      return {
        kind: 'user',
        id: requester.userId,
        name: user?.name ?? '',
        label: null,
        ...(requester.kind === 'assistant' ? { via: 'mcp' as const } : {})
      }
    }
    const [guest] = await WIKI.db
      .select({
        id: guestsTable.id,
        name: guestsTable.name,
        passId: passesTable.id,
        label: passesTable.label
      })
      .from(guestsTable)
      .innerJoin(passesTable, eq(passesTable.id, guestsTable.passId))
      .where(eq(guestsTable.id, rights.guestId!))
    if (!guest) {
      // -> Revoked since the rights were read
      throw dataRoomNotFound()
    }
    const key = this.roomKey(room)
    return {
      kind: 'guest',
      id: guest.id,
      name: guest.name
        ? openBlob(key, guest.name, contextOf.guestName(guest.id)).toString('utf8')
        : '',
      label: openBlob(key, guest.label, contextOf.passLabel(guest.passId)).toString('utf8')
    }
  }

  /** The room as somebody in it sees it, with its files. */
  async describe(room: DataRoomRow, rights: DataRoomRights, person: DataRoomPerson) {
    const key = this.roomKey(room)
    const files = await this.listFiles(room)
    const settings = this.settingsFor(room.siteId)
    return {
      id: room.id,
      key: room.key,
      name: this.roomName(room, key),
      role: rights.role,
      canWrite: rights.write,
      canManage: rights.manage,
      // -> Somebody here by a pass can leave; a member is taken out by a manager
      isGuest: rights.guestId !== null,
      person,
      createdAt: room.createdAt.toISOString(),
      lastActivityAt: room.lastActivityAt.toISOString(),
      expiresAt: room.expiresAt?.toISOString() ?? null,
      startFileId: room.startFileId,
      allowAssistants: room.allowAssistants,
      assistantsAvailable: this.assistantsAvailable(),
      size: files.reduce((total, file) => total + file.size, 0),
      maxSize: settings.maxRoomSize,
      files
    }
  }

  /** The rooms an account is in on a site, the most recently active first. */
  async listFor(requester: DataRoomRequester, siteId: string) {
    if (!requester.userId) {
      return []
    }
    const groupIds = requester.actor.groupIds.filter(
      (id) => id !== WIKI.data.systemIds.guestsGroupId
    )
    const rooms = await WIKI.db
      .select()
      .from(roomsTable)
      .where(
        and(
          eq(roomsTable.siteId, siteId),
          or(isNull(roomsTable.expiresAt), gt(roomsTable.expiresAt, new Date())),
          or(
            inArray(
              roomsTable.id,
              WIKI.db
                .select({ id: membersTable.roomId })
                .from(membersTable)
                .where(
                  or(
                    eq(membersTable.userId, requester.userId),
                    groupIds.length > 0 ? inArray(membersTable.groupId, groupIds) : undefined
                  )
                )
            ),
            inArray(
              roomsTable.id,
              WIKI.db
                .select({ id: guestsTable.roomId })
                .from(guestsTable)
                .where(eq(guestsTable.userId, requester.userId))
            )
          )
        )
      )
      .orderBy(desc(roomsTable.lastActivityAt))
      .limit(500)
    const listed = []
    for (const room of rooms) {
      const rights = await this.rightsFor(room, requester)
      if (rights) {
        listed.push({
          key: room.key,
          name: this.nameIfReadable(room),
          role: rights.role,
          createdAt: room.createdAt.toISOString(),
          lastActivityAt: room.lastActivityAt.toISOString(),
          expiresAt: room.expiresAt?.toISOString() ?? null
        })
      }
    }
    return listed
  }

  /** A room's name for a list, or null where this instance lacks the key to read it. */
  private nameIfReadable(room: DataRoomRow): string | null {
    try {
      return this.roomName(room, this.roomKey(room))
    } catch {
      return null
    }
  }

  /** Rename a room, move its expiry, or say whether AI assistants may act in it. */
  async update(
    room: DataRoomRow,
    person: DataRoomPerson,
    patch: { name?: string; expiresAt?: string | null; allowAssistants?: boolean }
  ): Promise<void> {
    const key = this.roomKey(room)
    const values: Partial<typeof roomsTable.$inferInsert> = {}
    if (patch.name !== undefined) {
      values.name = sealBlob(key, this.checkName(patch.name), contextOf.roomName(room.id))
    }
    if (patch.expiresAt !== undefined) {
      values.expiresAt = this.checkExpiry(room.siteId, patch.expiresAt)
      values.expiryNoticeDays = null
    }
    if (patch.allowAssistants !== undefined && patch.allowAssistants !== room.allowAssistants) {
      values.allowAssistants = patch.allowAssistants
    }
    if (Object.keys(values).length < 1) {
      return
    }
    await WIKI.db.update(roomsTable).set(values).where(eq(roomsTable.id, room.id))
    if (patch.name !== undefined) {
      await this.log(room, key, person, 'renameRoom')
    }
    if (patch.expiresAt !== undefined) {
      await this.log(room, key, person, 'changeExpiry', {
        expiresAt: values.expiresAt?.toISOString() ?? null
      })
      // -> What each open socket was told about when it runs out is out of date
      WIKI.collab.dataRoomAccessChanged(room.id)
    }
    if (values.allowAssistants !== undefined) {
      const action = values.allowAssistants ? 'allowAssistants' : 'blockAssistants'
      await this.log(room, key, person, action)
    }
    WIKI.collab.dataRoomChanged(room.id)
  }

  /**
   * Delete a room and everything in it, here and in every open browser.
   *
   * Takes no key, so that a room nobody can read any more can still be got rid of.
   */
  async delete(roomId: string): Promise<boolean> {
    const result = await WIKI.db.delete(roomsTable).where(eq(roomsTable.id, roomId))
    WIKI.collab.dataRoomDeleted(roomId)
    await WIKI.models.notifications.deleteForDataRooms([roomId])
    return (result.rowCount ?? 0) > 0
  }

  // ----------------------------------------
  // Sharing
  // ----------------------------------------

  /** Who may enter a room, for its managers. */
  async access(room: DataRoomRow) {
    const key = this.roomKey(room)
    const members = await WIKI.db
      .select({
        userId: membersTable.userId,
        groupId: membersTable.groupId,
        role: membersTable.role,
        userName: usersTable.name,
        userHandle: usersTable.handle,
        hasAvatar: usersTable.hasAvatar,
        groupName: groupsTable.name
      })
      .from(membersTable)
      .leftJoin(usersTable, eq(usersTable.id, membersTable.userId))
      .leftJoin(groupsTable, eq(groupsTable.id, membersTable.groupId))
      .where(eq(membersTable.roomId, room.id))
      .orderBy(asc(membersTable.createdAt))
    const passes = await WIKI.db
      .select()
      .from(passesTable)
      .where(eq(passesTable.roomId, room.id))
      .orderBy(asc(passesTable.createdAt))
    const guests = await WIKI.db
      .select({
        id: guestsTable.id,
        passId: guestsTable.passId,
        name: guestsTable.name,
        userName: usersTable.name,
        lastSeenAt: guestsTable.lastSeenAt
      })
      .from(guestsTable)
      .leftJoin(usersTable, eq(usersTable.id, guestsTable.userId))
      .where(eq(guestsTable.roomId, room.id))
      .orderBy(desc(guestsTable.lastSeenAt))
      .limit(1000)
    return {
      members: members.map((member) => ({
        kind: member.userId ? ('user' as const) : ('group' as const),
        id: (member.userId ?? member.groupId)!,
        name: (member.userId ? member.userName : member.groupName) ?? '',
        handle: member.userHandle ?? '',
        hasAvatar: member.hasAvatar ?? false,
        isEverybody: member.groupId === WIKI.data.systemIds.usersGroupId,
        role: member.role as DataRoomRole
      })),
      passes: passes.map((pass) => ({
        id: pass.id,
        creatorId: pass.creatorId,
        hasPassword: pass.passwordHash !== null,
        label: openBlob(key, pass.label, contextOf.passLabel(pass.id)).toString('utf8'),
        role: pass.role as DataRoomRole,
        expiresAt: pass.expiresAt?.toISOString() ?? null,
        createdAt: pass.createdAt.toISOString(),
        lastUsedAt: pass.lastUsedAt?.toISOString() ?? null,
        guests: guests
          .filter((guest) => guest.passId === pass.id)
          .map((guest) => ({
            name: guest.name
              ? openBlob(key, guest.name, contextOf.guestName(guest.id)).toString('utf8')
              : (guest.userName ?? ''),
            lastSeenAt: guest.lastSeenAt.toISOString()
          }))
      }))
    }
  }

  /**
   * Replace the members of a room.
   *
   * @param may Whether the caller could look users and groups up, which adding one takes: without it,
   *   sharing a room would be a way to find out which accounts exist. Keeping or removing somebody who
   *   is already there needs neither.
   */
  async setMembers(
    room: DataRoomRow,
    person: DataRoomPerson,
    members: DataRoomMember[],
    may: { listUsers: boolean; listGroups: boolean }
  ): Promise<{ added: DataRoomMember[] }> {
    const wanted = new Map(members.map((member) => [`${member.kind}:${member.id}`, member]))
    if (wanted.size > MAX_MEMBERS) {
      throw new CustomError(
        'dataRoomTooManyMembers',
        `A data room can have ${MAX_MEMBERS} members at most. Share it with a group instead.`
      )
    }
    for (const member of wanted.values()) {
      if (member.kind === 'group' && member.role === 'manager') {
        throw new CustomError('dataRoomGroupManager', 'Only a user can manage a data room.')
      }
      if (member.id === WIKI.data.systemIds.guestsGroupId) {
        throw new CustomError(
          'dataRoomGuestsGroup',
          'The Guests group cannot be added: it would make the data room public.'
        )
      }
    }
    if (![...wanted.values()].some((member) => member.role === 'manager')) {
      throw new CustomError('dataRoomNoManager', 'A data room needs at least one manager.')
    }

    const added = await WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      const current = await trx.select().from(membersTable).where(eq(membersTable.roomId, room.id))
      const held = new Map(
        current.map((row) => [row.userId ? `user:${row.userId}` : `group:${row.groupId}`, row])
      )
      const fresh = [...wanted].filter(([id]) => !held.has(id)).map(([, member]) => member)
      const newUsers = fresh.filter((member) => member.kind === 'user').map((member) => member.id)
      const newGroups = fresh.filter((member) => member.kind === 'group').map((member) => member.id)
      if ((newUsers.length > 0 && !may.listUsers) || (newGroups.length > 0 && !may.listGroups)) {
        throw new CustomError(
          'dataRoomLookupForbidden',
          'You are not allowed to look up users or groups, so you cannot add them.',
          403
        )
      }
      const knownUsers = await WIKI.models.users.lookup({ ids: newUsers, limit: MAX_MEMBERS })
      const knownGroups = await WIKI.models.groups.lookup({ ids: newGroups, limit: MAX_MEMBERS })
      if (knownUsers.length !== newUsers.length || knownGroups.length !== newGroups.length) {
        throw new CustomError('dataRoomUnknownMember', 'No such user or group.')
      }

      const gone = [...held].filter(([id]) => !wanted.has(id)).map(([, row]) => row.id)
      if (gone.length > 0) {
        await trx.delete(membersTable).where(inArray(membersTable.id, gone))
      }
      for (const [id, member] of wanted) {
        const row = held.get(id)
        if (!row) {
          await trx.insert(membersTable).values({
            roomId: room.id,
            userId: member.kind === 'user' ? member.id : null,
            groupId: member.kind === 'group' ? member.id : null,
            role: member.role
          })
        } else if (row.role !== member.role) {
          await trx
            .update(membersTable)
            .set({ role: member.role })
            .where(eq(membersTable.id, row.id))
        }
      }
      return fresh
    })
    await this.log(room, this.roomKey(room), person, 'share')
    WIKI.collab.dataRoomAccessChanged(room.id)
    return { added }
  }

  /**
   * Make a pass: a link that lets somebody in without a membership, and asks for a password as well
   * when it is to have one.
   *
   * @param options.password The password. Null to have one generated, and left out for none
   * @returns What goes in the link and the password, which are stored only as hashes and so are never
   *   seen again
   */
  async createPass(
    room: DataRoomRow,
    person: DataRoomPerson,
    {
      label,
      role,
      expiresAt,
      password
    }: {
      label: string
      role: 'viewer' | 'editor'
      expiresAt?: string | null
      password?: string | null
    }
  ): Promise<{ id: string; secret: string; password: string | null }> {
    const cleanLabel = cleanText(label, 80)
    if (!cleanLabel) {
      throw new CustomError('dataRoomPassLabel', 'Say who this is for.')
    }
    if (typeof password === 'string' && password.length < MIN_PASS_PASSWORD_LENGTH) {
      throw new CustomError(
        'dataRoomPassPassword',
        `The password must have at least ${MIN_PASS_PASSWORD_LENGTH} characters.`
      )
    }
    const until = expiresAt ? new Date(Temporal.Instant.from(expiresAt).epochMilliseconds) : null
    if (until && until.getTime() <= Date.now()) {
      throw new CustomError('dataRoomPassExpiry', 'The expiry date must be in the future.')
    }
    const id = randomUUID()
    const key = this.roomKey(room)
    const secret = randomBytes(32).toString('base64url')
    const chosen = password === null ? generatePassword() : (password ?? null)
    const hash = chosen === null ? null : await passwordHash(id, chosen)
    await WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      const passes = await trx
        .select({ id: passesTable.id })
        .from(passesTable)
        .where(eq(passesTable.roomId, room.id))
      if (passes.length >= MAX_PASSES) {
        throw new CustomError(
          'dataRoomTooManyPasses',
          `A data room can have ${MAX_PASSES} links at most.`
        )
      }
      await trx.insert(passesTable).values({
        id,
        roomId: room.id,
        label: sealBlob(key, cleanLabel, contextOf.passLabel(id)),
        secretHash: linkSecretHash(secret),
        passwordHash: hash,
        role,
        expiresAt: until,
        creatorId: person.id
      })
      await this.log(room, key, person, 'addPass', { label: cleanLabel }, trx)
    })
    WIKI.collab.dataRoomChanged(room.id)
    return { id, secret, password: chosen }
  }

  /** Revoke a pass. Everybody who came in with it is out: their entries go with it. */
  async deletePass(room: DataRoomRow, person: DataRoomPerson, passId: string): Promise<boolean> {
    const [pass] = await WIKI.db
      .delete(passesTable)
      .where(and(eq(passesTable.id, passId), eq(passesTable.roomId, room.id)))
      .returning()
    if (!pass) {
      return false
    }
    const key = this.roomKey(room)
    await this.log(room, key, person, 'revokePass', {
      label: openBlob(key, pass.label, contextOf.passLabel(pass.id)).toString('utf8')
    })
    WIKI.collab.dataRoomAccessChanged(room.id)
    return true
  }

  /**
   * Come in with a pass. Answers with the guest entry to keep on the session.
   *
   * A room that does not exist and a wrong secret are one answer. What else is missing, the pass's
   * password or a name, is said only to somebody whose secret proved right.
   */
  async enter({
    siteId,
    key: roomKey,
    requester,
    secret,
    password,
    name
  }: {
    siteId: string
    key: string
    requester: DataRoomRequester
    secret: string
    password?: string
    name?: string
  }): Promise<{ room: DataRoomRow; guestId: string }> {
    const now = new Date()
    const found = this.isEnabled(siteId) ? await this.getByKey(siteId, roomKey) : null
    const room = found && (!found.expiresAt || found.expiresAt > now) ? found : null
    const passes = await WIKI.db
      .select()
      .from(passesTable)
      .where(
        and(
          // -> One that no room has, so that the same work is done for a room that is not there
          eq(passesTable.roomId, room?.id ?? randomUUID()),
          or(isNull(passesTable.expiresAt), gt(passesTable.expiresAt, now))
        )
      )
    const hash = linkSecretHash(secret)
    const pass = passes.find((candidate) => sameHash(candidate.secretHash, hash))
    if (!room || !pass || requester.kind !== 'session') {
      throw dataRoomNotFound()
    }

    const key = this.roomKey(room)
    const used = () =>
      WIKI.db.update(passesTable).set({ lastUsedAt: now }).where(eq(passesTable.id, pass.id))

    // -> Coming back with the link they used before is coming back as the same person, who gave the
    //    password then
    const [known] = await WIKI.db
      .select({ id: guestsTable.id })
      .from(guestsTable)
      .where(
        and(
          eq(guestsTable.passId, pass.id),
          requester.userId
            ? eq(guestsTable.userId, requester.userId)
            : inArray(guestsTable.id, [randomUUID(), ...requester.guestIds])
        )
      )
    if (known) {
      await used()
      return { room, guestId: known.id }
    }

    if (pass.passwordHash) {
      if (password === undefined) {
        throw new CustomError('dataRoomPasswordRequired', 'This link asks for a password as well.')
      }
      if (!sameHash(pass.passwordHash, await passwordHash(pass.id, password))) {
        throw new CustomError('dataRoomPasswordWrong', 'This password is not the right one.')
      }
    }

    const id = randomUUID()
    const cleanName = cleanText(name ?? '', 60)
    if (!requester.userId && !cleanName) {
      throw new CustomError('dataRoomNameRequired', 'Say who you are to enter this data room.')
    }
    const again = await WIKI.db.transaction(async (trx) => {
      // -> Held to the end, so that people coming in by one link together are counted one after another
      const [held] = await trx
        .select({ id: passesTable.id })
        .from(passesTable)
        .where(eq(passesTable.id, pass.id))
        .for('update')
      if (!held) {
        // -> Revoked since it was read
        throw dataRoomNotFound()
      }
      const entries: { id: string; userId: string | null; lastSeenAt: Date }[] = await trx
        .select({
          id: guestsTable.id,
          userId: guestsTable.userId,
          lastSeenAt: guestsTable.lastSeenAt
        })
        .from(guestsTable)
        .where(eq(guestsTable.passId, pass.id))
        .orderBy(asc(guestsTable.lastSeenAt))
      // -> An account has one entry per link, and two requests of theirs may have got here together
      const mine = requester.userId
        ? entries.find((entry) => entry.userId === requester.userId)
        : undefined
      if (mine) {
        return mine.id
      }
      if (entries.length >= MAX_GUESTS_PER_PASS) {
        const idle = entries[0]!
        if (now.getTime() - idle.lastSeenAt.getTime() < GUEST_IDLE_MS) {
          throw new CustomError(
            'dataRoomPassFull',
            'Too many people have come in with this link. Ask whoever sent it for another one.',
            429
          )
        }
        // -> Their sockets, if any are still open after all, go at the next keepalive
        await trx.delete(guestsTable).where(eq(guestsTable.id, idle.id))
      }
      await trx.update(passesTable).set({ lastUsedAt: now }).where(eq(passesTable.id, pass.id))
      await trx.insert(guestsTable).values({
        id,
        roomId: room.id,
        passId: pass.id,
        userId: requester.userId,
        name: requester.userId ? null : sealBlob(key, cleanName, contextOf.guestName(id))
      })
      return null
    })
    if (again) {
      return { room, guestId: again }
    }
    const label = openBlob(key, pass.label, contextOf.passLabel(pass.id)).toString('utf8')
    await this.log(
      room,
      key,
      requester.userId
        ? await this.personFor(room, requester, {} as DataRoomRights)
        : { kind: 'guest', id, name: cleanName, label },
      'enter',
      { label }
    )
    return { room, guestId: id }
  }

  /** Give up what a pass gave. A membership is not a guest's to give up, and is left alone. */
  async leave(room: DataRoomRow, requester: DataRoomRequester): Promise<void> {
    const mine = [
      requester.userId ? eq(guestsTable.userId, requester.userId) : undefined,
      requester.guestIds.length > 0 ? inArray(guestsTable.id, requester.guestIds) : undefined
    ].filter((condition) => condition !== undefined)
    if (mine.length > 0) {
      await WIKI.db.delete(guestsTable).where(and(eq(guestsTable.roomId, room.id), or(...mine)))
    }
  }

  // ----------------------------------------
  // Uploading without being in the room
  // ----------------------------------------

  /**
   * Make a token that adds files to the room: for a command line, as whoever is making it, or as a
   * request for files, as the external person it names.
   *
   * @param options.recipient Who files are requested from. Absent for a command
   * @param options.uploads How many files it adds, or null for any number
   * @param options.overwrite Whether a file replaces the one that has its name. For a command only:
   *   whoever answers a request must not be able to change what is in the room
   * @returns The token, which is stored only as a hash and so is never seen again
   */
  async createUploadToken(
    room: DataRoomRow,
    person: DataRoomPerson,
    requester: DataRoomRequester,
    rights: DataRoomRights,
    {
      recipient,
      uploads,
      minutes,
      overwrite = false
    }: { recipient?: string; uploads: number | null; minutes: number; overwrite?: boolean }
  ): Promise<{ token: string; expiresAt: string }> {
    const name = recipient === undefined ? null : cleanText(recipient, 80)
    if (name === '') {
      throw new CustomError('dataRoomRecipientName', 'Say who the files are requested from.')
    }
    const mayReplace = overwrite && name === null
    const id = randomUUID()
    const key = this.roomKey(room)
    const token = randomBytes(32).toString('base64url')
    const now = Date.now()
    const expiresAt = new Date(now + minutes * 60 * 1000)
    await WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      await trx
        .delete(uploadTokensTable)
        .where(
          and(
            eq(uploadTokensTable.roomId, room.id),
            lte(uploadTokensTable.expiresAt, new Date(now))
          )
        )
      if (
        (await trx.$count(uploadTokensTable, eq(uploadTokensTable.roomId, room.id))) >=
        MAX_UPLOAD_TOKENS
      ) {
        throw new CustomError(
          'dataRoomTooManyUploadTokens',
          `A data room can have ${MAX_UPLOAD_TOKENS} upload commands and file requests at a time. Try again once some have expired.`
        )
      }
      await trx.insert(uploadTokensTable).values({
        id,
        roomId: room.id,
        name: name === null ? null : sealBlob(key, name, contextOf.uploadTokenName(id)),
        userId: requester.userId,
        guestId: rights.guestId,
        secretHash: linkSecretHash(token),
        uploadsLeft: uploads,
        overwrite: mayReplace,
        via: person.via ?? null,
        expiresAt
      })
      const command = mayReplace ? 'addReplaceToken' : 'addUploadToken'
      await this.log(
        room,
        key,
        person,
        name === null ? command : 'addFileRequest',
        name === null ? {} : { label: name },
        trx
      )
    })
    return { token, expiresAt: expiresAt.toISOString() }
  }

  /**
   * An upload token by its secret, or null for one that cannot be used. It gives nothing by itself: the
   * account and groups of whoever made it are read as they are now, for {@link rightsFor} to be asked
   * about, so that nothing made by somebody disabled or taken out of the room works any more.
   */
  async findUploadToken(room: DataRoomRow, token: string): Promise<DataRoomUploadToken | null> {
    const [row] = await WIKI.db
      .select({
        id: uploadTokensTable.id,
        name: uploadTokensTable.name,
        uploadsLeft: uploadTokensTable.uploadsLeft,
        overwrite: uploadTokensTable.overwrite,
        via: uploadTokensTable.via,
        expiresAt: uploadTokensTable.expiresAt,
        userId: uploadTokensTable.userId,
        guestId: uploadTokensTable.guestId,
        isActive: usersTable.isActive
      })
      .from(uploadTokensTable)
      .leftJoin(usersTable, eq(usersTable.id, uploadTokensTable.userId))
      .where(
        and(
          eq(uploadTokensTable.roomId, room.id),
          eq(uploadTokensTable.secretHash, linkSecretHash(token)),
          gt(uploadTokensTable.expiresAt, new Date())
        )
      )
    if (!row || (row.userId && !row.isActive)) {
      return null
    }
    return {
      id: row.id,
      uploadsLeft: row.uploadsLeft,
      overwrite: row.overwrite,
      expiresAt: row.expiresAt,
      // -> The name is what somebody in the room wrote, and so needs no label to vouch for it
      recipient: row.name
        ? {
            kind: 'guest',
            id: row.id,
            name: openBlob(
              this.roomKey(room),
              row.name,
              contextOf.uploadTokenName(row.id)
            ).toString('utf8'),
            label: null
          }
        : null,
      maker: {
        userId: row.userId,
        actor: row.userId
          ? await WIKI.models.groups.actorForUser(row.userId)
          : WIKI.models.groups.actorForPublic(),
        guestIds: row.guestId ? [row.guestId] : [],
        // -> What an assistant made is still an assistant's, for the room to let in or not
        kind: row.via === 'mcp' ? 'assistant' : 'session'
      }
    }
  }

  /** The requests for files somebody may see and revoke: a manager all of them, others their own. */
  private fileRequestsOf(room: DataRoomRow, requester: DataRoomRequester, rights: DataRoomRights) {
    return and(
      eq(uploadTokensTable.roomId, room.id),
      isNotNull(uploadTokensTable.name),
      rights.manage
        ? undefined
        : or(
            requester.userId ? eq(uploadTokensTable.userId, requester.userId) : undefined,
            rights.guestId ? eq(uploadTokensTable.guestId, rights.guestId) : undefined
          )
    )
  }

  /** The requests for files that still stand, the newest first. Never with what is in their link. */
  async listFileRequests(room: DataRoomRow, requester: DataRoomRequester, rights: DataRoomRights) {
    const key = this.roomKey(room)
    const rows = await WIKI.db
      .select()
      .from(uploadTokensTable)
      .where(
        and(
          this.fileRequestsOf(room, requester, rights),
          gt(uploadTokensTable.expiresAt, new Date())
        )
      )
      .orderBy(desc(uploadTokensTable.createdAt))
    return rows.map((row) => ({
      id: row.id,
      name: openBlob(key, row.name!, contextOf.uploadTokenName(row.id)).toString('utf8'),
      uploadsLeft: row.uploadsLeft,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString()
    }))
  }

  /** Revoke a request for files. What was sent with it stays in the room. */
  async deleteFileRequest(
    room: DataRoomRow,
    person: DataRoomPerson,
    requester: DataRoomRequester,
    rights: DataRoomRights,
    requestId: string
  ): Promise<boolean> {
    const [row] = await WIKI.db
      .delete(uploadTokensTable)
      .where(and(this.fileRequestsOf(room, requester, rights), eq(uploadTokensTable.id, requestId)))
      .returning()
    if (!row) {
      return false
    }
    const key = this.roomKey(room)
    await this.log(room, key, person, 'revokeFileRequest', {
      label: openBlob(key, row.name!, contextOf.uploadTokenName(row.id)).toString('utf8')
    })
    return true
  }

  // ----------------------------------------
  // Files
  // ----------------------------------------

  /** Hold a room's row for the rest of a transaction, or find it gone. */
  private async lock(trx: any, roomId: string): Promise<void> {
    const [row] = await trx
      .select({ id: roomsTable.id })
      .from(roomsTable)
      .where(eq(roomsTable.id, roomId))
      .for('update')
    if (!row) {
      throw dataRoomNotFound()
    }
  }

  private fileName(file: Pick<DataRoomFileRow, 'id' | 'name'>, key: Buffer): string {
    return openBlob(key, file.name, contextOf.file(file.id, 'name')).toString('utf8')
  }

  private describeFile(file: Omit<DataRoomFileRow, 'state'>, key: Buffer): DataRoomFile {
    const person = (column: 'addedBy' | 'changedBy'): DataRoomPerson =>
      JSON.parse(openBlob(key, file[column], contextOf.file(file.id, column)).toString('utf8'))
    return {
      id: file.id,
      kind: file.kind as DataRoomFile['kind'],
      name: this.fileName(file, key),
      mimeType: file.mimeType,
      size: file.size,
      sha256: file.digest
        ? openBlob(key, file.digest, contextOf.file(file.id, 'digest')).toString('utf8')
        : null,
      contentId: file.contentId,
      addedBy: person('addedBy'),
      changedBy: person('changedBy'),
      createdAt: file.createdAt.toISOString(),
      updatedAt: file.updatedAt.toISOString()
    }
  }

  /** A file without its content, which can be large and is read by what needs it. */
  private readonly fileColumns = {
    id: filesTable.id,
    roomId: filesTable.roomId,
    kind: filesTable.kind,
    name: filesTable.name,
    mimeType: filesTable.mimeType,
    size: filesTable.size,
    digest: filesTable.digest,
    contentId: filesTable.contentId,
    addedBy: filesTable.addedBy,
    changedBy: filesTable.changedBy,
    createdAt: filesTable.createdAt,
    updatedAt: filesTable.updatedAt
  }

  /** What a room holds, by name. */
  async listFiles(room: DataRoomRow): Promise<DataRoomFile[]> {
    const key = this.roomKey(room)
    const rows = await WIKI.db
      .select(this.fileColumns)
      .from(filesTable)
      .where(eq(filesTable.roomId, room.id))
    return rows
      .map((row) => this.describeFile(row, key))
      .toSorted((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  }

  async getFile(room: DataRoomRow, fileId: string): Promise<DataRoomFile | null> {
    const [row] = await WIKI.db
      .select(this.fileColumns)
      .from(filesTable)
      .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
    return row ? this.describeFile(row, this.roomKey(room)) : null
  }

  /** Store an upload's bytes, one chunk to a statement, under an id of their own. */
  private async writeChunks(trx: any, key: Buffer, fileId: string, data: Buffer): Promise<string> {
    const contentId = randomUUID()
    for (let index = 0; index * CHUNK_SIZE < data.length; index++) {
      await trx.insert(chunksTable).values({
        contentId,
        index,
        fileId,
        data: sealBlob(
          key,
          data.subarray(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
          contextOf.chunk(contentId, index)
        )
      })
    }
    return contentId
  }

  /**
   * Add a file, or replace the one that has its name. Markdown becomes a document edited live, an empty
   * one included, which is how a new document is made; anything else is an upload. Two files of a room
   * never have one name.
   *
   * The room's size and the names in it are checked under its row lock, so that two uploads arriving
   * together can neither pass the limit nor take the same name.
   *
   * A file that is replaced stays the file it was: its id, and with that its links and its place as the
   * start page, its name as it was written, and whether it is a document. What it said before is kept for
   * a day.
   *
   * @param options.overwrite Replace the file of that name. Without it, a name that is taken gets a number
   * @param options.uploadTokenId The upload token it is added with, if it is. Counted with the file or
   *   not at all: uploads arriving together cannot go past what the token allows, and one that is
   *   refused does not count.
   */
  async addFile(
    room: DataRoomRow,
    person: DataRoomPerson,
    {
      name,
      data,
      overwrite = false,
      uploadTokenId
    }: { name: string; data: Buffer; overwrite?: boolean; uploadTokenId?: string }
  ): Promise<{ file: DataRoomFile; replaced: boolean }> {
    const cleanName = cleanFileName(name)
    if (!cleanName) {
      throw new CustomError('dataRoomFileName', 'The file needs a name.')
    }
    const id = randomUUID()
    const key = this.roomKey(room)
    const text = markdownOf(cleanName, data)
    const who = JSON.stringify(person)
    const { maxRoomSize } = this.settingsFor(room.siteId)
    const isNamed = (candidate: string) => candidate.toLowerCase() === cleanName.toLowerCase()
    if (overwrite) {
      const target = (await this.listFiles(room)).find((entry) => isNamed(entry.name))
      if (target?.kind === 'document') {
        // -> Before the room is held below, which storing a document waits for
        await WIKI.collab.flushDataRoomFile(target.id)
        if (!(await this.hasSpaceToWrite(room))) {
          throw roomFull()
        }
      }
    }

    const { file, replaced, update } = await WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      if (uploadTokenId) {
        const [token] = await trx
          .update(uploadTokensTable)
          // -> Null, for any number, stays null
          .set({ uploadsLeft: sql`${uploadTokensTable.uploadsLeft} - 1` })
          .where(eq(uploadTokensTable.id, uploadTokenId))
          .returning({ uploadsLeft: uploadTokensTable.uploadsLeft })
        if (!token) {
          throw uploadTokenInvalid()
        }
        if (token.uploadsLeft === 0) {
          await trx.delete(uploadTokensTable).where(eq(uploadTokensTable.id, uploadTokenId))
        }
      }
      const existing = await trx
        .select({
          id: filesTable.id,
          kind: filesTable.kind,
          name: filesTable.name,
          size: filesTable.size
        })
        .from(filesTable)
        .where(eq(filesTable.roomId, room.id))
      const target = overwrite
        ? existing.find((entry) => isNamed(this.fileName(entry, key)))
        : undefined
      const size = existing.reduce((total, entry) => total + entry.size, 0)
      const freed = target?.size ?? 0
      if (data.length > freed && size - freed + data.length > maxRoomSize) {
        throw roomFull()
      }
      if (target) {
        let update: Uint8Array | null = null
        let isChanged: boolean
        if (target.kind === 'document') {
          if (text === null) {
            throw new CustomError(
              'dataRoomReplaceDocument',
              'A document can only be replaced with a text of up to 1 MB.'
            )
          }
          update = await this.editDocumentIn(
            trx,
            key,
            target.id,
            person,
            (current) => replacementEdit(current, text),
            { snapshot: true }
          )
          isChanged = update !== null
        } else {
          isChanged = await this.changeUpload(trx, room, key, person, target.id, () => data)
        }
        if (isChanged) {
          await this.touch(room.id, trx)
          await this.log(
            room,
            key,
            person,
            'replaceFile',
            { file: this.fileName(target, key) },
            trx
          )
        }
        const [row] = await trx
          .select(this.fileColumns)
          .from(filesTable)
          .where(eq(filesTable.id, target.id))
        return { file: this.describeFile(row!, key), replaced: true, update }
      }
      if (existing.length >= MAX_FILES) {
        throw new CustomError(
          'dataRoomTooManyFiles',
          `A data room can hold ${MAX_FILES} files at most.`
        )
      }
      const finalName = uniqueName(
        cleanName,
        existing.map((entry) => this.fileName(entry, key))
      )
      await trx.insert(filesTable).values({
        id,
        roomId: room.id,
        kind: text === null ? 'upload' : 'document',
        name: sealBlob(key, finalName, contextOf.file(id, 'name')),
        mimeType:
          text === null ? (mime.getType(finalName) ?? 'application/octet-stream') : 'text/markdown',
        size: text === null ? data.length : Buffer.byteLength(text, 'utf8'),
        state: text ? sealBlob(key, documentFrom(text), contextOf.file(id, 'state')) : null,
        digest: text === null ? sealBlob(key, digestOf(data), contextOf.file(id, 'digest')) : null,
        addedBy: sealBlob(key, who, contextOf.file(id, 'addedBy')),
        changedBy: sealBlob(key, who, contextOf.file(id, 'changedBy'))
      })
      const [row] = await trx
        .update(filesTable)
        .set({ contentId: text === null ? await this.writeChunks(trx, key, id, data) : null })
        .where(eq(filesTable.id, id))
        .returning(this.fileColumns)
      await this.touch(room.id, trx)
      await this.log(room, key, person, 'addFile', { file: finalName }, trx)
      return { file: this.describeFile(row!, key), replaced: false, update: null }
    })
    if (update) {
      WIKI.collab.dataRoomDocumentEdited(file.id, update, key)
    }
    WIKI.collab.dataRoomChanged(room.id)
    return { file, replaced }
  }

  /**
   * Rename a file, and with it every link and image in the room's documents that points at it by name.
   *
   * A document keeps being a document, and an upload an upload: what it is was settled when it was
   * added, so a new extension changes how an upload is shown and never turns one into the other.
   *
   * All of it or nothing: a longer name makes every document that points at the file longer, and where
   * one would become too large, or the room too full, the file keeps the name it has.
   */
  async renameFile(
    room: DataRoomRow,
    person: DataRoomPerson,
    fileId: string,
    name: string
  ): Promise<DataRoomFile> {
    let cleanName = cleanFileName(name)
    if (!cleanName) {
      throw new CustomError('dataRoomFileName', 'The file needs a name.')
    }
    const key = this.roomKey(room)
    // -> Before the room is held below, which storing a document waits for
    await WIKI.collab.flushDataRoom(room.id)
    const { file, previousName, documents, updates } = await WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      const rows = await trx
        .select(this.fileColumns)
        .from(filesTable)
        .where(eq(filesTable.roomId, room.id))
      const row = rows.find((entry) => entry.id === fileId)
      if (!row) {
        throw fileNotFound()
      }
      if (row.kind === 'document' && !isMarkdownName(cleanName)) {
        cleanName = cleanFileName(`${cleanName}.md`)
      }
      const others = rows.filter((entry) => entry.id !== fileId)
      const taken = others.map((entry) => this.fileName(entry, key).toLowerCase())
      if (taken.includes(cleanName.toLowerCase())) {
        throw new CustomError('dataRoomFileExists', 'A file with this name already exists.', 409)
      }
      const previousName = this.fileName(row, key)
      const [updated] = await trx
        .update(filesTable)
        .set({
          name: sealBlob(key, cleanName, contextOf.file(fileId, 'name')),
          ...(row.kind === 'upload'
            ? { mimeType: mime.getType(cleanName) ?? 'application/octet-stream' }
            : {})
        })
        .where(eq(filesTable.id, fileId))
        .returning(this.fileColumns)
      await this.touch(room.id, trx)
      await this.log(room, key, person, 'renameFile', { from: previousName, file: cleanName }, trx)
      const documents = rows.filter((entry) => entry.kind === 'document').map((entry) => entry.id)
      const updates =
        previousName === cleanName
          ? new Map<string, Uint8Array>()
          : await this.renameReferences(trx, room, person, documents, previousName, cleanName)
      return { file: this.describeFile(updated!, key), previousName, documents, updates }
    })
    if (previousName !== cleanName) {
      this.sendUpdates(updates, key)
      /*
        A document open on another instance may hold a reference typed in the last few seconds, which is
        not stored yet and so was not found. Looked for once more when it must have been -- unless the
        name has changed again, or been taken by another file, since.
      */
      setTimeout(async () => {
        try {
          const files = await this.listFiles(room)
          if (
            files.some((entry) => entry.id === fileId && entry.name === cleanName) &&
            !files.some((entry) => entry.name.toLowerCase() === previousName.toLowerCase())
          ) {
            await WIKI.collab.flushDataRoom(room.id)
            const late = await WIKI.db.transaction(async (trx) => {
              await this.lock(trx, room.id)
              return this.renameReferences(trx, room, person, documents, previousName, cleanName)
            })
            this.sendUpdates(late, key)
          }
        } catch (err: any) {
          WIKI.logger.warn(
            `Could not finish renaming a file in data room ${room.id}: ${err.message}`
          )
        }
      }, PERSIST_MAX_WAIT + 2000).unref()
    }
    WIKI.collab.dataRoomChanged(room.id)
    return file
  }

  /**
   * Point every link and image in the given documents that names a file at its new name. The room's row
   * has to be held.
   *
   * @returns What to tell the editors that have each one open, once this is committed
   */
  private async renameReferences(
    trx: any,
    room: DataRoomRow,
    person: DataRoomPerson,
    documentIds: string[],
    from: string,
    to: string
  ): Promise<Map<string, Uint8Array>> {
    const key = this.roomKey(room)
    const updates = new Map<string, Uint8Array>()
    let grown = 0
    for (const documentId of documentIds) {
      const update = await this.editDocumentIn(
        trx,
        key,
        documentId,
        person,
        (text) => {
          const edits = referenceEdits(text, from, to)
          const before = Buffer.byteLength(text)
          const after = editedSize(text, edits)
          // -> One typed past what is taken as a document may go on to where typing in it ends
          const limit = before > MAX_DOCUMENT_BYTES ? MAX_DOCUMENT_STATE_BYTES : MAX_DOCUMENT_BYTES
          if (after > limit && after > before) {
            throw new CustomError(
              'dataRoomRenameTooLarge',
              'A document points at this file so many times that it would become too large with the new name. Choose a shorter one.',
              413
            )
          }
          grown += after - before
          return edits
        },
        {}
      )
      if (update) {
        updates.set(documentId, update)
      }
    }
    if (grown > 0 && !(await this.hasSpaceToWrite(room, trx))) {
      throw roomFull()
    }
    return updates
  }

  /** Show documents that were changed here in every editor that has them open. */
  private sendUpdates(updates: Map<string, Uint8Array>, key: Buffer): void {
    for (const [fileId, update] of updates) {
      WIKI.collab.dataRoomDocumentEdited(fileId, update, key)
    }
  }

  /**
   * Choose the file people see first when they enter without a link to another one, or none with null.
   * Only what is there to be read: a document or an HTML file. Deleting the file clears it.
   */
  async setStartPage(
    room: DataRoomRow,
    person: DataRoomPerson,
    fileId: string | null
  ): Promise<void> {
    const key = this.roomKey(room)
    await WIKI.db.transaction(async (trx) => {
      let name: string | null = null
      // -> The room before the file, as everywhere else, or two changes could wait for each other
      await this.lock(trx, room.id)
      if (fileId) {
        // -> Held, so that the file cannot be deleted between being found and being named
        const [file] = await trx
          .select(this.fileColumns)
          .from(filesTable)
          .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
          .for('key share')
        if (!file) {
          throw fileNotFound()
        }
        if (file.kind !== 'document' && file.mimeType !== 'text/html') {
          throw new CustomError(
            'dataRoomStartPageKind',
            'Only a markdown or HTML file can be the start page.'
          )
        }
        name = this.fileName(file, key)
      }
      await trx.update(roomsTable).set({ startFileId: fileId }).where(eq(roomsTable.id, room.id))
      await this.log(
        room,
        key,
        person,
        name === null ? 'clearStartPage' : 'setStartPage',
        name === null ? {} : { file: name },
        trx
      )
    })
    WIKI.collab.dataRoomChanged(room.id)
  }

  /**
   * Change a file's text without an editor. A document changes for everybody who has it open, and what
   * others type meanwhile stays. An upload is stored anew. What either said before is kept for a day.
   *
   * @returns The file as it is now, the same one when there was nothing to change
   */
  async editFile(
    room: DataRoomRow,
    person: DataRoomPerson,
    fileId: string,
    change: DataRoomTextChange
  ): Promise<DataRoomFile> {
    const file = await this.getFile(room, fileId)
    if (!file) {
      throw fileNotFound()
    }
    let isChanged: boolean
    if (file.kind === 'document') {
      await WIKI.collab.flushDataRoomFile(fileId)
      if (!(await this.hasSpaceToWrite(room))) {
        throw roomFull()
      }
      isChanged = await this.editDocument(
        room,
        fileId,
        person,
        (text, updatedAt) => {
          const edits = textChangeEdits(text, updatedAt, change)
          assertEditedSize(
            Buffer.byteLength(text, 'utf8'),
            Buffer.byteLength(applyTextEdits(text, edits), 'utf8'),
            MAX_DOCUMENT_BYTES
          )
          return edits
        },
        // -> A whole new text always leaves a copy of the one it replaced
        { snapshot: 'content' in change }
      )
    } else {
      const key = this.roomKey(room)
      isChanged = await WIKI.db.transaction(async (trx) => {
        await this.lock(trx, room.id)
        return this.changeUpload(trx, room, key, person, fileId, async (upload) => {
          const limit = maxTextBytes()
          const text =
            upload.size <= limit ? plainTextOf(await this.wholeUpload(trx, key, upload)) : null
          if (text === null) {
            throw new CustomError(
              'dataRoomFileNotText',
              `Only a text file of up to ${sizeLabel(limit)} can be changed. Replace this one instead.`
            )
          }
          const edits = textChangeEdits(text, upload.updatedAt, change)
          const data = Buffer.from(applyTextEdits(text, edits), 'utf8')
          assertEditedSize(upload.size, data.length, limit)
          return data
        })
      })
    }
    const edited = await this.getFile(room, fileId)
    if (!edited) {
      throw fileNotFound()
    }
    if (isChanged) {
      await this.touch(room.id)
      await this.logEdited(room, person, edited)
      WIKI.collab.dataRoomChanged(room.id)
    }
    return edited
  }

  /**
   * Give an upload other bytes, and keep the ones it had for a day. The room's row has to be held.
   *
   * @param contentFor The bytes it is to have, from what is known of it as it is
   * @returns Whether they are any different
   */
  private async changeUpload(
    trx: any,
    room: DataRoomRow,
    key: Buffer,
    person: DataRoomPerson,
    fileId: string,
    contentFor: (file: StoredUpload) => Buffer | Promise<Buffer>
  ): Promise<boolean> {
    const [file] = await trx
      .select(this.fileColumns)
      .from(filesTable)
      .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
      .for('update')
    if (!file) {
      throw fileNotFound()
    }
    const data = await contentFor(file)
    const digest = digestOf(data)
    const sealedDigest = contextOf.file(fileId, 'digest')
    if (openBlob(key, file.digest, sealedDigest).toString('utf8') === digest) {
      return false
    }
    await this.assertSpaceFor(trx, room, file.size, data.length)
    await this.keepUpload(trx, room, file)
    await trx
      .update(filesTable)
      .set({
        contentId: await this.writeChunks(trx, key, fileId, data),
        size: data.length,
        digest: sealBlob(key, digest, sealedDigest),
        changedBy: sealBlob(key, JSON.stringify(person), contextOf.file(fileId, 'changedBy')),
        updatedAt: new Date()
      })
      .where(eq(filesTable.id, fileId))
    return true
  }

  /** Refuse to make a file larger than there is space for in the room, whose row has to be held. */
  private async assertSpaceFor(
    trx: any,
    room: DataRoomRow,
    before: number,
    after: number
  ): Promise<void> {
    if (after <= before) {
      return
    }
    const [held] = await trx
      .select({ bytes: sql<number>`coalesce(sum(${filesTable.size}), 0)::float8` })
      .from(filesTable)
      .where(eq(filesTable.roomId, room.id))
    if (held.bytes - before + after > this.settingsFor(room.siteId).maxRoomSize) {
      throw roomFull()
    }
  }

  /**
   * Make the bytes an upload has a recovery copy, as they are about to be replaced. They are not copied,
   * only said to belong to one.
   *
   * Every time, unlike a document's: an upload changes when somebody replaces it and not with every key.
   * Up to {@link MAX_SNAPSHOTS} of a file, and up to the size of a whole room for all of them. Past that
   * they are deleted instead, and the older copies stay.
   *
   * @param force Keep them regardless, as a restore does, which gives up another copy for this one
   */
  private async keepUpload(
    trx: any,
    room: DataRoomRow,
    file: StoredUpload,
    force = false
  ): Promise<void> {
    if (file.size < 1) {
      return
    }
    const ofContent = eq(chunksTable.contentId, file.contentId!)
    if (!force) {
      const [held] = await trx
        .select({
          count: sql<number>`(count(*) filter (where ${snapshotsTable.fileId} = ${file.id}))::int`,
          bytes: sql<number>`coalesce(sum(${snapshotsTable.size}), 0)::float8`
        })
        .from(snapshotsTable)
        .innerJoin(filesTable, eq(filesTable.id, snapshotsTable.fileId))
        .where(eq(filesTable.roomId, room.id))
      if (
        held.count >= MAX_SNAPSHOTS ||
        held.bytes + file.size > this.settingsFor(room.siteId).maxRoomSize
      ) {
        await trx.delete(chunksTable).where(ofContent)
        return
      }
    }
    const id = randomUUID()
    await trx.insert(snapshotsTable).values({
      id,
      fileId: file.id,
      contentId: file.contentId,
      size: file.size,
      digest: file.digest,
      writtenAt: file.updatedAt,
      createdAt: new Date()
    })
    await trx.update(chunksTable).set({ snapshotId: id }).where(ofContent)
  }

  /** All of an upload's bytes, for one small enough to be worked on whole. */
  private async wholeUpload(trx: any, key: Buffer, file: StoredUpload): Promise<Buffer> {
    const chunks: Buffer[] = []
    for await (const chunk of this.readChunks(key, file.contentId!, 0, file.size - 1, trx)) {
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }

  /** Delete a file, at once and for good. */
  async deleteFile(room: DataRoomRow, person: DataRoomPerson, fileId: string): Promise<boolean> {
    const file = await WIKI.db.transaction(async (trx) => {
      // -> Also so that nobody is replacing it meanwhile
      await this.lock(trx, room.id)
      const [deleted] = await trx
        .delete(filesTable)
        .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
        .returning({ id: filesTable.id, name: filesTable.name })
      return deleted
    })
    if (!file) {
      return false
    }
    const key = this.roomKey(room)
    await this.touch(room.id)
    await this.log(room, key, person, 'deleteFile', { file: this.fileName(file, key) })
    WIKI.collab.dataRoomFileDeleted(fileId)
    WIKI.collab.dataRoomChanged(room.id)
    return true
  }

  /**
   * A file's bytes, or part of them. Chunks are read and decrypted one at a time as the response
   * drains, so that a large file is never whole in memory. An upload's are those it had when `file` was
   * read, even if it is replaced meanwhile.
   */
  async readContent(
    room: DataRoomRow,
    file: Pick<DataRoomFile, 'id' | 'kind' | 'size' | 'contentId'>,
    selectRange?: (size: number) => ContentRangeSelection
  ): Promise<{
    size: number
    range: ContentRange | null | false
    body: Buffer | AsyncIterable<Buffer>
  }> {
    if (file.kind === 'document') {
      await WIKI.collab.flushDataRoomFile(file.id)
      const body = Buffer.from(await this.documentText(room, file.id), 'utf8')
      return { size: body.length, range: null, body }
    }
    const range = selectRange?.(file.size) ?? null
    if (range === false) {
      return { size: file.size, range, body: Buffer.alloc(0) }
    }
    const { start, end } = range ?? { start: 0, end: file.size - 1 }
    return {
      size: file.size,
      range,
      body: this.readChunks(this.roomKey(room), file.contentId!, start, end)
    }
  }

  private async *readChunks(
    key: Buffer,
    contentId: string,
    start: number,
    end: number,
    trx: any = WIKI.db
  ): AsyncIterable<Buffer> {
    for (let index = Math.floor(start / CHUNK_SIZE); index * CHUNK_SIZE <= end; index++) {
      const [chunk] = await trx
        .select({ data: chunksTable.data })
        .from(chunksTable)
        .where(and(eq(chunksTable.contentId, contentId), eq(chunksTable.index, index)))
      if (!chunk) {
        // -> Deleted while it was being read. The response is cut short, which its length gives away
        throw new Error('The file is gone.')
      }
      const offset = index * CHUNK_SIZE
      yield openBlob(key, chunk.data, contextOf.chunk(contentId, index)).subarray(
        Math.max(0, start - offset),
        end - offset + 1
      )
    }
  }

  // ----------------------------------------
  // Documents
  // ----------------------------------------

  /** The document its collaboration room starts from, or null for one nobody has typed into yet. */
  async loadDocument(room: DataRoomRow, fileId: string): Promise<Uint8Array | null> {
    const [row] = await WIKI.db
      .select({ state: filesTable.state })
      .from(filesTable)
      .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
    return row?.state
      ? new Uint8Array(openBlob(this.roomKey(room), row.state, contextOf.file(fileId, 'state')))
      : null
  }

  /**
   * Where a document's collaboration room keeps it.
   *
   * The data room is read again for every use rather than held on to: an editor can be open for hours,
   * and `rotateInstanceKey` changes what the row's key is wrapped under in the meantime.
   */
  documentStore(room: Pick<DataRoomRow, 'id'>, fileId: string): RoomStore {
    const current = async () => {
      const [row] = await WIKI.db.select().from(roomsTable).where(eq(roomsTable.id, room.id))
      return row
    }
    return {
      label: `data room document ${fileId}`,
      load: async () => {
        const row = await current()
        return row ? this.loadDocument(row, fileId) : null
      },
      persist: async ({ update, lastAuthor }) => {
        const row = await current()
        if (!row) {
          return { revisionDueAt: null }
        }
        const hasGrown = await this.persistDocument(
          row,
          fileId,
          update,
          lastAuthor ? (JSON.parse(lastAuthor) as DataRoomPerson) : null
        )
        // -> Asked as it is written, and not only as the socket opens: one can stay open for hours
        return { revisionDueAt: null, isFull: hasGrown && !(await this.hasSpaceToWrite(row)) }
      }
    }
  }

  /**
   * Whether documents in a room may still be written in: what they and their snapshots take up,
   * without the uploads, is below what the whole room may hold. Text gets nowhere near that by
   * itself, so this stops somebody filling the database through the editor and nobody else. Uploads
   * are left out of it, since a room full of files must not stop its notes from being edited.
   */
  async hasSpaceToWrite(room: DataRoomRow, executor: any = WIKI.db): Promise<boolean> {
    const files = executor
      .select({ id: filesTable.id })
      .from(filesTable)
      .where(eq(filesTable.roomId, room.id))
    const [states] = await executor
      .select({ bytes: sql<number>`coalesce(sum(octet_length(${filesTable.state})), 0)::float8` })
      .from(filesTable)
      .where(eq(filesTable.roomId, room.id))
    const [copies] = await executor
      .select({
        bytes: sql<number>`coalesce(sum(octet_length(${snapshotsTable.content})), 0)::float8`
      })
      .from(snapshotsTable)
      .where(inArray(snapshotsTable.fileId, files))
    return states!.bytes + copies!.bytes < this.settingsFor(room.siteId).maxRoomSize
  }

  async documentText(room: DataRoomRow, fileId: string): Promise<string> {
    const state = await this.loadDocument(room, fileId)
    return state ? textOf(state) : ''
  }

  /**
   * Write a collaboration room's document into its file.
   *
   * Merged into what is stored, under the file's row lock, because several instances may each have it
   * open. Both are applied to a fresh document and THAT is encoded, never `Y.mergeUpdates`: merging
   * keeps deleted text in the result, so a password somebody pasted and took out again would still be
   * in the database. Live notes merge, since they keep whole revisions anyway.
   *
   * @param person Who typed last, or null when nobody did
   * @returns Whether it takes up more than it did
   */
  async persistDocument(
    room: DataRoomRow,
    fileId: string,
    update: Uint8Array,
    person: DataRoomPerson | null
  ): Promise<boolean> {
    const key = this.roomKey(room)
    const written = await WIKI.db.transaction((trx) =>
      this.writeDocument(trx, key, fileId, person, (doc) => {
        Y.applyUpdate(doc, update)
        // -> A text that did not change may still be a document that did, and the next edit builds on it
        return true
      })
    )
    if (written && person) {
      await this.touch(room.id)
      await this.logEdited(room, person, { id: fileId, name: written.name })
    }
    return written?.hasGrown ?? false
  }

  /** Somebody edited a file. Logged once in a while each, and for an assistant apart from its owner. */
  private async logEdited(
    room: DataRoomRow,
    person: DataRoomPerson,
    file: Pick<DataRoomFile, 'id' | 'name'>
  ): Promise<void> {
    if (isLogDue(`edit:${file.id}:${person.id}:${person.via ?? ''}`, EDIT_LOG_INTERVAL_MS)) {
      await this.log(room, this.roomKey(room), person, 'editFile', { file: file.name })
    }
  }

  /**
   * Change a document's text from here rather than from an editor, and in every editor that has it open.
   *
   * @returns Whether there was anything to change
   */
  private async editDocument(
    room: DataRoomRow,
    fileId: string,
    person: DataRoomPerson,
    edits: (text: string, updatedAt: Date) => TextEdit[],
    options: { snapshot?: boolean } = {}
  ): Promise<boolean> {
    const key = this.roomKey(room)
    const update = await WIKI.db.transaction((trx) =>
      this.editDocumentIn(trx, key, fileId, person, edits, options)
    )
    if (!update) {
      return false
    }
    WIKI.collab.dataRoomDocumentEdited(fileId, update, key)
    return true
  }

  /**
   * The part of {@link editDocument} that is stored.
   *
   * @returns What to tell the editors that have it open, once this is committed, or null for no change
   */
  private async editDocumentIn(
    trx: any,
    key: Buffer,
    fileId: string,
    person: DataRoomPerson,
    edits: (text: string, updatedAt: Date) => TextEdit[],
    options: { snapshot?: boolean }
  ): Promise<Uint8Array | null> {
    let update: Uint8Array | null = null
    await this.writeDocument(
      trx,
      key,
      fileId,
      person,
      (doc, updatedAt) => {
        const text = doc.getText('content')
        const current = text.toString()
        const wanted = boundedEdits(current, edits(current, updatedAt))
        if (wanted.length < 1) {
          return false
        }
        const before = Y.encodeStateVector(doc)
        doc.transact(() => {
          // -> From the end, so that one replacement does not move the next
          for (const edit of wanted.toSorted((a, b) => b.index - a.index)) {
            text.delete(edit.index, edit.length)
            text.insert(edit.index, edit.insert)
          }
        })
        update = Y.encodeStateAsUpdate(doc, before)
        return true
      },
      { ...options, maxBytes: MAX_DOCUMENT_STATE_BYTES }
    )
    return update
  }

  /**
   * @param change Changes the document, and says whether it did. Nothing is written when it did not:
   *   renaming a file asks every document of the room whether it names that file, and most do not.
   * @param options.maxBytes Refuses to make it larger than this, with what Yjs keeps about every edit:
   *   thousands of small ones grow it although the text stays as long as it was. Left out for what was
   *   typed, which is held to it before it gets here (`RoomTarget.maxBytes`) and must not be lost.
   * @returns The document's name and whether it takes up more than it did, or null when it is gone.
   */
  private async writeDocument(
    trx: any,
    key: Buffer,
    fileId: string,
    person: DataRoomPerson | null,
    change: (doc: Y.Doc, updatedAt: Date) => boolean,
    { snapshot = false, maxBytes }: { snapshot?: boolean; maxBytes?: number } = {}
  ): Promise<{ name: string; hasGrown: boolean } | null> {
    const [file] = await trx
      .select()
      .from(filesTable)
      .where(eq(filesTable.id, fileId))
      .for('update')
    if (!file) {
      return null
    }
    const doc = new Y.Doc()
    const name = this.fileName(file, key)
    try {
      let previousBytes = 0
      if (file.state) {
        const previous = openBlob(key, file.state, contextOf.file(fileId, 'state'))
        previousBytes = previous.byteLength
        Y.applyUpdate(doc, previous)
      }
      const before = doc.getText('content').toString()
      if (!change(doc, file.updatedAt)) {
        return { name, hasGrown: false }
      }
      const after = doc.getText('content').toString()
      const state = Y.encodeStateAsUpdate(doc)
      const hasGrown = state.byteLength > previousBytes
      if (maxBytes && hasGrown && state.byteLength > maxBytes) {
        throw new CustomError(
          'dataRoomDocumentTooLarge',
          'This document has reached its largest size, with what is kept about every edit made to it. Continue in a new one.',
          413
        )
      }
      if (before !== after) {
        await this.takeSnapshot(trx, key, fileId, before, file.updatedAt, snapshot)
      }
      await trx
        .update(filesTable)
        .set({
          state: sealBlob(key, state, contextOf.file(fileId, 'state')),
          size: Buffer.byteLength(after, 'utf8'),
          ...(before !== after ? { updatedAt: new Date() } : {}),
          // -> Even where the text is stored already: another instance may have done it, not knowing who
          ...(person
            ? {
                changedBy: sealBlob(
                  key,
                  JSON.stringify(person),
                  contextOf.file(fileId, 'changedBy')
                )
              }
            : {})
        })
        .where(eq(filesTable.id, fileId))
      return { name, hasGrown }
    } finally {
      doc.destroy()
    }
  }

  /**
   * Keep what a document said before a change, at most every {@link SNAPSHOT_INTERVAL_MS} — before
   * rather than after, so that somebody clearing a document they just opened has not lost it.
   *
   * @param writtenAt When the document came to say it
   */
  private async takeSnapshot(
    trx: any,
    key: Buffer,
    fileId: string,
    content: string,
    writtenAt: Date,
    force: boolean
  ): Promise<void> {
    if (!content) {
      return
    }
    const [held] = await trx
      .select({
        count: sql<number>`count(*)::int`,
        bytes: sql<number>`coalesce(sum(octet_length(${snapshotsTable.content})), 0)::float8`
      })
      .from(snapshotsTable)
      .where(eq(snapshotsTable.fileId, fileId))
    const times = force ? 2 : 1
    if (held.count >= MAX_SNAPSHOTS * times || held.bytes >= MAX_SNAPSHOT_BYTES * times) {
      if (force) {
        throw new CustomError(
          'dataRoomSnapshotsFull',
          'This document has too many recovery copies to keep another one. A manager can clear them.',
          413
        )
      }
      return
    }
    if (!force) {
      const [latest] = await trx
        .select({ createdAt: snapshotsTable.createdAt })
        .from(snapshotsTable)
        .where(eq(snapshotsTable.fileId, fileId))
        .orderBy(desc(snapshotsTable.createdAt))
        .limit(1)
      if (latest && Date.now() - latest.createdAt.getTime() < SNAPSHOT_INTERVAL_MS) {
        return
      }
    }
    const id = randomUUID()
    await trx.insert(snapshotsTable).values({
      id,
      fileId,
      content: sealBlob(key, content, contextOf.snapshot(id)),
      writtenAt,
      // -> The clock the interval above is measured with, rather than the database's
      createdAt: new Date()
    })
  }

  private snapshotCutoff(): Date {
    return new Date(Date.now() - SNAPSHOT_TTL_HOURS * 60 * 60 * 1000)
  }

  /**
   * The recovery copies of a file from the last day, the newest first: with their text for a document,
   * and for an upload with what is known of it.
   *
   * @param since The requester's `rights.since`. Somebody who came in by a link is shown none whose
   *   text is from before the link was made: that may be exactly what was taken out of the file
   *   before anybody outside was let in. Judged by when the text was written and not by when the copy
   *   was made, which is seconds after somebody took it out.
   */
  async listSnapshots(room: DataRoomRow, fileId: string, since: Date | null) {
    const key = this.roomKey(room)
    const rows = await WIKI.db
      .select({
        id: snapshotsTable.id,
        content: snapshotsTable.content,
        contentId: snapshotsTable.contentId,
        size: snapshotsTable.size,
        createdAt: snapshotsTable.createdAt
      })
      .from(snapshotsTable)
      .innerJoin(filesTable, eq(filesTable.id, snapshotsTable.fileId))
      .where(
        and(
          eq(snapshotsTable.fileId, fileId),
          eq(filesTable.roomId, room.id),
          gt(snapshotsTable.createdAt, this.snapshotCutoff()),
          since ? gt(snapshotsTable.writtenAt, since) : undefined
        )
      )
      .orderBy(desc(snapshotsTable.createdAt))
    return rows.map((row) => {
      const content = row.content
        ? openBlob(key, row.content, contextOf.snapshot(row.id)).toString('utf8')
        : null
      return {
        id: row.id,
        content,
        contentId: row.contentId,
        size: content === null ? row.size! : Buffer.byteLength(content, 'utf8'),
        createdAt: row.createdAt.toISOString()
      }
    })
  }

  /** Put a file back to a snapshot. What it says now becomes a snapshot of its own first. */
  async restoreSnapshot(
    room: DataRoomRow,
    person: DataRoomPerson,
    fileId: string,
    snapshotId: string,
    since: Date | null
  ): Promise<boolean> {
    const snapshot = (await this.listSnapshots(room, fileId, since)).find(
      (row) => row.id === snapshotId
    )
    if (!snapshot) {
      return false
    }
    const { content, contentId } = snapshot
    if (content === null) {
      if (!(await this.restoreUpload(room, person, fileId, snapshotId, contentId!))) {
        return false
      }
    } else {
      await WIKI.collab.flushDataRoomFile(fileId)
      await this.editDocument(room, fileId, person, (text) => replacementEdit(text, content), {
        snapshot: true
      })
    }
    const file = await this.getFile(room, fileId)
    if (file) {
      await this.log(room, this.roomKey(room), person, 'restoreFile', { file: file.name })
      WIKI.collab.dataRoomChanged(room.id)
    }
    return true
  }

  /** Have an upload and one of its snapshots trade places: the bytes of neither are written again. */
  private async restoreUpload(
    room: DataRoomRow,
    person: DataRoomPerson,
    fileId: string,
    snapshotId: string,
    contentId: string
  ): Promise<boolean> {
    const key = this.roomKey(room)
    return WIKI.db.transaction(async (trx) => {
      await this.lock(trx, room.id)
      const [file] = await trx
        .select(this.fileColumns)
        .from(filesTable)
        .where(and(eq(filesTable.id, fileId), eq(filesTable.roomId, room.id)))
        .for('update')
      const [snapshot] = await trx
        .select()
        .from(snapshotsTable)
        .where(eq(snapshotsTable.id, snapshotId))
        .for('update')
      if (!file || !snapshot) {
        // -> Deleted, cleared or restored by somebody else since it was listed
        return false
      }
      await this.assertSpaceFor(trx, room, file.size, snapshot.size!)
      // -> Before the snapshot goes, which takes with it whatever bytes are still its own
      await trx
        .update(chunksTable)
        .set({ snapshotId: null })
        .where(eq(chunksTable.contentId, contentId))
      await trx.delete(snapshotsTable).where(eq(snapshotsTable.id, snapshotId))
      await this.keepUpload(trx, room, file, true)
      await trx
        .update(filesTable)
        .set({
          contentId,
          size: snapshot.size!,
          digest: snapshot.digest,
          changedBy: sealBlob(key, JSON.stringify(person), contextOf.file(fileId, 'changedBy')),
          updatedAt: new Date()
        })
        .where(eq(filesTable.id, fileId))
      await this.touch(room.id, trx)
      return true
    })
  }

  /** Delete the snapshots of one file, or of every file in the room. */
  async clearSnapshots(room: DataRoomRow, person: DataRoomPerson, fileId?: string): Promise<void> {
    const inScope = inArray(
      snapshotsTable.fileId,
      WIKI.db
        .select({ id: filesTable.id })
        .from(filesTable)
        .where(and(eq(filesTable.roomId, room.id), fileId ? eq(filesTable.id, fileId) : undefined))
    )
    // -> What was just taken out of a document becomes a copy as the document is stored, so that first
    await WIKI.collab.flushDataRoom(room.id)
    const clearedAt = new Date()
    await WIKI.db.delete(snapshotsTable).where(inScope)
    /*
      A document open on another instance may have been changed in the last few seconds too, and is
      stored there, copy and all, after this. Cleared once more when it must have been: only copies of
      what a document said before now, so that what is written from here on keeps its own. Of an upload
      nothing is on its way: one replaced from here on keeps its copy too.
    */
    setTimeout(async () => {
      try {
        await WIKI.db
          .delete(snapshotsTable)
          .where(
            and(
              inScope,
              isNotNull(snapshotsTable.content),
              lte(snapshotsTable.writtenAt, clearedAt)
            )
          )
      } catch (err: any) {
        WIKI.logger.warn(
          `Could not finish clearing the recovery copies of data room ${room.id}: ${err.message}`
        )
      }
    }, PERSIST_MAX_WAIT + 2000).unref()
    await this.log(room, this.roomKey(room), person, 'clearHistory')
  }

  // ----------------------------------------
  // The room's own log
  // ----------------------------------------

  private async touch(roomId: string, trx: any = WIKI.db): Promise<void> {
    await trx
      .update(roomsTable)
      .set({ lastActivityAt: new Date() })
      .where(eq(roomsTable.id, roomId))
  }

  private async log(
    room: Pick<DataRoomRow, 'id'>,
    key: Buffer,
    person: DataRoomPerson,
    action: ActivityAction,
    detail: Record<string, string | null> = {},
    trx: any = WIKI.db
  ): Promise<void> {
    const id = randomUUID()
    try {
      await trx.insert(activityTable).values({
        id,
        roomId: room.id,
        entry: sealBlob(key, JSON.stringify({ person, action, detail }), contextOf.activity(id))
      })
    } catch (err: any) {
      // -> 23503 is the room deleted meanwhile, which took its log with it
      if ((err.cause ?? err).code !== '23503' || trx !== WIKI.db) {
        throw err
      }
    }
  }

  /** Somebody opened the room. Logged once an hour each, since a page reload is an opening too. */
  async recordOpened(
    room: DataRoomRow,
    person: DataRoomPerson,
    rights: DataRoomRights
  ): Promise<void> {
    if (!isLogDue(`open:${room.id}:${person.id}:${person.via ?? ''}`, OPEN_LOG_INTERVAL_MS)) {
      return
    }
    if (rights.guestId) {
      await WIKI.db
        .update(guestsTable)
        .set({ lastSeenAt: new Date() })
        .where(eq(guestsTable.id, rights.guestId))
    }
    await this.log(room, this.roomKey(room), person, 'open')
  }

  /** The blocks of the room's site, those a document in a room cannot use among the disabled ones. */
  async listBlocks(room: DataRoomRow) {
    const blocks = await WIKI.models.blocks.getSiteBlocks(room.siteId)
    return blocks.map((block) => ({
      ...block,
      isEnabled: block.isEnabled && !EXCLUDED_BLOCKS.has(block.block)
    }))
  }

  async listActivity(room: DataRoomRow) {
    const key = this.roomKey(room)
    const rows = await WIKI.db
      .select()
      .from(activityTable)
      .where(eq(activityTable.roomId, room.id))
      .orderBy(desc(activityTable.createdAt))
      .limit(MAX_LISTED_ACTIVITY)
    return rows.map((row) => ({
      id: row.id,
      ...(JSON.parse(openBlob(key, row.entry, contextOf.activity(row.id)).toString('utf8')) as {
        person: DataRoomPerson
        action: ActivityAction
        detail: Record<string, string | null>
      }),
      createdAt: row.createdAt.toISOString()
    }))
  }

  // ----------------------------------------
  // The installation
  // ----------------------------------------

  /**
   * Every room on the wiki, for an administrator: its name and who has access, and nothing that is in
   * it. A room this instance cannot decrypt is listed without its name and labels.
   */
  async listAll() {
    const rooms = await WIKI.db
      .select({ room: roomsTable, creatorName: usersTable.name })
      .from(roomsTable)
      .leftJoin(usersTable, eq(usersTable.id, roomsTable.creatorId))
      .orderBy(desc(roomsTable.lastActivityAt))
    const sizes = new Map(
      (
        await WIKI.db
          .select({
            roomId: filesTable.roomId,
            size: sql<string>`sum(${filesTable.size})`,
            files: sql<string>`count(*)`
          })
          .from(filesTable)
          .groupBy(filesTable.roomId)
      ).map((row) => [row.roomId, { size: Number(row.size), files: Number(row.files) }])
    )
    const members = await WIKI.db
      .select({
        roomId: membersTable.roomId,
        userId: membersTable.userId,
        groupId: membersTable.groupId,
        role: membersTable.role,
        name: sql<string>`coalesce(${usersTable.name}, ${groupsTable.name}, '')`
      })
      .from(membersTable)
      .leftJoin(usersTable, eq(usersTable.id, membersTable.userId))
      .leftJoin(groupsTable, eq(groupsTable.id, membersTable.groupId))
      .orderBy(asc(membersTable.createdAt))
    const passes = await WIKI.db.select().from(passesTable).orderBy(asc(passesTable.createdAt))
    return rooms.map(({ room, creatorName }) => {
      let key: Buffer | null = null
      try {
        key = this.roomKey(room)
      } catch {
        // -> Logged where it was refused; the row is still there to be deleted
      }
      return {
        id: room.id,
        siteId: room.siteId,
        name: key ? this.roomName(room, key) : null,
        creator: room.creatorId ? { id: room.creatorId, name: creatorName ?? '' } : null,
        members: members
          .filter((member) => member.roomId === room.id)
          .map((member) => ({
            kind: member.userId ? ('user' as const) : ('group' as const),
            id: (member.userId ?? member.groupId)!,
            name: member.name,
            role: member.role as DataRoomRole
          })),
        passes: passes
          .filter((pass) => pass.roomId === room.id)
          .map((pass) => ({
            id: pass.id,
            hasPassword: pass.passwordHash !== null,
            label: key
              ? openBlob(key, pass.label, contextOf.passLabel(pass.id)).toString('utf8')
              : null,
            role: pass.role as DataRoomRole
          })),
        files: sizes.get(room.id)?.files ?? 0,
        size: sizes.get(room.id)?.size ?? 0,
        createdAt: room.createdAt.toISOString(),
        lastActivityAt: room.lastActivityAt.toISOString(),
        expiresAt: room.expiresAt?.toISOString() ?? null
      }
    })
  }

  /**
   * The accounts that are the only manager of a room, and how many rooms each. Deleting one leaves a
   * room nobody can manage any more, not even an administrator.
   */
  async soleManagers(): Promise<Map<string, number>> {
    const rows = await WIKI.db
      .select({ roomId: membersTable.roomId, userId: membersTable.userId })
      .from(membersTable)
      .where(and(eq(membersTable.role, 'manager'), isNotNull(membersTable.userId)))
    const byRoom = Map.groupBy(rows, (row) => row.roomId)
    const counts = new Map<string, number>()
    for (const managers of byRoom.values()) {
      if (managers.length === 1) {
        const userId = managers[0]!.userId!
        counts.set(userId, (counts.get(userId) ?? 0) + 1)
      }
    }
    return counts
  }

  /**
   * Tell the managers of the rooms about to expire, {@link EXPIRY_NOTICE_DAYS} before. Not for a room
   * created with less time than that, whose manager has only just chosen when it ends.
   */
  async notifyExpiring(): Promise<void> {
    const now = Date.now()
    const rooms = await WIKI.db
      .select()
      .from(roomsTable)
      .where(
        and(
          gt(roomsTable.expiresAt, new Date(now)),
          lt(roomsTable.expiresAt, new Date(now + EXPIRY_NOTICE_DAYS[0] * DAY_MS))
        )
      )
    for (const room of rooms) {
      const left = room.expiresAt!.getTime() - now
      const days = EXPIRY_NOTICE_DAYS.findLast((threshold) => left < threshold * DAY_MS)!
      const lifetime = room.expiresAt!.getTime() - room.createdAt.getTime()
      if (
        lifetime <= (days + 1) * DAY_MS ||
        (room.expiryNoticeDays !== null && room.expiryNoticeDays <= days)
      ) {
        continue
      }
      // -> Claimed before it is sent, so that two instances running this never both do
      const claimed = await WIKI.db
        .update(roomsTable)
        .set({ expiryNoticeDays: days })
        .where(
          and(
            eq(roomsTable.id, room.id),
            or(isNull(roomsTable.expiryNoticeDays), gt(roomsTable.expiryNoticeDays, days))
          )
        )
      if (!claimed.rowCount) {
        continue
      }
      const managers = await WIKI.db
        .select({ userId: membersTable.userId })
        .from(membersTable)
        .where(and(eq(membersTable.roomId, room.id), eq(membersTable.role, 'manager')))
      await WIKI.models.notifications.emit('dataroom:expiring', {
        siteId: room.siteId,
        actorId: null,
        data: {
          variant: days === 1 ? 'day' : 'week',
          dataRoom: { id: room.id, key: room.key }
        },
        recipients: managers.map((manager) => manager.userId!)
      })
    }
  }

  /**
   * Delete what has run out: expired rooms and upload tokens, and snapshots older than a day. Hourly, from
   * `tasks/simple/purge-expired-data-rooms.ts`, on every site and regardless of whether data rooms are
   * still switched on there. Needs no key.
   *
   * @returns How many rooms were deleted
   */
  async purgeExpired(): Promise<number> {
    await WIKI.db.delete(snapshotsTable).where(lt(snapshotsTable.createdAt, this.snapshotCutoff()))
    await WIKI.db.delete(uploadTokensTable).where(lte(uploadTokensTable.expiresAt, new Date()))
    const rooms = await WIKI.db
      .select({ id: roomsTable.id })
      .from(roomsTable)
      .where(lt(roomsTable.expiresAt, new Date()))
    for (const room of rooms) {
      await this.delete(room.id)
    }
    return rooms.length
  }

  /**
   * Move every room to the instance key this process was supplied with — the `rotate-data-rooms-key`
   * command. Only room keys are encrypted again; what is in the rooms is not touched, and open ones
   * carry on.
   *
   * The setting changes first, on its own: creating a room reads it under a share lock, so once it has
   * changed no room can be created under the old key, and those found below are all there are. Run again
   * after being interrupted, it picks up the rooms that were left; with nothing left it does nothing.
   */
  async rotateInstanceKey(): Promise<{
    keyId: string
    previousKeyId: string
    rooms: number
    removedStoredKey: boolean
  }> {
    const keyId = preferredKeyId()
    if (!keyId) {
      throw new Error('No key was supplied: DATA_ROOMS_KEY_FILE is not set.')
    }
    const { settings, previousKeyId } = await WIKI.db.transaction(async (trx) => {
      const [row] = await trx
        .select({ value: settingsTable.value })
        .from(settingsTable)
        .where(eq(settingsTable.key, 'dataRooms'))
        .for('update')
      const settings = (row?.value ?? {}) as DataRoomKeySettings
      await trx
        .insert(settingsTable)
        .values({ key: 'dataRooms', value: { ...settings, activeKeyId: keyId } })
        .onConflictDoUpdate({
          target: settingsTable.key,
          set: { value: { ...settings, activeKeyId: keyId } }
        })
      return { settings, previousKeyId: settings.activeKeyId ?? '' }
    })

    let moved = 0
    const rooms = await WIKI.db
      .select({ id: roomsTable.id })
      .from(roomsTable)
      .where(ne(roomsTable.instanceKeyId, keyId))
    for (const { id } of rooms) {
      await WIKI.db.transaction(async (trx) => {
        const [room] = await trx
          .select()
          .from(roomsTable)
          .where(eq(roomsTable.id, id))
          .for('update')
        if (!room || room.instanceKeyId === keyId) {
          return
        }
        const key = openBlob(
          instanceKey(room.instanceKeyId, settings),
          room.wrappedKey,
          contextOf.roomKey(id)
        )
        await trx
          .update(roomsTable)
          .set({
            wrappedKey: sealBlob(instanceKey(keyId, settings), key, contextOf.roomKey(id)),
            instanceKeyId: keyId
          })
          .where(eq(roomsTable.id, id))
        moved++
      })
    }

    const left = await WIKI.db.$count(roomsTable, ne(roomsTable.instanceKeyId, keyId))
    if (left > 0) {
      throw new Error(`${left} data room(s) are still under another key. Run the command again.`)
    }
    if (settings.storedKey) {
      await WIKI.db
        .update(settingsTable)
        .set({ value: { activeKeyId: keyId } })
        .where(eq(settingsTable.key, 'dataRooms'))
    }
    WIKI.events.outbound.emit('reloadConfig')
    return { keyId, previousKeyId, rooms: moved, removedStoredKey: Boolean(settings.storedKey) }
  }
}

/** A password for a pass: 20 characters nobody misreads, in groups, about 98 bits. */
function generatePassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('')
  )
  return groups.join('-')
}

/** A new document holding this text, as its room stores one. */
function documentFrom(text: string): Uint8Array {
  const doc = new Y.Doc()
  doc.getText('content').insert(0, text)
  const state = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return state
}

function textOf(state: Uint8Array): string {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, state)
  const text = doc.getText('content').toString()
  doc.destroy()
  return text
}

export const dataRooms = new DataRooms()
