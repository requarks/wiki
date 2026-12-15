/**
 * Where a login goes when it was on its way somewhere.
 *
 * A reader sent to the login screen because the page they asked for needs an account is sent back to
 * that page afterwards. The destination rides in the login URL as `?redirect=`, and it wins over
 * everything: the reader was on their way there.
 *
 * A login somebody chose to make -- the Login button in the header -- carries the page it was made
 * from as `?from=` instead, which is weaker. The site's Login Redirect and First-time Login Redirect
 * settings (or a group's) decide where that one lands, and only when they leave it at the home page
 * does the reader go back to where they were. Those settings are the server's answer, `redirect` on a
 * login response.
 *
 * Both parameters are what the server hands back after a provider login that failed, so a second
 * attempt still lands where the first was going.
 */

import { splitLocalePath } from '@/helpers/pagePaths'
import { useSiteStore } from '@/stores/site'

/**
 * Whether a value is a path on this wiki and so safe to send the browser to. Mirrors
 * `isLocalRedirectPath` in the backend's `helpers/common.ts`: the destination comes off a URL anybody
 * can write, and a login page that forwards to wherever it is told is a lure.
 */
export function isLocalRedirectPath(value) {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return /^\/(?![/\\])/.test(value) && !/[\\\u0000-\u001f\u007f]/.test(value)
}

/**
 * Whether a value is something a login or logout redirect setting may hold: a path on this wiki or an
 * absolute `http(s)` URL. Mirrors `isRedirectTarget` in the backend's `helpers/common.ts`, which
 * refuses anything else on save. Checked here too because the browser navigates to it with
 * `location`, where a `javascript:` URL runs as script -- and a value stored before the server
 * checked, or by a 2.x import, never passed that test.
 */
export function isRedirectTarget(value) {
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

/** A redirect the server answered with, or the site root where it is missing or not navigable. */
export function redirectTargetOr(value) {
  return value && isRedirectTarget(value) ? value : '/'
}

/**
 * The login route for a reader on their way to `destination`.
 *
 * The site root carries nothing: it is where a login lands by default anyway, and saying so would
 * override the settings that exist to send it somewhere better. That includes the root under a locale
 * prefix -- `/en` -- which is where a site with Force Locale Prefix on sends `/`, so a reader logged
 * out to the root and refused there arrives at `/en` rather than `/`.
 */
export function loginLocation(destination) {
  return isDestination(destination)
    ? { path: '/login', query: { redirect: destination } }
    : { path: '/login' }
}

/**
 * The login route for a reader choosing to log in from `origin`, the page they are on: back there
 * afterwards, unless the login redirect settings name somewhere other than the home page.
 */
export function loginLocationFrom(origin) {
  return isDestination(origin) ? { path: '/login', query: { from: origin } } : { path: '/login' }
}

/** The destination the current login screen was given, or null when it was opened on its own. */
export function loginDestination() {
  return destinationOf(new URLSearchParams(window.location.search).get('redirect'))
}

/**
 * A login route's `redirect` value as a destination, or null where it is missing or not one -- for a
 * route not yet navigated to, where `loginDestination` would read the address being left.
 */
export function destinationOf(value) {
  return typeof value === 'string' && isDestination(value) ? value : null
}

/** The page the current login screen was opened from by choice, or null when there is none. */
export function loginOrigin() {
  const origin = new URLSearchParams(window.location.search).get('from')
  return isDestination(origin) ? origin : null
}

/**
 * Where a login lands, given the server's answer: the destination the reader was on their way to,
 * then the login redirect settings, then -- where those come to no more than the home page -- the
 * page the login was made from.
 */
export function loginLandingFor(serverRedirect) {
  const target = redirectTargetOr(serverRedirect)
  return loginDestination() ?? (target === '/' ? loginOrigin() : null) ?? target
}

/**
 * A path worth going back to: on this wiki, not the root (see `loginLocation`), and not the login
 * screen itself, which would only nest one destination inside another.
 */
function isDestination(value) {
  return isLocalRedirectPath(value ?? '') && !isRoot(value) && !/^\/login(?:[/?#]|$)/.test(value)
}

/** The site root, bare or under a locale prefix, ignoring a query or a fragment. */
function isRoot(value) {
  const path = value.replace(/[?#].*$/, '')
  return path === '/' || splitLocalePath(path, useSiteStore().localePrefixes)?.path === '/'
}
