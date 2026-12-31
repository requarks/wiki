import { randomInt, randomUUID } from 'node:crypto'

import { and, count, desc, eq, gt, ilike, inArray, lt, ne, notExists, sql } from 'drizzle-orm'
import * as Y from 'yjs'

import {
  liveNoteImages as imagesTable,
  liveNoteLegacyRefs as legacyRefsTable,
  liveNoteRevisions as revisionsTable,
  liveNotes as liveNotesTable,
  users as usersTable
} from '../db/schema.ts'
import { CustomError, NOTE_IMAGES_FOLDER } from '../helpers/common.ts'
import { detectImageMime, detectSvg, svgMimeType } from '../helpers/images.ts'

import type { AccessActor } from './groups.ts'

type Executor = typeof WIKI.db | Parameters<Parameters<typeof WIKI.db.transaction>[0]>[0]

/**
 * Escape the LIKE wildcards `%` and `_` (and the escape character itself) so that a filter is matched
 * literally. The same as `models/users.ts` has.
 */
function escapeLikePattern(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

/**
 * What a note's URL is made of: `/n/<key>`. A generated key is {@link KEY_LENGTH} characters of the
 * alphabet; a key somebody picks is up to {@link MAX_KEY_LENGTH} letters, digits, hyphens and
 * underscores — the alphabet of a HedgeDoc note's URL, which an imported note keeps.
 *
 * **Never an underscore first.** That is what leaves `/sites/:siteId/notes/_access` and `_resolve`
 * free of any note: no key can be either of them.
 */
const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-'
export const KEY_LENGTH = 24
export const MAX_KEY_LENGTH = 64
export const KEY_PATTERN = /^[A-Za-z0-9-][A-Za-z0-9_-]{0,63}$/

/** The longest old name a note can be found under — see `liveNoteLegacyRefs`. */
export const MAX_REF_LENGTH = 255

/**
 * The shortest gap between two revisions of a note while it is being written.
 *
 * A revision is a whole copy of the note, so one per keystroke — or per persist, every couple of
 * seconds — would bury the history the dialog is there to make readable. The last participant leaving
 * takes one regardless, so a session always ends on a revision.
 */
export const REVISION_INTERVAL_MS = 5 * 60 * 1000

/**
 * How many revisions one interval may hold. The last participant leaving takes one regardless of the
 * interval, so opening a note, typing and closing it over and over would otherwise add a copy each time:
 * past this many, the newest is replaced instead.
 */
const REVISIONS_PER_INTERVAL = 3

/** How much space a note's revisions may take, as stored. The oldest go once they come to more. */
const MAX_REVISION_BYTES = 50 * 1024 * 1024

/**
 * The extension an image added to a note is stored under, by what its bytes are. The formats a
 * browser draws inline, and nothing else: a note's images go into its text as `![](…)`.
 */
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  [svgMimeType]: 'svg'
}

/**
 * How long a note may sit empty before {@link LiveNotes.purgeUntouched} takes it: long enough that
 * one made for a meeting tomorrow is still there for it, short enough that a mistyped URL leaves
 * nothing behind for long.
 */
export const UNTOUCHED_NOTE_TTL_HOURS = 24

/** How many untouched notes one sweep deletes. Whatever is left over goes on the next. */
const PURGE_BATCH_SIZE = 500

/** How many revisions the dialog is given. The newest, since that is the end it is read from. */
const MAX_LISTED_REVISIONS = 500

/**
 * How large a note may grow, with what Yjs keeps about every edit: what one message to its room can
 * carry (`maxPayload` in `index.ts`), or a browser that was away could never send it back.
 */
export const MAX_NOTE_STATE_BYTES = 5 * 1024 * 1024

/**
 * What a note lets everybody but its owners do -- see {@link LiveNotes.rightsFor}. `editable` is the
 * default: holding the key is enough to read and write.
 */
export const LIVE_NOTE_ACCESS = ['editable', 'locked', 'private'] as const
export type LiveNoteAccess = (typeof LIVE_NOTE_ACCESS)[number]

/**
 * Who is asking about a note: the account, when there is one, and the groups and group-wide
 * permissions it acts with -- `groups.actorForRequest`.
 */
export interface NoteRequester {
  /** Null for a guest. */
  userId: string | null
  actor: AccessActor
}

/**
 * What a requester may do with a site's live notes at all, before any one note is asked about:
 * `read:notes` and `write:notes`. See {@link LiveNotes.permissionsFor}.
 */
export interface NotePermissions {
  read: boolean
  write: boolean
}

/** What one requester may do with one note. */
export interface NoteRights {
  /** Change its access, and delete it: its creator, and `manage:system`. */
  manage: boolean
  read: boolean
  write: boolean
}

export interface LiveNoteSummary {
  id: string
  siteId: string
  key: string
  title: string
  access: LiveNoteAccess
  creatorId: string | null
  lastEditorId: string | null
  createdAt: Date
  /** When somebody last typed into it. */
  updatedAt: Date
}

