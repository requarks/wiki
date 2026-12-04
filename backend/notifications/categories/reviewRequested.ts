import { reviewersOf } from '../recipients.ts'
import { snapshotOf } from '../snapshot.ts'
import type { NotificationCategory } from '../types.ts'

/**
 * An edit suggestion is waiting for review, on a page whose rules name one of the recipient's groups
 * as a reviewer.
 *
 * The rule naming the group is the grant to REVIEW, not to be told of the page: the entry names the
 * page, so it asks what the reviewer's queue asks (`mayKnowOfPage`) -- `read:pages` on it, and live
 * or seen while it is not, which the fan-out adds to every category. A submitter revising a
 * suggestion that is still open bumps the entry they already have, since it is the same suggestion.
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
  groupKey: (event) => `review:${event.data.submissionId}`,
  entry: (event) => ({
    variant: event.data.variant,
    pageId: event.data.page?.id ?? null,
    data: snapshotOf(event)
  })
}
