/**
 * The Content-Security-Policy an administrator writes under Admin → Security, and what the wiki adds
 * to it, as pure functions. `models/security.ts` decides what goes in; this file knows the syntax and
 * the rules of the header itself.
 *
 * A policy is held as a map of directive name to its list of sources — `{ 'img-src': ["'self'",
 * 'https:'] }` — never as a string: that is how it is stored, how the admin area edits it in both its
 * views, and what the wiki's own requirements are merged into.
 */

/** How the policy is sent. `REPORT_ONLY` sends it as `Content-Security-Policy-Report-Only`. */
export const CSP_MODES = ['OFF', 'REPORT_ONLY', 'ENFORCE'] as const
export type CspMode = (typeof CSP_MODES)[number]

/**
 * Who may put the wiki in a frame: nobody, the wiki itself, or the wiki and a list of origins.
 *
 * Independent of the CSP mode: `X-Frame-Options` for the first two, `frame-ancestors` on the HTML
 * documents for a list (see `framingDirective`).
 */
export const FRAMING_MODES = ['NONE', 'SELF', 'ORIGINS'] as const
export type FramingMode = (typeof FRAMING_MODES)[number]

export type CspDirectives = Record<string, string[]>

/** Where violation reports are sent. Served by `controllers/csp.ts`. */
export const CSP_REPORT_PATH = '/_csp/report'

/**
 * Stands for the per-response nonce in a requirement, until `withRequirements` is given the value.
 * Never sent: a requirement naming it either gets the nonce or loses the token.
 */
export const NONCE_TOKEN = "'nonce'"

/**
 * The directives a policy may contain. A name the browser does not know is ignored by it in silence,
 * so a typo such as `img_src` would quietly leave images unrestricted — refusing it is the only way
 * an administrator hears about it.
 *
 * Two are missing on purpose. `frame-ancestors` is the framing setting's, which applies whatever the
 * mode is — and a browser ignores it in a report-only policy, so it could not live here anyway.
 * `report-to` needs a `Reporting-Endpoints` header naming the group, which the wiki does not send;
 * `report-uri` is accepted, and the wiki's own endpoint is added to it.
 */
export const CSP_DIRECTIVE_NAMES = [
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'media-src',
  'object-src',
  'frame-src',
  'child-src',
  'worker-src',
  'manifest-src',
  'base-uri',
  'form-action',
  'sandbox',
  'upgrade-insecure-requests',
  'require-trusted-types-for',
  'trusted-types',
  'report-uri',
  // -> Deprecated or not widely supported, but real: a browser that does not know one ignores it,
  //    and an upgraded policy may well carry one
  'block-all-mixed-content',
  'plugin-types',
  'prefetch-src',
  'navigate-to',
  'fenced-frame-src',
  'webrtc'
] as const

/**
 * The fetch directives, each with the directives it falls back to when absent, nearest first, as
 * CSP Level 3 defines them. A directive missing from a policy takes the first of these that is
 * present; with none present, that kind of resource is not restricted at all.
 */
const FALLBACKS: Record<string, string[]> = {
  'default-src': [],
  'script-src': ['default-src'],
  'script-src-elem': ['script-src', 'default-src'],
  'script-src-attr': ['script-src', 'default-src'],
  'style-src': ['default-src'],
  'style-src-elem': ['style-src', 'default-src'],
  'style-src-attr': ['style-src', 'default-src'],
  'img-src': ['default-src'],
  'font-src': ['default-src'],
  'connect-src': ['default-src'],
  'media-src': ['default-src'],
  'object-src': ['default-src'],
  'frame-src': ['child-src', 'default-src'],
  'child-src': ['default-src'],
  'worker-src': ['child-src', 'script-src', 'default-src'],
  'manifest-src': ['default-src']
}

/**
 * The narrower directives a requirement on a broad one also has to reach. A policy defining
 * `script-src-elem` takes script elements from it alone, so a source the wiki adds to `script-src`
 * would never apply to them.
 */
const NARROWER: Record<string, string[]> = {
  'script-src': ['script-src-elem'],
  'style-src': ['style-src-elem', 'style-src-attr']
}

/** Directives whose value is a source list, which is what the source syntax checks apply to. */
const SOURCE_LIST_DIRECTIVES = new Set([...Object.keys(FALLBACKS), 'base-uri', 'form-action'])

