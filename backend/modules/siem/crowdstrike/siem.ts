import { joinUrl, sendHec } from '../../../helpers/siemProtocols.ts'
import type { SiemModule } from '../../../models/siem.ts'

const crowdstrike: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    // -> The console hands out the address with its path, a LogScale cluster is known by its host
    const hasPath = new URL(config.url).pathname !== '/'
    await sendHec(events, {
      url: hasPath ? config.url.trim() : joinUrl(config.url, '/services/collector'),
      authorization: `Bearer ${config.token}`,
      envelope: { source: 'wikijs', sourcetype: 'json' },
      acceptUntrusted
    })
  }
}

export default crowdstrike