/** A note as the spam review lists it — see {@link LiveNotes.listForReview}. */
export interface ReviewNote {
  id: string
  key: string
  title: string
  /** The first lines of the content, from {@link excerptOf}. */
  excerpt: string
  createdAt: string
  updatedAt: string
  /** Who created it, with the address the report needs. Null once that account is deleted. */
  creator: { id: string; name: string; email: string; isActive: boolean } | null
}

/** A person a note names, as the API answers with one. */
export interface NotePerson {
  id: string
  name: string
}

/**
 * A note as the API describes it: the summary, with its creator and last editor named, and what the
 * account asking may do with it -- which the editor needs to know before the room would tell it.
 */
export interface LiveNoteDescription {
  id: string
  key: string
  title: string
  access: LiveNoteAccess
  canManage: boolean
  canWrite: boolean
  createdAt: string
  updatedAt: string
  /** Who created it. Null once that account is deleted. */
  creator: NotePerson | null
  /** Who typed into it last. Null for a note nobody has typed into yet, or a deleted account. */
  lastEditor: NotePerson | null
}

export interface PersistResult {
  /**
   * When the next revision falls due, if what is stored now differs from the last revision and was
   * not taken as one. The room arranges to persist again at that moment, so that a note somebody
   * stops typing into in the middle of an interval still gets its revision without waiting for the
   * room to close.
   */
  revisionDueAt: number | null
}

/**
 * The note's title: its first heading, the way HedgeDoc names a note.
 *
 * Any level, and the first one found rather than the first line, since a note often opens with
 * something other than its heading. Front matter and fenced code are not looked inside — a `#`
 * comment in a shell snippet is not a title.
 */
export function titleOf(content: string): string {
  let fence: string | null = null
  // -> The line endings markdown-it reads, a lone `\r` included
  for (const line of content.split(/\r\n?|\n/)) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fenceMatch) {
      if (fence === null) {
        fence = fenceMatch[1][0]
      } else if (fenceMatch[1][0] === fence) {
        fence = null
      }
      continue
    }
    if (fence !== null) {
      continue
    }
    // -> Only a pattern with one way to match: the trailing spaces and closing `#`s are taken off
    //    by trimEnd and headingText, since a regex that also has to decide where they begin
    //    backtracks polynomially on a long run of spaces ending in a character `.` does not match
    //    (U+2028, say).
    const heading = /^\s{0,3}#{1,6}\s+(\S.*)$/.exec(line.trimEnd())
    if (heading) {
      const text = headingText(heading[1])
      if (text) {
        return text.slice(0, 255)
      }
    }
  }
  return ''
}

/** How many lines of a note the spam review shows before the moderator opens the rest. */
const EXCERPT_LINES = 4
/** And how many characters of them at most, since spam is as often one long line. */
const EXCERPT_CHARS = 400
/** How much of the content is read from the database to cut an excerpt from. */
const EXCERPT_SOURCE_CHARS = 2000

/**
 * The first few lines of a note that say anything, for the spam review's listing: blank lines
 * skipped, and the opening heading too when it is what the title already says, so the excerpt is
 * spent on what follows it. Cut at {@link EXCERPT_LINES} lines or {@link EXCERPT_CHARS} characters.
 */
export function excerptOf(content: string, title: string): string {
  const lines: string[] = []
  for (const line of content.split('\n')) {
    const text = line.trim()
    if (!text || (lines.length === 0 && title && titleOf(text) === title)) {
      continue
    }
    lines.push(text)
    if (lines.length >= EXCERPT_LINES) {
      break
    }
  }
  const excerpt = lines.join('\n')
  return excerpt.length > EXCERPT_CHARS ? `${excerpt.slice(0, EXCERPT_CHARS)}…` : excerpt
}

/**
 * An ATX heading's text with its trailing whitespace and closing sequence removed. The closing `#`s
 * count only after whitespace, or as the whole of it, so `C#` keeps its `#`. Linear on purpose: this
 * runs on text any note writer controls. Mirrored by `headingText` in the frontend's
 * `stores/liveNote.js`.
 */
function headingText(raw: string): string {
  const text = raw.trimEnd()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') {
    end--
  }
  if (end === 0) {
    return ''
  }
  if (end < text.length && /\s/.test(text[end - 1])) {
    return text.slice(0, end).trimEnd()
  }
  return text
}