/** Keywords as they are written, with their quotes. */
const KEYWORDS = new Set([
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'unsafe-hashes'",
  "'strict-dynamic'",
  "'report-sample'",
  "'wasm-unsafe-eval'",
  "'inline-speculation-rules'"
])

/** A keyword written without its quotes is a host of that name to the browser — always a mistake. */
const UNQUOTED_KEYWORDS = new Set([...KEYWORDS].map((keyword) => keyword.slice(1, -1)))

const HASH_SOURCE = /^'sha(256|384|512)-[A-Za-z0-9+/_-]+={0,2}'$/
const SCHEME_SOURCE = /^[a-z][a-z0-9+.-]*:$/i
/** `*`, `example.com`, `*.example.com:8443`, `https://cdn.example.com/path/`, `wss://*.example.com`. */
const HOST_SOURCE =
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\*|(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)(?::(?:\d{1,5}|\*))?(?:\/[^\s;,]*)?$/i

/** Keywords only script and style directives act on; anywhere else a browser ignores them. */
const SCRIPT_STYLE_ONLY =
  /^'(?:unsafe-inline|unsafe-eval|unsafe-hashes|strict-dynamic|wasm-unsafe-eval|report-sample|nonce-.*|sha(?:256|384|512)-.*)'$/i

const MAX_TOKEN_LENGTH = 512
const MAX_TOKENS_PER_DIRECTIVE = 100

/**
 * Turn a policy as it is written into its directive map.
 *
 * `default-src 'self'; img-src * data:` becomes `{ 'default-src': ["'self'"], 'img-src': ['*',
 * 'data:'] }`. A directive with no value, such as `upgrade-insecure-requests`, maps to an empty list.
 * A name given twice keeps its first occurrence, which is what a browser does with it.
 */
export function parseCspPolicy(value: string): CspDirectives {
  const directives: CspDirectives = {}
  for (const chunk of value.split(';')) {
    const parts = chunk.trim().split(/\s+/).filter(Boolean)
    const name = parts.shift()?.toLowerCase()
    if (!name || name in directives) {
      continue
    }
    directives[name] = parts
  }
  return directives
}

/** The directive map as the header value. */
export function serializeCspPolicy(directives: CspDirectives): string {
  return Object.entries(directives)
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ')
}

/**
 * A directive map as the admin area sent it, tidied: names lower-cased, sources trimmed and
 * de-duplicated, empty sources dropped. Anything that is not a map of string lists is returned as
 * `{}` and left to `validateCspDirectives`'s caller to have refused through the API schema.
 */
export function normalizeCspDirectives(raw: unknown): CspDirectives {
  const directives: CspDirectives = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return directives
  }
  for (const [name, sources] of Object.entries(raw as Record<string, unknown>)) {
    const key = name.trim().toLowerCase()
    if (!key || !Array.isArray(sources)) {
      continue
    }
    directives[key] = [...new Set(sources.map((source) => String(source).trim()).filter(Boolean))]
  }
  return directives
}

/**
 * Why a directive map cannot be stored, or null when it can.
 *
 * Strict where a mistake would be silent — an unknown directive, a keyword without its quotes, a
 * stray `;` or `,` inside a source — and permissive about everything a browser would read as meant.
 */
export function validateCspDirectives(directives: CspDirectives): string | null {
  for (const [name, sources] of Object.entries(directives)) {
    if (name === 'frame-ancestors') {
      return 'frame-ancestors is set by the framing setting, not in the policy.'
    }
    if (name === 'report-to') {
      return 'report-to is not supported: the wiki sends its reports with report-uri.'
    }
    if (!(CSP_DIRECTIVE_NAMES as readonly string[]).includes(name)) {
      return `"${name}" is not a Content-Security-Policy directive.`
    }
    if (sources.length > MAX_TOKENS_PER_DIRECTIVE) {
      return `${name} lists more than ${MAX_TOKENS_PER_DIRECTIVE} sources.`
    }
    for (const source of sources) {
      if (source.length > MAX_TOKEN_LENGTH || /[\s;,]/.test(source) || /\p{Cc}/u.test(source)) {
        return `"${source}" in ${name} is not a single source. Separate sources with spaces.`
      }
      if (!SOURCE_LIST_DIRECTIVES.has(name)) {
        continue
      }
      const reason = invalidSource(source)
      if (reason) {
        return `${reason} (in ${name})`
      }
    }
  }
  return null
}

