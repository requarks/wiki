---
paths:
  - "frontend/src/tools/**"
  - "frontend/src/graph/**"
  - "frontend/src/components/ToolsOverlay.vue"
  - "backend/models/pageGraph.ts"
---

# Tools

Small utilities for whoever writes the wiki — converters, generators, a hash, the broken links of
one's own pages — in an overlay opened from the header's **Library** menu (`siteStore.openTools()`).
`components/ToolsOverlay.vue` is the shell, laid out as the glossary is: categories and a quick find
on the left, the selected tool on the right.

- **`tools/index.js` is the catalogue.** One entry per tool: `id`, `category` (one of
  `TOOL_CATEGORIES`), a literal `la:` icon, English `keywords` for the quick find, and
  `component: () => import('./ToolX.vue')`. Its strings are `tools.<id>.title` and
  `tools.<id>.description`, which the overlay draws above the tool — a tool renders only its body.
  The panel is a column of reading width; `fill: true` gives a tool that is a drawing the panel's
  whole width and height instead, which its root takes with `flex: 1`.
  The list is alphabetical by translated label, categories and the tools in each alike, so where an
  entry sits in the catalogue decides nothing.
- **A tool is loaded the first time it is opened, and never before.** That is the whole reason each
  is its own component behind a dynamic import, and why a tool's libraries are imported by the tool
  and nowhere else (`bcryptjs`, `hash-wasm`, `cron-parser`, `zxcvbn`) — the list may grow long, and
  nobody should download the hash WASM to open the case converter. Never import a tool, or a
  library only a tool uses, from the overlay or the catalogue.
- **In the browser wherever possible.** Only the broken link finder and Visualize Pages ask the
  server. A tool that needs the server is answered by it: `available(userStore)` on an entry hides
  the door, nothing more.
- **The shared pieces**: `ToolOutput.vue` (a labelled read-only value with a copy button — every
  answer is shown in one), and the `.tool-card`, `.tool-card-title`, `.tool-stack`, `.tool-grid`,
  `.tool-row` and `.tool-error` classes in the overlay's stylesheet. `.tool-grid` is a container
  query on the panel, since the sidebar takes width a viewport breakpoint would not know about.
- **No field in a tool is offered to a password manager.** The overlay does
  `provide('wNoAutofill', true)`, which every `WInput` inside it reads as its `noAutofill` prop:
  `autocomplete` plus each vendor's opt-out attribute. A new tool's fields are covered without
  asking; don't add `autocomplete` to them by hand.
- **No new dependencies without a reason the platform cannot meet.** Everything since the first
  batch -- the IPv6, AS, DNS, encoding, JWT, X.509, Structured Fields, JSON Patch and Packet Diagram
  tools -- is native APIs (`URL`, `TextEncoder`, `Intl`, `normalize`, WebCrypto, BigInt, Temporal)
  and hand-written parsers held to their RFCs' own test vectors. A tool that would need a library or
  a network call (DNS over HTTPS, an external link checker, a BibXML lookup) is a decision for the
  maintainer, not a default.
- **Shared logic modules**: `ipv4.js` (also used by `ipv6.js` for embedded addresses); `asn1.js`,
  the DER reader behind the X.509 decoder, the JWT tool and the key tools, and `der.js`, its writer
  (encrypted PKCS#8, certificates, CSRs); `keys.js`, every key form in and out (PEM, JWK, OpenSSH,
  fingerprints) for the Key Pair, Key Converter and Sign / Verify tools; `shaDigest.js`, a SHA digest
  that works with or without Web Crypto.
- **`crypto.subtle` is missing on a plain-http wiki**, regardless of the browser: browsers expose it
  only in a secure context (HTTPS or localhost), and an internal wiki on plain http is a real case.
  `cryptoSupport.js` answers whether it is there and why not, and `supportsAlgorithm()` probes the
  optional algorithms an older browser lacks (Ed25519, X25519). So:
  - Prefer what works everywhere. A digest goes through `shaDigest.js`; HMAC, PBKDF2, HKDF, scrypt
    and Argon2 go through `hash-wasm` (the OTP and Key Derivation tools use no `crypto.subtle` at
    all); randomness is `crypto.getRandomValues`, which is not gated. `crypto.randomUUID` IS gated.
  - Where `crypto.subtle` is genuinely needed (key generation, import, signing, verification), the
    tool shows `<tool-crypto-notice>` -- scoped with `features` when only part of the tool is
    affected -- and disables those controls, so it never fails with a cryptic error.
  - "This browser does not support Ed25519" is said only where Web Crypto exists: on plain http the
    notice is the whole story, and blaming the browser would be wrong.
- **The Regex Tester runs the reader's pattern in a worker** (`regex.worker.js`, a Vite `?worker`
  imported by the tool alone), never on the main thread: a regex that backtracks without end cannot be
  interrupted, and the tool runs on every keystroke. A run past its timeout, or overtaken by a newer
  edit, terminates the worker. The pattern is still compiled on the main thread, where a syntax error
  is reported. A new tool that evaluates something the reader wrote and could run unbounded does the
  same.
- **The JSON Minifier works on tokens, not on `JSON.parse` output** (`jsonMinify.js`): a round trip
  through JavaScript values rounds large integers, rewrites number spellings and drops duplicate
  keys. `JSON.parse` only validates.
- **The Network tools share `tools/ipv4.js`**: an address is an unsigned 32-bit integer in a plain
  Number, brought back with `>>> 0` after every bitwise operation that may set the top bit. Parsing,
  masks, subnets, notations, ranges and CIDR reduction are all there; a new IPv4 tool uses them rather
  than working the bits out again. Dotted decimal reads a leading zero as decimal, never octal.
- **Broken links** is `GET /sites/:siteId/pages/brokenLinks` (`pageLinks.brokenOnSite`): the links on
  this site's pages that resolve to no page at all, listed for the pages the caller holds
  `write:pages` on and held to the page view's publish rule. "Broken" is exactly the broken-link class
  the page's own render already carries, so the answer tells nobody anything their render does not.
- **Visualize Pages** (`ToolPageGraph.vue`) is `GET /sites/:siteId/tree/graph`
  (`pageGraph.graphFor`): every page of a locale the caller holds `read:pages` on, drafts only where
  they may also edit, a link only when both ends are visible, and a folder's title and colour only
  where they hold `read:pages` on the folder's own path (the client names it after its segment
  otherwise). So it is open to everyone, guests included, with no `available` gate — the server's
  answer is the reader's own view of the wiki. The drawing is `src/graph/` (d3), imported by the
  tool and nothing else, so d3 is fetched by whoever opens it. It used to be a view of the File
  Manager, which a guest cannot open. The layout last picked is remembered per browser under
  `tools.pageGraph.view`.
- **Libraries match the backend's where both sides do the same thing**: `bcryptjs` and `cron-parser`
  are the versions the server uses, so a hash or a schedule worked out here agrees with the wiki's.
  The QR code generator uses `uqr`, pinned to the version the QR code block (`blocks/`) uses -- not
  the backend's `qrcode`, which is built for Node and pulls in a CLI's dependencies.
  `cronstrue` was deliberately not used (a burst of releases in a few days); the cron description is
  built from the tool's own locale strings.
