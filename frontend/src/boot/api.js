import ky from 'ky'

/** The requests that change something, as opposed to reading it. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** A route under pages or the tree of a site: where a write can move what a sidebar menu shows. */
const CONTENT_ROUTE = /^\/_api\/sites\/[^/]+\/(pages|tree)(\/|$)/

/**
 * The header a refusal by the site's maintenance mode carries, naming the mode (`readonly` or
 * `restricted`). Set by the maintenance hook in `backend/index.ts`; see `backend/helpers/maintenance.ts`.
 */
const MAINTENANCE_HEADER = 'X-Wiki-Maintenance'

/**
 * The one route whose 401 is not about the session: a page password that does not match
 * (`POST …/pages/:pageId/unlock`), which the unlock dialog reports itself.
 */
const PAGE_UNLOCK_ROUTE = /^\/_api\/sites\/[^/]+\/pages\/[^/]+\/unlock$/

/** The mode a refusal by the site's maintenance mode names, or null for any other failure. */
function maintenanceModeOf(error) {
  return error?.response?.headers?.get(MAINTENANCE_HEADER) ?? null
}

/**
 * The HTTP client every call to the API goes through, exposed as the `API_CLIENT` global.
 *
 * Nothing is attached to a request beyond the session cookie: authentication is the `wikiSession`
 * cookie the server sets, sent because of `credentials`. There used to be a `beforeRequest` hook here
 * that refreshed a JWT and set an `Authorization` header — a leftover from when 3.x authenticated
 * with tokens. The user store it read has had no token since sessions replaced them, so the hook only
 * ever set an empty header. API keys still use bearer tokens, but those belong to callers outside
 * this app.
 */
export function initializeApi() {
  const client = ky.create({
    prefix: '/_api',
    credentials: 'same-origin',
    throwHttpErrors: (statusNumber) => statusNumber > 400, // Don't throw for 400
    /*
      ky retries by default, and both halves of that default are wrong for this API.

      `methods` includes `put` and `delete`, so a write that the server answered 500 or 503 to is
      sent again, twice, with no way for the caller to know -- and every write here is a page save,
      an upload or a login rather than something safe to repeat. Only GET and HEAD are.

      `statusCodes` includes 429, and 429 is in `afterStatusCodes`, so ky reads `Retry-After` and
      SLEEPS for it before trying again -- uncapped, since `maxRetryAfter` defaults to Infinity. This
      wiki's auth limiter answers a banned client with the remaining ban, up to 900 seconds
      (`helpers/rateLimit.ts`), so one rate-limited login sat silently under the "Signing in..."
      overlay for half an hour: two waits of fifteen minutes, no error, no redirect, and two further
      attempts spent against the very limit that refused it. A 429 from this API is a decision with a
      duration attached, not a blip -- it belongs in front of the user, not in a sleep.
    */
    retry: {
      methods: ['get', 'head'],
      statusCodes: [408, 500, 502, 503, 504],
      afterStatusCodes: [],
      // -> A 503 from maintenance mode is a decision, not a blip: asking again gets the same answer
      shouldRetry: ({ error }) => (maintenanceModeOf(error) ? false : undefined)
    },
    hooks: {
      /*
        A refusal by the site's maintenance mode is reported in the server's words rather than as ky's
        "Request failed with status code 503", which is what the many callers reading `err.message`
        would otherwise show -- and the app is told, so it can switch to the maintenance page or show
        the banner without waiting for the next full load (`App.vue`).
      */
      beforeError: [
        ({ error }) => {
          const mode = maintenanceModeOf(error)
          if (mode) {
            if (error.data?.message) {
              error.message = error.data.message
            }
            globalThis.EVENT_BUS?.emit('maintenanceRefusal', mode)
          }
          return error
        },
        /*
          A 401 says the request carried no session the server accepts. From this wiki that is the
          session having lapsed, been revoked, or its cookie removed; from an authenticating proxy in
          front of it (an identity-aware proxy that asks for a fresh sign-in after a spell of
          inactivity), it is the proxy refusing to pass an API call on -- a `fetch` cannot be sent
          through an identity provider's login pages, so the proxy answers it instead of redirecting.
          Either way only a full navigation recovers it, which is the app's to offer: told here,
          answered in `App.vue`, which ignores it for a reader who was never signed in.
        */
        ({ error }) => {
          if (
            error?.response?.status === 401 &&
            !PAGE_UNLOCK_ROUTE.test(new URL(error.request.url).pathname)
          ) {
            globalThis.EVENT_BUS?.emit('sessionLost')
          }
          return error
        }
      ],
      afterResponse: [
        /*
          A successful write to a page or to the tree says so on the event bus. The server may have
          changed a navigation menu while answering it -- the automations a site can switch on add,
          move, relabel and remove links as pages and folders change -- and the sidebar has no other
          way to hear of that while the reader stays where they are. Announced for every such write,
          not only one that did change a menu, because this end cannot tell; what listens re-reads one
          small menu and redraws nothing when it is the same.
        */
        ({ request, response }) => {
          if (
            response.ok &&
            // -> Upper-cased, since `fetch` normalizes every method's case but PATCH's
            WRITE_METHODS.has(request.method.toUpperCase()) &&
            CONTENT_ROUTE.test(new URL(request.url).pathname)
          ) {
            globalThis.EVENT_BUS?.emit('contentChanged')
          }
        }
      ]
    }
  })

  if (import.meta.env.SSR) {
    global.API_CLIENT = client
  } else {
    window.API_CLIENT = client
  }
}