/** Why one source of a source list is wrong, or null when a browser would read it as written. */
function invalidSource(source: string): string | null {
  const lower = source.toLowerCase()
  if (lower.startsWith("'nonce-")) {
    return `A fixed nonce such as ${source} would be the same on every page. The wiki adds a fresh one per response.`
  }
  if (source.startsWith("'")) {
    return KEYWORDS.has(lower) || HASH_SOURCE.test(source)
      ? null
      : `${source} is not a CSP keyword or hash.`
  }
  if (UNQUOTED_KEYWORDS.has(lower)) {
    return `${source} needs single quotes: '${lower}'.`
  }
  return SCHEME_SOURCE.test(source) || HOST_SOURCE.test(source)
    ? null
    : `"${source}" is not a host, scheme or keyword.`
}

/**
 * Whether a value is something `frame-ancestors` can name: a host source or a scheme source —
 * `https://intranet.example.com`, `https://*.example.com:8443`, `portal.example.com`, `https:`.
 * Everything CSP's grammar allows there except the keywords, which the framing mode expresses: an
 * installation upgraded from a policy that set `frame-ancestors` itself carries its sources over
 * as they were written (migration `csp`), and has to be able to save them back.
 */
export function isFramingOrigin(value: string): boolean {
  return !value.startsWith("'") && (SCHEME_SOURCE.test(value) || HOST_SOURCE.test(value))
}

/**
 * A framing origin as it is stored: trimmed, and a bare origin lower-cased without its trailing
 * slash. One with a path is left as written, since a path in a source list is matched as given.
 */
export function normalizeFramingOrigin(value: string): string {
  const trimmed = value.trim()
  return /^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/]+\/?$/i.test(trimmed)
    ? trimmed.replace(/\/$/, '').toLowerCase()
    : trimmed
}

/**
 * The `frame-ancestors` directive for a framing setting, or null for one `X-Frame-Options` says.
 *
 * Only a list of origins needs it. Nobody and the wiki itself are what `X-Frame-Options` has always
 * said here (`framingXFrameOptions`), and saying them with that header alone keeps every response
 * exactly as it was before the setting could name origins — including behind a reverse proxy that
 * strips `X-Frame-Options` to let a portal embed the wiki, which a `frame-ancestors` it does not know
 * about would suddenly refuse.
 */
export function framingDirective(framing: { mode?: string; origins?: string[] }): string | null {
  return framing.mode === 'ORIGINS'
    ? ["frame-ancestors 'self'", ...(framing.origins ?? [])].join(' ')
    : null
}

/**
 * The `X-Frame-Options` value for a framing setting, or null for a list of origins.
 *
 * Sent on every response, as it always was. A list of origins sends none: its `ALLOW-FROM` form was
 * never widely supported and is gone, and `SAMEORIGIN` beside the list would refuse the very origins
 * it allows in any browser that still reads it — `frame-ancestors` says it instead.
 */
export function framingXFrameOptions(framing: { mode?: string }): string | null {
  switch (framing.mode) {
    case 'SELF':
      return 'SAMEORIGIN'
    case 'ORIGINS':
      return null
    default:
      return 'DENY'
  }
}

/**
 * A source a module declares it needs, resolved against its configuration.
 *
 * A literal must be an `https:` (or `wss:`) host source; `{{origin:prop}}` is the origin of the URL
 * in that prop — a self-hosted Matomo, a private Kroki server — and resolves to nothing when the prop
 * holds no `http(s)` URL. Keywords and schemes are refused outright: what a module declares is added
 * to every page of the site without the administrator reading it, so it may widen the policy by a
 * named origin and by nothing broader.
 */
export function resolveDeclaredSource(
  source: string,
  config: Record<string, unknown>
): string | null {
  const placeholder = /^\{\{origin:([A-Za-z0-9_]+)\}\}$/.exec(source)
  if (placeholder) {
    const url = URL.parse(String(config[placeholder[1]!] ?? '').trim())
    return url && (url.protocol === 'https:' || url.protocol === 'http:') ? url.origin : null
  }
  return /^(?:https|wss):\/\//i.test(source) && HOST_SOURCE.test(source) ? source : null
}

