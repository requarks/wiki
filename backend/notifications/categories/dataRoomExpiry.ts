import { listed } from '../recipients.ts'
import type { NotificationCategory } from '../types.ts'

/** What an entry about a data room is coalesced and, once the room is gone, deleted by. */
export function dataRoomGroupKey(roomId: string): string {
  return `dataRoomExpiry:${roomId}`
}

/**
 * A data room the recipient manages is about to expire, and everything in it with it: seven days
 * before, and one day before. Whoever wants to keep it can still extend it.
 *
 * It does not say which room by name. A room's name is encrypted wherever it is stored, and an inbox
 * entry is stored in the clear and then mailed. The link says which one to whoever may open it.
 */
export const dataRoomExpiry: NotificationCategory = {
  key: 'dataRoomExpiry',
  section: 'reviews',
  events: ['dataroom:expiring'],
  scope: 'site',
  origins: ['user'],
  defaults: { inApp: true, email: true },
  priority: 20,
  // -> The room's managers, read when the event was written: only `models/dataRooms.ts` knows them
  recipients: listed,
  access: null,
  groupKey: (event) => dataRoomGroupKey(event.data.dataRoom!.id),
  entry: (event) => ({
    variant: event.data.variant,
    data: { variants: [event.data.variant], dataRoomKey: event.data.dataRoom!.key }
  })
}
