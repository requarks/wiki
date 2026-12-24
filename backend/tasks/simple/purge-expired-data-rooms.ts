/**
 * Delete the data rooms that have expired, and the recovery copies of documents older than a day — see
 * `dataRooms.purgeExpired`. Managers of a room about to expire are told first (`notifyExpiring`).
 */
export async function task(): Promise<void> {
  WIKI.logger.info('Purging expired data rooms...')

  try {
    await WIKI.models.dataRooms.notifyExpiring()
    const purged = await WIKI.models.dataRooms.purgeExpired()

    WIKI.logger.info(`Purged ${purged} expired data rooms: [ COMPLETED ]`)
  } catch (err: any) {
    WIKI.logger.error('Purging expired data rooms: [ FAILED ]')
    WIKI.logger.error(err.message)
    throw err
  }
}
