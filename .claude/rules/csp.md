---
paths:
  - "backend/helpers/csp.ts"
  - "backend/models/security.ts"
  - "backend/models/cspReports.ts"
  - "backend/controllers/csp.ts"
  - "backend/helpers/appShell.ts"
  - "backend/modules/analytics/**/code.yml"
  - "backend/modules/comments/**/code.yml"
  - "backend/cli/commands/maintenance.ts"
  - "frontend/src/pages/AdminSecurity.vue"
  - "frontend/src/helpers/cspNonce.js"
  - "frontend/src/helpers/csp.js"
  - "frontend/src/composables/pageScripts.js"
  - "frontend/src/helpers/commentsEmbed.js"
---

# Content-Security-Policy and framing

Two settings under **Admin → Security**, both global and both read per request:

- **`security.framing`** — who may put the wiki's documents in a frame: `NONE`, `SELF`, or `ORIGINS`
  (itself plus a list of host or scheme sources). `NONE` / `SELF` are `X-Frame-Options: DENY` /
  `SAMEORIGIN` on every response and nothing else — exactly what helmet sent before the setting could
  name origins, so an upgraded installation's responses are unchanged, a reverse proxy that strips
  `X-Frame-Options` to let a portal embed the wiki included. `ORIGINS` is an enforced `frame-ancestors`
  on HTML documents only (appended to a policy the response already carries, such as an asset's
  sandbox) and no `X-Frame-Options`, which cannot express a list. Independent of the CSP mode.
- **`security.csp`** — `mode` (`OFF` / `REPORT_ONLY` / `ENFORCE`) and `directives`, a map of directive
  name to sources. Stored as a map, never as a string; the admin area's Simple and Advanced views both
  edit the one map. `frame-ancestors` cannot be in it (the framing setting's, and a browser ignores it
  in a report-only policy anyway), nor `report-to`.

**The administrator writes only the restrictions; what the wiki needs is added as the header is
built** (`withRequirements` in `helpers/csp.ts`). Requirements come from `WIKI_REQUIREMENTS` in
`models/security.ts` (the app itself) and from each site's enabled features: an analytics provider's or
comment provider's `csp` in its `code.yml`, and a block's `csp` in its `static definition`
(`{{origin:prop}}` resolves against the module's or block's configuration). The merge only ever adds,
and only where the policy restricts that resource — absent and falling back to nothing means
unrestricted, and stays so; absent but falling back to `default-src` is written out as a copy of it plus
the requirement, so that adding to `script-src` does not cut scripts off from what `default-src`
allowed. **A feature that loads from another host must declare it**, or every site enforcing a policy
blocks it. Declared sources are kept to named `https:`/`wss:` origins (`readDeclaredSources`): what a
module or an imported block declares reaches every page unread, so it may not add a keyword or a scheme.

**Inline script runs on a per-response nonce**, not on `'unsafe-inline'`. `documentPolicy` makes it;
the shell route stamps it on the shell's scripts and `renderAppShell` on the analytics and theme
injections (`withNonce` — never on the copy of the page, which is not ours); `<meta property="csp-nonce">`
publishes it, and the app sets it on every script it creates (`cspNonce()` in the frontend — a page's
own script, a comment widget). **A new place that creates a `<script>` sets `el.nonce = cspNonce()`.**
Styles get `'unsafe-inline'` instead: rendered content carries `style` attributes, which no nonce
covers — so never add a nonce or hash to `style-src`, which would switch `'unsafe-inline'` off. Likewise
the nonce is not added to a `script-src` the administrator gave `'unsafe-inline'`.

**The full policy is on the app shell only.** Every other response gets framing alone, from the
`onSend` hook in `index.ts` (`responseFramingHeaders`) — the renderer's host page and a SAML form with
an inline `onload` included.

**An upgrade must not change what an installation sends.** The `csp` migration reproduces what the
old string-and-switch did (last duplicate wins; an enforced `frame-ancestors` becomes the framing
setting, since browsers obeyed it over `X-Frame-Options`), and `validate` only holds the directives to
the rules when they change, so a carried-over policy holding something a browser ignores does not
block saving an unrelated setting. What the merge adds to an enforced policy only ever allows more.

**Violation reports** come to `POST /_csp/report` (`report-uri`, appended to every policy) and are kept
in `cspReports`, one row per directive + blocked origin + disposition, queries stripped. The endpoint is
open to anybody, so it is rate-limited in memory, accepts nothing while the mode is `OFF`, and the
table is bounded (500 kinds, 30 days). The admin area says so: an entry is what a browser claims.

**Requirements are cached per site for 15 seconds** (the blocks part is a query and every document
asks), so a block switched on — here or on another instance — reaches the policy within that. The
preview endpoint reads fresh.

**The escape hatch is `cli reset-security`**, which turns the mode off and keeps the directives (and turns off
`refuseUnknownHostnames`, see [Request trust](request-trust.md)). It
applies at once on every instance through `reloadConfig`.
