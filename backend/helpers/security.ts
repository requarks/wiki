/**
 * Helpers turning the security settings an operator edits in the admin area into the shapes the
 * HTTP plugins expect, and the response headers no setting decides.
 */

/**
 * The `Cache-Control` a response that sets a cookie goes out with, from the one it would have had.
 *
 * A cookie is one browser's, and a shared cache — a CDN, a caching proxy, a TLS-inspecting firewall —
 * may store a response WITH its `Set-Cookie` and hand both to everyone who asks for the same URL
 * after. For the session cookie that is everyone signed in as whoever made the first request. So
 * nothing that sets a cookie may be stored by anything but the browser it is for:
 *
 * - no `Cache-Control` at all becomes `no-store` — a 301 without one is cacheable by default;
 * - `no-store` is left as it is, being stricter already;
 * - anything else keeps its freshness (`max-age`, `no-cache`, `must-revalidate`, …) for the browser,
 *   but loses `public` and `s-maxage` and gains a bare `private`. A qualified `private="set-cookie"`
 *   is dropped too: it lets a shared cache store the response minus the named headers, which is not
 *   a promise every cache keeps.
 */
export function privateCacheControl(current: string | number | string[] | undefined): string {
  const directives = (Array.isArray(current) ? current.join(',') : String(current ?? ''))
    .split(',')
    .map((directive) => directive.trim())
    .filter(Boolean)
  if (directives.length === 0) {
    return 'no-store'
  }
  if (directives.some((directive) => directive.toLowerCase() === 'no-store')) {
    return directives.join(', ')
  }
  const kept = directives.filter((directive) => {
    const name = directive.split('=')[0]!.trim().toLowerCase()
    return name !== 'public' && name !== 'private' && name !== 's-maxage'
  })
  return ['private', ...kept].join(', ')
}

/** CORS modes offered by the admin area, in the order they appear there. */
export const CORS_MODES = ['OFF', 'REFLECT', 'HOSTNAMES', 'REGEX'] as const
export type CorsMode = (typeof CORS_MODES)[number]

/**
 * The origin one entry of the CORS whitelist stands for, as a browser writes it in `Origin`, or null
 * when the entry can never be one.
 *
 * `@fastify/cors` compares a string with the whole header, scheme included, so a hostname on its own
 * has to be made into an origin first. It stands for `https://` only: the plain HTTP version of the
 * same host is one anybody on the network path can answer for, and is allowed by writing `http://`.
 */
export function corsWhitelistOrigin(entry: string): string | null {
  // -> Any origin, and the one a browser sends for a sandboxed frame or a local file
  if (entry === '*' || entry === 'null') {
    return entry
  }
  // -> An app's or an extension's own scheme (`capacitor://localhost`), for which URL has no origin
  if (/^(?!https?:)[a-z][a-z0-9+.-]*:\/\/[^/?#*\s]+$/i.test(entry)) {
    return entry
  }
  const url = URL.parse(entry.includes('://') ? entry : `https://${entry}`)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.hostname.includes('*') ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    return null
  }
  return url.origin
}

/** The entries of the CORS whitelist, which are separated by lines or commas. */
export function corsWhitelistEntries(corsConfig: string | undefined): string[] {
  return (corsConfig ?? '')
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/**
 * The `origin` option for `@fastify/cors`, from the configured mode.
 *
 * `false` means no CORS headers at all, i.e. same-origin only, which is both the `OFF` mode and what
 * anything unrecognised degrades to — a misconfiguration should not end up more permissive than the
 * operator asked for.
 */
export function corsOrigin(security: {
  corsMode?: string
  corsConfig?: string
}): boolean | string[] | RegExp {
  switch (security.corsMode) {
    case 'REFLECT':
      return true
    case 'HOSTNAMES':
      return corsWhitelistEntries(security.corsConfig).flatMap((entry) => {
        const origin = corsWhitelistOrigin(entry)
        if (!origin) {
          WIKI.logger.warn(`The CORS whitelist entry "${entry}" is not a hostname — ignoring it.`)
        }
        return origin ?? []
      })
    case 'REGEX':
      try {
        return new RegExp(security.corsConfig ?? '')
      } catch (err: any) {
        WIKI.logger.warn(
          `The CORS regex pattern is invalid (${err.message}) — falling back to same-origin only.`
        )
        return false
      }
    default:
      return false
  }
}
