import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { LookupFunction } from 'node:net'
import { hooks as hooksTable } from '../db/schema.ts'
import { desc, eq, sql } from 'drizzle-orm'
import { classifyOutboundAddress } from '../helpers/network.ts'

/**
 * The events a webhook can subscribe to, as offered by the admin area. Every one of them has an
 * `emit()` call somewhere in the server; add the call in the same change that adds a key here.
 */
export const HOOK_EVENTS = [
  'page:create',
  'page:edit',
  'page:rename',
  'page:delete',
  'folder:create',
  'folder:rename',
  'folder:delete',
  'asset:upload',
  'asset:edit',
  'asset:rename',
  'asset:delete',
  'comment:new',
  'comment:edit',
  'comment:delete',
  'submission:new',
  'submission:edit',
  'submission:approve',
  'submission:reject',
  'user:join',
  'user:login',
  'user:logout'
] as const

export type HookEvent = (typeof HOOK_EVENTS)[number]

/** A webhook as exposed by the API. */
export interface Hook {
  id: string
  name: string
  events: string[]
  url: string
  includeMetadata: boolean
  includeContent: boolean
  acceptUntrusted: boolean
  authHeader: string | null
  state: 'pending' | 'success' | 'error'
  lastErrorMessage: string | null
  createdAt: Date
  updatedAt: Date
}

/** How long a remote endpoint has to answer before the delivery counts as failed. */
const DELIVERY_TIMEOUT = 15000

const hookSelection = {
  id: hooksTable.id,
  name: hooksTable.name,
  events: hooksTable.events,
  url: hooksTable.url,
  includeMetadata: hooksTable.includeMetadata,
  includeContent: hooksTable.includeContent,
  acceptUntrusted: hooksTable.acceptUntrusted,
  authHeader: hooksTable.authHeader,
  state: hooksTable.state,
  lastErrorMessage: hooksTable.lastErrorMessage,
  createdAt: hooksTable.createdAt,
  updatedAt: hooksTable.updatedAt
}

/**
 * Where a webhook may be delivered beyond the public internet. Both off by default and the operator's
 * to turn on: these settings take `manage:system`, while a webhook is configured with
 * `manage:webhooks`, so whoever writes a webhook's URL cannot widen where it reaches.
 *
 * Read off `WIKI.config` rather than `WIKI.models.security`, because delivery runs in a worker thread
 * that carries no such model — `dispatch-webhook` refreshes the settings before every run.
 */
interface WebhookNetworkPolicy {
  allowPrivateNetworks: boolean
  allowLoopback: boolean
}

function webhookPolicy(): WebhookNetworkPolicy {
  const security = WIKI.config.security ?? {}
  return {
    allowPrivateNetworks: security.webhookAllowPrivateNetworks === true,
    allowLoopback: security.webhookAllowLoopback === true
  }
}

/**
 * A failure whose message is fit to store in `lastErrorMessage`, which `read:webhooks` reads.
 *
 * That column is shown to people who may not choose where the wiki connects, so it never carries an
 * address, a resolved IP or a raw socket error: those would turn a webhook into a way of mapping the
 * network the wiki sits on. `detail` is for the server log alone.
 */
class DeliveryError extends Error {
  detail: string | undefined
  constructor(message: string, detail?: string) {
    super(message)
    this.detail = detail
  }
}

/**
 * Why a webhook may not be delivered to an address, or null when it may — `classifyOutboundAddress`
 * read against the webhook settings. A cloud metadata service is never reachable, regardless of
 * what they are set to: it answers a machine's own questions, its credentials above all.
 */
function addressRefusal(ip: string, policy: WebhookNetworkPolicy): string | null {
  switch (classifyOutboundAddress(ip)) {
    case 'metadata':
      return 'The URL leads to a cloud metadata service address, which a webhook may never be delivered to.'
    case 'loopback':
      return policy.allowLoopback
        ? null
        : 'The URL leads to this server itself. A webhook may be delivered there only while "Allow Loopback IPs as Webhook Destinations" is on under Admin → Security → Outbound Access.'
    case 'private':
      return policy.allowPrivateNetworks
        ? null
        : 'The URL leads to a private network address. A webhook may be delivered there only while "Allow Private IPs as Webhook Destinations" is on under Admin → Security → Outbound Access.'
    default:
      return null
  }
}

/**
 * The resolver every delivery connects through: refuses a name when ANY of its addresses may not be
 * reached, since the connection may try whichever comes first. Checking here rather than resolving
 * first and connecting after is what closes DNS rebinding — there is no second lookup for a
 * short-lived record to answer differently.
 */
function webhookLookup(policy: WebhookNetworkPolicy): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) {
        callback(err, '')
        return
      }
      for (const { address } of addresses) {
        const refusal = addressRefusal(address, policy)
        if (refusal) {
          callback(new DeliveryError(refusal, `${hostname} resolves to ${address}`), '')
          return
        }
      }
      if (options.all) {
        callback(null, addresses)
      } else {
        callback(null, addresses[0].address, addresses[0].family)
      }
    })
  }
}

