import { siem } from '../../models/siem.ts'
import { refreshWorkerConfig } from '../../notifications/queue.ts'

/**
 * Forward the audit log entries that are queued to the SIEM platform in use.
 *
 * Queued by `auditLog.record` — debounced, so a burst is one run — and by the system schedule as a
 * safety net, for an instance that went down with a run still owed. See `models/siem.ts`.
 *
 * In a worker thread for the reason a webhook delivery is: it waits on somebody else's server. The
 * settings are read again first, since a worker keeps the copy it read when it started.
 */
export async function task(): Promise<void> {
  await WIKI.ensureDb!()
  await refreshWorkerConfig()
  // -> A little inside the pool's own limit, which stops a worker without telling the task
  const timeout = Number(WIKI.config.scheduler?.taskTimeout) || 300
  await siem.dispatchPending(AbortSignal.timeout(Math.max(timeout - 30, timeout / 2) * 1000))
}