/**
 * Live notes model
 *
 * A live note is a markdown document edited together in real time, reached at `/n/<key>` by whoever
 * holds the URL and may use live notes on the site. It is deliberately NOT a page: it has no place in
 * the tree, no render and no save. Two permissions say who may use notes at all — `read:notes` to open
 * one and follow it as it is written, `write:notes` to create one and write in it — and they are page
 * rules about the site rather than any path, asked in the site's primary locale since a note has no
 * locale of its own ({@link LiveNotes.permissionsFor}). Past that, the URL is the whole of a note's
 * access control, which is why a generated key is 24 characters drawn from a cryptographic source —
 * about 143 bits, nothing anybody guesses.
 *
 * **A guest may read, never write.** Granted `read:notes`, the guests group can open a note from its
 * link and watch it change; `write:notes` is not among what that group may hold (`GUEST_ROLES`), and
 * {@link LiveNotes.permissionsFor} refuses writing to a requester with no account whatever the rules
 * say, since a note records who wrote into it.
 *
 * **A key may also be picked**, by visiting `/n/<key>` for one no note on the site has yet
 * ({@link LiveNotes.create} with `key`). That trades the guarantee above for a name people can read
 * out — `tools-update-202608` is a credential anybody can guess — and a note that needs keeping to its
 * participants is one its creator locks or makes private.
 *
 * **The collaboration room is what writes it.** Every other room is a scratch space that empties when
 * its last participant leaves; a note's room instead persists its document as it changes, and starts
 * from what it persisted. See `core/collab.ts`, which calls {@link LiveNotes.persist} on a debounce and
 * once more on the way out, and {@link LiveNotes.loadState} to seed itself.
 *
 * **The stored state is the Yjs document, not the text.** A client that drops off holds the document as
 * it last saw it and pushes its offline edits back on reconnecting, so the room it reconnects to must
 * hold the SAME document — seeding one afresh from the text would be a second, unrelated set of
 * insertions, and merging the two duplicates the note. `content` and `title` are read off the document
 * on every write so that nothing else has to decode a CRDT.
 *
 * **Several instances may hold the note open at once**, each with a room and each persisting, so a
 * write merges into what is stored rather than replacing it — merging Yjs updates is idempotent — and
 * whether to take a revision is decided under the note's row lock, against the revisions table rather
 * than anything one instance remembers.
 *
 * **An image added to a note is uploaded the moment it is added** ({@link LiveNotes.addImage}), since
 * there is no save to upload it on. It is an ordinary asset, stored and served wherever the site keeps
 * its images, but in the hidden `n` folder under a random name (`NOTE_IMAGES_FOLDER`): out of the File
 * Manager and every listing, and loaded by anybody who may read the site's notes and has its URL —
 * the same footing as the note itself. `liveNoteImages` lists each note's, and deleting the note deletes them.
 *
 * Publishing a note as a page is done by the browser (`publishToPage` in `LiveNote.vue`), from
 * `content`, through the ordinary page and asset routes.
 */
class LiveNotes {
  /**
   * Whether a site offers live notes: `features.liveNotes`, which needs `collaborativeEditing` as well,
   * since a note is nothing but a collaboration room that keeps its contents.
   */
  isEnabled(siteId: string): boolean {
    const features = WIKI.sites[siteId]?.config?.features
    return Boolean(features?.liveNotes && features?.collaborativeEditing)
  }

  /** Whether `key` has the shape of a note key — checked before anything is looked up with it. */
  isValidKey(key: string): boolean {
    return KEY_PATTERN.test(key)
  }

  /** A fresh key, from `crypto` rather than `Math.random`: the key is the only thing guarding the note. */
  generateKey(): string {
    let key = ''
    for (let index = 0; index < KEY_LENGTH; index++) {
      key += KEY_ALPHABET[randomInt(KEY_ALPHABET.length)]
    }
    return key
  }

  /**
   * Create an empty note. Nothing is stored in it until somebody types.
   *
   * @param key The key to create it under, when its creator picked one; a key a note on the site
   *   already has is refused with 409 `noteExists`, never answered with that note.
   */
  async create({
    siteId,
    creatorId,
    key
  }: {
    siteId: string
    creatorId: string
    key?: string
  }): Promise<LiveNoteSummary> {
    if (key !== undefined && !this.isValidKey(key)) {
      throw new CustomError(
        'noteKeyInvalid',
        `A note key is 1 to ${MAX_KEY_LENGTH} letters, digits, hyphens and underscores, and does not start with an underscore.`,
        400
      )
    }
    // -> An old URL of an imported note is that note's, as much as its key is: a note created under
    //    it would take the URL over, since a key is looked up before a ref
    if (key !== undefined && (await this.getByRef(siteId, key))) {
      throw new CustomError('noteExists', 'A note with this key already exists.', 409)
    }
    /*
      A collision on 143 bits does not happen, but the unique index is what would say so, and a retry
      costs one line. 23505 is that index: the key is the only unique column being written. A picked
      key colliding is two people asking for the same name, and the second one is told so.
    */
    for (let attempt = 0; ; attempt++) {
      try {
        const [note] = await WIKI.db
          .insert(liveNotesTable)
          .values({ siteId, key: key ?? this.generateKey(), creatorId })
          .returning()
        return this.summarize(note)
      } catch (err: any) {
        if ((err.cause ?? err).code !== '23505') {
          throw err
        }
        if (key !== undefined) {
          throw new CustomError('noteExists', 'A note with this key already exists.', 409)
        }
        if (attempt >= 2) {
          throw err
        }
      }
    }
  }

