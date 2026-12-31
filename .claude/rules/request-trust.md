---
paths:
  - "backend/helpers/requestTrust.ts"
  - "backend/helpers/cloudflare.ts"
  - "backend/tasks/simple/update-cloudflare-ranges.ts"
  - "backend/helpers/network.ts"
  - "backend/helpers/rateLimit.ts"
  - "backend/controllers/oauth.ts"
  - "backend/models/rateLimits.ts"
  - "backend/models/security.ts"
  - "backend/index.ts"
  - "backend/cli/commands/maintenance.ts"
  - "frontend/src/pages/AdminSecurity.vue"
  - "frontend/src/helpers/proxyPresets.js"
---

# Request trust

What a request may say about itself: the client's address, and the hostname it is for. Three settings
in the `security` blob, all on **Admin → Security**, all read per request (`helpers/requestTrust.ts`), so
a change applies at once and on every instance.

- **`proxyTrust`** — `{ mode, addresses, hops, cloudflare }`, the proxies whose `X-Forwarded-For` and
  `X-Forwarded-Proto` are believed. Fastify is given a FUNCTION for `trustProxy` (`isTrustedHop`), asked
  per hop. `NONE`; `ADDRESSES` (the first address from the connection outwards that is not listed is the
  client); `HOPS` (that many, regardless of address); `ALL`.
- **`trustForwardedHost`** — whether a trusted proxy's `X-Forwarded-Host` is believed as well. Apart from
  the above because many proxies pass that header on from the client untouched, and it decides which
  site a request is for. Off, `cleanForwardedHeaders` deletes it in the first `onRequest` hook.
- **`refuseUnknownHostnames`** — `/_api*` answers 404 at a hostname no site has. This is what stops DNS
  rebinding: a page on somebody else's domain that resolves here would otherwise read, as same-origin,
  what guests may read. A request authenticated by an API key is let through, since no browser sends one
  by itself. A site on `*` answers every hostname and so leaves nothing to refuse.

**Nothing else reads a forwarded header.** Use `req.ip`, `req.hostname`, `req.protocol`. The MCP server's own Origin
check (see [MCP server](mcp.md)) is on top of this and does not depend on the setting.

**The Reverse Proxy tab offers `proxyTrust` as presets** (No Proxy, Cloudflare, …), which are a way of
writing the setting and are not stored. `helpers/proxyPresets.js` has both directions, `proxyTrustOf` and
`proxyPresetOf`, so two presets may not stand for the same setting: a container and a load balancer are one
preset because both are one hop. Which preset is marked as matching comes from what the preview says arrived
(`matchingPresets`), and nothing is marked where that does not tell.

**`proxyTrust.cloudflare` trusts Cloudflare on top of the listed addresses**, at the ranges it publishes
(`cloudflareRanges()` in `helpers/cloudflare.ts`). `addresses` holds the administrator's own proxies and never
those ranges.

- **Cloudflare is contacted only for a wiki that has it selected**: by the daily `updateCloudflareRanges` job,
  which does nothing while the flag is off, and by the Refresh button, shown only with a Cloudflare preset
  selected (`security.refreshCloudflareRanges` behind both). Never by a page load, a save or a preview, and never
  in offline mode.
- **The ranges are a setting of their own, `cloudflare`**, not part of the `security` blob. That blob is written
  whole, so a job storing them there would undo a change being saved on another instance.
- **A downloaded list is taken whole or not at all** (`parseCloudflareRanges`), since whoever is on it can choose
  their address. A failed download leaves the ranges in use. Until the first one, that is the list in the code.

**`ALL` can be kept and not chosen.** It is what the old `trustProxy: true` did, and the `proxy-trust`
migration turns that into it so an upgrade changes nobody's behaviour; `security.validate` refuses a
change TO it, and a `/0` range, which is the same thing. A new installation starts at `NONE` with unknown
hostnames refused; an upgraded one has the refusal off. [Admin alerts](admin-alerts.md) cover both.

**A save may not shut out whoever makes it.** With too few proxies trusted, every visitor shares the
proxy's address and one login limit; with unknown hostnames refused behind a proxy that rewrites `Host`,
nothing answers at all. So:

- `POST /system/security/proxy-preview` answers what the caller's own request looks like under settings
  not saved yet (`seenUnder`, off the raw headers) — the screen's **What the Wiki Sees**.
- `PUT /system/security` refuses settings under which the caller's own hostname would be unknown, and
  the site routes refuse a hostname change that would do the same (`hostnameChangeRefusal`).
- From a shell: `cli set-proxy-trust` and `cli reset-security`. See [Management CLI](cli.md).

**A limit counted by address is keyed by `rateLimitAddress(req.ip)`**, never by `req.ip`: an IPv6 client
is its /64, since one subscriber has all 2^64 addresses of it, and an IPv4-mapped address is the IPv4
one. Every limiter does this, the in-memory ones in `controllers/` included. The audit log and the
allowed-address lists keep the full address.

## Rate limits

**Admin → Security → Rate Limiting** sets `security.rateLimits`: per limit `{ isEnabled, max, window,
ban }`, durations as written (`5m`). `RATE_LIMITS` in `helpers/rateLimit.ts` is the list, `base.yml` the
defaults, and **`consumeRateLimit(name, key)` the only way to count against one**: it reads the setting on
every call, and lets everything through while that limit is off. A new limit is an entry in those two, a
description in `api/schemas/security.ts`, and a row with its two strings in `AdminSecurity.vue`.

- **Each switch turns off its own limit and nothing else.** Before `rateLimits`, turning authentication
  attempts off took 2FA codes per account and data room link passwords with it; the `rate-limits`
  migration keeps those off where they were.
- **In an update, a limit left out stays as it is** and one that is sent is replaced whole, unlike `csp`,
  `framing` and `proxyTrust`. The numbers are only checked while the limit is on.
- **A limit that belongs to a feature with a screen of its own is set there**, and the tab links to it:
  MCP calls, SCIM requests, a site's comment cooldown and feedback ideas.
- **Guards no administrator has a reason to move stay constants**: what one socket may send
  (`core/collab.ts`), CSP reports (`controllers/csp.ts`), requests to the icon API (`models/icons.ts`),
  the 2FA codes one login may try (`maxTfaAttempts`).
- `purgeStale` keeps a row for as long as its ban runs, and for the longest window in use, so neither
  ends early because the client went quiet.
