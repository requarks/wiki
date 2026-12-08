import { and, desc, eq, lt, sql } from 'drizzle-orm'
import { cspReports as cspReportsTable } from '../db/schema.ts'

/** The most distinct kinds of violation kept. A new kind past this is dropped until room is made. */
const MAX_ROWS = 500

/** A kind of violation nobody has seen again for this long is forgotten. */
const RETENTION_HOURS = 30 * 24

/** One violation, already reduced to what is stored — see `fromBrowserReport`. */
export interface CspViolation {
  directive: string
  blocked: string
  disposition: 'enforce' | 'report'
  documentUrl: string
  sourceFile: string
  lineNumber: number | null
}

/** A URL as it is kept: origin and path, no query string or fragment, which may carry a token. */
function withoutQuery(value: unknown): string {
  const url = URL.parse(String(value ?? ''))
  if (!url || !/^(https?|wss?):$/.test(url.protocol)) {
    return ''
  }
  return `${url.origin}${url.pathname}`.slice(0, 1024)
}

/**
 * What was blocked, as one value to group by: the origin of a URL — the part a source list names —
 * or the keyword a browser reports for something that has no URL.
 */
function blockedValue(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) {
    // -> What older browsers send for an inline script or style
    return 'inline'
  }
  const url = URL.parse(raw)
  if (url && /^(https?|wss?):$/.test(url.protocol)) {
    return url.origin.slice(0, 255)
  }
  if (/^(data|blob|filesystem|mediastream):/i.test(raw)) {
    return raw.slice(0, raw.indexOf(':')).toLowerCase()
  }
  return /^[a-z][a-z-]{0,63}$/i.test(raw) ? raw.toLowerCase() : 'other'
}

/**
 * One violation out of what a browser posted, or null for a body that is not one.
 *
 * Takes both shapes a browser sends: `report-uri`'s `{ "csp-report": { … } }` with hyphenated
 * keys, and the Reporting API's `{ type: 'csp-violation', body: { … } }` with camel-cased ones.
 */
export function fromBrowserReport(raw: any): CspViolation | null {
  const report = raw?.['csp-report'] ?? (raw?.type === 'csp-violation' ? raw.body : null)
  if (!report || typeof report !== 'object') {
    return null
  }
  const pick = (hyphenated: string, camel: string) => report[hyphenated] ?? report[camel]
  const directive = String(
    pick('effective-directive', 'effectiveDirective') ??
      pick('violated-directive', 'violatedDirective') ??
      ''
  )
    .trim()
    .split(/\s+/)[0]!
    .toLowerCase()
  if (!/^[a-z][a-z-]{1,63}$/.test(directive)) {
    return null
  }
  const line = Number(pick('line-number', 'lineNumber'))
  return {
    directive,
    blocked: blockedValue(pick('blocked-uri', 'blockedURL')),
    disposition: pick('disposition', 'disposition') === 'report' ? 'report' : 'enforce',
    documentUrl: withoutQuery(pick('document-uri', 'documentURL')),
    sourceFile: withoutQuery(pick('source-file', 'sourceFile')),
    lineNumber: Number.isInteger(line) && line > 0 ? line : null
  }
}

/**
 * CSP reports model
 *
 * What browsers reported the policy blocking, grouped by kind — see the `cspReports` table. Written
 * by `controllers/csp.ts`, which anybody can post to, so the table is bounded by `MAX_ROWS` and by
 * `RETENTION_HOURS`, and the admin area presents it as what browsers SAY: a report naming an origin
 * is not evidence that the wiki tried to load from it.
 */
class CspReports {
  /** Count one violation against its kind, or start the kind if there is room for it. */
  async record(violation: CspViolation): Promise<void> {
    const sameKind = and(
      eq(cspReportsTable.directive, violation.directive),
      eq(cspReportsTable.blocked, violation.blocked),
      eq(cspReportsTable.disposition, violation.disposition)
    )
    const latest = {
      documentUrl: violation.documentUrl,
      sourceFile: violation.sourceFile,
      lineNumber: violation.lineNumber,
      lastSeenAt: sql`now()`
    }
    const updated = await WIKI.db
      .update(cspReportsTable)
      .set({ ...latest, count: sql`${cspReportsTable.count} + 1` })
      .where(sameKind)
    if ((updated.rowCount ?? 0) > 0) {
      return
    }

    // -> A new kind. The old ones are swept first, since they are what makes the room
    await WIKI.db
      .delete(cspReportsTable)
      .where(
        lt(cspReportsTable.lastSeenAt, sql`now() - make_interval(hours => ${RETENTION_HOURS})`)
      )
    const [{ total }] = (await WIKI.db
      .select({ total: sql<number>`count(*)::int` })
      .from(cspReportsTable)) as [{ total: number }]
    if (total >= MAX_ROWS) {
      return
    }
    await WIKI.db
      .insert(cspReportsTable)
      .values({ ...violation, lastSeenAt: sql`now()` })
      .onConflictDoUpdate({
        target: [cspReportsTable.directive, cspReportsTable.blocked, cspReportsTable.disposition],
        set: { ...latest, count: sql`${cspReportsTable.count} + 1` }
      })
  }

  /** Every kind kept, the most recently seen first. */
  async list() {
    const rows = await WIKI.db
      .select()
      .from(cspReportsTable)
      .orderBy(desc(cspReportsTable.lastSeenAt))
      .limit(MAX_ROWS)
    return rows.map((row) => ({
      ...row,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString()
    }))
  }

  /** Forget every report, which is what an administrator does after changing the policy. */
  async clear(): Promise<number> {
    const deleted = await WIKI.db.delete(cspReportsTable)
    return deleted.rowCount ?? 0
  }
}

export const cspReports = new CspReports()
