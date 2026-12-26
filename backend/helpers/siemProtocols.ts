import { epochMs, toSyslog } from './siemFormat.ts'
import type { SiemEvent, SyslogFormat } from './siemFormat.ts'
import { assertAccepted, post, sendDatagrams, sendStream } from './siemTransport.ts'
import type { SiemContext } from '../models/siem.ts'

/**
 * The two protocols more than one platform speaks: Splunk's HTTP Event Collector, which CrowdStrike
 * took over along with LogScale, and syslog. Here rather than in one of the modules, since every
 * directory under `modules/siem` is a platform somebody can choose.
 */

/** Join a base URL and a path, whatever either has for a slash. */
export function joinUrl(base: string, path: string): string {
  return `${base.trim().replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

/**
 * Send events to an HTTP Event Collector: one JSON envelope per event, back to back.
 *
 * @param url The collector's full address, path included
 */
export async function sendHec(
  events: SiemEvent[],
  {
    url,
    authorization,
    envelope,
    acceptUntrusted
  }: {
    url: string
    authorization: string
    /** The fields of the envelope the platform is configured with: `index`, `sourcetype`, … */
    envelope: Record<string, string>
    acceptUntrusted: boolean
  }
): Promise<void> {
  // -> An empty `index` is refused, where an absent one means the token's default
  const fields = Object.fromEntries(Object.entries(envelope).filter(([, value]) => value))
  const res = await post(url, {
    headers: { authorization, 'content-type': 'application/json' },
    body: events
      .map((event) =>
        JSON.stringify({ time: epochMs(event) / 1000, host: event.host, ...fields, event })
      )
      .join('\n'),
    acceptUntrusted
  })
  assertAccepted(res)
}

/**
 * Send events as syslog messages, as `syslog` and `qradar` are configured to.
 *
 * On a stream, messages are told apart either by a count of bytes in front of each (`octet`, RFC 5425
 * and RFC 6587) or by a line break after it (`newline`), and a server reads only the one it expects.
 */
export async function sendSyslog(
  events: SiemEvent[],
  { config, acceptUntrusted }: SiemContext
): Promise<void> {
  const messages = events.map((event) =>
    toSyslog(event, {
      format: config.format as SyslogFormat,
      facility: Number(config.facility)
    })
  )
  const host = `${config.host}`.trim()
  const port = Number(config.port)
  if (config.protocol === 'udp') {
    await sendDatagrams(messages, { host, port })
    return
  }
  await sendStream(
    messages
      .map((message) =>
        config.framing === 'octet' ? `${Buffer.byteLength(message)} ${message}` : `${message}\n`
      )
      .join(''),
    { host, port, secure: config.protocol === 'tls', acceptUntrusted }
  )
}

/** What the props of a syslog module cannot say for themselves. See `SiemModule.validate`. */
export function validateSyslog(config: Record<string, any>): string | null {
  return Number.isInteger(config.port) && config.port >= 1 && config.port <= 65535
    ? null
    : 'The port must be a whole number between 1 and 65535.'
}