/**
 * What a module declares under `csp`, kept to the fetch directives and to sources it may declare at
 * all — see `resolveDeclaredSource`. Placeholders are kept as written, to be resolved per site.
 */
export function readDeclaredSources(raw: unknown): CspDirectives {
  const declared: CspDirectives = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return declared
  }
  for (const [name, sources] of Object.entries(raw as Record<string, unknown>)) {
    if (!(name in FALLBACKS) || name === 'default-src' || !Array.isArray(sources)) {
      continue
    }
    const kept = sources
      .filter((source): source is string => typeof source === 'string')
      .filter(
        (source) => resolveDeclaredSource(source, {}) !== null || source.startsWith('{{origin:')
      )
      .slice(0, 20)
    if (kept.length > 0) {
      declared[name] = kept
    }
  }
  return declared
}

/** A module's declared sources with its placeholders resolved, dropping those that resolve to nothing. */
export function resolveDeclaredSources(
  declared: CspDirectives,
  config: Record<string, unknown>
): CspDirectives {
  const resolved: CspDirectives = {}
  for (const [name, sources] of Object.entries(declared)) {
    const kept = [
      ...new Set(
        sources
          .map((source) => resolveDeclaredSource(source, config))
          .filter((source): source is string => source !== null)
      )
    ]
    if (kept.length > 0) {
      resolved[name] = kept
    }
  }
  return resolved
}

/** Several sets of requirements as one, each directive's sources de-duplicated. */
export function combineSources(sets: CspDirectives[]): CspDirectives {
  const combined: Record<string, Set<string>> = {}
  for (const set of sets) {
    for (const [name, sources] of Object.entries(set)) {
      combined[name] ??= new Set()
      for (const source of sources) {
        combined[name].add(source)
      }
    }
  }
  return Object.fromEntries(Object.entries(combined).map(([name, set]) => [name, [...set]]))
}

/**
 * The administrator's policy with what the wiki's own features need added to it.
 *
 * Only ever ADDS, and only where the policy restricts something: a requirement on a directive the
 * policy leaves unrestricted (absent, and nothing it falls back to is present) is dropped, since
 * writing it would restrict what the administrator left open. A directive that is absent but falls
 * back to one that is present is written out as a copy of that fallback with the requirement added —
 * adding to `script-src` alone, when the policy only has `default-src`, would otherwise cut scripts
 * off from every source `default-src` allowed them.
 *
 * Fallbacks are read from the policy as the administrator wrote it, before anything is added, so the
 * order requirements are applied in makes no difference.
 *
 * The nonce is skipped where the directive allows `'unsafe-inline'` with no hash or nonce of its own:
 * there it is not needed, and its presence would switch `'unsafe-inline'` off in every browser that
 * knows nonces. `'none'` is dropped from a list that gains a source, as it means nothing beside one.
 */
export function withRequirements(
  policy: CspDirectives,
  requirements: CspDirectives,
  nonce: string | null
): CspDirectives {
  const result: CspDirectives = structuredClone(policy)
  for (const [name, required] of Object.entries(requirements)) {
    for (const target of [name, ...(NARROWER[name] ?? [])]) {
      let current = result[target]
      if (!current) {
        if (target !== name) {
          // -> A narrower directive is only reached when the policy defines it
          continue
        }
        const fallback = (FALLBACKS[target] ?? []).find((candidate) => policy[candidate])
        if (!fallback) {
          continue
        }
        // -> A keyword that means something only to scripts and styles is ignored anywhere else, so a
        //    copy of `default-src` written out as `img-src` leaves it behind rather than carry noise
        current = /^(script|style)-src/.test(target)
          ? [...policy[fallback]!]
          : policy[fallback]!.filter((source) => !SCRIPT_STYLE_ONLY.test(source))
      }
      const allowsInline =
        current.some((source) => source.toLowerCase() === "'unsafe-inline'") &&
        !current.some((source) => /^'(nonce|sha256|sha384|sha512)-/i.test(source))
      const additions = required.flatMap((source) => {
        if (source !== NONCE_TOKEN) {
          return [source]
        }
        return nonce && !allowsInline ? [`'nonce-${nonce}'`] : []
      })
      const merged = new Set(current.filter((source) => source.toLowerCase() !== "'none'"))
      for (const source of additions) {
        merged.add(source)
      }
      result[target] = merged.size > 0 ? [...merged] : current
    }
  }
  return result
}