  async getByKey(siteId: string, key: string): Promise<LiveNoteSummary | null> {
    if (!this.isValidKey(key)) {
      return null
    }
    const [note] = await WIKI.db
      .select()
      .from(liveNotesTable)
      .where(and(eq(liveNotesTable.siteId, siteId), eq(liveNotesTable.key, key)))
      .limit(1)
    return note ? this.summarize(note) : null
  }

  /**
   * The note an imported note's old name refers to — see `liveNoteLegacyRefs`. Only the refs: ask
   * {@link LiveNotes.getByKey} first, since a key wins over a ref.
   */
  async getByRef(siteId: string, ref: string): Promise<LiveNoteSummary | null> {
    if (!ref || ref.length > MAX_REF_LENGTH) {
      return null
    }
    const [row] = await WIKI.db
      .select({ note: liveNotesTable })
      .from(legacyRefsTable)
      .innerJoin(liveNotesTable, eq(liveNotesTable.id, legacyRefsTable.noteId))
      .where(and(eq(legacyRefsTable.siteId, siteId), eq(legacyRefsTable.ref, ref)))
      .limit(1)
    return row ? this.summarize(row.note) : null
  }

  /**
   * How many notes exist across every site, for the admin dashboard.
   *
   * A count and nothing else, so no key leaves the table. Includes notes nobody has typed in yet,
   * until `purgeUntouched` removes them.
   */
  async countAll(): Promise<number> {
    return WIKI.db.$count(liveNotesTable)
  }

  /**
   * A page of the notes one account created on a site, newest first, for the My Notes tab at `/_notes`.
   *
   * The one listing that carries keys, and only because every note in it is the caller's own: its
   * creator holds the key already and can do everything with the note anyway. A listing of anybody
   * else's notes would hand out the credential, which is why nothing else lists them.
   *
   * @param filter Matched literally against the title, case-insensitively.
   */
  async listByCreator({
    siteId,
    creatorId,
    filter = '',
    page = 1,
    limit = 20
  }: {
    siteId: string
    creatorId: string
    filter?: string
    page?: number
    limit?: number
  }): Promise<{ total: number; notes: LiveNoteSummary[] }> {
    const conditions = [eq(liveNotesTable.siteId, siteId), eq(liveNotesTable.creatorId, creatorId)]
    if (filter) {
      conditions.push(ilike(liveNotesTable.title, `%${escapeLikePattern(filter)}%`))
    }
    const where = and(...conditions)
    const [totals] = await WIKI.db.select({ total: count() }).from(liveNotesTable).where(where)
    const rows = await WIKI.db
      .select()
      .from(liveNotesTable)
      .where(where)
      .orderBy(desc(liveNotesTable.createdAt), desc(liveNotesTable.id))
      .limit(limit)
      .offset((page - 1) * limit)
    return { total: totals?.total ?? 0, notes: rows.map((row) => this.summarize(row)) }
  }

  /**
   * A page of every note on a site that has anything in it, newest first, for the spam review
   * (Admin → Utilities, `manage:system` only).
   *
   * The exception to keys never being listed beyond their creator's own: `manage:system` is already an
   * owner of every note (`rightsFor`), so there is nothing here it could not open anyway, and a
   * moderator who cannot see where a note lives cannot judge it. Empty notes are left out — they
   * carry no spam, and `purgeUntouched` takes the untouched ones within a day.
   *
   * Only the head of each note's content is read, for {@link excerptOf}; the whole is
   * {@link getForReview}'s, one note at a time.
   */
  async listForReview({
    siteId,
    page = 1,
    limit = 25
  }: {
    siteId: string
    page?: number
    limit?: number
  }): Promise<{ total: number; notes: ReviewNote[] }> {
    const where = and(eq(liveNotesTable.siteId, siteId), ne(liveNotesTable.content, ''))
    const [totals] = await WIKI.db.select({ total: count() }).from(liveNotesTable).where(where)
    const rows = await WIKI.db
      .select({
        id: liveNotesTable.id,
        key: liveNotesTable.key,
        title: liveNotesTable.title,
        head: sql<string>`left(${liveNotesTable.content}, ${EXCERPT_SOURCE_CHARS})`,
        createdAt: liveNotesTable.createdAt,
        updatedAt: liveNotesTable.updatedAt,
        creatorId: usersTable.id,
        creatorName: usersTable.name,
        creatorEmail: usersTable.email,
        creatorIsActive: usersTable.isActive
      })
      .from(liveNotesTable)
      .leftJoin(usersTable, eq(usersTable.id, liveNotesTable.creatorId))
      .where(where)
      .orderBy(desc(liveNotesTable.createdAt), desc(liveNotesTable.id))
      .limit(limit)
      .offset((page - 1) * limit)
    return {
      total: totals?.total ?? 0,
      notes: rows.map((row) => ({
        id: row.id,
        key: row.key,
        title: row.title,
        excerpt: excerptOf(row.head, row.title),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        creator: row.creatorId
          ? {
              id: row.creatorId,
              name: row.creatorName ?? '',
              email: row.creatorEmail ?? '',
              isActive: Boolean(row.creatorIsActive)
            }
          : null
      }))
    }
  }