/** Socket and TLS error codes, worded for `lastErrorMessage` without the address they came with. */
const FAILURE_MESSAGES: Record<string, string> = {
  ENOTFOUND: 'The host name of the URL could not be resolved.',
  EAI_AGAIN: 'The host name of the URL could not be resolved.',
  ECONNREFUSED: 'The endpoint refused the connection.',
  ECONNRESET: 'The endpoint closed the connection.',
  EPIPE: 'The endpoint closed the connection.',
  EHOSTUNREACH: 'The endpoint could not be reached.',
  ENETUNREACH: 'The endpoint could not be reached.',
  ETIMEDOUT: 'The endpoint could not be reached.'
}

/** What to store in `lastErrorMessage` for a failed delivery. See `DeliveryError`. */
function storedFailure(err: any): string {
  if (err instanceof DeliveryError) {
    return err.message
  }
  const code = typeof err?.code === 'string' ? err.code : ''
  if (FAILURE_MESSAGES[code]) {
    return FAILURE_MESSAGES[code]
  }
  if (/CERT|SELF_SIGNED|^ERR_TLS|^ERR_SSL/.test(code)) {
    return `The TLS certificate of the endpoint was not accepted (${code}).`
  }
  return /^[A-Z0-9_]+$/.test(code) ? `The delivery failed (${code}).` : 'The delivery failed.'
}

/**
 * POST a JSON body, with control over certificate validation, to an address the webhook settings
 * allow.
 *
 * `node:https` rather than `fetch`: a webhook may legitimately point at an endpoint with a
 * self-signed certificate, and per-request TLS options are not expressible through fetch — and the
 * `lookup` option is what lets the address that was checked be the address connected to. No redirect
 * is followed: `node:http` does not, and a redirect would be a host nobody checked.
 */
function postJson(
  url: string,
  body: string,
  { authHeader, acceptUntrusted }: { authHeader?: string | null; acceptUntrusted: boolean }
): Promise<{ statusCode: number }> {
  return new Promise((resolve, reject) => {
    let target: URL
    try {
      target = new URL(url)
    } catch {
      reject(new DeliveryError('The URL is not valid.'))
      return
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      reject(new DeliveryError('The URL must be an http or https address.'))
      return
    }
    const policy = webhookPolicy()
    // -> A connection to an address literal never calls `lookup`, so a literal is checked here instead
    const host = target.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host)) {
      const refusal = addressRefusal(host, policy)
      if (refusal) {
        reject(new DeliveryError(refusal, `${host} is refused`))
        return
      }
    }
    const transport = target.protocol === 'http:' ? http : https

    const req = transport.request(
      target,
      {
        // -> No pooling: a kept-alive socket was connected by whichever request opened it, and that
        //    may have been one made under a policy that has since been tightened
        agent: false,
        lookup: webhookLookup(policy),
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'user-agent': `Wiki.js/${WIKI.version}`,
          ...(authHeader ? { authorization: authHeader } : {})
        },
        timeout: DELIVERY_TIMEOUT,
        ...(target.protocol === 'https:' && acceptUntrusted ? { rejectUnauthorized: false } : {})
      },
      (res) => {
        // -> The body is irrelevant, but it has to be drained for the socket to be released
        res.resume()
        res.on('end', () => resolve({ statusCode: res.statusCode ?? 0 }))
      }
    )
    req.on('timeout', () => {
      req.destroy(
        new DeliveryError(`The endpoint did not respond within ${DELIVERY_TIMEOUT / 1000}s.`)
      )
    })
    req.on('error', reject)
    req.end(body)
  })
}

/**
 * Hooks model
 *
 * Webhooks POST a JSON body to a remote endpoint when something happens. Delivery goes through the
 * scheduler rather than the request that triggered it: a slow or broken endpoint must not delay a
 * user's action, and the scheduler already provides retries and a place to see failures.
 */
class Hooks {
  /**
   * Every webhook, newest first
   */
  async getHooks(): Promise<Hook[]> {
    const results = await WIKI.db
      .select(hookSelection)
      .from(hooksTable)
      .orderBy(desc(hooksTable.createdAt))
    return results as Hook[]
  }

  /**
   * A single webhook, or null if there is no such webhook
   */
  async getHookById(id: string): Promise<Hook | null> {
    const results = await WIKI.db
      .select(hookSelection)
      .from(hooksTable)
      .where(eq(hooksTable.id, id))
      .limit(1)
    return (results[0] as Hook) ?? null
  }

  /**
   * Create a webhook. It starts out pending: no event has reached it yet.
   *
   * @returns The new webhook's ID
   */
  async createHook(values: {
    name: string
    events: string[]
    url: string
    includeMetadata?: boolean
    includeContent?: boolean
    acceptUntrusted?: boolean
    authHeader?: string
  }): Promise<string> {
    const result = await WIKI.db
      .insert(hooksTable)
      .values({
        name: values.name,
        events: values.events,
        url: values.url,
        includeMetadata: values.includeMetadata ?? true,
        includeContent: values.includeContent ?? false,
        acceptUntrusted: values.acceptUntrusted ?? false,
        authHeader: values.authHeader ?? null,
        state: 'pending'
      })
      .returning({ id: hooksTable.id })
    return result[0].id
  }

