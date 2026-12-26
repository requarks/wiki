import { assertAccepted, post } from '../../../helpers/siemTransport.ts'
import type { SiemModule } from '../../../models/siem.ts'

const sumologic: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    const res = await post(config.url.trim(), {
      headers: {
        'content-type': 'application/json',
        'x-sumo-host': events[0].host,
        'x-sumo-name': 'wikijs',
        ...(config.category ? { 'x-sumo-category': config.category } : {})
      },
      body: events.map((event) => JSON.stringify(event)).join('\n'),
      acceptUntrusted
    })
    assertAccepted(res)
  }
}

export default sumologic
