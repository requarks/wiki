import net from 'node:net'

/**
 * An audit log entry as it leaves the wiki, and the formats the SIEM platforms read one in.
 *
 * Pure functions, apart from the modules that send what they make (`modules/siem/<key>/siem.ts`),
 * because several platforms share a format: anything taking syslog reads CEF, LEEF or JSON over it.
 */

/** Who acted, as they were at the time. All null on an action nobody was signed in for. */
export interface SiemActor {
  id: string | null
  name: string | null
  email: string | null
}

/** One audit log entry, in the shape every platform is sent some rendition of. */
export interface SiemEvent {
  /** The entry's own id. The same event sent twice carries it twice, which is how to tell. */
  id: string
  /** ISO 8601, UTC, to the millisecond. */
  time: string
  /** What the wiki calls itself: the `siem.host` setting, or the server's host name. */
  host: string
  product: string
  version: string
  kind: string
  action: string
  /** A sentence for a platform's message column. */
  message: string
  actor: SiemActor
  clientIP: string
  /** What the action touched, as the audit log keeps it, less the actor above. */
  meta: Record<string, any>
}

/** An audit log row, as much of one as an event is made from. */
export interface SiemSourceEntry {
  id: string
  ts: string
  kind: string
  action: string
  clientIP: string
  userId: string | null
  meta: Record<string, any>
}

/**
 * The most an entry's `meta` may take up, in bytes of JSON, before it is left out of the event.
 *
 * Under every platform's limit for a single field (64 KB on Azure Monitor) and for a single datagram.
 * An entry carries the identity of what was touched, so nothing ordinary comes near it; one that does
 * must not be the event that is refused for ever and holds up everything behind it.
 */
const MAX_META_BYTES = 32 * 1024

const VENDOR = 'Requarks'

/**
 * An address without the `::ffff:` a dual-stack listener puts in front of an IPv4 one, or an empty
 * string for anything that is not an address — which a typed `ip` column would refuse the event over.
 */
export function plainIp(ip: string): string {
  const bare = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
  return net.isIP(bare) ? bare : ''
}

/** Build the event sent for an audit log entry. */
export function toSiemEvent(
  entry: SiemSourceEntry,
  { host, version }: { host: string; version: string }
): SiemEvent {
  const { actor: recorded, ...rest } = entry.meta ?? {}
  const actor: SiemActor = {
    id: entry.userId,
    name: recorded?.name ?? null,
    email: recorded?.email ?? null
  }
  const clientIP = plainIp(entry.clientIP)
  const who = [actor.name, actor.email && `<${actor.email}>`].filter(Boolean).join(' ')
  return {
    id: entry.id,
    time: entry.ts,
    host,
    product: 'Wiki.js',
    version,
    kind: entry.kind,
    action: entry.action,
    message: `${entry.kind}/${entry.action} by ${who || 'anonymous'}${clientIP ? ` from ${clientIP}` : ''}`,
    actor,
    clientIP,
    meta: Buffer.byteLength(JSON.stringify(rest)) > MAX_META_BYTES ? { truncated: true } : rest
  }
}

/** Epoch milliseconds of an event. */
export function epochMs(event: SiemEvent): number {
  return Temporal.Instant.from(event.time).epochMilliseconds
}

/** What each area of the log is, in the Elastic Common Schema's closed list of categories. */
const ECS_CATEGORIES: Record<string, string[]> = {
  auth: ['authentication'],
  profile: ['iam'],
  admin: ['configuration'],
  asset: ['file']
}

/**
 * An event in the Elastic Common Schema.
 *
 * `meta` goes in as JSON text rather than as an object. Its keys mean different things from one action
 * to the next, and an index takes a field's type from the first document it sees: the first entry
 * whose `filters` was an object rather than a string would be refused, and so would every retry of it.
 */
export function toEcs(event: SiemEvent): Record<string, any> {
  return {
    '@timestamp': event.time,
    message: event.message,
    ecs: { version: '8.11.0' },
    event: {
      id: event.id,
      kind: 'event',
      category: ECS_CATEGORIES[event.kind] ?? ['web'],
      action: event.action,
      outcome: 'success',
      module: 'wikijs',
      dataset: 'wikijs.audit'
    },
    host: { name: event.host },
    observer: { vendor: VENDOR, product: event.product, version: event.version },
    ...(event.clientIP ? { source: { ip: event.clientIP } } : {}),
    user: {
      ...(event.actor.id ? { id: event.actor.id } : {}),
      ...(event.actor.name ? { full_name: event.actor.name } : {}),
      ...(event.actor.email ? { email: event.actor.email } : {})
    },
    wikijs: { audit: { kind: event.kind, details: JSON.stringify(event.meta) } }
  }
}

