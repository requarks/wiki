import { toEcs } from '../../../helpers/siemFormat.ts'
import { joinUrl } from '../../../helpers/siemProtocols.ts'
import { assertAccepted, post } from '../../../helpers/siemTransport.ts'
import type { SiemModule } from '../../../models/siem.ts'

const elastic: SiemModule = {
  async send(events, { config, acceptUntrusted }) {
    const authorization =
      config.authType === 'basic'
        ? `Basic ${Buffer.from(`${config.username}:${config.password}`).toString('base64')}`
        : `ApiKey ${config.apiKey.trim()}`
    const res = await post(
      joinUrl(
        config.url,
        `/${encodeURIComponent(config.index)}/_bulk?filter_path=errors,items.*.status,items.*.error.type,items.*.error.reason`
      ),
      {
        headers: { authorization, 'content-type': 'application/x-ndjson' },
        // -> `create` rather than `index`: the only operation a data stream takes, and with the
        //    entry's own id, what makes sending the same one twice harmless
        body: events
          .map(
            (event) =>
              `${JSON.stringify({ create: { _id: event.id } })}\n${JSON.stringify(toEcs(event))}\n`
          )
          .join(''),
        acceptUntrusted
      }
    )
    assertAccepted(res)

    // -> A bulk request answers 200 regardless of what became of the documents in it
    const answer = JSON.parse(res.body)
    if (!answer.errors) {
      return
    }
    const refused = (answer.items ?? [])
      .map((item: any) => item.create)
      // -> 409 is a document that is already there, from a batch that was sent before
      .find((item: any) => item?.status > 299 && item.status !== 409)
    if (refused) {
      throw new Error(
        `Elasticsearch refused an event: ${refused.error?.type ?? `HTTP ${refused.status}`}: ${refused.error?.reason ?? 'no reason given'}`
      )
    }
  }
}

export default elastic
