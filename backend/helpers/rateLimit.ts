import { createHash } from 'node:crypto'

import { CustomError, durationToSeconds } from './common.ts'
import { rateLimitAddress } from './network.ts'
import { requestUserId } from './requester.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { RateLimitVerdict } from '../models/rateLimits.ts'

/**
 * The limits an administrator sets under Admin → Security → Rate Limiting, and what each is called in
 * a message. Stored in `security.rateLimits` as {@link RateLimitSettings}; the defaults, and why each is
 * what it is, are in `base.yml`.
 *
 * Not here: a limit that belongs to a feature with a screen of its own (MCP calls, SCIM requests, a
 * site's comments and feedback ideas), and the guards that no administrator has a reason to move (what
 * one socket may send, CSP reports, requests to the icon API).
 */
export const RATE_LIMITS = {
  auth: 'authentication attempts',
  tfaAccount: '2FA codes per account',
  dataRoomPassword: 'data room link passwords',
  dataRoomChange: 'data room changes',
  dataRoomRewrite: 'data room renames and restores',
  pageRender: 'page render requests',
  suggestion: 'edit suggestions',
  assistantWrite: 'pages written by AI assistants',
  oauthRegistration: 'OAuth client registrations'
} as const

export type RateLimitName = keyof typeof RATE_LIMITS

export const RATE_LIMIT_NAMES = Object.keys(RATE_LIMITS) as RateLimitName[]

/** One limit as it is stored: durations as an operator writes them (`5m`, `15m`, `1d`). */
export interface RateLimitSettings {
  isEnabled: boolean
  max: number
  window: string
  ban: string
}

/** The longest window or ban a limit may be given. */
export const RATE_LIMIT_MAX_SECONDS = 365 * 86400

/**
 * Count something against one of the configured limits, and say whether it may go ahead. Everything may
 * while the limit is turned off, and nothing is counted.
 *
 * Read per call, so a change applies at once and on every instance.
 *
 * @param key What is being limited and who by, e.g. `auth:203.0.113.4`
 */
export async function consumeRateLimit(
  name: RateLimitName,
  key: string
): Promise<RateLimitVerdict> {
  const limit: RateLimitSettings = WIKI.config.security.rateLimits[name]
  if (!limit.isEnabled) {
    return { allowed: true, hits: 0, retryAfter: 0 }
  }
  return WIKI.models.rateLimits.consume(key, {
    max: limit.max,
    windowSeconds: durationToSeconds(limit.window, 60),
    banSeconds: durationToSeconds(limit.ban, 60)
  })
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
  const verdict = await consumeRateLimit('auth', `auth:${rateLimitAddress(req.ip)}`)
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
  if ((req.body as { password?: string }).password === undefined) {
    return
  }
  const { siteId, key } = req.params as { siteId: string; key: string }
  const { secret } = req.body as { secret: string }
  const link = createHash('sha256').update(`${siteId}/${key}/${secret}`).digest('hex')
  const verdict = await consumeRateLimit('dataRoomPassword', `dataRoom:${link}`)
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
  const name = rewrites ? 'dataRoomRewrite' : 'dataRoomChange'
  const verdict = await consumeRateLimit(name, `${name}:${roomId}:${who}`)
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
 * Refuse a request to render a page once a client has made too many. How many browsers run at once is
 * settled by the render queue; this keeps one client from filling that queue faster than anything could
 * drain it.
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
  const verdict = await consumeRateLimit(
    'pageRender',
    `render:${requestUserId(req) ?? rateLimitAddress(req.ip)}`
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

/**
 * Count a page an assistant is about to write against its token's owner, and refuse it once they have
 * had too many rendered: 429 `tooManyRenderedWrites`, thrown. Called before anything is written, so that
 * a page is never saved without the render that readers and search see it by.
 *
 * `manage:system` is exempt, as in {@link limitRenders}.
 */
export async function limitRenderedWrites(userId: string, permissions: string[]): Promise<void> {
  if (permissions.includes('manage:system')) {
    return
  }
  const verdict = await consumeRateLimit('assistantWrite', `renderedWrite:${userId}`)
  if (!verdict.allowed) {
    throw new CustomError(
      'tooManyRenderedWrites',
      `Too many pages written at once, and nothing was changed. Try again in ${verdict.retryAfter} second(s).`,
      429
    )
  }
}
