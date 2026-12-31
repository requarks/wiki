/**
 * Bring the addresses Cloudflare connects from up to date, for a wiki that trusts it as a proxy.
 *
 * Scheduled daily on every wiki, and what makes it contact Cloudflare is the setting: without a
 * Cloudflare option selected under Admin → Security → Reverse Proxy, nothing is requested. When it
 * fails, the ranges already in use stay.
 */
export async function task(): Promise<void> {
  if (!WIKI.config.security.proxyTrust.cloudflare) {
    return
  }
  // -> Nothing to reach, and a nightly failure saying so would be noise rather than news
  if (WIKI.config.offline) {
    return
  }

  try {
    await WIKI.models.security.refreshCloudflareRanges()
  } catch (err: any) {
    WIKI.logger.error('Updating Cloudflare address ranges: [ FAILED ]')
    WIKI.logger.error(err.message)
    throw err
  }
}
