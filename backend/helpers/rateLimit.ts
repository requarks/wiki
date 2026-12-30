import { createHash } from 'node:crypto'

import { CustomError, durationToSeconds } from './common.ts'
import { rateLimitAddress } from './network.ts'
import { requestUserId } from './requester.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { RateLimitPolicy } from '../models/rateLimits.ts'

/**
 * Defaults for the limit on the authentication endpoints, used until an administrator saves their own
 * and whenever a stored value is missing or unusable. Ten attempts in five minutes is far more than a
 * person signing in needs and far less than guessing a password takes.
 */
const AUTH_DEFAULTS: RateLimitPolicy = {
  max: 10,
  windowSeconds: 300,
  banSeconds: 900
}

/**
 * The limit on asking for a page to be rendered.
 *
 * Not configurable, unlike the authentication limit above: what this protects is the host rather than
 * a secret, and no deployment has a reason to raise it. How many browsers run at once is settled by
 * the render queue rather than here — this only keeps one client from filling that queue faster than
 * anything could drain it. Ten in five minutes is far more than re-rendering a stale page takes.
 */
const RENDER_LIMIT: RateLimitPolicy = {
  max: 10,
  windowSeconds: 300,
  banSeconds: 300
}

/**
 * The limit on trying passwords on one link of a data room, from anywhere, on top of the limit on each
 * address.
 *
 * Sixty in a quarter of an hour lets a whole team in at once with the password they were sent, and
 * leaves whoever guesses from a thousand addresses some five thousand tries a day. Reaching it shuts
 * that link's password out for a while and nothing else.
 */
const DATA_ROOM_PASSWORD_LIMIT: RateLimitPolicy = {
  max: 60,
  windowSeconds: 900,
  banSeconds: 900
}

/**
 * What one person may change in a data room over its API, and how often they may ask for a change
 * that has the server go through every document in it: renaming a file, restoring a recovery copy.
 *
 * Somebody in a room may be there to do harm (`.claude/rules/data-rooms.md`), and a socket is already
 * held to a budget. Ten changes a second is somebody dropping a folder of small files on a fast
 * connection, and nobody renames a file every two seconds for long.
 */
const DATA_ROOM_CHANGE_LIMIT: RateLimitPolicy = {
  max: 600,
  windowSeconds: 60,
  banSeconds: 60
}
const DATA_ROOM_REWRITE_LIMIT: RateLimitPolicy = {
  max: 30,
  windowSeconds: 60,
  banSeconds: 60
}

/**
 * The configured policy.
 *
 * Every field falls back on its own, so one unusable value leaves the rest of the limit standing
 * rather than turning it off — which is the failure mode worth avoiding here. The two durations are
 * stored as an operator wrote them (`5m`, `15m`, `1d`), the way the JWT settings beside them are.
 */
function authPolicy(): RateLimitPolicy {
  const security = WIKI.config.security ?? {}
  const max = Number(security.authRateLimitMax)
  return {
    max: Number.isFinite(max) && max > 0 ? Math.floor(max) : AUTH_DEFAULTS.max,
    windowSeconds: durationToSeconds(security.authRateLimitWindow, AUTH_DEFAULTS.windowSeconds),
    banSeconds: durationToSeconds(security.authRateLimitBan, AUTH_DEFAULTS.banSeconds)
  }
}

/**
 * Refuse an attempt at an authentication endpoint once a client has made too many.
 *
 * Written as a per-route `onRequest` hook — `{ onRequest: limitAuthAttempts, schema: … }` — so that it
 * runs before the body is even parsed, and so that the routes it guards say so where they are declared
 * rather than in a list somewhere else. The endpoints that carry it are the ones where the request
 * IS the guess: signing in, answering a second factor, changing a password from the login screen,
 * a passkey ceremony, and unlocking a page.
 *
 * One counter per client address, shared by all of them: an attacker working through passwords on two
 * of these endpoints is one attacker, and splitting the count per endpoint would let them have the
 * limit twice over. `req.ip` is what the client is identified by (`rateLimitAddress`: an IPv6 client by
 * its /64), which behind a proxy means the `proxyTrust` security setting has to name it for this to see
 * anything but the proxy.
 *
 * Attempts are counted whether or not they succeed. A limit on failures only would leave the endpoint
 * open to being hammered with valid credentials, and the numbers are set for a person signing in, who
 * does not come close to them.
 */
