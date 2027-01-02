/**
 * How many attempts a job gets. Every attempt shares one row of the job history, and that row's
 * `attempt` is what decides whether an interrupted job is owed another one: while a retry left it at
 * the first attempt's value, a job interrupted every time was requeued for ever.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { jobHistory as jobHistoryTable, jobs as jobsTable } from '../db/schema.ts'
import scheduler from './scheduler.ts'

const MAX_RETRIES = 2

describe('the attempts of a job', () => {
  const previous = globalThis.WIKI
  const original = {
    runJob: scheduler.runJob,
    tasks: scheduler.tasks,
    maxWorkers: scheduler.maxWorkers
  }

  /** The queue, and the history by job ID: as much of the two tables as the scheduler relies on. */
  let queue: any[]
  let history: Map<string, any>

  beforeEach(() => {
    queue = []
    history = new Map()
    const db = {
      transaction: (fn: (trx: any) => Promise<any>) => fn(db),
      // -> Claiming: every queued job is due
      delete: (table: unknown) => ({
        where: () => ({
          returning: async () => {
            assert.equal(table, jobsTable)
            return queue.splice(0)
          }
        })
      }),
      insert: (table: unknown) => ({
        values(row: any) {
          if (table === jobsTable) {
            queue.push({ retries: 0, ...row })
            return Promise.resolve()
          }
          return {
            async onConflictDoUpdate({ set }: { set: any }) {
              const existing = history.get(row.id)
              history.set(row.id, existing ? { ...existing, ...set } : { ...row })
            }
          }
        }
      }),
      update: (table: unknown) => ({
        set: (changes: any) => ({
          where() {
            assert.equal(table, jobHistoryTable)
            const rows = [...history.values()].filter((row) => row.state === 'active')
            for (const row of rows) {
              Object.assign(row, changes)
            }
            return Object.assign(Promise.resolve(), { returning: async () => rows })
          }
        })
      })
    }
    globalThis.WIKI = {
      INSTANCE_ID: 'test',
      config: { scheduler: { retryBackoff: 60 } },
      logger: { info() {}, warn() {}, debug() {} },
      db
    } as any
    scheduler.maxWorkers = 1
    queue.push({
      id: 'job',
      task: 'flaky',
      useWorker: false,
      payload: {},
      retries: 0,
      maxRetries: MAX_RETRIES,
      isScheduled: false
    })
  })

  afterEach(() => {
    Object.assign(scheduler, original)
    globalThis.WIKI = previous
  })

  test('run out for a job that is interrupted every time', async () => {
    // -> The instance goes down with the job: nothing is ever recorded about how it went
    scheduler.runJob = async () => {}

    const attempts: number[] = []
    while (queue.length > 0 && attempts.length < 10) {
      await scheduler.processJob()
      attempts.push(history.get('job').attempt)
      await scheduler.reapStaleJobs()
    }

    assert.deepEqual(attempts, [1, 2, 3])
    assert.equal(history.get('job').state, 'interrupted')
  })

  test('are counted on the run that succeeds', async () => {
    let runs = 0
    scheduler.tasks = {
      flaky() {
        runs++
        if (runs < 2) {
          throw new Error('Not yet.')
        }
      }
    }

    await scheduler.processJob()
    assert.equal(history.get('job').state, 'failed')
    assert.equal(history.get('job').attempt, 1)

    await scheduler.processJob()
    assert.equal(history.get('job').state, 'completed')
    assert.equal(history.get('job').attempt, 2)
    assert.equal(queue.length, 0)
  })
})
