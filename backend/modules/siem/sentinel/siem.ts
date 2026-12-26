import { createHash } from 'node:crypto'
import { joinUrl } from '../../../helpers/siemProtocols.ts'
import { assertAccepted, post } from '../../../helpers/siemTransport.ts'
import type { SiemModule } from '../../../models/siem.ts'

/** Where each Azure cloud signs an application in, and what the token it is given is for. */
const CLOUDS: Record<string, { login: string; audience: string }> = {
  public: {
    login: 'https://login.microsoftonline.com',
    audience: 'https://monitor.azure.com'
  },
  usgov: {
    login: 'https://login.microsoftonline.us',
    audience: 'https://monitor.azure.us'
  },
  china: {
    login: 'https://login.partner.microsoftonline.cn',
    audience: 'https://monitor.azure.cn'
  }
}

/** How long before it runs out a token stops being used, in milliseconds. */
const EXPIRY_MARGIN = 5 * 60_000

/** The last token obtained, and which credentials it was obtained with. */
let cached: { key: string; token: string; expiresAt: number } | null = null

async function accessToken(config: Record<string, any>, acceptUntrusted: boolean): Promise<string> {
  const cloud = CLOUDS[config.cloud] ?? CLOUDS.public
  const key = createHash('sha256')
    .update(JSON.stringify([config.cloud, config.tenantId, config.clientId, config.clientSecret]))
    .digest('hex')
  const now = Temporal.Now.instant().epochMilliseconds
  if (cached?.key === key && cached.expiresAt - EXPIRY_MARGIN > now) {
    return cached.token
  }
  const res = await post(
    `${cloud.login}/${encodeURIComponent(config.tenantId.trim())}/oauth2/v2.0/token`,
    {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId.trim(),
        client_secret: config.clientSecret,
        scope: `${cloud.audience}/.default`
      }).toString(),
      acceptUntrusted
    }
  )
  try {
    assertAccepted(res)
  } catch (err: any) {
    throw new Error(`Microsoft Entra ID refused the application. ${err.message}`)
  }
  const { access_token: token, expires_in: expiresIn } = JSON.parse(res.body)
  cached = { key, token, expiresAt: now + Number(expiresIn) * 1000 }
  return token
}

const sentinel: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    const token = await accessToken(config, acceptUntrusted)
    const path = `/dataCollectionRules/${encodeURIComponent(config.dcrImmutableId.trim())}/streams/${encodeURIComponent(config.streamName.trim())}?api-version=2023-01-01`
    const res = await post(joinUrl(config.endpoint, path), {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      // -> The columns named in `instructions`, which the table has to be created with
      body: JSON.stringify(
        events.map((event) => ({
          TimeGenerated: event.time,
          EventId: event.id,
          Kind: event.kind,
          Action: event.action,
          Message: event.message,
          ActorId: event.actor.id,
          ActorName: event.actor.name,
          ActorEmail: event.actor.email,
          ClientIP: event.clientIP,
          WikiHost: event.host,
          WikiVersion: event.version,
          Details: event.meta
        }))
      ),
      acceptUntrusted
    })
    if (res.statusCode === 401) {
      cached = null
    }
    assertAccepted(res)
  }
}

export default sentinel
