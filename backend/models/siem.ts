import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isEqual } from 'es-toolkit/predicate'
import { load } from 'js-yaml'
import { count, eq, inArray, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import {
  auditLog as auditLogTable,
  settings as settingsTable,
  siemOutbox as outboxTable
} from '../db/schema.ts'
import { isSensitiveMask, modulePropApplies, parseModuleProps } from '../helpers/common.ts'
import type { ModuleProp } from '../helpers/common.ts'
import { toSiemEvent } from '../helpers/siemFormat.ts'
import type { SiemEvent, SiemSourceEntry } from '../helpers/siemFormat.ts'
import { enqueueOnce } from '../notifications/queue.ts'

/** What a module is handed along with the events. */
export interface SiemContext {
  /** The module's own settings, secrets included, every declared prop present. */
  config: Record<string, any>
  acceptUntrusted: boolean
}

/** What a module's `siem.ts` exports by default. */
export interface SiemModule {
  /**
   * Deliver a batch. Returning means the platform has accepted every event in it, and they are
   * forgotten; throwing means none can be counted on, and the batch is sent again later. The message
   * is shown to the administrator as it is.
   */
  send(events: SiemEvent[], context: SiemContext): Promise<void>
  /** Check what the prop declarations cannot. Returns the reason the settings are invalid, or null. */
  validate?(config: Record<string, any>): string | null
}

/** A platform, as declared by its `definition.yml`. */
export interface SiemDefinition {
  /** Directory name under `modules/siem`. */
  key: string
  title: string
  description: string
  website: string
  icon: string
  order: number
  /** What has to be set up on the platform first, one step per line. */
  instructions: string
  /** Props that must hold a value while they apply, before forwarding can be turned on. */
  requires: string[]
  props: Record<string, ModuleProp>
}

/** The settings, as the `siem` blob holds them. */
export interface SiemConfig {
  isEnabled: boolean
  provider: string
  providers: Record<string, Record<string, any>>
  host: string
  acceptUntrusted: boolean
  excludedKinds: string[]
}

/** What a client may change. A provider that is not named keeps its settings. */
export type SiemConfigInput = Partial<SiemConfig>

/** Where events go: a module, and what it is configured with. */
interface SiemTarget extends SiemContext {
  provider: string
  host: string
}

/** How delivery has been going. Kept in the settings table, as every instance has to see it. */
export interface SiemState {
  lastSuccessAt?: string | null
  lastErrorAt?: string | null
  lastError?: string | null
  /** Runs that have failed since the last one that did not. */
  failures?: number
  /** Nothing is sent before then. */
  retryAt?: string | null
}

/** The settings row the state is kept in. Written directly: it is not configuration to broadcast. */
const STATE_KEY = 'siemState'

/** How long after an entry is recorded a run is asked for, so that a burst is one run. */
const DISPATCH_DEBOUNCE = 1000

/** How many entries one claim takes. */
const CLAIM_SIZE = 200

/**
 * The most one request carries, in bytes of JSON. The strictest platform (Azure Monitor) takes 1 MB,
 * and each wraps an event in a little of its own.
 */
const MAX_BATCH_BYTES = 512 * 1024

/** The first wait after a failure, and the longest, in seconds. It doubles in between. */
const RETRY_MIN = 30
const RETRY_MAX = 900

/** The longest failure message kept. */
const MAX_ERROR_LENGTH = 500

/**
 * The one entry that is always forwarded, regardless of which areas are left out, and even when what
 * it records is forwarding being turned off: a SIEM has to be told who stopped it from being told.
 */
const ALWAYS_FORWARDED = 'updateSiemConfig'

function instantNow(): string {
  return Temporal.Now.instant().toString({ smallestUnit: 'millisecond' })
}

/** Split events so that none of the groups is over the limit on what one request carries. */
function toBatches(events: SiemEvent[]): SiemEvent[][] {
  const batches: SiemEvent[][] = []
  let size = Number.POSITIVE_INFINITY
  for (const event of events) {
    const bytes = Buffer.byteLength(JSON.stringify(event))
    if (size + bytes > MAX_BATCH_BYTES) {
      batches.push([])
      size = 0
    }
    batches.at(-1)!.push(event)
    size += bytes
  }
  return batches
}

/**
 * SIEM model
 *
 * Forwards the audit log to a security information and event management platform. A platform is one
 * module from `modules/siem/<key>/`: a `definition.yml` with its settings and a `siem.ts` that sends.
 * One is in use at a time, for the whole instance, as the audit log is.
 *
 * An entry is queued by the statement that records it (`auditLog.record`) and sent from a worker
 * thread by `dispatchPending`, which deletes it from the queue once it has been accepted. So a
 * platform that is unreachable delays events and loses none, and may, after a failure halfway, be
 * sent one twice — which its `id` gives away.
 */
class Siem {
  definitions: SiemDefinition[] = []
  private dispatchTimer: NodeJS.Timeout | null = null

  // == MODULES ========================

  /** Load the platform definitions from disk. One that cannot be read is skipped, not the rest. */
  async refreshFromDisk(): Promise<void> {
    const modulesPath = path.join(WIKI.SERVERPATH, 'modules/siem')
    const definitions: SiemDefinition[] = []
    for (const key of await fs.readdir(modulesPath)) {
      try {
        const parsed = load(
          await fs.readFile(path.join(modulesPath, key, 'definition.yml'), 'utf8')
        ) as Record<string, any>
        definitions.push({
          key,
          title: parsed.title ?? key,
          description: parsed.description ?? '',
          website: parsed.website ?? '',
          icon: parsed.icon ?? '',
          order: parsed.order ?? 100,
          instructions: (parsed.instructions ?? '').trim(),
          requires: parsed.requires ?? [],
          props: Object.fromEntries(
            Object.entries(parseModuleProps(parsed.props ?? {})).sort(
              ([, a], [, b]) => a.order - b.order
            )
          )
        })
      } catch (err: any) {
        WIKI.logger.warn(`Skipping SIEM module ${key}: ${err.message}`)
      }
    }
    this.definitions = definitions.sort((a, b) => a.order - b.order)
    WIKI.logger.info(`Found ${this.definitions.length} SIEM modules [ OK ]`)
  }

  getDefinition(key: string): SiemDefinition | null {
    return this.definitions.find((definition) => definition.key === key) ?? null
  }

  private async loadModule(key: string): Promise<SiemModule> {
    // -> Only ever a key that names a definition, never one as a client sent it
    if (!this.getDefinition(key)) {
      throw new Error(`There is no SIEM platform called "${key}".`)
    }
    return (await import(`../modules/siem/${key}/siem.ts`)).default
  }

  // == CONFIGURATION ==================

  /** The settings, every platform's completed with its defaults. Secrets are in the clear. */
  getConfig(): SiemConfig {
    const stored = WIKI.config.siem
    return {
      isEnabled: stored.isEnabled,
      provider: stored.provider,
      providers: Object.fromEntries(
        this.definitions.map(({ key }) => [key, this.buildConfig(key, {}, stored.providers[key])])
      ),
      host: stored.host,
      acceptUntrusted: stored.acceptUntrusted,
      excludedKinds: stored.excludedKinds
    }
  }

  /**
   * Merge incoming values onto the stored ones, keeping only what the module declares.
   *
   * A sensitive prop sent back as the mask keeps its value even when the address beside it changes.
   * That is safe here for the reason it is for authentication strategies: only `manage:system` gets
   * this far.
   */
  private buildConfig(
    key: string,
    incoming: Record<string, any> = {},
    existing: Record<string, any> = {}
  ): Record<string, any> {
    const config: Record<string, any> = {}
    for (const [name, prop] of Object.entries(this.getDefinition(key)?.props ?? {})) {
      const isKept = incoming[name] === undefined || isSensitiveMask(prop, incoming[name])
      config[name] = isKept ? (existing[name] ?? prop.default) : incoming[name]
    }
    return config
  }

  /** What the settings would be with a patch applied. */
  private merge(patch: SiemConfigInput): SiemConfig {
    const current = this.getConfig()
    const { providers, ...rest } = patch
    return {
      ...current,
      ...rest,
      host: (patch.host ?? current.host).trim(),
      providers: Object.fromEntries(
        Object.entries(current.providers).map(([key, existing]) => [
          key,
          this.buildConfig(key, providers?.[key], existing)
        ])
      )
    }
  }

  /** Why one platform's settings are not of the right kind, or null. Says nothing of missing ones. */
  private invalidValue(definition: SiemDefinition, config: Record<string, any>): string | null {
    for (const [name, prop] of Object.entries(definition.props)) {
      const value = config[name]
      if (typeof value !== prop.type) {
        return `${definition.title}: ${prop.title} must be a ${prop.type}.`
      }
      if (prop.enum && !prop.enum.some((entry) => entry.split('|')[0] === value)) {
        return `${definition.title}: "${value}" is not a valid value for ${prop.title}.`
      }
      if (prop.min !== null && value < prop.min) {
        return `${definition.title}: ${prop.title} must be at least ${prop.min}.`
      }
      if (prop.pattern && value.trim() && !new RegExp(`^(?:${prop.pattern})$`).test(value.trim())) {
        return `${definition.title}: ${prop.title} is not valid. ${prop.hint}`
      }
    }
    return null
  }

  /** Why events could not be sent with these settings, or null when they are complete. */
  private async incompleteReason(config: SiemConfig): Promise<string | null> {
    const definition = this.getDefinition(config.provider)
    if (!definition) {
      return 'A platform must be selected.'
    }
    const values = config.providers[definition.key]
    const missing = definition.requires.filter(
      (name) => modulePropApplies(definition.props[name], values) && !`${values[name]}`.trim()
    )
    if (missing.length > 0) {
      return `${definition.title} is missing: ${missing.map((name) => definition.props[name].title).join(', ')}.`
    }
    return (await this.loadModule(definition.key)).validate?.(values) ?? null
  }

  /**
   * Check a patch against the settings it will be merged with. What is required is only asked for
   * once forwarding is on, so that a half-filled form can be saved.
   *
   * @returns The reason it is invalid, or null when it is fine
   */
  async validate(patch: SiemConfigInput): Promise<string | null> {
    if (patch.provider && !this.getDefinition(patch.provider)) {
      return `There is no SIEM platform called "${patch.provider}".`
    }
    const unknown = Object.keys(patch.providers ?? {}).find((key) => !this.getDefinition(key))
    if (unknown) {
      return `There is no SIEM platform called "${unknown}".`
    }
    const merged = this.merge(patch)
    for (const definition of this.definitions) {
      const reason = this.invalidValue(definition, merged.providers[definition.key])
      if (reason) {
        return reason
      }
    }
    return merged.isEnabled ? this.incompleteReason(merged) : null
  }

  /**
   * Save a validated patch.
   *
   * @returns What it changed, for the audit log: the settings' names, never their values. Null when
   *   it could not be saved.
   */
  async updateConfig(patch: SiemConfigInput): Promise<{ changed: string[] } | null> {
    const previous = WIKI.config.siem
    const before = this.getConfig()
    const after = this.merge(patch)

    WIKI.config.siem = after
    if (!(await WIKI.configSvc.saveToDb(['siem']))) {
      WIKI.config.siem = previous
      return null
    }
    // -> What went wrong with the old settings says nothing about the new ones, and is not to be
    //    waited out
    const { lastSuccessAt } = await this.readState()
    await this.writeState({ lastSuccessAt })

    const changed = (
      ['isEnabled', 'provider', 'host', 'acceptUntrusted', 'excludedKinds'] as const
    ).filter((name) => !isEqual(before[name], after[name])) as string[]
    for (const [key, values] of Object.entries(after.providers)) {
      for (const [name, value] of Object.entries(values)) {
        if (!isEqual(before.providers[key][name], value)) {
          changed.push(`${key}.${name}`)
        }
      }
    }
    return { changed }
  }

  /** Where events are sent under these settings, or null when they are not. */
  targetOf(config: SiemConfig): SiemTarget | null {
    if (!config.isEnabled || !this.getDefinition(config.provider)) {
      return null
    }
    return {
      provider: config.provider,
      config: config.providers[config.provider],
      host: config.host || os.hostname(),
      acceptUntrusted: config.acceptUntrusted
    }
  }

  // == QUEUEING =======================

  /** Whether an entry about to be recorded is to be queued along with it. */
  shouldForward(kind: string, action: string): boolean {
    const { isEnabled, excludedKinds } = WIKI.config.siem
    return action === ALWAYS_FORWARDED || (isEnabled && !excludedKinds.includes(kind))
  }

  /**
   * Ask for a run, about a second from now. The first entry of a burst arms the timer and the rest
   * ride on it. One that is lost with the instance is made up for by the system schedule.
   */
  requestDispatch(): void {
    if (this.dispatchTimer) {
      return
    }
    this.dispatchTimer = setTimeout(() => {
      this.dispatchTimer = null
      void enqueueOnce('dispatchSiemEvents')
    }, DISPATCH_DEBOUNCE)
    this.dispatchTimer.unref?.()
  }

  // == DELIVERY =======================

  /** Hand events to a platform, in batches, telling the caller as each is accepted. */
  private async deliver(
    target: SiemTarget,
    events: SiemEvent[],
    onAccepted?: (ids: string[]) => Promise<void>
  ): Promise<void> {
    const module = await this.loadModule(target.provider)
    for (const batch of toBatches(events)) {
      await module.send(batch, {
        config: target.config,
        acceptUntrusted: target.acceptUntrusted
      })
      await onAccepted?.(batch.map((event) => event.id))
    }
  }

  /** The queued entries nobody is sending. A claim older than a run can last was abandoned. */
  private unclaimed(): SQL {
    const staleSeconds = (WIKI.config.scheduler?.taskTimeout ?? 300) + 60
    return sql`("claimedAt" IS NULL OR "claimedAt" < now() - make_interval(secs => ${staleSeconds}))`
  }

  /**
   * Claim the oldest entries in the queue.
   *
   * `SKIP LOCKED` so that two instances never take the same one. `= ANY(ARRAY(...))` for the reason
   * `claimEvents` in `notifications/fanout.ts` gives.
   */
  private async claim(): Promise<SiemSourceEntry[]> {
    const result = await WIKI.db.execute(sql`
      WITH claimed AS (
        UPDATE ${outboxTable}
        SET "claimedAt" = now()
        WHERE "auditId" = ANY(ARRAY(
          SELECT "auditId" FROM ${outboxTable}
          WHERE ${this.unclaimed()}
          ORDER BY "createdAt"
          LIMIT ${CLAIM_SIZE}
          FOR UPDATE SKIP LOCKED
        ))
        RETURNING "auditId"
      )
      SELECT log.id, log.kind, log.action, log."clientIP", log."userId", log.meta,
        to_char(log.ts, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ts
      FROM ${auditLogTable} log
      INNER JOIN claimed ON claimed."auditId" = log.id
      ORDER BY log.ts, log.id
    `)
    return result.rows as unknown as SiemSourceEntry[]
  }

  /**
   * Send what is queued to a target until there is none left or it is time to stop.
   *
   * What was claimed and not accepted is put back before the failure is thrown on.
   *
   * @returns How many were sent
   */
  private async drain(target: SiemTarget, signal: AbortSignal): Promise<number> {
    let sent = 0
    while (!signal.aborted) {
      const entries = await this.claim()
      if (entries.length < 1) {
        break
      }
      const pending = new Set(entries.map((entry) => entry.id))
      try {
        await this.deliver(
          target,
          entries.map((entry) => toSiemEvent(entry, { host: target.host, version: WIKI.version })),
          async (ids) => {
            await WIKI.db.delete(outboxTable).where(inArray(outboxTable.auditId, ids))
            for (const id of ids) {
              pending.delete(id)
            }
            sent += ids.length
          }
        )
      } catch (err) {
        await WIKI.db
          .update(outboxTable)
          .set({ claimedAt: null })
          .where(inArray(outboxTable.auditId, [...pending]))
        throw err
      }
    }
    return sent
  }

  /**
   * One run of the `dispatchSiemEvents` task: send everything queued.
   *
   * A platform that refuses is not a failed job. It is reported where the administrator set it up,
   * and the run asks for its own retry, further away each time, so that an outage does not fill the
   * job history.
   */
  async dispatchPending(signal: AbortSignal): Promise<void> {
    if (this.definitions.length < 1) {
      // -> A worker thread has only what the task imported
      await this.refreshFromDisk()
    }
    const target = this.targetOf(this.getConfig())
    if (!target) {
      // -> Turned off. What is claimed is still being sent to the platform that was in use, see
      //    `handOver`
      await WIKI.db.delete(outboxTable).where(this.unclaimed())
      return
    }
    const state = await this.readState()
    if (
      state.retryAt &&
      Temporal.Instant.compare(Temporal.Instant.from(state.retryAt), Temporal.Now.instant()) > 0
    ) {
      return
    }

    try {
      const sent = await this.drain(target, signal)
      if (sent > 0) {
        await this.writeState({ lastSuccessAt: instantNow() })
        WIKI.logger.debug(`Forwarded ${sent} audit log entries to ${target.provider} [ OK ]`)
      }
      if (signal.aborted) {
        await enqueueOnce('dispatchSiemEvents')
      }
    } catch (err: any) {
      const failures = (state.failures ?? 0) + 1
      const wait = Math.min(RETRY_MIN * 2 ** (failures - 1), RETRY_MAX)
      const retryAt = Temporal.Now.instant().add({ seconds: wait })
      await this.writeState({
        lastSuccessAt: state.lastSuccessAt,
        lastErrorAt: instantNow(),
        lastError: `${err.message || err.code || err}`.slice(0, MAX_ERROR_LENGTH),
        failures,
        retryAt: retryAt.toString({ smallestUnit: 'millisecond' })
      })
      WIKI.logger.warn(
        `Could not forward audit log entries to ${target.provider}, trying again in ${wait}s: ${err.message}`
      )
      await enqueueOnce('dispatchSiemEvents', new Date(retryAt.epochMilliseconds))
    }
  }

  /**
   * Send what is still queued to the platform that was in use until just now, the record of the change
   * itself included.
   *
   * Otherwise the last thing a SIEM would ever be sent is whatever happened before somebody pointed
   * the wiki elsewhere, or switched this off, to keep it from hearing the rest. One attempt: what the
   * old platform will not take goes to the new one, if there is one.
   */
  async handOver(previous: SiemConfig): Promise<void> {
    const target = this.targetOf(previous)
    try {
      if (target) {
        await this.drain(target, AbortSignal.timeout(60_000))
      }
    } catch (err: any) {
      WIKI.logger.warn(
        `Could not send the last audit log entries to ${target!.provider}: ${err.message}`
      )
    }
    this.requestDispatch()
  }

  /**
   * Send one event that is not in the log, with the settings a patch would result in, so that they can
   * be tried before they are saved. Throws with the reason when it does not get there.
   */
  async test(patch: SiemConfigInput): Promise<void> {
    const merged = { ...this.merge(patch), isEnabled: true }
    const reason = await this.incompleteReason(merged)
    if (reason) {
      throw new Error(reason)
    }
    const target = this.targetOf(merged)!
    const event = toSiemEvent(
      {
        id: crypto.randomUUID(),
        ts: instantNow(),
        kind: 'admin',
        action: 'siemTestEvent',
        clientIP: '',
        userId: null,
        meta: { isTest: true }
      },
      { host: target.host, version: WIKI.version }
    )
    await this.deliver(target, [
      { ...event, message: 'Test event sent from the Wiki.js administration area.' }
    ])
  }

  // == STATE ==========================

  private async readState(): Promise<SiemState> {
    const [row] = await WIKI.db
      .select({ value: settingsTable.value })
      .from(settingsTable)
      .where(eq(settingsTable.key, STATE_KEY))
    return (row?.value ?? {}) as SiemState
  }

  private async writeState(state: SiemState): Promise<void> {
    await WIKI.models.settings.updateConfig(STATE_KEY, state)
  }

  /** How delivery is going, for the admin screen. */
  async status(): Promise<Record<string, any>> {
    const [state, [queue]] = await Promise.all([
      this.readState(),
      WIKI.db
        .select({
          pending: count(),
          oldest: sql<
            string | null
          >`to_char(min(${outboxTable.createdAt}), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
        })
        .from(outboxTable)
    ])
    return {
      pending: queue.pending,
      oldestPendingAt: queue.oldest,
      lastSuccessAt: state.lastSuccessAt ?? null,
      lastErrorAt: state.lastErrorAt ?? null,
      lastError: state.lastError ?? null,
      retryAt: state.retryAt ?? null
    }
  }
}

export const siem = new Siem()
