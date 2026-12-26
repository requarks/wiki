import { assertAccepted, post } from '../../../helpers/siemTransport.ts'
import type { SiemModule } from '../../../models/siem.ts'

/** Read the additional headers: `Name: value`, one per line. */
function parseHeaders(value: string): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) {
      continue
    }
    const [, name, content] = /^\s*([^\s:]+)\s*:\s*(.*?)\s*$/.exec(line) ?? []
    if (!name) {
      // -> Without the line: it may well be a key pasted without its name
      throw new Error('An additional header is not written as "Name: value".')
    }
    headers[name.toLowerCase()] = content
  }
  return headers
}

const http: SiemModule = {
  validate(config) {
    try {
      parseHeaders(config.headers)
      return null
    } catch (err: any) {
      return err.message
    }
  },
  async send(events, { config, acceptUntrusted }) {
    const isArray = config.format === 'array'
    const res = await post(config.url.trim(), {
      headers: {
        'content-type': isArray ? 'application/json' : 'application/x-ndjson',
        ...parseHeaders(config.headers),
        ...(config.authorization ? { authorization: config.authorization } : {})
      },
      body: isArray
        ? JSON.stringify(events)
        : events.map((event) => `${JSON.stringify(event)}\n`).join(''),
      acceptUntrusted
    })
    assertAccepted(res)
  }
}

export default http
