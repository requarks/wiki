/**
 * Drop the SAML assertions that have expired, which the replay check no longer needs to remember.
 * See `samlAssertions.purgeExpired`.
 */
export async function task(): Promise<void> {
  WIKI.logger.info('Purging expired SAML assertions...')

  try {
    const purged = await WIKI.models.samlAssertions.purgeExpired()

    WIKI.logger.info(`Purged ${purged} expired SAML assertions: [ COMPLETED ]`)
  } catch (err: any) {
    WIKI.logger.error('Purging expired SAML assertions: [ FAILED ]')
    WIKI.logger.error(err.message)
    throw err
  }
}