  /**
   * Update a webhook.
   *
   * Changing where or what it sends resets the state to pending: the previous outcome says nothing
   * about the new configuration.
   *
   * @returns Whether a webhook was updated
   */
  async updateHook(id: string, patch: Record<string, any>): Promise<boolean> {
    const values: Record<string, any> = { ...patch, updatedAt: sql`now()` }
    if (patch.url !== undefined || patch.events !== undefined || patch.authHeader !== undefined) {
      values.state = 'pending'
      values.lastErrorMessage = null
    }
    const result = await WIKI.db.update(hooksTable).set(values).where(eq(hooksTable.id, id))
    return (result.rowCount ?? 0) > 0
  }

  /**
   * Delete a webhook
   *
   * @returns Whether a webhook was deleted
   */
  async deleteHook(id: string): Promise<boolean> {
    const result = await WIKI.db.delete(hooksTable).where(eq(hooksTable.id, id))
    return (result.rowCount ?? 0) > 0
  }

  /**
   * Queue a delivery for every webhook subscribed to an event.
   *
   * Safe to call from anywhere, including request handlers: it only writes jobs, and it never throws
   * — a webhook problem must not fail the action that triggered it.
   *
   * @param data Event-specific payload. `metadata` and `content` are stripped per webhook, according
   *             to what each one asked for.
   * @returns How many deliveries were queued
   */
  async emit(event: HookEvent, data: Record<string, any> = {}): Promise<number> {
    try {
      const subscribed = await WIKI.db
        .select({
          id: hooksTable.id,
          includeMetadata: hooksTable.includeMetadata,
          includeContent: hooksTable.includeContent
        })
        .from(hooksTable)
        .where(sql`${event} = ANY(${hooksTable.events})`)

      let queued = 0
      for (const hook of subscribed) {
        const { metadata, content, ...rest } = data
        const payload = {
          ...rest,
          ...(hook.includeMetadata && metadata !== undefined ? { metadata } : {}),
          ...(hook.includeContent && content !== undefined ? { content } : {})
        }
        const added = await WIKI.scheduler.addJob({
          task: 'dispatchWebhook',
          // -> The instance travels with the job because the delivery does not happen here: it runs
          //    in a worker thread, whose `INSTANCE_ID` names the thread rather than the wiki, and
          //    what a subscriber wants to know is which instance the event came from
          payload: { hookId: hook.id, event, data: payload, instance: WIKI.INSTANCE_ID }
        })
        if (added?.id) {
          queued++
        }
      }
      return queued
    } catch (err: any) {
      WIKI.logger.warn(`Failed to queue webhook deliveries for ${event}: ${err.message}`)
      return 0
    }
  }

  /**
   * Deliver one event to one webhook, recording the outcome on the webhook.
   *
   * Called by the `dispatchWebhook` task, which runs in a worker thread — so everything it needs
   * comes from the job or the database, and `instance` in particular is the one that queued the
   * delivery rather than whatever thread is making it.
   *
   * Throws on failure so that the scheduler retries it.
   */
  async deliver({
    hookId,
    event,
    data,
    instance
  }: {
    hookId: string
    event: string
    data: Record<string, any>
    instance: string
  }): Promise<void> {
    const hook = await this.getHookById(hookId)
    if (!hook) {
      // -> Deleted between queueing and delivery; nothing to do and nothing to retry
      WIKI.logger.info(`Webhook ${hookId} no longer exists, skipping delivery of ${event}.`)
      return
    }

    const body = JSON.stringify({
      event,
      sentAt: Temporal.Now.instant().toString({ smallestUnit: 'millisecond' }),
      instance,
      data
    })

    try {
      const { statusCode } = await postJson(hook.url, body, {
        authHeader: hook.authHeader,
        acceptUntrusted: hook.acceptUntrusted
      })
      if (statusCode < 200 || statusCode > 299) {
        throw new DeliveryError(`The endpoint answered with HTTP ${statusCode}.`)
      }
      await WIKI.db
        .update(hooksTable)
        .set({ state: 'success', lastErrorMessage: null })
        .where(eq(hooksTable.id, hook.id))
      WIKI.logger.debug(`Delivered ${event} to webhook ${hook.name} [ OK ]`)
    } catch (err: any) {
      await WIKI.db
        .update(hooksTable)
        .set({ state: 'error', lastErrorMessage: storedFailure(err) })
        .where(eq(hooksTable.id, hook.id))
      const detail = err instanceof DeliveryError && err.detail ? ` (${err.detail})` : ''
      WIKI.logger.warn(
        `Failed to deliver ${event} to webhook ${hook.name}: ${err.message}${detail}`
      )
      // -> Rethrown so the job fails and the scheduler retries with its usual backoff
      throw err
    }
  }
}

export const hooks = new Hooks()
