---
paths:
  - "backend/api/adminAlerts.ts"
  - "backend/models/adminAlerts.ts"
  - "frontend/src/helpers/adminAlerts.js"
  - "frontend/src/composables/adminAlerts.js"
  - "frontend/src/components/AdminAlertBanner.vue"
  - "frontend/src/pages/AdminAlerts.vue"
  - "frontend/src/pages/AdminDashboard.vue"
---

# Admin alerts

What an administrator should know about how the wiki is set up, raised by the wiki itself: shown at the
top of the dashboard until acknowledged, and all of them listed under **Admin → Alerts**
(`/_admin/alerts`). The sidebar counts those that still apply: red and pulsing while one is not
acknowledged, amber once all are, green at none. `GET /_api/system/alerts`,
`PUT /_api/system/alerts/:key { acknowledged }`.

**An alert is a condition, not a message.** `ADMIN_ALERTS` in `models/adminAlerts.ts` is every alert
there is, each with an `evaluate` that says whether it applies right now. `refresh()` brings the
`adminAlerts` table in line — at boot and before every read — so nothing that changes a setting has to
know which alerts depend on it. A row is one key, never a history of raises:

- **Raised** when `evaluate` starts answering an object, **resolved** when it goes back to null. There
  is no dismissing one for good and no deleting one; a resolved alert stays listed as history.
- **An acknowledgement is for exactly what `evaluate` answered** (`data`). A different answer, or the
  same one after having been resolved, raises the alert again as pending. So `data` identifies things
  by ID and never by a title: renaming a site is not news.
- **Acknowledging is for every administrator**, not per user, and can be taken back. Both are audited
  (`acknowledgeAlert`, `unacknowledgeAlert`).

**Only who can act on an alert is told of it.** It describes a weakness, so each names the global
permissions that fix it, and `manage:system` sees them all. The routes take `access:admin` and the
model filters (`isFor`); an alert the caller may not see answers 404 like one that does not exist.

**`evaluate` is synchronous and reads memory** (`WIKI.config`, `WIKI.sitesMappings`), because it runs on
every change of admin screen. One that needs a query or a request to somewhere else needs its result
kept somewhere first.

**Adding one**:

1. an entry in `ADMIN_ALERTS`: `critical` for something that is a risk as it stands, `warning` for the
   rest;
2. its `admin.alerts.items.<key>.title` and `.hint` in `en.json` (`{site}` is filled in from
   `data.siteId`). The hint says what can happen and what to change;
3. where **Fix Now** leads, in `alertFixRoute` (`frontend/src/helpers/adminAlerts.js`).

Don't raise two for one cause: `unknownHostnames` stays quiet while a site uses the `*` hostname, since
turning that setting on would change nothing until `wildcardHostname` is dealt with. **Removing one**
deletes its row in a migration.

A screen whose save can settle an alert refetches them afterwards (`adminStore.fetchAlerts`), as
`AdminGeneral.vue` and `AdminSecurity.vue` do; every other change is picked up by the next change of admin screen.
