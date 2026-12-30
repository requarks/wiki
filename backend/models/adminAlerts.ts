import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { isEqual } from 'es-toolkit/predicate'
import { adminAlerts as adminAlertsTable, users as usersTable } from '../db/schema.ts'

/** How serious an alert is: a `critical` one is drawn in red and listed first. */
export const ADMIN_ALERT_SEVERITIES = ['critical', 'warning'] as const
export type AdminAlertSeverity = (typeof ADMIN_ALERT_SEVERITIES)[number]

interface AdminAlertDefinition {
  severity: AdminAlertSeverity
  /**
   * The global permissions that do something about it, any one of which is enough to see it and to
   * acknowledge it (`manage:system` always is). Nobody else is told: an alert describes a weakness.
   */
  permissions: string[]
  /**
   * Whether it applies right now, answered from memory: null when it does not, otherwise what exactly
   * it is about, or `{}` where there is nothing to tell apart.
   *
   * What it answers is what an acknowledgement is for, so a different answer raises the alert again.
   * Identify things by ID, never by a title: renaming a site is not news.
   */
  evaluate: () => Record<string, any> | null
}

/**
 * Every alert there is. To add one: an entry here, its `admin.alerts.items.<key>` strings (`title` and
 * `hint`), and where its button leads in `frontend/src/helpers/adminAlerts.js`. One that goes away
 * takes its row with it in a migration. See `.claude/rules/admin-alerts.md`.
 */
const ADMIN_ALERTS: Record<string, AdminAlertDefinition> = {
  /*
    A site on the `*` hostname answers to any Host header, so it has no address of its own to put in a
    link, and with no base URL set its emails are not sent at all (`mail.baseUrl`). It also answers a
    page on any domain that resolves to this server, which `refuseUnknownHostnames` cannot help with.
  */
  wildcardHostname: {
    severity: 'critical',
    permissions: ['manage:sites'],
    evaluate: () => {
      const siteId = WIKI.sitesMappings['*']
      return siteId ? { siteId } : null
    }
  },
  /** Only an installation upgraded with the proxy headers trusted can be in this mode. */
  proxyTrustAll: {
    severity: 'critical',
    permissions: ['manage:system'],
    evaluate: () => (WIKI.config.security?.proxyTrust?.mode === 'ALL' ? {} : null)
  },
  /*
    Not while there is a catch-all site: no hostname is unknown then, so turning the setting on would
    change nothing, and the alert above is the one to act on.
  */
  unknownHostnames: {
    severity: 'warning',
    permissions: ['manage:system'],
    evaluate: () =>
      WIKI.config.security?.refuseUnknownHostnames !== true && !WIKI.sitesMappings['*'] ? {} : null
  }
}

/** An alert as the admin area lists it. */
export interface AdminAlert {
  key: string
  severity: AdminAlertSeverity
  data: Record<string, any>
  raisedAt: Date
  acknowledgedAt: Date | null
  acknowledgedByName: string | null
  resolvedAt: Date | null
}

/**
 * Admin alerts model
 *
 * What an administrator should know about how the wiki is set up, raised by the wiki itself. An alert
 * is a CONDITION rather than a message: it applies for as long as `evaluate` says so, and nobody
 * dismisses it for good. Acknowledging one takes it off the dashboard for every administrator and
 * leaves it on the Alerts screen; fixing what it is about resolves it, and it stays there as history.
 */
class AdminAlerts {
  /**
   * Bring the table in line with what applies now: raise what has started to, resolve what has
   * stopped. Run at boot and before every read, so nothing that changes a setting has to know which
   * alerts depend on it.
   *
   * Each write repeats its condition, since two instances or two requests may be doing the same one:
   * the second must not undo an acknowledgement made in between.
   */
  async refresh(): Promise<void> {
    const rows = await WIKI.db
      .select({
        key: adminAlertsTable.key,
        data: adminAlertsTable.data,
        resolvedAt: adminAlertsTable.resolvedAt
      })
      .from(adminAlertsTable)
    const byKey = new Map(rows.map((row) => [row.key, row]))

    for (const [key, definition] of Object.entries(ADMIN_ALERTS)) {
      const data = definition.evaluate()
      const row = byKey.get(key)
      if (data && (!row || row.resolvedAt || !isEqual(row.data, data))) {
        await WIKI.db
          .insert(adminAlertsTable)
          .values({ key, data })
          .onConflictDoUpdate({
            target: adminAlertsTable.key,
            set: {
              data,
              raisedAt: sql`now()`,
              acknowledgedAt: null,
              acknowledgedById: null,
              resolvedAt: null
            },
            setWhere: sql`${adminAlertsTable.resolvedAt} is not null or ${adminAlertsTable.data} <> excluded."data"`
          })
      } else if (!data && row && !row.resolvedAt) {
        await WIKI.db
          .update(adminAlertsTable)
          .set({ resolvedAt: sql`now()` })
          .where(and(eq(adminAlertsTable.key, key), isNull(adminAlertsTable.resolvedAt)))
      }
    }
  }

  /** Whether somebody holding these global permissions may see an alert, and so acknowledge it. */
  private isFor(key: string, permissions: readonly string[]): boolean {
    return (
      Object.hasOwn(ADMIN_ALERTS, key) &&
      (permissions.includes('manage:system') ||
        ADMIN_ALERTS[key].permissions.some((permission) => permissions.includes(permission)))
    )
  }

  /** Every alert these permissions may see, resolved ones included: critical first, then newest. */
  async list(permissions: readonly string[]): Promise<AdminAlert[]> {
    await this.refresh()
    const rows = await WIKI.db
      .select({
        key: adminAlertsTable.key,
        data: adminAlertsTable.data,
        raisedAt: adminAlertsTable.raisedAt,
        acknowledgedAt: adminAlertsTable.acknowledgedAt,
        acknowledgedByName: usersTable.name,
        resolvedAt: adminAlertsTable.resolvedAt
      })
      .from(adminAlertsTable)
      .leftJoin(usersTable, eq(usersTable.id, adminAlertsTable.acknowledgedById))
      .orderBy(desc(adminAlertsTable.raisedAt), adminAlertsTable.key)
    return rows
      .filter((row) => this.isFor(row.key, permissions))
      .map((row) => ({
        ...row,
        data: row.data as Record<string, any>,
        severity: ADMIN_ALERTS[row.key].severity
      }))
      .toSorted(
        (a, b) =>
          ADMIN_ALERT_SEVERITIES.indexOf(a.severity) - ADMIN_ALERT_SEVERITIES.indexOf(b.severity)
      )
  }

  /**
   * Acknowledge an alert that applies, or take the acknowledgement back.
   *
   * @param userId Who is doing it, null for a system API key
   * @returns False when there is no such alert to act on, or it is not for these permissions
   */
  async setAcknowledged(
    key: string,
    acknowledged: boolean,
    userId: string | null,
    permissions: readonly string[]
  ): Promise<boolean> {
    if (!this.isFor(key, permissions)) {
      return false
    }
    const result = await WIKI.db
      .update(adminAlertsTable)
      .set({
        acknowledgedAt: acknowledged ? sql`now()` : null,
        acknowledgedById: acknowledged ? userId : null
      })
      .where(and(eq(adminAlertsTable.key, key), isNull(adminAlertsTable.resolvedAt)))
    return (result.rowCount ?? 0) > 0
  }
}

export const adminAlerts = new AdminAlerts()