  /** One note's whole content, for the spam review to show when a moderator asks. */
  async getForReview(
    siteId: string,
    id: string
  ): Promise<{ id: string; title: string; content: string; createdAt: Date } | null> {
    const [row] = await WIKI.db
      .select({
        id: liveNotesTable.id,
        title: liveNotesTable.title,
        content: liveNotesTable.content,
        createdAt: liveNotesTable.createdAt
      })
      .from(liveNotesTable)
      .where(and(eq(liveNotesTable.siteId, siteId), eq(liveNotesTable.id, id)))
      .limit(1)
    return row ?? null
  }

  /**
   * A note's markdown as last persisted, for `/n/<key>/download`. Up to the room's persist interval
   * behind what is on screen while somebody is typing, and the same answer on every instance.
   */
  async contentOf(id: string): Promise<string | null> {
    const [row] = await WIKI.db
      .select({ content: liveNotesTable.content })
      .from(liveNotesTable)
      .where(eq(liveNotesTable.id, id))
      .limit(1)
    return row?.content ?? null
  }

  /** The notes on a site with these ids, for the spam review's purge. Ids not found are left out. */
  async getManyById(siteId: string, ids: string[]): Promise<LiveNoteSummary[]> {
    if (ids.length < 1) {
      return []
    }
    const rows = await WIKI.db
      .select()
      .from(liveNotesTable)
      .where(and(eq(liveNotesTable.siteId, siteId), inArray(liveNotesTable.id, ids)))
    return rows.map((row) => this.summarize(row))
  }

  /** A note with the people it names looked up, and the asker's rights in it, for the API. */
  async describe(note: LiveNoteSummary, rights: NoteRights): Promise<LiveNoteDescription> {
    const names = await this.namesOf([note.creatorId, note.lastEditorId])
    const person = (id: string | null): NotePerson | null =>
      id && names.has(id) ? { id, name: names.get(id)! } : null
    return {
      id: note.id,
      key: note.key,
      title: note.title,
      access: note.access,
      canManage: rights.manage,
      canWrite: rights.write,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
      creator: person(note.creatorId),
      lastEditor: person(note.lastEditorId)
    }
  }

  /**
   * Whether a requester may read a site's live notes, and write in them: `read:notes` and
   * `write:notes`, the second implying the first.
   *
   * Both are page rules whose pattern is ignored (`LOCALE_PERMISSIONS`), and a note belongs to a site
   * rather than to a locale, so they are asked in the site's primary locale. Writing is never a
   * guest's: the guests group cannot be granted it, and this does not take that on trust.
   */
  permissionsFor(requester: NoteRequester, siteId: string): NotePermissions {
    const locale = WIKI.sites[siteId]?.config?.locales?.primary
    const may = (permission: string) =>
      WIKI.models.groups.checkLocaleAccess(requester.actor, permission, siteId, locale)
    return {
      read: may('read:notes'),
      write: requester.userId !== null && may('write:notes')
    }
  }

  /**
   * What a requester may do with a note, which every route and the room ask and nothing works out for
   * itself.
   *
   * Its owners -- whoever created it while they still hold `write:notes`, and `manage:system`, which
   * passes every check -- may do everything, whatever the note's access says: changing it, deleting the
   * note, and reading and writing it when it is locked or private. Everybody else holding the key gets
   * what `access` allows, within what their permissions allow: `read:notes` to read it, `write:notes`
   * to write in it. Holding the key is what lets somebody in; it is no claim to the note itself.
   *
   * A creator who has since lost `write:notes` is no longer an owner, but can still read their own
   * note, private or not, for as long as they may read notes at all.
   */
  rightsFor(note: LiveNoteSummary, requester: NoteRequester): NoteRights {
    const may = this.permissionsFor(requester, note.siteId)
    const isCreator = requester.userId !== null && note.creatorId === requester.userId
    const manage = requester.actor.permissions.includes('manage:system') || (isCreator && may.write)
    return {
      manage,
      read: manage || (may.read && (isCreator || note.access !== 'private')),
      write: manage || (may.write && note.access === 'editable')
    }
  }

