import { assertAccepted, post } from '../../../helpers/siemTransport.ts'
import type { SiemModule } from '../../../models/siem.ts'

const datadog: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    const res = await post(`https://http-intake.logs.${config.site}/api/v2/logs`, {
      headers: { 'dd-api-key': config.apiKey, 'content-type': 'application/json' },
      body: JSON.stringify(
        events.map((event) => ({
          ddsource: 'wikijs',
          ddtags: config.tags,
          service: config.service,
          hostname: event.host,
          message: event.message,
          timestamp: event.time,
          status: 'info',
          // -> Datadog's own attribute names, so that its facets and rules find them
          evt: { id: event.id, name: event.action, category: event.kind, outcome: 'success' },
          usr: event.actor,
          network: { client: { ip: event.clientIP } },
          wikijs: { version: event.version, meta: event.meta }
        }))
      ),
      acceptUntrusted
    })
    assertAccepted(res)
  }
}

export default datadog
