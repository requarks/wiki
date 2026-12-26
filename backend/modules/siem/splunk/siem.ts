import { joinUrl, sendHec } from '../../../helpers/siemProtocols.ts'
import type { SiemModule } from '../../../models/siem.ts'

const splunk: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    await sendHec(events, {
      url: joinUrl(config.url, '/services/collector/event'),
      authorization: `Splunk ${config.token}`,
      envelope: { source: 'wikijs', sourcetype: config.sourcetype, index: config.index },
      acceptUntrusted
    })
  }
}

export default splunk