  /**
   * Change who besides its owners may read and write a note. Whoever this takes rights away from while
   * they are in it is disconnected by the caller, through `collab.noteAccessChanged`.
   */
  async setAccess(id: string, access: LiveNoteAccess): Promise<void> {
    await WIKI.db.update(liveNotesTable).set({ access }).where(eq(liveNotesTable.id, id))
  }

  /**
   * Delete a note, its revisions and its images. Its room, wherever one is open, is closed by the
   * caller through `collab.noteDeleted` -- the row going is not something an open room would otherwise
   * notice.
   *
   * The images are read and the row deleted under the row's lock, which is what closes the race with
   * an image still uploading: recording one takes a share lock on the note row for its foreign key, so
   * it either lands before the lock and is read here, or waits for the delete and fails on a note that
   * is gone — and `addImage` deletes what it uploaded. The files themselves go afterwards, outside the
   * transaction, since removing one may be a round trip to a storage target.
   */
  async delete(note: { id: string; siteId: string }, actorId?: string): Promise<void> {
    const assetIds = await WIKI.db.transaction(async (trx) => {
      await trx
        .select({ id: liveNotesTable.id })
        .from(liveNotesTable)
        .where(eq(liveNotesTable.id, note.id))
        .for('update')
      const images = await trx
        .select({ assetId: imagesTable.assetId })
        .from(imagesTable)
        .where(eq(imagesTable.noteId, note.id))
      await trx.delete(liveNotesTable).where(eq(liveNotesTable.id, note.id))
      return images.map((image) => image.assetId)
    })

    await this.deleteImages(note, assetIds, actorId)
  }

  /**
   * Delete the notes nobody has written anything in, {@link UNTOUCHED_NOTE_TTL_HOURS} after they were
   * made or last typed into — the ones a visit to the wrong `/n/<key>`, or a click on New Live Note
   * that went nowhere, leaves behind. Run hourly by `tasks/simple/purge-untouched-live-notes.ts`.
   *
   * Empty means no content and so no title, which is derived from it, and **no revision** either: a
   * note that was written and then cleared still has its history in the revisions dialog, and that is
   * not what this is for. Opening a note does not count as touching it, since only typing moves
   * `updatedAt`.
   *
   * The candidates are locked as they are picked, which is what makes the check hold: `persist` writes
   * under the same row lock, so a note somebody starts typing into in the meantime is either written
   * first and no longer empty when re-checked, or written into a row that is gone — which it copes
   * with. Rooms still open on an emptied note are closed, on every instance, as for a delete.
   *
   * @returns How many notes were deleted.
   */
  async purgeUntouched(): Promise<number> {
    const cutoff = new Date(
      Temporal.Now.instant().subtract({ hours: UNTOUCHED_NOTE_TTL_HOURS }).epochMilliseconds
    )
    const { notes, images } = await WIKI.db.transaction(async (trx) => {
      const notes = await trx
        .select({ id: liveNotesTable.id, siteId: liveNotesTable.siteId })
        .from(liveNotesTable)
        .where(
          and(
            eq(liveNotesTable.content, ''),
            lt(liveNotesTable.updatedAt, cutoff),
            notExists(
              trx
                .select({ id: revisionsTable.id })
                .from(revisionsTable)
                .where(eq(revisionsTable.noteId, liveNotesTable.id))
            )
          )
        )
        .limit(PURGE_BATCH_SIZE)
        .for('update', { skipLocked: true })
      if (notes.length === 0) {
        return { notes, images: [] }
      }
      const ids = notes.map((note) => note.id)
      const images = await trx
        .select({ assetId: imagesTable.assetId, noteId: imagesTable.noteId })
        .from(imagesTable)
        .where(inArray(imagesTable.noteId, ids))
      await trx.delete(liveNotesTable).where(inArray(liveNotesTable.id, ids))
      return { notes, images }
    })

    for (const note of notes) {
      WIKI.collab.noteDeleted(note.id)
      const assetIds = images
        .filter((image) => image.noteId === note.id)
        .map((image) => image.assetId)
      await this.deleteImages(note, assetIds)
    }
    return notes.length
  }

  /**
   * The files of a deleted note's images, outside the transaction that deleted the note, since
   * removing one may be a round trip to a storage target.
   */
  private async deleteImages(
    note: { id: string; siteId: string },
    assetIds: string[],
    actorId?: string
  ): Promise<void> {
    for (const assetId of assetIds) {
      try {
        await WIKI.models.assets.deleteAsset(note.siteId, assetId, actorId)
      } catch (err: any) {
        // -> The note is gone either way, and the next image should not be left behind with this one
        WIKI.logger.warn(
          `Failed to delete image ${assetId} of live note ${note.id}: ${err.message}`
        )
      }
    }
  }

