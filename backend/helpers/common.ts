import { isNil, isPlainObject } from 'es-toolkit/predicate'
import { startCase } from 'es-toolkit/string'
import crypto from 'node:crypto'
import { load } from 'js-yaml'
import mime from 'mime'
import fs from 'node:fs'
import path from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm'

export interface Deferred<T = void> {
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
  promise: Promise<T>
}

/** Seconds in each unit a duration setting may be written with. See `durationToSeconds`. */
const DURATION_UNIT_SECONDS = {
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
  w: 604800,
  y: 31536000
} as const

type DurationUnit = keyof typeof DURATION_UNIT_SECONDS

/* eslint-disable promise/param-names */
export function createDeferred<T = void>(): Deferred<T> {
  let result: Promise<T> | undefined
  let resolve: ((value: T | PromiseLike<T>) => void) | undefined
  let reject: ((reason?: unknown) => void) | undefined
  return {
    resolve: function (value: T) {
      if (resolve) {
        resolve(value)
      } else {
        result =
          result ||
          new Promise<T>(function (r) {
            r(value)
          })
      }
    },
    reject: function (reason?: unknown) {
      if (reject) {
        reject(reason)
      } else {
        result =
          result ||
          new Promise<T>(function (x, j) {
            j(reason)
          })
      }
    },
    promise: new Promise<T>(function (r, j) {
      if (result) {
        r(result)
      } else {
        resolve = r
        reject = j
      }
    })
  }
}

/**
 * Files a browser or a crawler asks for at the root by convention, rather than because the wiki has a
 * page there.
 *
 * Kept out of the page URL rules in `index.ts` — `txt` is a page extension on a default site, and
 * answering `/robots.txt` with a redirect to `/robots` would be answering the wrong question. Also
 * what the metrics endpoint's path is checked against, since taking one of these over would break a
 * convention nothing in the admin area would explain.
 */
export const RESERVED_ROOT_FILES = new Set([
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
  // -> RFC 8615. What the OAuth flow's discovery documents sit under (`controllers/oauth.ts`), and a
  //    client asking for them must not be sent to a locale prefix
  '.well-known'
])

/**
 * Root segments the frontend's own router owns, despite carrying no leading underscore.
 *
 * Everything the app mounts for itself sits under `/_…`, which is what makes `isPageUrl` a prefix
 * test rather than a list to keep in step. These are the exceptions, and each is an address a reader
 * is HANDED rather than a screen they browse to: the sign-in form, the two short links that name
 * a page by something other than its path — `/a/<alias>` and `/i/<id>` — each of which looks its
 * target up and sends the reader on to it, and a live note's `/n/<key>`, which is not a page at all
 * (`models/liveNotes.ts`).
 *
 * Mistaking one for a page is not cosmetic. A page URL is locale-prefixed on a site that forces
 * prefixes, so `/login` was answered with a redirect to `/en/login` — a path no route matches, which
 * left the sign-in form unreachable the moment that setting was turned on. And a page URL is
 * described by the app shell, which answers 404 where the public may read nothing: on a private wiki
 * that is a 404 at the one address whose entire purpose is to let somebody in.
 *
 * Mirrored in the frontend's `helpers/pagePaths.js`, which asks the same question of the same URLs.
 */
export const RESERVED_ROOT_PATHS = new Set(['login', 'a', 'i', 'n'])

/**
 * The root folder the images pasted into live notes are uploaded into: `/_files/n/<uuid>.<ext>`.
 *
 * A folder of the tree like any other as far as storage is concerned, so that the images reach every
 * target that holds images and are served from wherever the site says. Everything ELSE about it is
 * set apart, and it is this one test that sets it:
 *
 * - **It is invisible.** `groups.checkAccess` answers no for every page permission under it, for
 *   everybody, `manage:system` included, so it is absent from every listing and every route that
 *   addresses a path. An image's name is what lets somebody load it, and a folder of every note's
 *   images listed in the File Manager would hand each one to anybody who can browse.
 * - **Nothing else can be put there.** Creating or moving a folder, a page or a file into it is
 *   refused by the same `checkAccess` answer, asked of the destination; renaming a folder to it, which
 *   no route asks about, by {@link refuseNoteImagesPath}. Only `liveNotes.addImage` writes into it. An
 *   import from a storage target is not held to that, since what it finds there is the images
 *   themselves.
 * - **`/_files/` serves it to anybody signed in**, rather than by page rules nobody writes for it.
 *
 * An installation that had a root `n` of its own before this existed keeps it, unmoved — and hidden
 * along with the images.
 */
export const NOTE_IMAGES_FOLDER = 'n'

/** Whether a slash-separated path is the live notes' image folder or anything inside it. */
export function isNoteImagesPath(path: string | null | undefined): boolean {
  const firstSegment = (path ?? '').replace(/^\/+/, '').split('/')[0].toLowerCase()
  return firstSegment === NOTE_IMAGES_FOLDER
}

/**
 * Refuse a path in the live notes' image folder as where a folder, a page or a file is going.
 *
 * @param path The slash-separated path of the thing itself, not of the folder it goes into.
 */
export function refuseNoteImagesPath(path: string | null | undefined): void {
  if (isNoteImagesPath(path)) {
    throw new CustomError(
      'treeReservedPath',
      `The name "${NOTE_IMAGES_FOLDER}" at the root of the site is reserved for live note images.`,
      400
    )
  }
}