/** A value on one line, for a format in which a line break ends the record. */
function oneLine(value: string): string {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
}

/** `createPage` → `Create page`, for the formats that want a name beside the key. */
function actionName(action: string): string {
  const words = action.replace(/([A-Z])/g, ' $1').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * An event in the Common Event Format, which ArcSight defined and most collectors read.
 *
 * The header escapes `|` and the extension `=`, both escape `\`; that and the line breaks are all
 * that separates a page title from being read as fields of its own.
 */
export function toCef(event: SiemEvent): string {
  const header = (value: string) => oneLine(value).replace(/[\\|]/g, '\\$&')
  const field = (value: string) => oneLine(value).replace(/[\\=]/g, '\\$&')
  const isV6 = net.isIPv6(event.clientIP)
  const extension: [string, string | null][] = [
    ['rt', String(epochMs(event))],
    ['externalId', event.id],
    ['cat', event.kind],
    ['act', event.action],
    ['outcome', 'success'],
    ['dvchost', event.host],
    // -> `src` is an IPv4 field; an IPv6 address has a labelled one of its own
    ['src', isV6 ? null : event.clientIP],
    ['c6a2', isV6 ? event.clientIP : null],
    ['c6a2Label', isV6 ? 'Source IPv6 Address' : null],
    ['suid', event.actor.id],
    ['suser', event.actor.email ?? event.actor.name],
    ['cs1', JSON.stringify(event.meta)],
    ['cs1Label', 'Details'],
    ['msg', event.message]
  ]
  const head = [
    'CEF:0',
    VENDOR,
    header(event.product),
    header(event.version),
    header(event.action),
    header(actionName(event.action)),
    '3'
  ].join('|')
  return `${head}|${extension
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${field(value!)}`)
    .join(' ')}`
}

/**
 * An event in LEEF 1.0, which is QRadar's own. Fields are separated by a tab and the format has no
 * escape for one, so a tab in a value becomes a space like any other control character.
 */
export function toLeef(event: SiemEvent): string {
  const header = (value: string) => oneLine(value).replaceAll('|', '/')
  const attributes: [string, string | null][] = [
    ['devTime', event.time],
    ['devTimeFormat', "yyyy-MM-dd'T'HH:mm:ss.SSSXXX"],
    ['cat', event.kind],
    ['sev', '3'],
    ['src', event.clientIP],
    ['usrName', event.actor.email ?? event.actor.name],
    ['accountId', event.actor.id],
    ['identHostName', event.host],
    ['eventUuid', event.id],
    ['details', JSON.stringify(event.meta)],
    ['msg', event.message]
  ]
  const head = [
    'LEEF:1.0',
    VENDOR,
    header(event.product),
    header(event.version),
    header(event.action)
  ].join('|')
  return `${head}|${attributes
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${oneLine(value!)}`)
    .join('\t')}`
}

export const SYSLOG_FORMATS = ['json', 'cef', 'leef'] as const
export type SyslogFormat = (typeof SYSLOG_FORMATS)[number]

/** RFC 5424's informational severity. Everything in the log is something that worked. */
const SYSLOG_SEVERITY = 6

/** A syslog header field: printable ASCII with no spaces, cut to its limit, `-` when there is none. */
function syslogField(value: string, maxLength: number): string {
  return value.replace(/[^\x21-\x7e]/g, '').slice(0, maxLength) || '-'
}

/** An event as one RFC 5424 syslog message, always on a single line. */
export function toSyslog(
  event: SiemEvent,
  { format, facility }: { format: SyslogFormat; facility: number }
): string {
  const body =
    format === 'cef'
      ? toCef(event)
      : format === 'leef'
        ? toLeef(event)
        : // -> Stringified JSON holds no line break of its own: one in a value is escaped
          JSON.stringify(event)
  return [
    `<${facility * 8 + SYSLOG_SEVERITY}>1`,
    event.time,
    syslogField(event.host, 255),
    'wikijs',
    '-',
    syslogField(event.action, 32),
    '-',
    body
  ].join(' ')
}
