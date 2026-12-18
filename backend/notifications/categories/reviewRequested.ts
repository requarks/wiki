import { inArray } from 'drizzle-orm'
import { notifications as notificationsTable } from '../../db/schema.ts'
import { reviewersOf } from '../recipients.ts'
import { snapshotOf } from '../snapshot.ts'
import type { NotificationCategory } from '../types.ts'

/** The key every reviewer's entry about one suggestion coalesces on. */
export function reviewGroupKey(submissionId: string): string {
  return `review:${submissionId}`
}

/**
 * Take every entry about some suggestions out of every inbox, read or not.
 *
 * A review request is a piece of work rather than news, so once the suggestion is approved, declined
 * or gone with its page there is nothing left in it to act on, for any reviewer. Matched by the
 * suggestion, never the page, so that the others waiting on the same page stay. An email not yet
 * sent goes with its row, since the drain only ever looks at rows.
 *
 * A plain function rather than a model method because the fan-out calls it too, from a worker that
 * has no `WIKI.models`.
 *
 * @returns How many entries were removed
 */
export async function clearReviewEntries(submissionIds: string[]): Promise<number> {
  if (submissionIds.length < 1) {
    return 0
  }
  const result = await WIKI.db
    .delete(notificationsTable)
    .where(inArray(notificationsTable.groupKey, submissionIds.map(reviewGroupKey)))
  return result.rowCount ?? 0
}

/**
 * An edit suggestion is waiting for review, on a page whose rules name one of the recipient's groups
 * as a reviewer.
 *
 * The rule naming the group is the grant to REVIEW, not to be told of the page: the entry names the
 * page, so it asks what the reviewer's queue asks (`mayKnowOfPage`) -- `read:pages` on it, and live
 * or seen while it is not, which the fan-out adds to every category. A submitter revising a
 * suggestion that is still open bumps the entry they already have, since it is the same suggestion.
 *
 * The entries last only as long as the suggestion: deciding it, or deleting its page, removes them
 * from every reviewer's inbox (`clearReviewEntries`).
 */
export const reviewRequested: NotificationCategory = {
  key: 'reviewRequested',
  section: 'reviews',
  events: ['submission:new'],
  scope: 'site',
  origins: ['user'],
  defaults: { inApp: true, email: true },
  priority: 30,
  recipients: reviewersOf,
  access: ['read:pages'],
  groupKey: (event) => reviewGroupKey(event.data.submissionId!),
  entry: (event) => ({
    variant: event.data.variant,
    pageId: event.data.page?.id ?? null,
    data: snapshotOf(event)
  })
}