/**
 * Whether a URL is a data room's: `/p/`, exactly 32 letters and digits, and perhaps a file's id, or
 * `upload` for the page somebody outside adds files on.
 *
 * What is reserved is this shape and not the folder, so that a site with pages of its own under `p`
 * keeps every one of them. Mirrored by `isDataRoomPath` in the frontend's `helpers/pagePaths.js`, and
 * the key by `DATA_ROOM_KEY_PATTERN` in `models/dataRooms.ts`.
 *
 * It decides which policy the document is served with (`security.dataRoomPolicy`), so the frontend's
 * route has to match exactly this and nothing more, case included: its route is `sensitive` for that.
 */
export function isDataRoomUrl(urlPath: string): boolean {
  return /^\/p\/[A-Za-z0-9]{32}(?:\/(?:[0-9a-f-]{36}|upload))?\/?$/.test(urlPath)
}

/**
 * Whether a URL addresses the page tree rather than the server itself.
 *
 * Everything the server mounts sits under a leading-underscore segment — `/_api`, `/_assets`,
 * `/_files`, and the rest registered in `initHTTPServer` — which is what makes the distinction a
 * prefix test rather than a list to keep in step with the routes.
 *
 * Note that the answer is about the URL and not about what is there: a page path with no page at it
 * is still a page path, which is what lets the app shell answer 404 for one.
 *
 * A data room is the exception, being the one thing that is no page and has no underscore: see
 * {@link isDataRoomUrl}.
 */
export function isPageUrl(urlPath: string): boolean {
  const firstSegment = (urlPath.split('/')[1] ?? '').toLowerCase()
  return (
    !isDataRoomUrl(urlPath) &&
    !firstSegment.startsWith('_') &&
    !RESERVED_ROOT_FILES.has(firstSegment) &&
    !RESERVED_ROOT_PATHS.has(firstSegment)
  )
}

/**
 * Whether a value handed in as a destination is a path on this wiki, and so safe to redirect to.
 *
 * A leading slash is not enough on its own. `//host` is a protocol-relative URL naming another site,
 * and browsers read a backslash as a slash in that position, so `/\host` is the same thing spelled
 * differently. They also strip tabs and newlines out of a URL before resolving it, which turns
 * `/<tab>/host` into the first. No path on the wiki holds a backslash or a control character, so
 * both are refused anywhere in the value rather than only in second place.
 */
export function isLocalRedirectPath(value: string): boolean {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return /^\/(?![/\\])/.test(value) && !/[\\\u0000-\u001f\u007f]/.test(value)
}

/**
 * Whether a value may be stored as a login, first-login or logout redirect, on a site or a group.
 *
 * A path on this wiki, or an absolute `http(s)` URL for one that sends people elsewhere -- and nothing
 * else, because the browser navigates to it with `location`, where a `javascript:` URL is not an
 * address but a script run in the wiki's own origin. `write:groups` may set a group's, so this is a
 * line between that rung and every member of the group, not merely tidiness. Empty is the caller's
 * to allow: on a group it means the site's value applies.
 */
export function isRedirectTarget(value: string): boolean {
  if (isLocalRedirectPath(value)) {
    return true
  }
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  if (/[\s\\\u0000-\u001f\u007f]/.test(value)) {
    return false
  }
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Whether a value may be stored as the target of a navigation link.
 *
 * The sidebar draws one as an `href` on every page, for every reader, guests included, so this is
 * the line between `manage:navigation` and every session on the wiki: a `javascript:` target is
 * script run in the wiki's own origin by whoever clicks it. So `http(s)` and `mailto:` and
 * anything with no scheme of its own -- a path, `#a-heading`, `//host` -- and nothing else.
 *
 * Asked of the URL the browser would resolve rather than of the text, because the parser strips
 * leading spaces and every tab and newline before it reads a scheme: `java&#9;script:` is
 * `javascript:` by the time it is followed. Resolved against a base of the parser's own so that a
 * value without a scheme comes back as that base's, which is allowed.
 */
export function isNavLinkTarget(value: string): boolean {
  try {
    const { protocol } = new URL(value, 'http://wiki.invalid/')
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:'
  } catch {
    return false
  }
}

/**
 * Whether a value is a UUID in the one spelling the database hands out: lowercase hex, hyphenated,
 * nothing around it.
 *
 * This is the `uuid` format of every schema the server validates against — the routes' (`index.ts`)
 * and the MCP tools' (`mcp/tools/index.ts`) — replacing the one `ajv-formats` ships, which takes
 * either case and a `urn:uuid:` prefix. A `uuid` column reads its input regardless of letter case,
 * while JavaScript compares strings exactly, so an id the server accepted in another spelling would
 * name the same row to the database and a different one to every `===` and `includes()` written
 * against a stored id: an uppercase Administrators id once walked past the elevated-membership guard
 * that way. Every id a client has comes from the server or from `uuid`, both lowercase, so refusing
 * the rest at the edge costs nobody anything and leaves one spelling behind it.
 */
export function isCanonicalUuid(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  )
}

/**
 * The origin a URL this server writes into a document is built against.
 *
 * The requester's own, and deliberately not the site's configured hostname: a site may be bound to
 * the catch-all `*` and have none, and every document this produces — a sitemap, a canonical link, an
 * unfurl card — has to name the host it was itself fetched from or be discarded as pointing somewhere
 * else. It comes off a header and is therefore whatever the client said, which is why everything
 * built from it is escaped before it reaches a document.
 */