  /**
   * Upload an image into a note, and answer with the URL its markdown is to point at:
   * `/_files/n/<uuid>.<ext>`.
   *
   * What the image IS is read off its bytes, never the request: PNG, JPEG, GIF, WebP or SVG, refused
   * otherwise, and stored under the extension that matches. An SVG goes through the upload's scan like
   * any other (`uploadScanSVG`). The name is a fresh UUID, which is what keeps it unguessable, and the
   * file goes into the site's primary locale, which is where `/_files/` looks first.
   */
  async addImage({
    note,
    data,
    authorId
  }: {
    note: LiveNoteSummary
    data: Buffer
    authorId: string
  }): Promise<{ url: string }> {
    const mimeType = detectImageMime(data) ?? (detectSvg(data) ? svgMimeType : null)
    if (!mimeType) {
      throw new CustomError(
        'noteImageInvalid',
        'Only images can be added to a note: PNG, JPEG, GIF, WebP or SVG.'
      )
    }

    const asset = await WIKI.models.assets.upload({
      siteId: note.siteId,
      locale: WIKI.sites[note.siteId]?.config?.locales?.primary ?? 'en',
      folderPath: NOTE_IMAGES_FOLDER,
      fileName: `${randomUUID()}.${IMAGE_EXTENSIONS[mimeType]}`,
      data,
      authorId
    })

    try {
      await WIKI.db.insert(imagesTable).values({ assetId: asset.id, noteId: note.id })
    } catch (err: any) {
      // -> Unlisted, nothing would ever delete it. 23503 is the note having been deleted meanwhile.
      await WIKI.models.assets.deleteAsset(note.siteId, asset.id, authorId)
      if ((err.cause ?? err).code === '23503') {
        throw new CustomError('noteNotFound', 'This note does not exist.', 404)
      }
      throw err
    }

    return { url: `/_files/${NOTE_IMAGES_FOLDER}/${asset.fileName}` }
  }

  /** The document a room starts from, or null for a note nobody has typed into yet. */
  async loadState(id: string): Promise<Uint8Array | null> {
    const [row] = await WIKI.db
      .select({ state: liveNotesTable.state })
      .from(liveNotesTable)
      .where(eq(liveNotesTable.id, id))
      .limit(1)
    return row?.state ? new Uint8Array(row.state) : null
  }

  /**
   * Write a room's document into the note, and take a revision if one is due.
   *
   * One transaction under the note's row lock, so that two instances persisting the same note cannot
   * interleave: each merges into what the other wrote, and only one of them can find a revision due.
   *
   * @param update The room's whole document, `Y.encodeStateAsUpdate`.
   * @param authorIds Who typed into the room since its last persist. Empty for a write made only to
   *   take a revision that fell due, which leaves `updatedAt` and `lastEditorId` alone: nobody edited.
   * @param lastEditorId Which of them typed last.
   * @param final The room is closing: take a revision regardless of the interval, if anything changed.
   */
  async persist({
    id,
    update,
    authorIds,
    lastEditorId = null,
    final = false
  }: {
    id: string
    update: Uint8Array
    authorIds: string[]
    lastEditorId?: string | null
    final?: boolean
  }): Promise<PersistResult> {
    return WIKI.db.transaction(async (trx) => {
      const [note] = await trx
        .select({
          state: liveNotesTable.state,
          pendingAuthorIds: liveNotesTable.pendingAuthorIds,
          createdAt: liveNotesTable.createdAt
        })
        .from(liveNotesTable)
        .where(eq(liveNotesTable.id, id))
        .for('update')
      // -> Deleted from under an open room; there is nothing left to write into
      if (!note) {
        return { revisionDueAt: null }
      }

      // -> Encoded anew rather than with `Y.mergeUpdates`, which keeps every text ever deleted: writing
      //    and clearing a note over and over would grow it past any limit on what it says
      const doc = new Y.Doc()
      if (note.state) {
        Y.applyUpdate(doc, new Uint8Array(note.state))
      }
      Y.applyUpdate(doc, update)
      const state = Y.encodeStateAsUpdate(doc)
      const content = doc.getText('content').toString()
      doc.destroy()

      let pending = [...new Set([...note.pendingAuthorIds, ...authorIds])]

      const [latest] = await trx
        .select({
          id: revisionsTable.id,
          content: revisionsTable.content,
          authorIds: revisionsTable.authorIds,
          createdAt: revisionsTable.createdAt
        })
        .from(revisionsTable)
        .where(eq(revisionsTable.noteId, id))
        .orderBy(desc(revisionsTable.createdAt))
        .limit(1)

      // -> A note whose first revision has not been taken counts its interval from its creation, so
      //    that the first few characters typed into it are not a revision of their own
      const changed = content !== (latest?.content ?? '')
      const now = Date.now()
      const dueAt = (latest?.createdAt ?? note.createdAt).getTime() + REVISION_INTERVAL_MS
      const takeRevision = changed && (final || now >= dueAt)

      if (takeRevision) {
        // -> Only one taken by a closing room can come before its time, see `REVISIONS_PER_INTERVAL`
        if (latest && now < dueAt && (await this.hasEnoughRevisions(trx, id, now))) {
          await trx.delete(revisionsTable).where(eq(revisionsTable.id, latest.id))
          pending = [...new Set([...latest.authorIds, ...pending])]
        }
        await trx.insert(revisionsTable).values({
          noteId: id,
          content,
          authorIds: pending,
          createdAt: new Date(now)
        })
        await this.trimRevisions(trx, id)
        pending = []
      }

      await trx
        .update(liveNotesTable)
        .set({
          state: Buffer.from(state),
          content,
          title: titleOf(content),
          pendingAuthorIds: pending,
          ...(authorIds.length > 0
            ? { updatedAt: new Date(now), lastEditorId: lastEditorId ?? authorIds.at(-1)! }
            : {})
        })
        .where(eq(liveNotesTable.id, id))

      return { revisionDueAt: changed && !takeRevision ? dueAt : null }
    })
  }

