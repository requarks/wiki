import { DynamicThreadPool, FixedThreadPool } from 'poolifier'
import os from 'node:os'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { CronExpressionParser } from 'cron-parser'
import { v4 as uuid } from 'uuid'
import { createDeferred, type Deferred } from '../helpers/common.ts'
import { createChannel } from '../helpers/pubsub.ts'
import { camelCase } from 'es-toolkit/string'
import { remove } from 'es-toolkit/array'
import {
  jobs as jobsTable,
  jobLock as jobLockTable,
  jobSchedule as jobScheduleTable,
  jobHistory as jobHistoryTable
} from '../db/schema.ts'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'

/** How many runs of each scheduled task are queued ahead, at minimum. See `addScheduled`. */
const MIN_QUEUED_RUNS = 6

/** What the scheduler hands an in-process task besides its payload. */
export interface TaskContext {
  /**
   * Aborted when the task has run for `scheduler.taskTimeout`. A task cannot be stopped from outside
   * the way a worker thread can, so this is a request: one that does its work in steps should check
   * it between them and stop, and one that ignores it is abandoned — see `executeInProcess`.
   */
  signal: AbortSignal
}

/** An in-process task, loaded from `tasks/simple/`. */
export type SimpleTask = (payload: any, context: TaskContext) => Promise<void> | void

/** Fallback for `scheduler.taskTimeout`, in seconds, when nothing is configured. */
const DEFAULT_TASK_TIMEOUT = 300

/** Fallback for `scheduler.staleJobTimeout`, in seconds, when nothing is configured. */
const DEFAULT_STALE_JOB_TIMEOUT = 3600

/**
 * How much longer than the task timeout the scheduler waits before giving up on its own.
 *
 * The abort is the polite route — the pool aborts a task that is merely slow, and rejects with a
 * `TimeoutError` naming what happened. This grace period lets that answer arrive first, and only
 * covers the case where nothing is going to answer at all.
 */
const TASK_TIMEOUT_GRACE = 5000

/**
 * How long an in-process task that has been asked to stop gets to do so before it is abandoned.
 *
 * Far longer than the worker's grace, because stopping here is cooperative: a task stops at the end
 * of the step it is in — the page it is rendering, the target it is syncing — rather than the moment
 * the signal fires, and one of those steps may itself take half a minute.
 */
const IN_PROCESS_STOP_GRACE = 60_000

/**
 * In-process tasks that timed out without stopping, and when they were abandoned.
 *
 * Such a task is still running and nothing can end it, so no second copy of it is started on this
 * instance until it settles. A task hangs on something — a lock, a connection, a dead browser — and a
 * second copy almost always hangs on the same thing, each one taking a slot for the length of the
 * timeout; a task scheduled every minute would fill the pool within a few of them.
 */
const abandonedTasks = new Map<string, number>()

/**
 * The scheduler's connection: `newJob` and `jobCompleted`, to and from every instance.
 *
 * Nothing here awaits a notification: a job being added or finishing should not wait on a round trip,
 * and `processJob` runs concurrently with itself, so two notifications easily meet on the one client.
 *
 * A `newJob` missed while the connection was being replaced costs nothing, since every instance polls
 * for work anyway. A missed `jobCompleted` would leave its waiter waiting for good, so those are
 * settled from the job history instead.
 */
const channel = createChannel({
  channel: 'scheduler',
  role: 'SCHEDULER',
  label: 'scheduler',
  onNotification: (payload) => WIKI.scheduler.onNotification(payload),
  onResubscribe: () => WIKI.scheduler.settleMissedCompletions()
})

/** A pending `addJob({ promise: true })` caller, waiting on the `jobCompleted` event. */
interface CompletionPromise {
  id: string
  added: Temporal.Instant
  resolve: Deferred['resolve']
  reject: Deferred['reject']
}

export interface AddJobOptions {
  /** The task name to execute. */
  task: string
  /** An optional data object to pass to the job. */
  payload?: any
  /** An optional datetime after which the task is allowed to run. */
  waitUntil?: Date
  /** The number of times this job can be restarted upon failure. Uses server defaults if not provided. */
  maxRetries?: number
  /** Whether this is a scheduled job. */
  isScheduled?: boolean
  /** Whether to notify all instances that a new job is available. */
  notify?: boolean
  /** Whether to return a promise property that resolves when the job completes. */
  promise?: boolean
}

