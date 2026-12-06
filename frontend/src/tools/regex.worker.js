/**
 * Runs the Regex Tester's pattern against its text (`ToolRegex.vue`), off the main thread.
 *
 * A JavaScript regex can backtrack for longer than anybody will wait -- `(a+)+$` against a long run of
 * `a`s followed by something else -- and nothing interrupts a regex once it is running. In a worker the
 * tool can give up on it and terminate the worker, rather than the tab freezing as the reader types.
 *
 * Message in: `{ id, source, flags, text, replacement }` -- `replacement` null when there is nothing to
 * replace. Message out: `{ id, matches, truncated, replaced }`, or `{ id, error }`. The pattern has
 * already been compiled once on the main thread, which is where a syntax error is reported.
 */

/** Matches collected at most, so that `.` with `g` against a large text answers in reasonable size. */
const MAX_MATCHES = 1000

function matchOf(m) {
  return {
    index: m.index,
    text: m[0],
    // -> `undefined` for a group that did not take part, which posts as is and is shown as such
    groups: m.slice(1),
    named: m.groups ? { ...m.groups } : null
  }
}

self.onmessage = (ev) => {
  const { id, source, flags, text, replacement } = ev.data
  try {
    const re = new RegExp(source, flags)
    const matches = []
    let truncated = false
    if (re.global) {
      // -> matchAll steps past an empty match on its own, as replace does, so neither loops forever
      for (const m of text.matchAll(re)) {
        if (matches.length >= MAX_MATCHES) {
          truncated = true
          break
        }
        matches.push(matchOf(m))
      }
    } else {
      const m = re.exec(text)
      if (m) {
        matches.push(matchOf(m))
      }
    }
    // -> A sticky exec above moved lastIndex, and replace would start from there
    re.lastIndex = 0
    const replaced = replacement === null ? null : text.replace(re, replacement)
    self.postMessage({ id, matches, truncated, replaced })
  } catch (err) {
    self.postMessage({ id, error: err.message })
  }
}
