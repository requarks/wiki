---
paths:
  - "backend/helpers/requestTrust.ts"
  - "backend/helpers/network.ts"
  - "backend/helpers/rateLimit.ts"
  - "backend/models/rateLimits.ts"
  - "backend/models/security.ts"
  - "backend/index.ts"
  - "backend/cli/commands/maintenance.ts"
  - "frontend/src/pages/AdminSecurity.vue"
---

# Request trust

What a request may say about itself: the client's address, and the hostname it is for. Three settings
in the `security` blob, all on **Admin → Security**, all read per request (`helpers/requestTrust.ts`), so
a change applies at once and on every instance.

- **`proxyTrust`** — `{ mode, addresses, hops }`, the proxies whose `X-Forwarded-For` and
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
