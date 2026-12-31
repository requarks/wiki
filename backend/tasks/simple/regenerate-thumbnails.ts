import type { TaskContext } from '../../core/scheduler.ts'

/**
 * Make the thumbnail of every image and PDF on the wiki again.
 *
 * Offered under Admin → Utilities and never run on its own. In-process rather than in a worker: Sharp
 * does its work off the main thread already, a PDF is drawn in a thread of its own, and the files are read through the storage modules, which
 * a worker does not have.
 *
 * Runs in slices of the scheduler's task timeout: reading every file back, from a bucket or over SSH
 * for some, can take far longer than that. A slice that is told to stop hands the rest to a fresh job,
 * which carries on after the last file done.
 */
export async function task(
  payload: { after?: string } | null,
  { signal }: TaskContext
): Promise<void> {
  const after = await WIKI.models.assets.regenerateThumbnails({ after: payload?.after, signal })
  if (after) {
    const added = await WIKI.scheduler.addJob({ task: 'regenerateThumbnails', payload: { after } })
    if (!added) {
      throw new Error(`Could not queue the rest of the thumbnails, those after asset ${after}.`)
    }
  }
}
