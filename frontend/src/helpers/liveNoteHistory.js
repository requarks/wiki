import { NOTE_KEY_PATTERN } from '@/stores/liveNote'

/**
 * The live notes this browser has opened recently, per site -- what `/_notes` lists (`LiveNoteHistory.vue`),
 * the way HedgeDoc's history does.
 *
 * Kept in `localStorage` and nowhere else: a note's key is its credential, and nothing on the server
 * lists notes by who has visited them (see "Not a page" in the live notes rule). So it is this browser's
 * history, and clearing site data clears it.
 *
 * Each entry is `{ key, title, visitedAt, pinned }`: `visitedAt` an ISO instant, `title` the note's as
 * it was last seen ('' for one with no heading). Capped at `HISTORY_MAX`, dropping the oldest unpinned
 * entry first.
 *
 * Every access is wrapped: a browser blocking site data throws on merely reading `localStorage`, and
 * that costs the history and nothing else.
 */

export const HISTORY_MAX = 30

const STORAGE_PREFIX = 'wiki.liveNotes.history:'

/** The storage key for a site's history, also what a `storage` event from another tab names. */
export function historyStorageKey(siteId) {
  return `${STORAGE_PREFIX}${siteId}`
}

/** Whether a stored entry is still one: the storage is the browser's, and anything may be in it. */
function isEntry(entry) {
  return (
    typeof entry?.key === 'string' &&
    NOTE_KEY_PATTERN.test(entry.key) &&
    typeof entry.title === 'string' &&
    typeof entry.visitedAt === 'string' &&
    typeof entry.pinned === 'boolean' &&
    isInstant(entry.visitedAt)
  )
}

function isInstant(value) {
  try {
    Temporal.Instant.from(value)
    return true
  } catch {
    return false
  }
}

/** The site's history, in no particular order. See `sortHistory` for the order it is shown in. */
export function readHistory(siteId) {
  if (!siteId) {
    return []
  }
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(historyStorageKey(siteId)) ?? '[]')
    return Array.isArray(stored) ? stored.filter(isEntry) : []
  } catch {
    return []
  }
}

function writeHistory(siteId, entries) {
  try {
    globalThis.localStorage?.setItem(historyStorageKey(siteId), JSON.stringify(entries))
  } catch {
    // -> A browser refusing storage costs the history and nothing else
  }
}

/** Whether `a` was visited after `b`. */
function compareVisited(a, b) {
  return Temporal.Instant.compare(
    Temporal.Instant.from(b.visitedAt),
    Temporal.Instant.from(a.visitedAt)
  )
}

/** Pinned entries first, and most recently visited first within each. */
export function sortHistory(entries) {
  return entries.toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || compareVisited(a, b))
}

/** The note was just opened: to the top of the history, with its title as it is now. */
export function recordVisit(siteId, { key, title }) {
  if (!siteId || !key) {
    return
  }
  const entries = readHistory(siteId)
  const existing = entries.find((entry) => entry.key === key)
  const visitedAt = Temporal.Now.instant().toString({ smallestUnit: 'millisecond' })
  const others = entries.filter((entry) => entry.key !== key)
  const visited = { key, title: title ?? '', visitedAt, pinned: existing?.pinned ?? false }
  /*
    The rest cut to make room, in the order they are shown, so that the oldest unpinned entries go
    first and the oldest pinned ones only once nothing unpinned is left -- the cap holds regardless of
    what has been pinned. The one just visited is set apart from the cut, so it always stays.
  */
  writeHistory(siteId, [visited, ...sortHistory(others).slice(0, HISTORY_MAX - 1)])
}

/** The open note's title changed: the entry follows it, without counting as another visit. */
export function updateTitle(siteId, key, title) {
  const entries = readHistory(siteId)
  const entry = entries.find((item) => item.key === key)
  if (entry && entry.title !== (title ?? '')) {
    entry.title = title ?? ''
    writeHistory(siteId, entries)
  }
}

export function setPinned(siteId, key, pinned) {
  const entries = readHistory(siteId)
  const entry = entries.find((item) => item.key === key)
  if (entry) {
    entry.pinned = pinned
    writeHistory(siteId, entries)
  }
}

/** Out of the history: removed by hand, or the note turned out to be gone. */
export function forgetNote(siteId, key) {
  const entries = readHistory(siteId)
  const remaining = entries.filter((entry) => entry.key !== key)
  if (remaining.length !== entries.length) {
    writeHistory(siteId, remaining)
  }
}
