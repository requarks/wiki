import { shallowRef } from 'vue'

import { isDataRoomPath } from './pagePaths'

/**
 * The secret in a link to a data room, `/p/<key>#<secret>`, and in a request for files,
 * `/p/<key>/upload#<secret>`. The two open different things, and are never tried for one another.
 *
 * It is after the `#` because a browser never sends that part to a server, so it is in no log. It has to
 * stay that way: the first thing done with it is to take it out of the address, before a request or a
 * redirect -- the sign-in screen, for one, is handed the address to come back to in a query string,
 * which servers do log.
 */

/** What `POST …/passes` and `POST …/file-requests` make: 32 random bytes, base64url. */
const SECRET_PATTERN = /^#[A-Za-z0-9_-]{40,128}$/

/** Where a secret waits out a trip to the sign-in screen: this tab alone, and only that long. */
const STORAGE_KEY = 'wiki.dataRoomSecret'

/** Where a request's waits for the page to be reloaded, there being no session that remembers it. */
const UPLOAD_STORAGE_KEY = 'wiki.dataRoomUploadSecret'

/**
 * The secret of the link that was opened, until the room has tried it: `{ key, secret }`, or null.
 * Watched by `pages/DataRoom.vue`, since a link can be pasted into a tab that is in the room already.
 */
export const pendingSecret = shallowRef(null)

/** The secret of the request for files that is open, as `{ key, secret }`, or null. Kept for as long as the tab. */
export const uploadSecret = shallowRef(null)

/** The room and secret an address carries, or null. A file's address has none: its `#` is a heading. */
function secretIn(path, hash) {
  const match = /^\/p\/([A-Za-z0-9]{32})(\/upload)?\/?$/.exec(path)
  return match && isDataRoomPath(path) && SECRET_PATTERN.test(hash)
    ? { key: match[1], secret: hash.slice(1), isUpload: Boolean(match[2]) }
    : null
}

/** Hand a secret to the page it is for. */
function hold({ key, secret, isUpload }) {
  if (!isUpload) {
    pendingSecret.value = { key, secret }
    return
  }
  uploadSecret.value = { key, secret }
  try {
    sessionStorage.setItem(UPLOAD_STORAGE_KEY, JSON.stringify(uploadSecret.value))
  } catch {}
}

/** Take it out of the address the document was opened at. */
export function takeSecretFromAddress() {
  const found = secretIn(window.location.pathname, window.location.hash)
  if (found) {
    window.history.replaceState(window.history.state, '', window.location.pathname)
    hold(found)
    return
  }
  try {
    uploadSecret.value = JSON.parse(sessionStorage.getItem(UPLOAD_STORAGE_KEY))
    const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY))
    if (kept && window.location.pathname.startsWith(`/p/${kept.key}`)) {
      sessionStorage.removeItem(STORAGE_KEY)
      pendingSecret.value = kept
    }
  } catch {}
}

/** And out of one pasted into a tab already on the room, which loads nothing and only navigates. */
export function catchPastedSecrets(router) {
  router.beforeEach((to, from) => {
    const found = secretIn(to.path, to.hash)
    // -> Coming from anywhere else is a page load, which has to find the secret where it is
    if (!found || !isDataRoomPath(from.path)) {
      return
    }
    hold(found)
    return { path: to.path, query: to.query, replace: true }
  })
}

/** Keep it for after the sign-in screen, which is a page load away and back. */
export function keepSecretForSignIn(found) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(found))
  } catch {}
}
