/**
 * Where the Fix button of each admin alert leads, by the alert's key. The other half of
 * `ADMIN_ALERTS` in `backend/models/adminAlerts.ts`, which decides when one applies; what it says is
 * `admin.alerts.items.<key>` in the locale file.
 */
const FIX_ROUTES = {
  proxyTrustAll: () => '/_admin/security?tab=proxy',
  unknownHostnames: () => '/_admin/security',
  wildcardHostname: ({ siteId }) => `/_admin/${siteId}/general`
}

/** The admin screen an alert is fixed on. */
export function alertFixRoute(alert) {
  return FIX_ROUTES[alert.key]?.(alert.data)
}

/** Whether an alert is waiting for somebody: it applies, and nobody has acknowledged it. */
export function isAlertPending(alert) {
  return !alert.resolvedAt && !alert.acknowledgedAt
}