  /** Whether a note already has as many revisions as an interval may hold, from the one ending now. */
  private async hasEnoughRevisions(trx: Executor, id: string, now: number): Promise<boolean> {
    const recent = await trx
      .select({ id: revisionsTable.id })
      .from(revisionsTable)
      .where(
        and(
          eq(revisionsTable.noteId, id),
          gt(revisionsTable.createdAt, new Date(now - REVISION_INTERVAL_MS))
        )
      )
      .limit(REVISIONS_PER_INTERVAL)
    return recent.length >= REVISIONS_PER_INTERVAL
  }

  /**
   * Drop a note's oldest revisions, past {@link MAX_REVISION_BYTES}. The newest always stays, being
   * smaller than that by itself. `pg_column_size` is what a text takes up as it is stored, compressed,
   * and is known without reading it.
   */
  private async trimRevisions(trx: Executor, id: string): Promise<void> {
    await trx.execute(sql`
      DELETE FROM "liveNoteRevisions" WHERE id IN (
        SELECT id FROM (
          SELECT id, sum(pg_column_size(content)) OVER (
            ORDER BY "createdAt" DESC, id ROWS UNBOUNDED PRECEDING
          ) AS total
          FROM "liveNoteRevisions" WHERE "noteId" = ${id}
        ) AS sized
        WHERE total > ${MAX_REVISION_BYTES}
      )
    `)
  }

  /** A note's revisions, newest first, with the names of who wrote each — but not their content. */
  async listRevisions(noteId: string) {
    const revisions = await WIKI.db
      .select({
        id: revisionsTable.id,
        authorIds: revisionsTable.authorIds,
        length: sql<number>`char_length(${revisionsTable.content})`.mapWith(Number),
        createdAt: revisionsTable.createdAt
      })
      .from(revisionsTable)
      .where(eq(revisionsTable.noteId, noteId))
      .orderBy(desc(revisionsTable.createdAt))
      .limit(MAX_LISTED_REVISIONS)

    const names = await this.namesOf(revisions.flatMap((revision) => revision.authorIds))

    return revisions.map((revision) => ({
      id: revision.id,
      length: revision.length,
      createdAt: revision.createdAt.toISOString(),
      // -> An account deleted since is left out rather than named as somebody it no longer is
      authors: revision.authorIds
        .filter((userId) => names.has(userId))
        .map((userId) => ({ id: userId, name: names.get(userId)! }))
    }))
  }

  async getRevision(noteId: string, revisionId: string) {
    const [revision] = await WIKI.db
      .select({
        id: revisionsTable.id,
        content: revisionsTable.content,
        createdAt: revisionsTable.createdAt
      })
      .from(revisionsTable)
      .where(and(eq(revisionsTable.noteId, noteId), eq(revisionsTable.id, revisionId)))
      .limit(1)
    return revision
      ? { id: revision.id, content: revision.content, createdAt: revision.createdAt.toISOString() }
      : null
  }

  /** The names of some accounts, by id. An id whose account is gone is simply absent. */
  private async namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
    const userIds = [...new Set(ids.filter((id): id is string => Boolean(id)))]
    const names = new Map<string, string>()
    if (userIds.length > 0) {
      const rows = await WIKI.db
        .select({ id: usersTable.id, name: usersTable.name })
        .from(usersTable)
        .where(inArray(usersTable.id, userIds))
      for (const row of rows) {
        names.set(row.id, row.name)
      }
    }
    return names
  }

  private summarize(note: typeof liveNotesTable.$inferSelect): LiveNoteSummary {
    return {
      id: note.id,
      siteId: note.siteId,
      key: note.key,
      title: note.title,
      // -> Only ever written by `setAccess`, which takes nothing else
      access: note.access as LiveNoteAccess,
      creatorId: note.creatorId,
      lastEditorId: note.lastEditorId,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt
    }
  }
}

export const liveNotes = new LiveNotes()
