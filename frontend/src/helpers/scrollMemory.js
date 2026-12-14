/**
 * Where the reader was on each page they left, so that Back puts them there again.
 *
 * The browser does this on its own for the document, and so does the router's `scrollBehavior` --
 * but a page's article has its own scroller, the shell around it holding still, and neither of them
 * knows it exists. Going back used to land at the top of the page the reader had been halfway down.
 *
 * A position belongs to an ENTRY in the session history, not to a path: the same page reached twice
 * is two entries, each with its own place. The entry is named by an id this keeps in `history.state`
 * beside the router's own fields, which the router carries over every time it rewrites that state.
 *
 * A position is only handed back when the reader is TRAVERSING the history -- Back, Forward, or a
 * reload of the tab -- which is when the browser would restore the document. A link to a page they
 * have seen before is a new visit and starts at the top, and so does a `router.replace`, which keeps
 * the entry (and its id) but puts another page in it.
 *
 * Kept in `sessionStorage` too, so the place survives the application being thrown away: following a
 * link out of the wiki and coming back loads it afresh, with the history entry still holding its id.
 */

const STATE_KEY = 'wikiScrollEntry'
const STORAGE_KEY = 'wiki:scrollMemory'

/** How many entries are remembered; the oldest are dropped first. */
const LIMIT = 100

/** How often a restore is tried again while the page is still growing to its full height. */
const SAMPLE_MS = 60

/** Offsets as written by `remember`, in the order last written. */
let positions = null

/** The entry being shown, and whether the reader arrived at it by traversing the history. */
let arrival = { id: null, traversed: false }

/** Set by a `popstate`, and read by the navigation it starts. */
let popped = false

/** Bumped on every arrival, so a restore still running for the page before stops. */
let generation = 0

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function load() {
  if (!positions) {
    try {
      positions = new Map(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]'))
    } catch {
      positions = new Map()
    }
  }
  return positions
}

function save() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...positions]))
  } catch {
    // -> Storage refused (full, or turned off): still remembered for as long as the app is open
  }
}

/**
 * The id of the history entry on screen, giving it one if it has none yet.
 *
 * Not `crypto.randomUUID`, which a wiki served over plain http on an intranet does not have.
 */
function entryId() {
  const state = window.history.state ?? {}
  if (state[STATE_KEY]) {
    return state[STATE_KEY]
  }
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  // -> No URL: the entry keeps the one it has
  window.history.replaceState({ ...state, [STATE_KEY]: id }, '')
  return id
}

/** Whether the document itself was loaded by Back, Forward or a reload. */
function loadedByTraversal() {
  const [entry] = performance.getEntriesByType?.('navigation') ?? []
  return entry?.type === 'back_forward' || entry?.type === 'reload'
}

/**
 * Follow the router through the history. Called once, as the router is made.
 *
 * The `popstate` is heard through the router's own history object rather than the window, so it is
 * the same event the router acts on and arrives before the navigation it causes.
 */
export function trackHistoryEntries(router) {
  router.options.history.listen(() => {
    popped = true
  })
  let initial = true
  router.afterEach((to, from, failure) => {
    const traversed = popped || (initial && loadedByTraversal())
    popped = false
    /*
      A navigation that did not happen left the reader where they were. A refused Back above all: the
      router undoes it with a `history.go` that has not landed yet, so `history.state` still names the
      entry that was refused, and taking it would file this page's place under another entry.
    */
    if (failure) {
      return
    }
    initial = false
    generation++
    arrival = { id: entryId(), traversed }
  })
}

/**
 * Remember how far down the page on screen is scrolled. Called as it is left, while the scroller
 * still holds the page being left -- the next one is not swapped in until it has loaded.
 */
export function rememberScroll(top) {
  if (!arrival.id) {
    return
  }
  const memory = load()
  // -> Deleted first so the entry moves to the end, which is what keeps the oldest at the front
  memory.delete(arrival.id)
  if (top > 0) {
    memory.set(arrival.id, Math.round(top))
  }
  while (memory.size > LIMIT) {
    memory.delete(memory.keys().next().value)
  }
  save()
}

/**
 * Where to put the page just arrived at: the offset it was left at, when the reader came back to it
 * through the history, or null to start it the way a new visit starts.
 */
export function recalledScroll() {
  return arrival.traversed ? (load().get(arrival.id) ?? null) : null
}

/**
 * Scroll the page back to where it was, and keep at it while the page grows into its height.
 *
 * The article is drawn at once, but blocks and images arrive after it and lengthen it as they do, so
 * an offset further down than the page first reaches is clamped short. Tried again until it holds,
 * the reader scrolls for themselves, or the reader goes somewhere else.
 *
 * The first attempt happens before this returns, so a caller can have it inside a view transition.
 */
export async function restoreScrollWhenReady(scroller, top, { timeout = 3000 } = {}) {
  const run = generation
  const deadline = performance.now() + timeout
  scroller.scrollTo({ top, left: 0, behavior: 'instant' })
  let placed = scroller.scrollTop
  while (Math.abs(placed - top) > 1 && performance.now() < deadline) {
    await delay(SAMPLE_MS)
    // -> Moved by anything other than this, which is the reader taking over
    if (run !== generation || !scroller.isConnected || Math.abs(scroller.scrollTop - placed) > 1) {
      return
    }
    scroller.scrollTo({ top, left: 0, behavior: 'instant' })
    placed = scroller.scrollTop
  }
}
