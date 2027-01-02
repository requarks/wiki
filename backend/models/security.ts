import crypto from 'node:crypto'
import { mapValues, pick } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'
import { fetchCloudflareRanges } from '../helpers/cloudflare.ts'
import { CustomError, durationToSeconds } from '../helpers/common.ts'
import { parseIpRange } from '../helpers/network.ts'
import { RATE_LIMITS, RATE_LIMIT_MAX_SECONDS, RATE_LIMIT_NAMES } from '../helpers/rateLimit.ts'
import { proxyTrustRefusal } from '../helpers/requestTrust.ts'
import { CORS_MODES, corsWhitelistEntries, corsWhitelistOrigin } from '../helpers/security.ts'
import {
  CSP_MODES,
  CSP_REPORT_PATH,
  FRAMING_MODES,
  NONCE_TOKEN,
  combineSources,
  framingDirective,
  framingXFrameOptions,
  isFramingOrigin,
  normalizeFramingOrigin,
  normalizeCspDirectives,
  serializeCspPolicy,
  validateCspDirectives,
  withRequirements
} from '../helpers/csp.ts'
import type { CspDirectives } from '../helpers/csp.ts'
import type { RateLimitSettings } from '../helpers/rateLimit.ts'
import type { ProxyTrust } from '../helpers/requestTrust.ts'

/** Fields stored in the `security` settings blob. */
export const SECURITY_FIELDS = [
  'corsConfig',
  'corsMode',
  'csp',
  'disallowOpenRedirect',
  'enforceHsts',
  'enforceSameOriginReferrerPolicy',
  'forceAssetDownload',
  'framing',
  'hstsDuration',
  'privateFetchAllowList',
  'proxyTrust',
  'rateLimits',
  'refuseUnknownHostnames',
  'storageAllowAnyHostKey',
  'storageAllowExternalPaths',
  'storageAllowLocalCredentials',
  'storageAllowLoopback',
  'storageAllowPrivateNetworks',
  'trustForwardedHost',
  'uploadMaxFileSize',
  'uploadMaxFiles',
  'uploadScanSVG',
  'webhookAllowLoopback',
  'webhookAllowPrivateNetworks'
] as const

/**
 * What the app itself needs from a policy, on every site — added to the administrator's policy where
 * it restricts the resource concerned (`withRequirements`), so that no policy can be written that
 * stops the wiki's own interface from loading.
 *
 * - Scripts from the wiki, plus the per-response nonce that every inline script in the document and
 *   every script the app creates later carries (analytics tags, theme injections, a page's own
 *   script, a comment widget's). `'wasm-unsafe-eval'` compiles WebAssembly and nothing else: the
 *   image resizer uses it, and falls back to far slower JavaScript without it.
 * - Inline styles: rendered content carries `style` attributes (table alignment, a colour from the
 *   Visual editor), and the theme's CSS override, a page's own CSS and several editors are `<style>`
 *   elements. There is no nonce for a `style` attribute.
 * - `data:` and `blob:` images, fonts, media and workers: avatars and uploads being previewed, the
 *   image editor, the formula fonts, the code editor's workers.
 * - The wiki's own frames, and its own address for everything it fetches — including the websockets
 *   live editing uses, which `'self'` covers.
 */
