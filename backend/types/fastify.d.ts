/**
 * Module augmentations for Fastify.
 *
 * `@fastify/session` exposes `interface Session` inside the `fastify` module as the extension point
 * for application session data; everything Wiki.js stores on the session is declared here.
 */

import 'fastify'
import '@fastify/session'
import type { ApiKeyIdentity } from '../models/apiKeys.ts'
import type { PasskeyChallenge } from '../models/passkeys.ts'
import type { RouteScope } from '../models/personalTokens.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * Set by the API key hook in `index.ts` when a request carries a valid bearer key — a system API
     * key or a personal access token, told apart by `kind`. Null for cookie-authenticated and
     * anonymous requests.
     */
    apiKey?: ApiKeyIdentity | null
  }

  interface Session {
    /** Set by `models/users.ts` → `updateSession()` once a login completes. */
    authenticated?: boolean
    user?: {
      id: string
      email: string
      name: string
      hasAvatar?: boolean
      locale?: string
      timezone?: string
      dateFormat?: string
      timeFormat?: string
      appearance?: string
      cvd?: string
      reduceMotion?: boolean
      underlineLinks?: boolean
      collapseHeaderOnScroll?: boolean
      contentTextSize?: string
    }
    /** Flattened, de-duplicated permissions of every group the user belongs to. */
    permissions?: string[]
    /** Ids of the groups the user belongs to, which is what per-group visibility is checked against. */
    groups?: string[]
    /**
     * The strategy this session signed in with.
     *
     * Read on the way out: a provider that wants the browser sent somewhere to end its own session
     * says so through the module, and only the module knows where. See the logout route in
     * `api/authentication.ts`.
     */
    strategyId?: string
    /**
     * Ids of the password-protected pages this session has entered the password for. Written by the
     * unlock route in `api/pages.ts`, and the only thing that opens one for a reader who may not edit
     * it — the client is never trusted with that state.
     */
    unlockedPages?: string[]
    /**
     * The data rooms this session was let into with a link, as the ids of its entries in
     * `dataRoomGuests`. An entry goes when its pass is revoked, so an id here is only ever looked up
     * and never trusted by itself (`dataRooms.rightsFor`).
     */
    dataRoomGuests?: string[]
    /**
     * The redirect login in progress, written when the browser is sent to an identity provider and
     * read when it comes back. It is what ties the two halves together: an answer whose `state` is not
     * the one this session sent is not this session's answer, and the PKCE verifier never leaves here.
     *
     * One at a time, deliberately — a second attempt replaces the first rather than leaving a set of
     * open states to be matched against.
     */
    authFlow?: {
      strategyId: string
      siteId: string
      state: string
      nonce: string
      codeVerifier: string
      /** Where to send the browser once it is logged in. */
      redirect: string
      /**
       * The page the login was made from by choice, sent back to only when the login redirect
       * settings come to the home page.
       */
      from: string
      /** When this flow was started, as an ISO instant, so that a stale one can be refused. */
      startedAt: string
    }
    /**
     * The WebAuthn challenge a passkey ceremony is waiting on, written by the routes in `api/users.ts`
     * (registration) and `api/authentication.ts` (login) and consumed by the verification that
     * follows.
     *
     * It lives on the session because a login challenge belongs to nobody yet: a passkey identifies
     * the account it signs for, so the server has no idea who is signing in until the assertion comes
     * back. Two fields rather than one, so that neither ceremony can consume the other's challenge.
     */
    passkeyRegistration?: PasskeyChallenge
    passkeyLogin?: PasskeyChallenge
  }

  interface FastifyContextConfig {
    /**
     * Permissions required to reach the route, enforced by the `preParsing` hook in `index.ts`.
     *
     * The outer array is OR-ed; a nested array is AND-ed. `manage:system` bypasses the check.
     */
    permissions?: (string | string[])[]
    /**
     * Whether this route genuinely serves everybody the same thing.
     *
     * Only affects the API documentation. A route with no `permissions` is not thereby public: most
     * of them answer according to who is asking — the caller's session, their groups' page rules, or
     * their own account — and the docs say so. This marks the few where a guest and an administrator
     * really do get the same reply, so that the difference is stated rather than assumed.
     */
    publicAccess?: boolean
    /**
     * Which personal access token scope reaches this route, checked by the API key hook in
     * `index.ts`. A bare category takes its level from the method (GET and HEAD read, anything else
     * writes); `category:level` says it outright.
     *
     * Absent, no personal token may call the route at all — unless it is `publicAccess`, which serves
     * everybody the same thing anyway. That is the default on purpose: a route has to be opted in,
     * so an administration route, or one that manages the account's own credentials, is closed to
     * every token without anybody having to remember to close it.
     */
    scope?: RouteScope
    /**
     * What the site's maintenance mode makes of this route, checked by the maintenance hook in
     * `index.ts` (see `helpers/maintenance.ts`). Absent, a route is refused by `restricted`, and by
     * `readonly` too unless it is a GET or HEAD.
     *
     * - `open` — reachable in every mode, by everybody: what signing in goes through, and what the app
     *   needs to draw the maintenance page and the login screen.
     * - `read` — a POST or PUT that changes nothing, which `readonly` lets through like a GET.
     *   `restricted` still refuses it.
     */
    maintenance?: 'open' | 'read'
  }
}