export default {
  workerPool: null as FixedThreadPool<any, boolean> | null,
  maxWorkers: 1,
  activeWorkers: 0,
  pollingRef: null as NodeJS.Timeout | null,
  scheduledRef: null as NodeJS.Timeout | null,
  tasks: null as Record<string, SimpleTask> | null,
  completionPromises: [] as CompletionPromise[],
  /**
   * How far ahead the cron planner queues scheduled jobs, and also how long the `cron` lock may go
   * unrefreshed before `jobs.isHealthy()` reports the scheduler as down. The two are the same span on
   * purpose: as long as some instance plans within it, every run is already queued, so a run is
   * dropped only once the scheduler is reported unhealthy.
   *
   * Three check intervals, so two checks in a row can be missed (a restart, a slow transaction)
   * without losing a run.
   */
  cronHorizon(): Temporal.Duration {
    return Temporal.Duration.from({
      milliseconds: Math.round(WIKI.config.scheduler.scheduledCheck * 3000)
    })
  },
  async init() {
    // -> `availableParallelism` rather than `cpus().length`, which counts every core of the host: in a
    //    container that is the whole node, while this is capped by the cgroup CPU quota (a pod's
    //    `limits.cpu`, rounded down) and the CPU affinity mask
    this.maxWorkers =
      WIKI.config.scheduler.workers === 'auto'
        ? os.availableParallelism() - 1
        : WIKI.config.scheduler.workers
    if (this.maxWorkers < 1) {
      this.maxWorkers = 1
    }
    WIKI.logger.info(`Initializing Worker Pool (Limit: ${this.maxWorkers})...`)
    const poolFile = path.join(WIKI.SERVERPATH, 'worker.ts')
    const poolOptions = {
      errorHandler: (err: Error) => WIKI.logger.warn(err),
      exitHandler: () => WIKI.logger.debug('A worker has gone offline.'),
      onlineHandler: () => WIKI.logger.debug('New worker is online.')
    }
    // -> A dynamic pool refuses a minimum equal to its maximum, which is what a single-CPU host
    //    (or `workers: 1`) asks for. There is nothing to grow there, so it is a fixed pool of one.
    this.workerPool =
      this.maxWorkers > 1
        ? new DynamicThreadPool(1, this.maxWorkers, poolFile, poolOptions)
        : new FixedThreadPool(1, poolFile, poolOptions)
    this.tasks = {}
    for (const f of await fs.readdir(path.join(WIKI.SERVERPATH, 'tasks/simple'))) {
      const taskName = camelCase(f.replace(/\.[jt]s$/, ''))
      this.tasks[taskName] = (
        await import(pathToFileURL(path.join(WIKI.SERVERPATH, 'tasks/simple', f)).href)
      ).task
    }
    return this
  },
  async start(): Promise<void> {
    WIKI.logger.info('Starting Scheduler...')

    await channel.open()

    // -> Start scheduled jobs check
    this.scheduledRef = setInterval(async () => {
      this.addScheduled()
      this.reapStaleJobs()
    }, WIKI.config.scheduler.scheduledCheck * 1000)

    // -> Add scheduled jobs on init
    await this.addScheduled()

    /*
      Anything left claimed but unfinished, before this instance starts claiming more. Most often
      that is what this very instance abandoned when it last went down — but it runs on the interval
      as well, since an instance that never comes back cannot clean up after itself.
    */
    await this.reapStaleJobs()

    // -> Start job polling
    this.pollingRef = setInterval(async () => {
      this.processJob()
    }, WIKI.config.scheduler.pollingCheck * 1000)

    WIKI.logger.info('Scheduler: [ STARTED ]')
  },
  /** Act on a notification from any instance, this one included. */
  async onNotification(payload: string): Promise<void> {
    const decoded = JSON.parse(payload)
    switch (decoded?.event) {
      case 'newJob': {
        // -> No counting here: `processJob` accounts for the jobs it actually claims, and counting
        //    this call as a worker as well would hide one slot for its duration
        if (this.activeWorkers < this.maxWorkers) {
          await this.processJob()
        }
        break
      }
      case 'jobCompleted': {
        this.settleCompletion(decoded.id, decoded.state === 'success', decoded.errorMessage)
        break
      }
    }
  },
  /** Resolve or reject the `addJob({ promise: true })` caller waiting on a job, if there is one. */
  settleCompletion(id: string, succeeded: boolean, errorMessage?: string): void {
    const jobPromise = this.completionPromises.find((p) => p.id === id)
    if (!jobPromise) {
      return
    }
    if (succeeded) {
      jobPromise.resolve()
    } else {
      jobPromise.reject(new Error(errorMessage))
    }
    setTimeout(() => {
      remove(this.completionPromises, (p) => p.id === id)
    })
  },
  /**
   * Settle the waiters whose job finished while the scheduler's connection was down, and so whose
   * `jobCompleted` never arrived. The job history has the outcome; a job still running is left to
   * report the ordinary way.
   */
  async settleMissedCompletions(): Promise<void> {
    if (this.completionPromises.length < 1) {
      return
    }
    const finished = await WIKI.db
      .select({
        id: jobHistoryTable.id,
        state: jobHistoryTable.state,
        lastErrorMessage: jobHistoryTable.lastErrorMessage
      })
      .from(jobHistoryTable)
      .where(
        inArray(
          jobHistoryTable.id,
          this.completionPromises.map((p) => p.id)
        )
      )
    for (const job of finished) {
      if (job.state === 'completed') {
        this.settleCompletion(job.id, true)
      } else if (job.state === 'failed' || job.state === 'interrupted') {
        this.settleCompletion(job.id, false, job.lastErrorMessage ?? undefined)
      }
    }
  },
  /**
   * Add a job to the scheduler
   */
  async addJob({
    task,
    payload = {},
    waitUntil,
    maxRetries,
    isScheduled = false,
    notify = true,
    promise = false
  }: AddJobOptions): Promise<{ id: string; promise?: Promise<void> } | undefined> {
    try {
      const jobId = uuid()
      const jobDefer = createDeferred()
      if (promise) {
        this.completionPromises.push({
          id: jobId,
          added: Temporal.Now.instant(),
          resolve: jobDefer.resolve,
          reject: jobDefer.reject
        })
      }
      await WIKI.db.insert(jobsTable).values({
        id: jobId,
        task,
        useWorker: !(typeof this.tasks![task] === 'function'),
        payload,
        maxRetries: maxRetries ?? WIKI.config.scheduler.maxRetries,
        isScheduled,
        waitUntil,
        createdBy: WIKI.INSTANCE_ID
      })
      if (notify) {
        channel.send(
          JSON.stringify({
            source: WIKI.INSTANCE_ID,
            event: 'newJob',
            id: jobId
          })
        )
      }
      return {
        id: jobId,
        ...(promise && { promise: jobDefer.promise })
      }
    } catch (err: any) {
      WIKI.logger.warn(`Failed to add job to scheduler: ${err.message}`)
    }
  },
  /**
   * Run a job in a worker thread, and stop waiting for it if it does not come back.
   *
   * A task promise that never settles is not a hypothetical: a worker thread that dies mid-task —
   * `process.exit`, an OOM kill, a native crash — takes the answer with it. Poolifier reports the
   * exit through its `exitHandler` but has nothing to attach it to, so the promise this awaits stays
   * pending forever, and with it everything the caller is holding: the job stays claimed, its history
   * row stays `active`, and the transaction around this never commits.
   *
   * Two ceilings, because they cover different failures. The abort signal is for a task that is still
   * running and merely slow — the pool aborts it and rejects, so the worker stops doing the work as
   * well. The timer is for the case where there is no longer anybody to abort, and is what makes the
   * wait finite no matter what happened to the thread.
   *
   * Either way the job ends up in the same place a thrown task does: recorded as failed, and retried
   * with the usual backoff.
   */
  async executeOnWorker(job: { task: string; payload?: any }): Promise<void> {
    const timeoutMs = (WIKI.config.scheduler.taskTimeout ?? DEFAULT_TASK_TIMEOUT) * 1000
    let timer: NodeJS.Timeout | undefined
    try {
      await Promise.race([
        this.workerPool!.execute(
          { ...job, INSTANCE_ID: `${WIKI.INSTANCE_ID}:WKR` },
          undefined,
          AbortSignal.timeout(timeoutMs)
        ),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new Error(
                `The worker running this task did not answer within ${timeoutMs / 1000}s. It may have crashed.`
              )
            )
          }, timeoutMs + TASK_TIMEOUT_GRACE)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  },

  /**
   * Run a job in this process, and stop waiting for it if it does not come back.
   *
   * The counterpart of `executeOnWorker`, and without it one task that never settles is fatal rather
   * than slow: its slot is never given back, its history row says `active` for ever, and a task that
   * is scheduled keeps queuing copies that wait on the same thing.
   *
   * There is no thread to abort, so the two ceilings mean something different here. At the timeout the
   * task's signal is aborted, which a task that works in steps answers by stopping at the end of the
   * current one. If it has not settled a grace period later it is abandoned: recorded as failed like a
   * worker that never answered, and left running, since nothing in JavaScript can stop a promise.
   */
  async executeInProcess(job: { task: string; payload?: any }): Promise<void> {
    const abandonedAt = abandonedTasks.get(job.task)
    if (abandonedAt !== undefined) {
      throw new Error(
        `An earlier run of ${job.task} timed out ${Math.round((Temporal.Now.instant().epochMilliseconds - abandonedAt) / 1000)}s ago and is still running, so another is not being started alongside it.`
      )
    }

    const timeoutSeconds = WIKI.config.scheduler.taskTimeout ?? DEFAULT_TASK_TIMEOUT
    const controller = new AbortController()
    const stopTimer = setTimeout(() => {
      controller.abort(
        new Error(`The task did not finish within ${timeoutSeconds}s and was asked to stop.`)
      )
    }, timeoutSeconds * 1000)
    let giveUpTimer: NodeJS.Timeout | undefined

    const run = Promise.resolve().then(() =>
      this.tasks![job.task](job.payload, { signal: controller.signal })
    )
    const abandon = () => {
      abandonedTasks.set(job.task, Temporal.Now.instant().epochMilliseconds)
      // -> Also what keeps a late rejection from surfacing as an unhandled one
      void run
        .then(
          () => WIKI.logger.warn(`The abandoned run of ${job.task} has finished after all.`),
          (err: any) => WIKI.logger.warn(`The abandoned run of ${job.task} failed: ${err.message}`)
        )
        .finally(() => abandonedTasks.delete(job.task))
      return new Error(
        `The task did not finish within ${timeoutSeconds}s, nor stop within ${IN_PROCESS_STOP_GRACE / 1000}s of being asked to. It is still running and cannot be stopped from here; no other run of it will start on this instance until it ends.`
      )
    }
    try {
      await Promise.race([
        run,
        new Promise<never>((_resolve, reject) => {
          giveUpTimer = setTimeout(
            () => reject(abandon()),
            timeoutSeconds * 1000 + IN_PROCESS_STOP_GRACE
          )
        })
      ])
    } finally {
      clearTimeout(stopTimer)
      clearTimeout(giveUpTimer)
    }
  },

  /**
   * Take a batch of due jobs and run them.
   *
   * Two steps, deliberately not one transaction. Claiming a job has to be atomic — the `DELETE` with
   * `SKIP LOCKED` is what stops two instances running the same job, and the history row saying it
   * started belongs with it — but running it does not: a task takes as long as whatever it is waiting
   * on, and a transaction held open across that pins a pooled connection, holds the locks the claim
   * took, and stops postgres vacuuming anything newer than its snapshot for the duration.
   *
   * So the transaction covers the claim and nothing else, and the work happens after it commits, all
   * of the batch at once rather than one job at a time — the worker pool is there to be used, and the
   * batch was sized to it.
   *
   * The cost of committing the claim first is that a process which dies mid-job no longer has its
   * claim rolled back: the job is gone from the queue and its history row is left saying `active`.
   * That is what `reapStaleJobs` is for.
   */
  async processJob(): Promise<void> {
    const availableWorkers = this.maxWorkers - this.activeWorkers
    if (availableWorkers < 1) {
      WIKI.logger.debug('All workers are busy. Cannot process more jobs at the moment.')
      return
    }

    let jobs: any[] = []
    try {
      jobs = await WIKI.db.transaction(async (trx: any) => {
        // -> `= ANY(ARRAY(...))` rather than `IN (...)`: an IN subquery may be planned as a semi join
        //    that re-runs it per outer row, each run skipping what was already deleted, so the LIMIT
        //    stops limiting and every due job is claimed at once. ARRAY() is evaluated exactly once.
        const claimed = await trx
          .delete(jobsTable)
          .where(
            sql`${jobsTable.id} = ANY(ARRAY(SELECT id FROM jobs WHERE ("waitUntil" IS NULL OR "waitUntil" <= NOW()) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT ${availableWorkers}))`
          )
          .returning()
        for (const job of claimed) {
          // -> In the same transaction as the claim: a claim that rolls back must not leave a history
          //    row behind saying the job started
          await trx
            .insert(jobHistoryTable)
            .values({
              id: job.id,
              task: job.task,
              state: 'active',
              useWorker: job.useWorker,
              wasScheduled: job.isScheduled,
              payload: job.payload,
              attempt: job.retries + 1,
              maxRetries: job.maxRetries,
              executedBy: WIKI.INSTANCE_ID,
              createdAt: job.createdAt
            })
            .onConflictDoUpdate({
              target: jobHistoryTable.id,
              set: {
                state: 'active',
                // -> Every attempt of a job shares one row, and `reapStaleJobs` counts the attempts
                //    used from here: left at its first value, a job that is interrupted every time
                //    would be requeued for ever
                attempt: job.retries + 1,
                executedBy: WIKI.INSTANCE_ID,
                startedAt: sql`now()`
              }
            })
        }
        return claimed
      })
    } catch (err: any) {
      // -> Nothing was claimed: the transaction rolled back, so the jobs are still queued
      WIKI.logger.warn(err)
      return
    }

    if (jobs.length < 1) {
      return
    }

    this.activeWorkers += jobs.length
    try {
      // -> `allSettled`, though `runJob` handles its own failures: one job that manages to throw
      //    anyway must not abandon the bookkeeping of the others
      await Promise.allSettled(jobs.map((job) => this.runJob(job)))
    } finally {
      this.activeWorkers -= jobs.length
    }
  },
  /**
   * Run one already-claimed job and record how it went.
   *
   * Runs outside any transaction, so every write here is on its own — which is also why a failure
   * cannot undo the ones before it. A job that fails is recorded as failed and requeued with the
   * scheduler's backoff, and its siblings in the batch are unaffected either way.
   */
  async runJob(job: any): Promise<void> {
    WIKI.logger.info(`Processing new job ${job.id}: ${job.task}...`)
    try {
      if (job.useWorker) {
        await this.executeOnWorker(job)
      } else {
        await this.executeInProcess(job)
      }
      await WIKI.db
        .update(jobHistoryTable)
        .set({
          state: 'completed',
          completedAt: sql`now()`
        })
        .where(eq(jobHistoryTable.id, job.id))
      WIKI.logger.info(`Completed job ${job.id}: ${job.task}`)
      channel.send(
        JSON.stringify({
          source: WIKI.INSTANCE_ID,
          event: 'jobCompleted',
          state: 'success',
          id: job.id
        })
      )
    } catch (err: any) {
      WIKI.logger.warn(`Failed to complete job ${job.id}: ${job.task} [ FAILED ]`)
      WIKI.logger.warn(err)
      try {
        await WIKI.db
          .update(jobHistoryTable)
          .set({
            attempt: job.retries + 1,
            state: 'failed',
            lastErrorMessage: err.message
          })
          .where(eq(jobHistoryTable.id, job.id))
        channel.send(
          JSON.stringify({
            source: WIKI.INSTANCE_ID,
            event: 'jobCompleted',
            state: 'failed',
            id: job.id,
            errorMessage: err.message
          })
        )
        // -> Reschedule for retry
        if (job.retries < job.maxRetries) {
          const backoffDelay = 2 ** job.retries * WIKI.config.scheduler.retryBackoff
          await WIKI.db.insert(jobsTable).values({
            ...job,
            retries: job.retries + 1,
            waitUntil: new Date(
              Temporal.Now.instant().add({ seconds: backoffDelay }).epochMilliseconds
            ),
            updatedAt: new Date()
          })
          WIKI.logger.warn(`Rescheduling new attempt for job ${job.id}: ${job.task}...`)
        }
      } catch (recordErr: any) {
        // -> The task's failure is already logged; this is the database refusing to hear about it,
        //    which leaves the job looking active until `reapStaleJobs` picks it up
        WIKI.logger.warn(`Could not record the failure of job ${job.id}: ${recordErr.message}`)
      }
    }
  },
  /**
   * Requeue jobs that were claimed and never finished.
   *
   * A job is claimed out of `jobs` and marked `active` in the history before it runs, so an instance
   * that dies mid-job — or a worker that takes its answer with it — leaves a row saying a job started
   * that nothing is going to finish. Nothing else notices those: they are no longer in the queue.
   *
   * Age is the only usable signal. `INSTANCE_ID` is a fresh nanoid on every boot, so an instance
   * cannot pick out the rows of its own previous life, and another instance's `active` row may well
   * be a job that is running perfectly happily. `staleJobTimeout` is therefore a "nobody could still
   * be working on this" threshold rather than a deadline — generous on purpose, because the cost of
   * setting it too low is running a job that was already running.
   *
   * The `UPDATE` is the claim: two instances sweeping at once both filter on `state = 'active'`, so
   * whichever commits second matches nothing and returns nothing.
   *
   * @returns How many jobs were requeued
   */
  async reapStaleJobs(): Promise<number> {
    try {
      const staleAfter = WIKI.config.scheduler.staleJobTimeout ?? DEFAULT_STALE_JOB_TIMEOUT
      const cutoff = new Date(
        Temporal.Now.instant().subtract({ seconds: staleAfter }).epochMilliseconds
      )
      const stranded = await WIKI.db
        .update(jobHistoryTable)
        .set({
          state: 'interrupted',
          lastErrorMessage: `No instance reported on this job within ${staleAfter}s. Whatever was running it is gone.`
        })
        .where(and(eq(jobHistoryTable.state, 'active'), lt(jobHistoryTable.startedAt, cutoff)))
        .returning()

      let requeued = 0
      for (const job of stranded) {
        // -> Its remaining attempts are what they were: being interrupted is a failed attempt, and a
        //    job that had already used them up is not owed another one
        if (job.attempt > job.maxRetries) {
          WIKI.logger.warn(
            `Job ${job.id}: ${job.task} was interrupted and has no attempts left [ SKIPPED ]`
          )
          continue
        }
        await WIKI.db.insert(jobsTable).values({
          id: job.id,
          task: job.task,
          useWorker: job.useWorker,
          payload: job.payload,
          retries: job.attempt,
          maxRetries: job.maxRetries,
          isScheduled: job.wasScheduled,
          createdBy: WIKI.INSTANCE_ID
        })
        requeued++
      }
      if (stranded.length > 0) {
        WIKI.logger.warn(
          `Found ${stranded.length} interrupted job(s), ${requeued} of them requeued [ OK ]`
        )
      }
      return requeued
    } catch (err: any) {
      WIKI.logger.warn(`Failed to requeue interrupted jobs: ${err.message}`)
      return 0
    }
  },
  async addScheduled(): Promise<void> {
    try {
      await WIKI.db.transaction(async (trx: any) => {
        const now = Temporal.Now.instant()

        // -> The lock may be taken again slightly before a full interval has passed. Timers fire with
        //    some jitter, and starting the transaction takes longer on some checks than on others, so
        //    a check that narrowly misses the cutoff would otherwise wait a full interval.
        const scheduledCheckMs = Math.round(WIKI.config.scheduler.scheduledCheck * 1000)
        const relockAfterMs = scheduledCheckMs - Math.min(Math.round(scheduledCheckMs / 10), 30_000)
        const relockBefore = now
          .subtract({ milliseconds: relockAfterMs })
          .toString({ smallestUnit: 'millisecond' })

        // -> Acquire lock
        const jobLock = await trx
          .update(jobLockTable)
          .set({
            lastCheckedBy: WIKI.INSTANCE_ID,
            lastCheckedAt: now.toString({ smallestUnit: 'millisecond' })
          })
          .where(
            eq(
              jobLockTable.key,
              sql`(SELECT "jobLock"."key" FROM "jobLock" WHERE "jobLock"."key" = 'cron' AND "jobLock"."lastCheckedAt" <= ${relockBefore} FOR UPDATE SKIP LOCKED LIMIT 1)`
            )
          )

        if (jobLock.rowCount > 0) {
          WIKI.logger.info('Scheduling future planned jobs...')
          const scheduledJobs = await WIKI.db.select().from(jobScheduleTable)
          if (scheduledJobs?.length > 0) {
            // -> Get existing scheduled jobs
            const existingJobs = await WIKI.db
              .select()
              .from(jobsTable)
              .where(eq(jobsTable.isScheduled, true))
            const horizonEnd = now.add(this.cronHorizon())
            let totalAdded = 0
            for (const job of scheduledJobs) {
              // -> Get next planned iterations
              const plannedIterations = CronExpressionParser.parse(job.cron, {
                startDate: now.toString({ smallestUnit: 'millisecond' }),
                // -> A day past the horizon, so a task that runs less often than the horizon still
                //    has its next run queued. 24 hours rather than `{ days: 1 }`: Temporal.Instant
                //    only accepts exact time units, and in UTC a calendar day is exactly 24 hours.
                endDate: horizonEnd.add({ hours: 24 }).toString({ smallestUnit: 'millisecond' }),
                tz: 'UTC'
              })
              /*
                Every run up to the horizon is queued, so that a frequent task keeps running through
                missed checks for as long as the scheduler counts as healthy. Every task also gets
                at least its next MIN_QUEUED_RUNS runs, so an hourly or daily one is queued well
                ahead of time. The iterator ends quietly at `endDate`, so a task with fewer runs in
                the window gets only those.

                Both limits are measured from now, not counted in new jobs: a run already queued
                still counts toward them. Counting only the ones added would push the queue further
                out on every pass, until a minute-by-minute task had the whole window queued.
              */
              let planned = 0
              for (const iteration of plannedIterations) {
                const waitUntil = iteration.toDate()
                if (
                  planned >= MIN_QUEUED_RUNS &&
                  waitUntil.getTime() > horizonEnd.epochMilliseconds
                ) {
                  break
                }
                planned++
                // -> Ensure this iteration isn't already scheduled
                if (
                  existingJobs.some(
                    (j) => j.task === job.task && j.waitUntil?.getTime() === waitUntil.getTime()
                  )
                ) {
                  continue
                }
                /*
                  Awaited, because `totalAdded` is reported as what was scheduled: left to run on its
                  own, the line below says so before the rows exist, and a failure to insert one is
                  swallowed inside `addJob` with nothing to correct the count.
                */
                await this.addJob({
                  task: job.task,
                  payload: job.payload,
                  isScheduled: true,
                  waitUntil,
                  notify: false
                })
                totalAdded++
              }
            }
            if (totalAdded > 0) {
              WIKI.logger.info(`Scheduled ${totalAdded} new future planned jobs: [ OK ]`)
            } else {
              WIKI.logger.info('No new future planned jobs to schedule: [ OK ]')
            }
          }
        }
      })
    } catch (err: any) {
      WIKI.logger.warn(err)
    }
  },
  async stop(): Promise<void> {
    WIKI.logger.info('Stopping Scheduler...')
    clearInterval(this.scheduledRef!)
    clearInterval(this.pollingRef!)
    await this.workerPool!.destroy()
    await channel.close()
    WIKI.logger.info('Scheduler: [ STOPPED ]')
  }
}