const WIKI_REQUIREMENTS: CspDirectives = {
  'script-src': ["'self'", NONCE_TOKEN, "'wasm-unsafe-eval'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'media-src': ["'self'", 'blob:'],
  'worker-src': ["'self'", 'blob:'],
  'frame-src': ["'self'"],
  'manifest-src': ["'self'"],
  'form-action': ["'self'"],
  'base-uri': ["'self'"]
}

/**
 * How long a site's requirements are held before they are read again. Every document a site serves
 * asks, and the blocks part is a query; a few seconds is how long a block switched on — on this
 * instance or another — can go unserved by the policy before it catches up.
 */
const REQUIREMENTS_TTL_MS = 15_000

/** One feature's contribution to a site's policy, as the admin area lists it. */
export interface CspRequirement {
  /** What kind of feature: the wiki itself, an analytics provider, a comment provider, or a block. */
  kind: 'wiki' | 'analytics' | 'comments' | 'block'
  key: string
  title: string
  sources: CspDirectives
}

/** A policy as the admin area edits it. */
export interface CspSettings {
  mode: string
  directives: CspDirectives
}

/** What a storage target may use beyond its own configuration. See `Security.storagePolicy`. */
export interface StoragePolicy {
  allowLocalCredentials: boolean
  allowAnyHostKey: boolean
  allowPrivateNetworks: boolean
  allowLoopback: boolean
  allowExternalPaths: boolean
}

/** A framing setting as the admin area edits it. */
export interface FramingSettings {
  mode: string
  origins: string[]
}

/** The headers one HTML document is sent with, and the nonce its scripts carry (null for none). */
export interface DocumentPolicy {
  headers: Record<string, string>
  nonce: string | null
}

/**
 * The security headers of the app's document, from the framing setting and the policy as composed.
 *
 * Framing is `X-Frame-Options` for nobody and the wiki itself, exactly as it always was, and an
 * enforced `frame-ancestors` for a list of origins (`framingDirective`). A browser ignores
 * `frame-ancestors` in a report-only policy, so it goes in the enforced header in either mode. With
 * the policy off and no list of origins there is no `Content-Security-Policy` header at all, which
 * is what an installation that never turned the policy on has always sent.
 */
function assembleHeaders(
  framing: FramingSettings,
  mode: string,
  policy: string | null
): Record<string, string> {
  const headers: Record<string, string> = {}
  const xFrameOptions = framingXFrameOptions(framing)
  if (xFrameOptions) {
    headers['X-Frame-Options'] = xFrameOptions
  }
  const enforced = [framingDirective(framing), mode === 'ENFORCE' ? policy : null].filter(Boolean)
  if (enforced.length > 0) {
    headers['Content-Security-Policy'] = enforced.join('; ')
  }
  if (policy && mode === 'REPORT_ONLY') {
    headers['Content-Security-Policy-Report-Only'] = policy
  }
  return headers
}

/** A proxy setting as a client sent it, in the one form it is stored in. */
function normalizeProxyTrust(trust: any): ProxyTrust {
  return {
    mode: String(trust?.mode ?? ''),
    addresses: [
      ...new Set(
        (Array.isArray(trust?.addresses) ? trust.addresses : [])
          .map((entry: unknown) => String(entry).trim())
          .filter(Boolean)
      )
    ] as string[],
    hops: Number(trust?.hops ?? 1),
    cloudflare: trust?.mode === 'ADDRESSES' && trust.cloudflare === true
  }
}

/**
 * Security model
 *
 * The admin area's security view, which is exactly the `security` settings blob. Saving does not mean
 * the same thing for all of it, which is why the view marks the restart per option rather than once
 * at the top: the referrer policy, HSTS and CORS are read by the `Security` section of `index.ts` when
 * the HTTP server starts, and `uploadMaxFileSize` by the upload route's body limit when it is
 * registered, so those take effect on the next restart. The Content-Security-Policy and the framing
 * setting (`documentPolicy`), `proxyTrust`, `trustForwardedHost`, `refuseUnknownHostnames`,
 * `rateLimits`, `forceAssetDownload`, `privateFetchAllowList`, the storage settings (`storagePolicy`) and the webhook settings
 * (`webhookPolicy` in `models/hooks.ts`) are read per request or per operation and apply as soon as
 * they are saved.
 */
class Security {
  /**
   * The security configuration as the admin area expects it
   */
  getConfig(): Record<string, any> {
    const security = WIKI.config.security ?? {}
    const config: Record<string, any> = {}
    for (const field of SECURITY_FIELDS) {
      config[field] = security[field]
    }
    return config
  }

  /**
   * Keep only the fields this model owns, dropping anything else a client sends
   */
  pickFields(body: Record<string, any>): Record<string, any> {
    const patch: Record<string, any> = {}
    for (const field of SECURITY_FIELDS) {
      if (body[field] !== undefined) {
        patch[field] = body[field]
      }
    }
    if (patch.csp !== undefined) {
      patch.csp = {
        mode: patch.csp?.mode,
        directives: normalizeCspDirectives(patch.csp?.directives)
      }
    }
    if (patch.framing !== undefined) {
      patch.framing = {
        mode: patch.framing?.mode,
        origins: [
          ...new Set(
            (Array.isArray(patch.framing?.origins) ? patch.framing.origins : [])
              .map((entry: unknown) => normalizeFramingOrigin(String(entry)))
              .filter(Boolean)
          )
        ]
      }
    }
    if (patch.proxyTrust !== undefined) {
      patch.proxyTrust = normalizeProxyTrust(patch.proxyTrust)
    }
    if (patch.rateLimits !== undefined) {
      // -> Each limit is replaced whole, and one that is left out stays as it is
      patch.rateLimits = {
        ...this.getConfig().rateLimits,
        ...mapValues(pick(patch.rateLimits ?? {}, RATE_LIMIT_NAMES), (limit: any) => ({
          isEnabled: limit?.isEnabled,
          max: limit?.max,
          window: `${limit?.window ?? ''}`.trim(),
          ban: `${limit?.ban ?? ''}`.trim()
        }))
      }
    }
    if (Array.isArray(patch.privateFetchAllowList)) {
      // -> Normalised on the way in, so what is stored is exactly what `validate` checked
      patch.privateFetchAllowList = [
        ...new Set(patch.privateFetchAllowList.map((entry: unknown) => String(entry).trim()))
      ].filter(Boolean)
    }
    return patch
  }

  /**
   * Check a patch against the settings it will end up merged with.
   *
   * Merged rather than in isolation, because these fields constrain each other: turning CSP on with
   * no directives, or picking the hostname whitelist mode without hostnames, would store a setting
   * that quietly does nothing.
   *
   * @returns The reason it is invalid, or null when it is fine
   */
  validate(patch: Record<string, any>): string | null {
    const merged = { ...this.getConfig(), ...patch }

    if (!CORS_MODES.includes(merged.corsMode)) {
      return `"${merged.corsMode}" is not a valid CORS mode.`
    }
    if (merged.corsMode === 'REGEX') {
      try {
        new RegExp(merged.corsConfig ?? '')
      } catch (err: any) {
        return `The CORS regex pattern is invalid: ${err.message}`
      }
    }
    if (merged.corsMode === 'HOSTNAMES') {
      const entries = corsWhitelistEntries(merged.corsConfig)
      if (entries.length < 1) {
        return 'The hostname whitelist mode needs at least one hostname.'
      }
      // -> Only a whitelist being changed, as for the policy below: an entry saved before this was
      //    checked is no reason to refuse an unrelated setting
      const current = this.getConfig()
      if (merged.corsMode !== current.corsMode || merged.corsConfig !== current.corsConfig) {
        const badEntry = entries.find((entry) => !corsWhitelistOrigin(entry))
        if (badEntry) {
          return `'${badEntry}' is not a hostname such as app.example.com or an origin such as https://app.example.com. Paths and wildcards are not supported.`
        }
      }
    }

    const csp = merged.csp ?? {}
    if (!CSP_MODES.includes(csp.mode)) {
      return `"${csp.mode}" is not a valid Content-Security-Policy mode.`
    }
    // -> Only a policy being changed is held to these rules. One carried over from an upgrade may hold
    //    what a browser ignores in silence (a directive it does not know) and was sent that way
    //    before; it is no reason to refuse saving an unrelated setting on the same screen
    if (!isEqual(csp.directives ?? {}, this.getConfig().csp?.directives ?? {})) {
      const invalidPolicy = validateCspDirectives(csp.directives ?? {})
      if (invalidPolicy) {
        return invalidPolicy
      }
    }
    if (csp.mode !== 'OFF' && Object.keys(csp.directives ?? {}).length < 1) {
      return 'A Content-Security-Policy needs at least one directive.'
    }

    const framing = merged.framing ?? {}
    if (!FRAMING_MODES.includes(framing.mode)) {
      return `"${framing.mode}" is not a valid framing mode.`
    }
    const badOrigin = (framing.origins ?? []).find((origin: string) => !isFramingOrigin(origin))
    if (badOrigin) {
      return `'${badOrigin}' is not an origin such as https://intranet.example.com or https://*.example.com.`
    }
    if (framing.mode === 'ORIGINS' && (framing.origins ?? []).length < 1) {
      return 'Allowing specific origins to embed the wiki needs at least one origin.'
    }

    const badRange = (merged.privateFetchAllowList ?? []).find(
      (entry: string) => !parseIpRange(entry)
    )
    if (badRange) {
      return `'${badRange}' is not an IP address or CIDR range, e.g. 10.0.0.5 or 10.0.0.0/24.`
    }

    const badProxies = proxyTrustRefusal(merged.proxyTrust)
    if (badProxies) {
      return badProxies
    }
    // -> Kept by an installation that was upgraded with it, and not to be gone back to once left
    if (merged.proxyTrust.mode === 'ALL' && this.getConfig().proxyTrust?.mode !== 'ALL') {
      return 'Trusting every proxy lets any visitor choose the address the wiki sees them at, so it can no longer be turned on. List the addresses of your proxies, or say how many there are.'
    }

    if (merged.enforceHsts && !(merged.hstsDuration > 0)) {
      return 'Enforcing HSTS needs a duration greater than zero.'
    }

    for (const name of RATE_LIMIT_NAMES) {
      const limit: RateLimitSettings = merged.rateLimits[name]
      if (!limit.isEnabled) {
        continue
      }
      if (!Number.isInteger(limit.max) || limit.max < 1) {
        return `The maximum of the limit on ${RATE_LIMITS[name]} must be greater than zero.`
      }
      for (const [field, label] of [
        ['window', 'time window'],
        ['ban', 'ban duration']
      ] as const) {
        const seconds = durationToSeconds(limit[field], 0)
        if (seconds < 1 || seconds > RATE_LIMIT_MAX_SECONDS) {
          return `The ${label} of the limit on ${RATE_LIMITS[name]} must be a duration such as 30s, 15m, 2h or 1d, of a year at most.`
        }
      }
    }

    return null
  }

  /**
   * What each feature of a site needs from the policy, the wiki's own needs first. See
   * `WIKI_REQUIREMENTS`, `analytics.cspSourcesFor`, `comments.cspSourcesFor` and
   * `blocks.cspSourcesFor`.
   */
  async requirementsFor(siteId: string): Promise<CspRequirement[]> {
    const comments = WIKI.models.comments.cspSourcesFor(siteId)
    return [
      { kind: 'wiki', key: 'wiki', title: 'Wiki.js', sources: WIKI_REQUIREMENTS },
      ...WIKI.models.analytics
        .cspSourcesFor(siteId)
        .map((entry) => ({ kind: 'analytics' as const, ...entry })),
      ...(comments ? [{ kind: 'comments' as const, ...comments }] : []),
      ...(await WIKI.models.blocks.cspSourcesFor(siteId)).map((entry) => ({
        kind: 'block' as const,
        ...entry
      }))
    ]
  }

  /** `requirementsFor`, held per site for `REQUIREMENTS_TTL_MS`. */
  private requirementsCache = new Map<string, { at: number; value: Promise<CspDirectives> }>()

  private cachedRequirements(siteId: string): Promise<CspDirectives> {
    const now = performance.now()
    const cached = this.requirementsCache.get(siteId)
    if (cached && now - cached.at < REQUIREMENTS_TTL_MS) {
      return cached.value
    }
    const value = this.requirementsFor(siteId).then((found) =>
      combineSources(found.map((entry) => entry.sources))
    )
    // -> A failed read is not held: the next document asks again
    value.catch(() => this.requirementsCache.delete(siteId))
    this.requirementsCache.set(siteId, { at: now, value })
    return value
  }

  /**
   * The policy that goes out, as header values: the administrator's directives with the site's
   * requirements added and the report endpoint appended. Null when the mode is `OFF`.
   */
  composePolicy(
    csp: CspSettings,
    requirements: CspDirectives,
    nonce: string | null
  ): string | null {
    if (csp.mode !== 'ENFORCE' && csp.mode !== 'REPORT_ONLY') {
      return null
    }
    const directives = withRequirements(csp.directives ?? {}, requirements, nonce)
    directives['report-uri'] = [...(directives['report-uri'] ?? []), CSP_REPORT_PATH]
    return serializeCspPolicy(directives)
  }

  /**
   * The security headers of one HTML document the app shell is served as — see `assembleHeaders`.
   * A nonce is made only when a policy is sent, and is fresh per response: it is what lets the
   * scripts the document carries run without allowing inline script to anything an attacker could
   * inject.
   */
  async documentPolicy(siteId: string | undefined): Promise<DocumentPolicy> {
    const security = WIKI.config.security ?? {}
    const framing: FramingSettings = security.framing ?? { mode: 'NONE', origins: [] }
    const csp: CspSettings = security.csp ?? { mode: 'OFF', directives: {} }
    let nonce: string | null = null
    let policy: string | null = null
    if (csp.mode === 'ENFORCE' || csp.mode === 'REPORT_ONLY') {
      nonce = crypto.randomBytes(18).toString('base64')
      let requirements = combineSources([WIKI_REQUIREMENTS])
      if (siteId) {
        try {
          requirements = await this.cachedRequirements(siteId)
        } catch (err: any) {
          // -> The wiki's own needs alone: a feature may be blocked, but the interface still loads
          WIKI.logger.warn(`Cannot read what the site's features need from the CSP: ${err.message}`)
        }
      }
      policy = this.composePolicy(csp, requirements, nonce)
    }
    return { headers: assembleHeaders(framing, csp.mode, policy), nonce }
  }

  /**
   * The security headers of a data room's document, `/p/<key>`.
   *
   * What the wiki itself needs and nothing more, always enforced and regardless of what the site's own
   * policy says or whether it has one: an analytics provider, a comment widget or a block that loads
   * from somewhere else has no business in a data room, and this is what holds even if a document in
   * it finds a way to ask. No `report-uri`, since a report carries the address into `cspReports`.
   * Never framed, not even where the wiki otherwise may be.
   */
  dataRoomPolicy(): DocumentPolicy {
    const nonce = crypto.randomBytes(18).toString('base64')
    const directives = withRequirements(
      {
        'default-src': ["'none'"],
        'object-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        ...mapValues(WIKI_REQUIREMENTS, () => ["'none'"])
      },
      WIKI_REQUIREMENTS,
      nonce
    )
    return {
      headers: {
        'Content-Security-Policy': serializeCspPolicy(directives),
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer'
      },
      nonce
    }
  }

  /**
   * The framing headers of any response other than the app shell's document, which sends its own
   * (`documentPolicy`) — applied by the `onSend` hook in `index.ts`.
   *
   * `X-Frame-Options` on every response, as helmet always sent it, unless the response set one.
   * `frame-ancestors` only for a list of origins and only on an HTML document, since only a document
   * is framed: added to a policy the response already carries (an asset's sandbox) rather than
   * replacing it. The full policy is the app's alone — its nonce is only ever in the app's document —
   * so a renderer host page or a SAML sign-in form gets framing and nothing more.
   */
  responseFramingHeaders(
    contentType: string,
    existingPolicy: string | null
  ): Record<string, string> {
    const framing: FramingSettings = WIKI.config.security?.framing ?? { mode: 'NONE', origins: [] }
    const headers: Record<string, string> = {}
    const xFrameOptions = framingXFrameOptions(framing)
    if (xFrameOptions) {
      headers['X-Frame-Options'] = xFrameOptions
    }
    const directive = framingDirective(framing)
    if (
      directive &&
      contentType.startsWith('text/html') &&
      !/frame-ancestors/i.test(existingPolicy ?? '')
    ) {
      headers['Content-Security-Policy'] = existingPolicy
        ? `${existingPolicy}; ${directive}`
        : directive
    }
    return headers
  }

  /**
   * What a draft policy would send on each site, and what each site's features add to it — the admin
   * area's preview, asked of settings that are not saved yet. Read fresh rather than from the cache,
   * since the point is to see what is true now. The nonce is shown as a placeholder.
   */
  async previewPolicy(csp: CspSettings, framing: FramingSettings) {
    const sites = Object.values(WIKI.sites ?? {}) as Array<{
      id: string
      hostname: string
      config?: { title?: string }
    }>
    return Promise.all(
      sites.map(async (site) => {
        const requirements = await this.requirementsFor(site.id)
        const policy = this.composePolicy(
          csp,
          combineSources(requirements.map((entry) => entry.sources)),
          '…'
        )
        const headers = assembleHeaders(framing, csp.mode, policy)
        return {
          id: site.id,
          title: site.config?.title || site.hostname,
          hostname: site.hostname,
          requirements,
          xFrameOptions: headers['X-Frame-Options'] ?? '',
          header: headers['Content-Security-Policy'] ?? '',
          reportOnlyHeader: headers['Content-Security-Policy-Report-Only'] ?? ''
        }
      })
    )
  }

  /**
   * Save a validated patch.
   *
   * @returns Whether the settings were saved
   */
  async updateConfig(patch: Record<string, any>): Promise<boolean> {
    const previousSecurity = WIKI.config.security
    WIKI.config.security = { ...previousSecurity, ...patch }

    if (!(await WIKI.configSvc.saveToDb(['security']))) {
      WIKI.config.security = previousSecurity
      return false
    }
    this.requirementsCache.clear()
    return true
  }

  /**
   * Download the addresses Cloudflare connects from, and have every instance use them.
   *
   * Contacts Cloudflare, so only to be called for a wiki that has it selected as a proxy, or an
   * administrator asking for it. Kept apart from the `security` blob, which is written whole: a
   * scheduled run would otherwise undo a change being saved on another instance.
   *
   * @throws When offline mode is on, or the list cannot be downloaded. The one in use then stays
   */
  async refreshCloudflareRanges(): Promise<void> {
    if (WIKI.config.offline) {
      throw new CustomError(
        'cloudflareOffline',
        'Wiki.js is in offline mode and cannot reach Cloudflare.'
      )
    }
    const previous = WIKI.config.cloudflare
    WIKI.config.cloudflare = {
      ranges: await fetchCloudflareRanges(),
      updatedAt: Temporal.Now.instant().toString({ smallestUnit: 'millisecond' })
    }
    if (!(await WIKI.configSvc.saveToDb(['cloudflare']))) {
      WIKI.config.cloudflare = previous
      throw new Error('The Cloudflare address ranges could not be saved.')
    }
    WIKI.logger.info(
      `Cloudflare address ranges: ${WIKI.config.cloudflare.ranges.length} [ UPDATED ]`
    )
  }

  /**
   * The non-public addresses a URL the wiki was handed may still be fetched from, as single
   * addresses or CIDR ranges — `fetchPublic`'s `allow`. Empty, the default, allows none, so only the
   * public internet is reached: such a URL comes from a claim the person signing in may be able to
   * edit (an identity provider's picture) or from content somebody else wrote (an image an import
   * copies). It is for a provider or an old server inside the wiki's own network.
   */
  privateFetchAllowList(): string[] {
    const list = WIKI.config.security?.privateFetchAllowList
    return Array.isArray(list)
      ? list.filter((entry: unknown) => typeof entry === 'string' && entry.length > 0)
      : []
  }
  /**
   * What a storage target may use beyond what is entered in its own configuration. Each is off by
   * default, and the operator's to turn on: these settings take `manage:system`, while a target is
   * configured with `manage:storage`, so whoever configures a target cannot widen its reach.
   *
   * - `allowLocalCredentials`: a target left without credentials connects as this server — an IAM
   *   role, a workload or managed identity, the SDKs' environment variables and credential files,
   *   and for git the server's own SSH keys, agent, ssh config and credential helpers, plus a key read
   *   from a file path. Even then such a target connects only to its provider's own endpoint, since
   *   its token would otherwise go wherever the endpoint field points.
   * - `allowPrivateNetworks`: a host the target is given may resolve to a private address (RFC 1918,
   *   CGNAT, unique local IPv6). See `classifyOutboundAddress`.
   * - `allowLoopback`: a host may resolve to this machine.
   * - `allowExternalPaths`: a folder a target writes into may be outside the data directory. See
   *   `storage.checkLocalPath`.
   * - `allowAnyHostKey`: a git or SFTP target may be set to connect without checking the server's SSH
   *   host key. Whoever configures a target is never shown its password, and could otherwise have it
   *   sent to a server answering in place of the real one. See `storage.trustedHostKeys`.
   *
   * A cloud metadata service is never reachable, regardless of what these are set to.
   */
  storagePolicy(): StoragePolicy {
    const security = WIKI.config.security ?? {}
    return {
      allowLocalCredentials: security.storageAllowLocalCredentials === true,
      allowPrivateNetworks: security.storageAllowPrivateNetworks === true,
      allowLoopback: security.storageAllowLoopback === true,
      allowExternalPaths: security.storageAllowExternalPaths === true,
      allowAnyHostKey: security.storageAllowAnyHostKey === true
    }
  }
}

export const security = new Security()
