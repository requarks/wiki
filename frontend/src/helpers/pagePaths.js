/**
 * The one spelling a page path is looked up under.
 *
 * Mirrors `normalizePagePath` in the backend's `helpers/common.ts`: wrapping slashes dropped,
 * whitespace to hyphens, lowercased and NFC-normalized. A path being WRITTEN goes through
 * `normalizeNewPagePath` instead, which also turns underscores into hyphens — a page written before
 * that rule may still have one, and looking it up through that would miss it.
 */
export function normalizePagePath(input) {
  return (input ?? '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replaceAll(/\s+/g, '-')
    .toLowerCase()
    .normalize('NFC')
}

/**
 * The spelling a page or folder path is written under: `normalizePagePath`, with every run of spaces,
 * underscores and hyphens turned into a single hyphen, and none left at either end of a segment.
 *
 * Mirrors `normalizeNewPagePath` in the backend's `helpers/common.ts`, so that a path typed into a
 * dialog is corrected in front of the person typing it rather than silently changed by the server
 * after they hit save. Whether what comes out is *allowed* is `isValidPathSegment`'s question.
 */
export function normalizeNewPagePath(input) {
  return (
    normalizePagePath((input ?? '').trim().replaceAll(/[\s_-]+/g, '-'))
      .split('/')
      // -> A hyphen only separates, so one left at either end of a segment is dropped
      .map((segment) => segment.replaceAll(/^-+|-+$/g, ''))
      .join('/')
  )
}

/**
 * Longest a path segment may be, in UTF-8 bytes. Mirrors `MAX_PATH_SEGMENT_BYTES` in the backend's
 * `helpers/common.ts`, which says where the number comes from.
 */
const MAX_PATH_SEGMENT_BYTES = 240

/**
 * Longest a whole page path may be, in characters as `pathLength` counts them. Mirrors
 * `MAX_PAGE_PATH_LENGTH` in the backend's `helpers/common.ts`, which says where the number comes from.
 */
export const MAX_PAGE_PATH_LENGTH = 255

/**
 * A path's length as the server holds it to `MAX_PAGE_PATH_LENGTH`: in characters, so an emoji is
 * one rather than the two `.length` counts. Mirrors `pathLength` in the backend's `helpers/common.ts`.
 */
export function pathLength(path) {
  return [...path].length
}

/** Letters and digits of any script, combining marks, and the hyphen -- never at either end. */
const PATH_SEGMENT = /^[\p{L}\p{M}\p{N}](?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?$/u

const utf8 = new TextEncoder()

/**
 * Whether a normalized segment is one a path may be written with. Mirrors `isValidPathSegment` in the
 * backend's `helpers/common.ts`.
 */
export function isValidPathSegment(segment) {
  return PATH_SEGMENT.test(segment) && utf8.encode(segment).length <= MAX_PATH_SEGMENT_BYTES
}

/**
 * A path segment as a dialog sends it: what `normalizeNewPagePath` makes of what was typed — unless
 * it is the name the page or folder already has, asked for again, which comes back exactly as it is.
 * The server does the same, so that renaming only the title of a page written before underscores
 * became hyphens does not move it.
 *
 * @param current The name it has now, when there is one
 */
export function pathSegmentToWrite(input, current = null) {
  return current !== null && normalizePagePath(input) === current
    ? current
    : normalizeNewPagePath(input)
}

/**
 * The path segment a title suggests, for a dialog that fills one in as the title is typed.
 *
 * Anything that cannot be in a segment becomes a hyphen rather than disappearing — `C++ Guide` is
 * `c-guide`, and `日本語・ガイド` is `日本語-ガイド` — and the result is cut to the byte limit on a whole
 * character.
 */
export function pathSegmentFromTitle(title) {
  const slug = (title ?? '')
    .toLowerCase()
    .normalize('NFC')
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replaceAll(/^-+|-+$/g, '')
  return fitPathSegment(slug, Infinity)
}

/**
 * A segment cut to fit at most `maxLength` characters (as `pathLength` counts them) and the byte limit
 * of a segment, `suffix` included, on a whole character and with no hyphen left before the suffix:
 * for a segment that has to leave room for the rest of its path, or tell itself from a sibling's with
 * a `-2`. Empty when not one character of `segment` fits beside the suffix.
 *
 * @param {string} segment
 * @param {number} maxLength
 * @param {string} [suffix] Put after what is kept, as long as something is
 */
export function fitPathSegment(segment, maxLength, suffix = '') {
  const maxChars = maxLength - pathLength(suffix)
  const maxBytes = MAX_PATH_SEGMENT_BYTES - utf8.encode(suffix).length
  let kept = ''
  let length = 0
  let used = 0
  for (const char of segment) {
    used += utf8.encode(char).length
    if (length >= maxChars || used > maxBytes) {
      break
    }
    kept += char
    length++
  }
  kept = kept.replace(/-+$/, '')
  return kept ? `${kept}${suffix}` : ''
}

/**
 * A URL path as the page path it spells: each segment percent-decoded.
 *
 * `route.path` is whatever the location was written as, because the router never decodes a path:
 * raw after the app pushes a raw string, percent-encoded after a reload or a click on a link in a
 * page, since the browser encodes what it puts in the address bar. So anything that compares a URL
 * with a page path, or hashes one, decodes it first. A segment that will not decode is not one a page
 * path could have produced, and is left as it is. Mirrors `decodeUrlPath` in the backend's
 * `helpers/common.ts`.
 */
export function decodeUrlPath(urlPath) {
  return (urlPath ?? '')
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
 * Drop a site's page extension from the end of a URL path.
 *
 * The server redirects these too, but a link inside page content is followed by the router without
 * ever asking it — so `/foo/bar.md` written into a page has to resolve to `/foo/bar` here as well.
 * Mirrors `stripPageExtension` in the backend's `helpers/common.ts`.
 *
 * @param extensions Lowercase and without the dot, as `siteStore.pageExtensions` holds them
 * @returns The path without the extension, or null if it does not end in one of them
 */
export function stripPageExtension(urlPath, extensions) {
  if (!extensions?.length) {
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
 * A site that brackets its URLs by locale reads `/fr/notes/one` as the page `notes/one` in French --
 * the first segment being the locale's SHORT code, the same one its content is filed under on a
 * storage target. The server redirects a request that reaches it, but a link inside a page is
 * followed by the router alone, so this mirrors `splitLocalePath` in the backend's `helpers/common.ts`
 * and the two have to read a path the same way.
 *
 * @param prefixes Map of short code to the locale it names, from `siteStore.localePrefixes`
 * @returns The locale and the path below it, or null when no segment names a locale
 */
export function splitLocalePath(urlPath, prefixes) {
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
 * Files a browser or a crawler asks for at the root by convention, and the root segments this app's
 * own router owns despite carrying no leading underscore.
 *
 * Mirrors `RESERVED_ROOT_FILES` and `RESERVED_ROOT_PATHS` in the backend's `helpers/common.ts`.
 */
const RESERVED_ROOT = new Set(['favicon.ico', 'robots.txt', 'sitemap.xml', 'login', 'a', 'i', 'n'])

/**
 * Whether a URL is a data room's: `/p/` and a key of exactly 32 letters and digits, with one of its
 * files after it, `upload` for the page somebody outside adds files on, or neither. A shape rather than a reserved segment, so that a site with pages under `p`
 * keeps every one of them. Mirrors `isDataRoomUrl` in the backend's `helpers/common.ts`, and the route
 * in `router/routes.js` matches exactly what this does, case included: an address the router took for
 * a room and the server did not would open one in a document served as a page.
 *
 * What it decides besides the route: a room is entered and left by a full page load. The server gives
 * its document a policy of its own and none of the site's analytics or injected HTML, and a document
 * keeps what it was loaded with, so walking in from a page would bring all of that along. See the guard
 * in `App.vue`.
 */
export function isDataRoomPath(urlPath) {
  return /^\/p\/[A-Za-z0-9]{32}(?:\/(?:[0-9a-f-]{36}|upload))?\/?$/.test(urlPath)
}

/**
 * Whether a URL addresses the page tree rather than the application itself.
 *
 * Everything the app mounts for itself sits under `/_…`, which is what makes this a prefix test
 * rather than a list — except for the sign-in form, the two short links to a page, `/a/<alias>`
 * and `/i/<id>`, which predate that convention, a live note's `/n/<key>`, and a data room's
 * `/p/<key>`, which only reserves its own shape ({@link isDataRoomPath}).
 *
 * Mirrors `isPageUrl` in the backend's `helpers/common.ts`, and has to: the two answer the same
 * question about the same URL, one for a request that reaches the server and one for a link the
 * router follows on its own. Where they disagreed, `/login` was a page to one of them — locale
 * prefixed into `/en/login`, which matches no route at all.
 */
export function isPagePath(urlPath) {
  const firstSegment = (urlPath.split('/')[1] ?? '').toLowerCase()
  return (
    !isDataRoomPath(urlPath) && !firstSegment.startsWith('_') && !RESERVED_ROOT.has(firstSegment)
  )
}

/**
 * Whether a path an import puts content under is one it may, as an error key or null: `invalid` for
 * a segment no path may hold, `long` for a path already past `MAX_PAGE_PATH_LENGTH`, `reserved` for
 * one the app owns. Blank is the site root, and fine.
 * Shared by the imports that ask for one (Confluence's per space, DokuWiki's for the whole wiki).
 */
export function prefixError(prefix) {
  const normalized = normalizeNewPagePath(prefix)
  if (!normalized) {
    return null
  }
  const segments = normalized.split('/')
  if (!segments.every(isValidPathSegment)) {
    return 'invalid'
  }
  if (pathLength(normalized) > MAX_PAGE_PATH_LENGTH) {
    return 'long'
  }
  if (!isPagePath(`/${normalized}`)) {
    return 'reserved'
  }
  return null
}