export function originOf(req: FastifyRequest): string {
  return `${req.protocol}://${req.host}`
}

/**
 * Whether a browser opened this request from a page on another host.
 *
 * Every websocket route asks this before anything else, because a websocket handshake is not subject
 * to CORS: a page anywhere may open one to this server, and the browser attaches the wiki's session
 * cookie whenever that page is on the same SITE — a sibling subdomain — which `SameSite=Lax` does
 * not stop. Only the `Origin` header tells such a handshake apart from the wiki's own.
 *
 * The host is compared, not the scheme. The host has to be right already, since it is what picks the
 * site; `req.protocol` is only right with `proxyTrust` set up, and a wiki behind a TLS-terminating proxy
 * without it would otherwise refuse its own editors. A request with no `Origin` at all is not a
 * browser's, and carries no cookie a browser attached on somebody else's behalf.
 */
export function isCrossOrigin(req: FastifyRequest): boolean {
  const origin = req.headers.origin
  if (!origin) {
    return false
  }
  try {
    return new URL(origin).host !== req.host.toLowerCase()
  } catch {
    // -> `null` (a sandboxed frame, a file) or anything else that is not a URL
    return true
  }
}

/**
 * Escape a string for use as HTML text or inside a double-quoted attribute.
 *
 * Both at once, which is why the set is all five: an attribute needs the quotes and text needs the
 * angle brackets, and a value that is safe in both is one fewer thing to get right per call site.
 */
