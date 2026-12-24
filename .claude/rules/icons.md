---
paths:
  - "backend/models/icons.ts"
  - "backend/controllers/icons.ts"
  - "backend/api/icons.ts"
  - "backend/helpers/images.ts"
  - "frontend/src/**/*.vue"
  - "frontend/src/boot/iconify.js"
  - "frontend/scripts/generate-icons.mjs"
  - "frontend/src/assets/icons.generated.js"
---

# Icons

Icons come from **Iconify** and are referenced the way Iconify references them — `<prefix>:<name>`,
e.g. `mdi:account-edit`. That string is all that content, navigation items and page relations ever
store; no SVG is ever written into content.

- **Admin** (`AdminIcons.vue` → `/_api/icons`) manages which sets exist: adding a set stores its
  metadata only, and enabling/disabling one controls whether its icons can be searched and filled in.
- **`models/icons.ts`** resolves a reference through four tiers — memory, disk
  (`<dataPath>/cache/icons/v2/<prefix>/<name>.json`), the `icons` db table, then the Iconify API. **Only
  the db is permanent**; the disk cache is derived and starts empty on a fresh instance, so never treat
  it as storage. The upstream API is consulted only for an icon nobody has used yet, is capped per
  minute (public routes can trigger a fill), and is skipped entirely when `offline` is set.
- **An icon's body is sanitized once, as it arrives from upstream** (`sanitizeIconBody` in
  `helpers/images.ts`, called by `fetchIconsUpstream`), and is trusted everywhere after: it is inlined
  into pages after the page sanitizer has run, and `iconify-icon` sets it as `innerHTML`. It is a parsed
  allowlist, stricter than the one for uploaded SVGs: no `<style>`, links, images or `<title>`, and
  references to `#fragments` only. Never go back to matching the text. Any other way of storing an icon
  calls it too. Changing what it allows means a migration for the rows and a new
  `DISK_CACHE_GENERATION`, since the disk cache is read before the database.
- **Serving** is `controllers/icons.ts` under `/_icons`, cached for a year and immutable. Rendering a
  page never resolves an icon server-side.
- **Frontend**: render every icon with `<w-icon :name>` (`components/shared/WIcon.vue`).
  Components that take an `icon` prop go through it too, so every form works there.
  - Every Iconify reference written **literally in this repo's source** is inlined at build time by
    `scripts/generate-icons.mjs` into `src/assets/icons.generated.js` (committed) and drawn as an
    inline `<svg>`. Run `npm run icons` after adding or removing one; `npm run icons:check` fails if the
    bundle drifts. This is why the interface needs no icon webfont — and why nothing an
    administrator does to icon sets can blank it, which fetching at runtime could not promise:
    resolution is gated on the set being enabled, and deleting a set drops every icon stored for it.
  - A reference built at runtime — an icon a **user** picked, stored on a page or nav item — is
    invisible to that scan and falls through to `iconify-icon`, resolving against `/_icons` as
    before. A name assembled by concatenation is therefore a bug: make it a literal.
  - `img:…` renders as an `<img>`. Legacy `las la-cog` / `mdi-check` webfont names are mapped onto
    their Iconify equivalents for data written before the fonts were dropped; do not write new ones.
- **The picker's search stores what it finds** (`storeSearchResults`) before answering, outside the
  per-minute budget. Left to `/_icons`, its previews spent that budget in about a minute of searching —
  `iconify-icon` splits a batch to fit a 500-character URL, so one search was four or five upstream
  requests — and an icon refused for budget is held as missing by `iconify-icon` until the page
  reloads: a blank choice. Only an author at the picker may skip the budget; anything reachable from
  a public route keeps it.
- Picking an icon calls `POST /_api/icons/materialize`, which is what guarantees the wiki can serve it
  afterwards without the Iconify API.