export async function limitAuthAttempts(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (WIKI.config.security?.authRateLimitEnabled === false) {
    return
  }
  const verdict = await WIKI.models.rateLimits.consume(
    `auth:${rateLimitAddress(req.ip)}`,
    authPolicy()
  )
  if (verdict.allowed) {
    return
  }
  WIKI.models.flags.authDebug(
    `Rate limit: refused ${req.method} ${req.url} from ${req.ip}, ${verdict.retryAfter}s left of its ban.`
  )
  /*
    429 rather than 403, and with `Retry-After`: this is not a refusal to serve the client, it is the
    same answer as before with a time on it — which is what a legitimate user locked out by a shared
    address needs to be told.
  */
  reply.header('Retry-After', String(verdict.retryAfter))
  return reply.tooManyRequests(
    `Too many attempts. Try again in ${Math.ceil(verdict.retryAfter / 60)} minute(s).`
  )
}

/**
 * Refuse a password for a data room's link once too many have been tried on it, whoever tried them.
 *
 * A `preHandler`, since the password comes with the request for the link itself, which often has none.
 * Counted for the secret as it was sent, right or wrong: whoever does not have the link cannot shut its
 * password out, and being refused says nothing about it. Under a hash, since the secret is stored nowhere.
 */
export async function limitDataRoomPasswords(
  req: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  if (
    WIKI.config.security?.authRateLimitEnabled === false ||
    (req.body as { password?: string }).password === undefined
  ) {
    return
  }
  const { siteId, key } = req.params as { siteId: string; key: string }
  const { secret } = req.body as { secret: string }
  const link = createHash('sha256').update(`${siteId}/${key}/${secret}`).digest('hex')
  const verdict = await WIKI.models.rateLimits.consume(`dataRoom:${link}`, DATA_ROOM_PASSWORD_LIMIT)
  if (verdict.allowed) {
    return
  }
  reply.header('Retry-After', String(verdict.retryAfter))
  return reply.tooManyRequests(
    `Too many attempts. Try again in ${Math.ceil(verdict.retryAfter / 60)} minute(s).`
  )
}

/**
 * Count a change to a data room against whoever is making it, and refuse it once they have made too
 * many: 429 `dataRoomTooManyChanges`, thrown. Called by the route once it knows who that is, which a
 * hook of its own could not.
 *
 * @param reply What to say when to come back on, or null where one answer is for several calls (MCP)
 * @param who What the changes are counted for: a member, or the link somebody came in by. A link
 *   rather than each person using it, since whoever holds one comes in as many people as they like.
 * @param rewrites Whether the change goes through the room's documents, which has a limit of its own
 */
export async function limitDataRoomChanges(
  reply: FastifyReply | null,
  roomId: string,
  who: string,
  rewrites = false
): Promise<void> {
  const verdict = await WIKI.models.rateLimits.consume(
    `dataRoom${rewrites ? 'Rewrite' : 'Change'}:${roomId}:${who}`,
    rewrites ? DATA_ROOM_REWRITE_LIMIT : DATA_ROOM_CHANGE_LIMIT
  )
  if (verdict.allowed) {
    return
  }
  reply?.header('Retry-After', String(verdict.retryAfter))
  throw new CustomError(
    'dataRoomTooManyChanges',
    `Too many changes at once. Try again in ${verdict.retryAfter} second(s).`,
    429
  )
}

/**
 * Refuse a request to render a page once a client has made too many.
 *
 * Written as a per-route `preHandler` hook — `{ preHandler: limitRenders, schema: … }` — so that the
 * route it guards says so where it is declared. It runs after the session is decoded, which is what
 * lets it count per user rather than per address: the endpoint needs a session, and unlike a password
 * guess the cost is the caller's own, so an office behind a single address should not share a limit the
 * way password guessers are made to.
 *
 * `manage:system` is exempt, as it is everywhere. Re-rendering every page after a markdown config
 * change is an operator's job, and a root admin who wants the server busy has easier ways.
 */
export async function limitRenders(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  if ((req.apiKey?.permissions ?? req.session?.permissions)?.includes('manage:system')) {
    return
  }
  const verdict = await WIKI.models.rateLimits.consume(
    `render:${requestUserId(req) ?? rateLimitAddress(req.ip)}`,
    RENDER_LIMIT
  )
  if (verdict.allowed) {
    return
  }
  WIKI.logger.debug(
    `Rate limit: refused ${req.method} ${req.url} from ${req.ip}, ${verdict.retryAfter}s left of its ban.`
  )
  reply.header('Retry-After', String(verdict.retryAfter))
  return reply.tooManyRequests(
    `Too many render requests. Try again in ${Math.ceil(verdict.retryAfter / 60)} minute(s).`
  )
}