export function htmlEscape(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * One path segment as the ltree label the tree stores it under: the hex of its UTF-8 bytes.
 *
 * An ltree label may only hold what the database's locale calls alphanumeric, plus `_` and `-` — on a
 * `C` database that is ASCII, on any other it is whatever its C library says, and even a UTF-8 locale
 * refuses combining marks (Hindi, Thai, decomposed kana). A path segment is none of those things'
 * business, so the label is an encoding of it that every database accepts and every database reads
 * back the same. Hex rather than an escape scheme because postgres can produce it too —
 * `treeLabelSql` is the same function for a column, which queries that build a child's path from
 * its parent's row depend on — and because it never contains anything lquery would read as syntax.
 *
 * The segment is taken as given: callers hand in a name already lowercased and NFC-normalized, which
 * is the form `fileName` is stored in and what `treeLabelSql` encodes.
 */
export function encodeTreeLabel(segment: string): string {
  return Buffer.from(segment, 'utf8').toString('hex')
}

/**
 * The path segment an ltree label encodes. The exact inverse of `encodeTreeLabel`.
 */
export function decodeTreeLabel(label: string): string {
  return Buffer.from(label, 'hex').toString('utf8')
}

/**
 * `encodeTreeLabel` in SQL, for a query that builds a path from a row's own `fileName`.
 *
 * `convert_to` is what makes it byte-for-byte the same as `Buffer.from(…, 'utf8')`: the database's
 * encoding is not assumed to be UTF-8, the conversion says so explicitly.
 */
export function treeLabelSql(fileName: SQLWrapper): SQL {
  return sql`encode(convert_to(${fileName}, 'UTF8'), 'hex')`
}

/**
 * A slash-separated folder path as the ltree the tree stores it under.
 *
 * Each segment is lowercased and NFC-normalized before it is encoded, which is the form every folder
 * name is stored in — so a lookup does not care how the path it was handed was spelled. Empty
 * segments are dropped rather than encoded as labels ltree would refuse.
 *
 * Never hand it a path that is already encoded: hex has no slashes, so the whole dotted path would be
 * taken as one segment and encoded a second time.
 */
export function encodeTreePath(str?: string | null): string {
  return (str ?? '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeTreeLabel(segment.toLowerCase().normalize('NFC')))
    .join('.')
}

/**
 * An ltree path from the tree as the slash-separated path it encodes. Empty for the site root.
 *
 * Only ever for a value read off a row, or built by `encodeTreePath` / `encodeTreeLabel` — decoding a
 * path that is already slash-separated reads it as hex and returns garbage.
 */
export function decodeTreePath(str?: string | null): string {
  return str ? str.split('.').map(decodeTreeLabel).join('/') : ''
}

/**
 * A `Content-Disposition` that downloads a file under its own name, whatever script it is written in.
 *
 * RFC 6266: `filename*` carries the name as UTF-8, which every current browser reads, and `filename`
 * is the fallback for anything that does not. That one is held to printable ASCII, with everything
 * else replaced rather than percent-encoded — a browser reading `filename` shows a `%E6` literally.
 */
export function attachmentDisposition(fileName: string): string {
  const fallback = fileName.replaceAll(/[^\x20-\x7e]|["\\]/gu, '_')
  // -> `encodeURIComponent` leaves `'()*` alone, and RFC 5987 does not allow them unencoded
  const encoded = encodeURIComponent(fileName).replaceAll(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

/**
 * Longest a single path segment may be, in UTF-8 bytes — a folder name, a page's own name, an asset's
 * file name.
 *
 * Bytes rather than characters, because each limit it stands in front of counts bytes: a file system
 * name is 255 of them on ext4 and most others, and a page is stored as its name plus an extension of
 * up to five; and an ltree label is 1000 characters, which hex spends two of per byte. 240 clears both
 * — about 80 characters of Japanese, 240 of ASCII.
 */
export const MAX_PATH_SEGMENT_BYTES = 240

/**
 * Longest a whole page path may be, in characters, counted as `pathLength` counts them.
 *
 * `pages.path` is `varchar(255)`, and so is every column a page path is copied into (`pageHistory`,
 * `pageLinks.targetPath`). A segment's own limit says nothing about the path, which is several of them
 * joined, so a deep enough folder could otherwise reach a path the database refuses with a bare query
 * error. Checked wherever a page's path is decided: `pagePathToWrite`, and a folder rename, move or
 * copy, which decides the path of every page under it (`tree.assertPagePathsFit`).
 */
export const MAX_PAGE_PATH_LENGTH = 255

/**
 * The length of a path as Postgres counts a `varchar`: in characters, so an emoji or another
 * character outside the BMP is one, not the two UTF-16 code units `.length` would count.
 */
export function pathLength(path: string): number {
  return [...path].length
}

/**
 * What one segment of a page or folder path may be made of: letters and digits of any script, the
 * combining marks some scripts cannot be written without, and the hyphen — between them, never at
 * either end.
 *
 * Nothing that means something in a URL, a file system or a git pathspec — no `/`, `\`, `.`, `%`,
 * `?`, `#`, `*` or whitespace — which is what lets a path be concatenated into a link, a file path or
 * an object key without escaping it first. The hyphen is kept off the ends because a leading one is
 * an option to every command-line tool a path is handed to, and a trailing one is a separator with
 * nothing after it. Checked on the normalized form, so uppercase letters never reach it.
 */
const PATH_SEGMENT = /^[\p{L}\p{M}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?$/u

/**
 * Whether a normalized segment is one a path may be written with. See `PATH_SEGMENT`.
 */
export function isValidPathSegment(segment: string): boolean {
  return PATH_SEGMENT.test(segment) && Buffer.byteLength(segment, 'utf8') <= MAX_PATH_SEGMENT_BYTES
}

/**
 * The path segment a title suggests, for a page named after its title rather than by its author.
 *
 * Anything that cannot be in a segment becomes a hyphen rather than disappearing — `C++ Guide` is
 * `c-guide`, `Add dark mode.` is `add-dark-mode` — and the result is cut to `maxBytes` on a whole
 * character. Empty when the title holds no letter or digit at all. Mirrored by `pathSegmentFromTitle`
 * in the frontend's `helpers/pagePaths.js`.
 *
 * @param maxBytes Room to leave below `MAX_PATH_SEGMENT_BYTES`, for a caller that may still add a
 *   suffix to what comes back
 */
export function pathSegmentFromTitle(title: string, maxBytes = MAX_PATH_SEGMENT_BYTES): string {
  const slug = title
    .toLowerCase()
    .normalize('NFC')
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replaceAll(/^-+|-+$/g, '')
  let kept = ''
  let used = 0
  for (const char of slug) {
    used += Buffer.byteLength(char, 'utf8')
    if (used > maxBytes) {
      break
    }
    kept += char
  }
  return kept.replace(/-+$/, '')
}

/**
 * Reduce a page path to the single form it is looked up under.
 *
 * A path is a URL, and a URL that differs only in casing, in how a space was encoded, or in how an
 * accented letter was composed is the same page as far as anyone reading the wiki is concerned — so
 * there is one spelling, and everything that takes a path from a human or from page content passes it
 * through here first. Wrapping slashes go, runs of whitespace become a single hyphen, and what is left
 * is lowercased and NFC-normalized (macOS hands out decomposed names, which would otherwise be a
 * different path to the same eye).
 *
 * A path being WRITTEN goes through `normalizeNewPagePath` instead, which is this and then some: the
 * two differ in `_`, which a path written today never has and a path written before may still.
 */
export function normalizePagePath(input?: string | null): string {
  return (input ?? '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replaceAll(/\s+/g, '-')
    .toLowerCase()
    .normalize('NFC')
}

/**
 * A URL path as the page path it spells: each segment percent-decoded.
 *
 * What a request line or an `href` carries is encoded — a browser percent-encodes every character of
 * `/にほんご` before sending it — while a page path is stored as the characters themselves. So a URL
 * path is decoded before it is normalized and hashed, or it names a page that is not there. A segment
 * that will not decode is not one a page path could have produced, and is left as it is. Mirrored by
 * `decodeUrlPath` in the frontend's `helpers/pagePaths.js`.
 */
export function decodeUrlPath(urlPath: string): string {
  return urlPath
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
    .join('/')
}

/**
 * Reduce a path that is about to be written — a page created or moved, a folder created or renamed —
 * to the form it is stored under.
 *
 * `normalizePagePath`, with underscores turned into hyphens as whitespace already is: a path uses ONE
 * hyphen to separate words, whichever of the three the author typed and however many of them, so
 * `part 1 - intro` is `part-1-intro`. And since a hyphen only ever separates, one left at either end
 * of a segment — from `_draft`, from `notes /` — is dropped. Only for a path being written, because
 * pages written before those rules kept their `_` (or `--`), and looking one of them up through this
 * would look for a page that is not there.
 *
 * What it does not do is decide whether the result is *allowed*: see `isValidPathSegment`.
 */
export function normalizeNewPagePath(input?: string | null): string {
  return normalizePagePath((input ?? '').trim().replaceAll(/[\s_-]+/g, '-'))
    .split('/')
    .map((segment) => segment.replaceAll(/^-+|-+$/g, ''))
    .join('/')
}

/**
 * A page path as it is about to be stored, refused if what is left is not addressable.
 *
 * Casing, spaces and underscores are corrected rather than rejected — `My_Page` is a path someone
 * meant, and it means `my-page`. Anything else outside what a segment may hold
 * (`isValidPathSegment`) is not something to guess at.
 *
 * This is the path a page create, move or restore WRITES, and so the one its permission check has to
 * be asked of: a rule is matched against stored paths, and checking the path as the request spelled
 * it would let `HR/Notice` past a rule over `hr`, and then store it at `hr/notice`.
 *
 * @param current The path the page already has, when this is a move or a restore. Asked for the same
 *   path back, it gets exactly that path: one written before underscores became hyphens keeps its
 *   `_`, rather than a rename that only changes the title moving the page somewhere new.
 */
export function pagePathToWrite(input: string, current?: string): string {
  if (current !== undefined && normalizePagePath(input) === current) {
    return current
  }
  const path = normalizeNewPagePath(input)
  if (!path.split('/').every(isValidPathSegment)) {
    throw new CustomError(
      'pageInvalidPath',
      `A page path may only contain letters, numbers, hyphens and slashes, and each part of it be at most ${MAX_PATH_SEGMENT_BYTES} bytes long.`
    )
  }
  if (pathLength(path) > MAX_PAGE_PATH_LENGTH) {
    throw new CustomError(
      'pagePathTooLong',
      `A page path may be at most ${MAX_PAGE_PATH_LENGTH} characters long, and this one is ${pathLength(path)}.`
    )
  }
  return path
}

/**
 * Reduce a folder path to the segments it actually names.
 *
 * Wrapping and doubled slashes go, and so do `.` and `..` segments — in a wiki tree those name a
 * literal folder rather than a relative path, so a caller asking for `../etc` is asking for a folder
 * called `etc` and never for somewhere outside the site. Which is what makes this safe to hand a path
 * that came from a request.
 *
 * Each segment is trimmed BEFORE it is judged, so that ` . ` is dropped as `.` is and a blank one as an
 * empty one is. Judged as given, they survived here only to become `.` or nothing in whatever read the
 * path next. It also makes the result settled: normalizing it again changes nothing.
 *
 * Case is left alone: `encodeTreePath` lowercases on the way into the database, so the lookup does not
 * care, and the tree is what decides what a new folder ends up called.
 */
export function normalizeFolderPath(input?: string | null): string {
  return (input ?? '')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}

/**
 * Reduce the site's pasted-uploads destination to its stored form.
 *
 * `normalizeFolderPath` plus the one thing that setting carries which a plain folder path does not: a
 * LEADING SLASH, which is what distinguishes a path from the site root from one relative to the page
 * being edited. So it survives normalization, and `/` on its own stays `/` — the site root, which is a
 * real answer and a different one from empty (the page's own folder).
 */
export function normalizePastedDestination(input?: string | null): string {
  const raw = (input ?? '').trim()
  if (!raw) {
    return ''
  }
  const normalized = normalizeFolderPath(raw)
  if (!raw.startsWith('/')) {
    return normalized
  }
  return `/${normalized}`
}

/**
 * Drop a site's page extension from the end of a URL path.
 *
 * A wiki's pages are addressed without one — `/foo/bar`, not `/foo/bar.md` — but the file the page
 * was written as keeps turning up in links: an export, a repository mirror, a migration from a system
 * that served files. So a site lists the extensions its content is written in, and a path ending in
 * one of them means the page underneath it.
 *
 * Only the last segment is considered, and only when there is a name in front of the dot: `/.md` and
 * `/docs.md/thing` address nothing.
 *
 * @param extensions Lowercase, without the dot, as the site config stores them
 * @returns The path without the extension, or null if it does not end in one of them
 */
export function stripPageExtension(urlPath: string, extensions?: string[] | null): string | null {
  if (!extensions || extensions.length < 1) {
    return null
  }
  const dot = urlPath.lastIndexOf('.')
  if (dot < 1 || urlPath[dot - 1] === '/' || urlPath.lastIndexOf('/') > dot) {
    return null
  }
  if (!extensions.includes(urlPath.slice(dot + 1).toLowerCase())) {
    return null
  }
  return urlPath.slice(0, dot)
}

/**
 * Which locale a page URL is addressed in, and what the path under it is.
 *
 * A site that brackets its URLs by locale reads `/fr/notes/one` as the page `notes/one` in French —
 * the first segment being the locale's SHORT code, the same one its content is filed under on a
 * storage target. Everything the wiki serves itself is under a `/_` segment and never reaches here.
 *
 * Mirrored on the frontend as `splitLocalePath` in `frontend/src/helpers/pagePaths.js`: the server
 * redirects a request that reaches it, but a link inside a page is followed by the router alone, so
 * both have to read a path the same way.
 *
 * @param prefixes The short code of each locale the site offers, mapped to the locale it names
 * @returns The locale and the path below it, or null when no segment names a locale
 */
export function splitLocalePath(
  urlPath: string,
  prefixes: Map<string, string>
): { locale: string; path: string } | null {
  const slash = urlPath.indexOf('/', 1)
  const first = slash < 0 ? urlPath.slice(1) : urlPath.slice(1, slash)
  const locale = prefixes.get(first)
  if (!locale) {
    return null
  }
  // -> `/fr` alone is the French home page, which is `/` under the prefix
  return { locale, path: slash < 0 ? '/' : urlPath.slice(slash) }
}

/**
 * Generate SHA-1 Hash of a string
 *
 * @param str String to hash
 * @returns Hashed string
 */
export function generateHash(str: string): string {
  return crypto.createHash('sha1').update(str).digest('hex')
}

/**
 * Compare two secrets without leaking which character stopped the comparison.
 *
 * `===` on strings returns as soon as it finds a difference, and the time that takes is measurable
 * across enough attempts. Both sides are digested first because `timingSafeEqual` throws on operands
 * of different lengths — the digest is a fixed 32 bytes, so the length of the candidate says nothing.
 */
export function timingSafeCompare(a: string, b: string): boolean {
  const digest = (value: string) => crypto.createHash('sha256').update(value).digest()
  return crypto.timingSafeEqual(digest(a), digest(b))
}

/**
 * Hash a page path the way the frontend does.
 *
 * A page is addressed by the hash of its path rather than the path itself, so that a URL with slashes
 * in it stays a single path segment. The frontend computes this before asking for a page, so the two
 * implementations have to agree exactly — this is cyrb53, mirroring `fastHash` in
 * `frontend/src/stores/page.js`. Not a security boundary: it is a lookup key, and it is checked
 * against the site it was requested for.
 *
 * @param str Page path, without a leading slash
 * @returns 53-bit hash as a hex string
 */
export function generatePathHash(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)

  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/**
 * How long a duration written the way the admin area writes them lasts, in seconds.
 *
 * `30s`, `15m`, `2h`, `7d`, `2w`, `1y` — one number and one unit, which is the form every duration
 * setting takes (the JWT ones included) and the form `DURATION_PATTERN` in `models/security.ts`
 * accepts. A year is 365 days and a month is not offered at all: these measure how long something
 * lasts, not what date it lands on, so a calendar has no say in it.
 *
 * @param fallback Returned for anything unparseable, so one bad setting cannot turn a limit off
 */
export function durationToSeconds(value: unknown, fallback: number): number {
  const match = /^(\d+)([smhdwy])$/.exec(String(value ?? '').trim())
  if (!match) {
    return fallback
  }
  const seconds = Number(match[1]) * DURATION_UNIT_SECONDS[match[2] as DurationUnit]
  return seconds > 0 ? seconds : fallback
}

/**
 * Get default value of type
 *
 * @param type primitive type name
 * @returns Default value
 */
export function getTypeDefaultValue(type: string): string | number | boolean | undefined {
  switch (type.toLowerCase()) {
    case 'string':
      return ''
    case 'number':
      return 0
    case 'boolean':
      return false
  }
}

/**
 * A single prop, as declared in a module `definition.yml`. Either the bare primitive type name
 * (e.g. `String`) or an object describing the prop in full.
 */
export type ModulePropDeclaration = ModulePropDefinition | string

/**
 * What a prop holding a path ON THIS SERVER is, which decides what it may point at.
 *
 * `data` is a folder a target writes into: its own folder inside the wiki's data directory, or
 * anywhere on the machine once the operator allows it with `security.storageAllowExternalPaths`
 * (`storage.checkLocalPath`).
 *
 * `credential` is a file a target READS a credential from — a private key. That is the machine's
 * credential rather than one entered for the target, so it is set and read only while the operator
 * allows local credentials (`security.storageAllowLocalCredentials`).
 *
 * Absent on every prop that is not a local path at all, which includes the ones that look like one:
 * an object store's key prefix and an SFTP base path name a place on somebody else's server, where
 * this process has no reach of its own.
 */
export type ModuleLocalPathScope = 'data' | 'credential'

/**
 * What a prop means to git, for a value the module puts on git's command line.
 *
 * `remote` is a repository's address. Git also reads a path or a `file://` URL there as a repository
 * on THIS machine, and runs `receive-pack` in it, which takes its `config` from that folder — so a
 * folder laid out as a repository by somebody else is a command run on the next push. So a remote
 * has to reach another machine, for every caller (`storage.checkGitRemote`).
 *
 * `branch` is a branch name, held to git's own rules for everybody (`isValidBranchName`), since a
 * name starting with a dash is an option to the commands it is given to.
 */
export type ModuleGitValue = 'remote' | 'branch'

/**
 * What a prop says about recognizing an SSH server.
 *
 * `known-hosts` holds the host keys it is recognized by, in the format of a `known_hosts` file
 * (`parseKnownHosts`).
 *
 * `any-host-key` is a switch that has none of them checked. It is set and followed only while the
 * operator allows it (`security.storageAllowAnyHostKey`), since whoever answers in the server's place
 * is then sent the target's credentials.
 */
export type ModuleSshValue = 'known-hosts' | 'any-host-key'

export interface ModulePropDefinition {
  type: string
  default?: unknown
  title?: string
  hint?: string
  enum?: string[] | false
  enumDisplay?: string
  multiline?: boolean
  sensitive?: boolean
  credentialScope?: boolean
  readOnly?: boolean
  localPath?: ModuleLocalPathScope
  git?: ModuleGitValue
  ssh?: ModuleSshValue
  pattern?: string
  min?: number
  icon?: string
  order?: number
  if?: unknown[]
}

/** A prop after normalization, with every field resolved to a concrete value. */
export interface ModuleProp {
  default: unknown
  type: string
  title: string
  hint: string
  enum: string[] | false
  enumDisplay: string
  multiline: boolean
  sensitive: boolean
  /**
   * This prop says what the module's credentials are presented to: the host, or the repository on it. A stored secret is kept only for the destination it was entered for, so a patch
   * changing one of these drops every sensitive prop it does not set again — otherwise whoever may
   * edit the target but was never shown its password could point the target at a server of their
   * own and have the next sync deliver the password there. See `storage.buildConfig`.
   */
  credentialScope: boolean
  /** Shown but not editable — the module declares something this server cannot currently change. */
  readOnly: boolean
  /** Null unless this prop holds a path on this server. See `ModuleLocalPathScope`. */
  localPath: ModuleLocalPathScope | null
  /** Null unless git reads this prop. See `ModuleGitValue`. */
  git: ModuleGitValue | null
  /** Null unless this prop is about recognizing an SSH server. See `ModuleSshValue`. */
  ssh: ModuleSshValue | null
  /**
   * A regular expression a string value has to match in full, or null. Written without `^` and `$`:
   * the check anchors it, so an alternation cannot leave one end open. Checked for every caller by
   * `storage.validateConfig` and by the SIEM model, which lets an empty value through; no other kind
   * of module enforces it. Make it match the
   * empty string when leaving the prop unset is allowed, and say in the `hint` what it requires,
   * since the refusal quotes the hint.
   */
  pattern: string | null
  /**
   * The lowest value a number prop may be set to, or null. Checked by every module kind's
   * `validateConfig`, and handed to the admin area's input as its native `min`.
   */
  min: number | null
  icon: string
  order: number
  if: unknown[]
}

/**
 * What a sensitive prop's value is replaced with on its way to a client.
 *
 * A prop marked `sensitive` is write-only: an API key or a password an administrator has entered is
 * never sent back out, not even to somebody who could read it from the database anyway — a form that
 * carries it is a form that leaks it into a browser cache, a proxy log or a screen share. The prop is
 * still editable, so something has to occupy the field, and a fixed placeholder is what lets a client
 * round-trip the whole configuration back without having to know which fields it was not given.
 *
 * A value the client sends unchanged therefore means "leave it alone", and `isSensitiveMask` is the
 * check every writer has to make. Emptying the field is still how a stored secret is removed, since
 * an empty string is not the mask.
 */
export const SENSITIVE_MASK = '••••••••'

/**
 * Whether an incoming value is the mask, i.e. a value the client was never given in the first place.
 *
 * Only for a prop declared sensitive: the mask is an ordinary string, and a prop that is not
 * write-only may legitimately be set to it.
 */
export function isSensitiveMask(prop: ModuleProp, value: unknown): boolean {
  return prop.sensitive && value === SENSITIVE_MASK
}

/**
 * Whether a prop is in use under a given config, i.e. whether every one of its `if` conditions holds.
 * The server-side half of the admin area's `configIfCheck`, which hides a prop whose conditions do
 * not hold.
 */
export function modulePropApplies(prop: ModuleProp, config: Record<string, any>): boolean {
  return (prop.if as Array<{ key: string; eq: unknown }>).every((c) => config[c?.key] === c?.eq)
}

/**
 * A path prop's value as an absolute path on this server.
 *
 * Relative to the install directory, which is what every hint on these props promises and what the
 * modules themselves resolve against.
 */
export function resolveLocalPath(value: string): string {
  return path.resolve(WIKI.ROOTPATH, value)
}

/** The wiki's own data directory, absolute. */
export function dataPathRoot(): string {
  return path.resolve(WIKI.ROOTPATH, WIKI.config.dataPath)
}

/**
 * The folders the wiki keeps for itself at the top of its data directory.
 *
 * `cache` is derived data the models fill and sweep (served files, unpacked blocks, icons, import
 * staging); `secure` holds credentials written out of a module's config, such as a git target's SSH
 * key. A storage target pointed into either could read them or write over them, so
 * `storage.localPathRefusal` refuses both, to every caller. Anything new the wiki
 * writes under the data directory goes in one of these, through `internalDataPath`, or on this list.
 */
export const INTERNAL_DATA_DIRS = ['cache', 'secure'] as const

export type InternalDataDir = (typeof INTERNAL_DATA_DIRS)[number]

/** A path inside one of the wiki's own folders under the data directory. */
export function internalDataPath(dir: InternalDataDir, ...segments: string[]): string {
  return path.join(dataPathRoot(), dir, ...segments)
}

/**
 * A path's segments below the data directory: empty for the data directory itself, and null for a
 * path that is not inside it.
 *
 * Compared as resolved paths through `path.relative` rather than as strings, because a prefix test
 * would accept `/data/wiki-elsewhere` for a data directory of `/data/wiki` — the sibling whose name
 * merely starts the same way. `..` in the result is what says the path climbs back out; an absolute
 * result is what says it was never under it at all (a different drive on Windows).
 *
 * Symlinks are not resolved: the check is about what an administrator may WRITE in a settings field,
 * and following links would need the path to exist, which the folder a target is about to create
 * does not yet. Nothing the wiki writes under the data directory is a link.
 */
export function dataPathSegments(value: string): string[] | null {
  const relative = path.relative(dataPathRoot(), resolveLocalPath(value))
  if (relative.length < 1) {
    return []
  }
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return null
  }
  return relative.split(path.sep)
}

/**
 * A module's stored config with every sensitive value replaced by the mask.
 *
 * What a route answers with, rather than what a module is given — the modules read the real values
 * out of the same objects, so this has to be the last thing that happens on the way out.
 *
 * An empty value is left empty rather than masked, because the mask is a statement that something is
 * stored: dots over nothing would have an administrator believe a credential is set and hide the
 * fact that the target is running on the machine's own identity.
 */
export function maskSensitiveProps(
  props: Record<string, ModuleProp>,
  config: Record<string, any>
): Record<string, any> {
  const masked: Record<string, any> = { ...config }
  for (const [key, prop] of Object.entries(props)) {
    if (prop.sensitive && typeof masked[key] === 'string' && masked[key].length > 0) {
      masked[key] = SENSITIVE_MASK
    }
  }
  return masked
}

/**
 * A module's `definition.yml`, with the directory's name as its `key` and a `title` and `props` it is
 * certain to have.
 *
 * @throws When it is missing, is not YAML, or is not a definition — for the caller to skip the module
 */
export async function readModuleDefinition(modulePath: string): Promise<Record<string, any>> {
  const key = path.basename(modulePath)
  const parsed = load(await fs.promises.readFile(path.join(modulePath, 'definition.yml'), 'utf8'))
  if (!isPlainObject(parsed)) {
    throw new Error('definition.yml does not hold a definition.')
  }
  const { title, props } = parsed as Record<string, any>
  if (!isNil(props) && !isPlainObject(props)) {
    throw new Error('props in definition.yml must be a map of settings.')
  }
  return { ...parsed, key, title: String(title ?? key), props: props ?? {} }
}

/** @throws When a prop is declared in a way no form could be drawn from */
export function parseModuleProps(
  props: Record<string, ModulePropDeclaration>
): Record<string, ModuleProp> {
  const result: Record<string, ModuleProp> = {}
  for (const [key, value] of Object.entries(props)) {
    const def: Partial<ModulePropDefinition> = isPlainObject(value) ? value : {}
    const type = def.type || value
    if (typeof type !== 'string') {
      throw new Error(`The prop "${key}" has no type.`)
    }
    if (def.enum && !(Array.isArray(def.enum) && def.enum.every((e) => typeof e === 'string'))) {
      throw new Error(`The enum of the prop "${key}" must be a list of strings.`)
    }
    const defaultValue = !isNil(def.default) ? def.default : getTypeDefaultValue(type)
    result[key] = {
      default: defaultValue,
      type: type.toLowerCase(),
      title: def.title || startCase(key),
      hint: def.hint || '',
      enum: def.enum || false,
      enumDisplay: def.enumDisplay || 'select',
      multiline: def.multiline || false,
      sensitive: def.sensitive || false,
      credentialScope: def.credentialScope || false,
      readOnly: def.readOnly || false,
      localPath: def.localPath ?? null,
      git: def.git ?? null,
      ssh: def.ssh ?? null,
      pattern: def.pattern ?? null,
      min: def.min ?? null,
      icon: def.icon || 'rename',
      order: def.order || 100,
      if: def.if ?? []
    }
  }
  return result
}

/**
 * Whether a prop a module requires still has to be filled in.
 *
 * A number of 0 is an empty one: it is what such a field starts at, and what the admin form sends for
 * one that was cleared. Mirrored by `frontend/src/helpers/moduleProps.js`, which the admin screens ask.
 */
export function isModulePropEmpty(prop: ModuleProp | undefined, value: unknown): boolean {
  return prop?.type === 'number' ? !Number(value) : `${value ?? ''}`.trim().length < 1
}

export function replyWithFile(reply: FastifyReply, filePath: string): FastifyReply {
  const stream = fs.createReadStream(filePath)
  reply.header('Content-Type', mime.getType(filePath))
  return reply.send(stream)
}

/**
 * Basic markdown as the text it says, for somewhere that cannot render it: links reduced to their
 * text, emphasis, code, quote and heading marks dropped, list markers taken off. Whitespace is left
 * as it was, for the caller to fold or to split into paragraphs.
 *
 * The server has no markdown renderer -- a page's HTML is produced by the browser that changed it --
 * and a feedback idea's excerpt and a board's introduction in the crawler's document only need the
 * words.
 */
export function markdownToPlainText(markdown: string): string {
  return (
    markdown
      // -> Neither part may hold the bracket it opens with, but for one balanced pair in the
      //    destination: a run of unclosed `[` or `[](` would otherwise be rescanned from each of them
      .replace(/!?\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
      .replace(/[`*_~>#|]/g, '')
      // -> `[ \t]` rather than `\s` at the start of a line, which would reach back over the blank line
      //    before a list and run it into the paragraph above
      .replace(/^[ \t]*(?:[-+]|\d+\.)[ \t]+/gm, '')
  )
}

export class CustomError extends Error {
  statusCode: number

  constructor(name: string, message: string, statusCode = 400) {
    super(message)
    this.name = name
    this.statusCode = statusCode
  }
}

/**
 * Rethrow a failure raised by the authentication models as an HTTP error.
 *
 * Those models signal a rejected request by throwing an `ERR_*` code rather than prose, because the
 * client has a translation for each one — so the code travels to the client as the message of a 400.
 * Anything else is an actual fault and is left alone, for the error handler to log and answer 500 to.
 */
export function rethrowAsBadRequest(err: any): never {
  if (typeof err?.message === 'string' && err.message.startsWith('ERR_')) {
    throw new CustomError('Bad Request', err.message)
  }
  throw err
}
