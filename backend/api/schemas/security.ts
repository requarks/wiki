import type { FastifyInstance } from 'fastify'
import { CORS_MODES } from '../../helpers/security.ts'
import { CSP_MODES, FRAMING_MODES } from '../../helpers/csp.ts'
import { RATE_LIMIT_NAMES } from '../../helpers/rateLimit.ts'
import { MAX_PROXY_HOPS, PROXY_TRUST_MODES } from '../../helpers/requestTrust.ts'
import type { RateLimitName } from '../../helpers/rateLimit.ts'

const RATE_LIMIT_DESCRIPTIONS: Record<RateLimitName, string> = {
  auth: 'Signing in, second factors, password changes from the login screen, passkey ceremonies, page unlocks and entering a data room. Per client address (an IPv6 client by its /64 network), one count for all of them.',
  tfaAccount: '2FA codes tried on one account at login, regardless of where from.',
  dataRoomPassword: 'Passwords tried on one data room link, regardless of where from.',
  dataRoomChange:
    'Changes made in a data room through the API or an AI assistant. Per member, or per link for external people.',
  dataRoomRewrite:
    'File renames and restored recovery copies in a data room. Per member, or per link for external people.',
  pageRender: 'Asking for a page to be rendered again. Per user; `manage:system` is exempt.',
  suggestion:
    'Edit suggestions submitted on a site. Per account, or per client address for a guest; a reviewer of the page is exempt.',
  assistantWrite: 'Pages written through the MCP server. Per user; `manage:system` is exempt.',
  oauthRegistration: 'OAuth clients registering themselves. Per client address.'
}

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * CSP SETTINGS - The Content-Security-Policy as the admin area edits it
   */
  app.addSchema({
    $id: 'CspSettings',
    type: 'object',
    required: ['mode', 'directives'],
    properties: {
      mode: {
        type: 'string',
        enum: CSP_MODES,
        description:
          '`REPORT_ONLY` sends the policy as `Content-Security-Policy-Report-Only`: nothing is blocked, and what would have been is reported. Applies at once, to the next document served.'
      },
      directives: {
        type: 'object',
        maxProperties: 32,
        additionalProperties: {
          type: 'array',
          maxItems: 100,
          items: { type: 'string', maxLength: 512 }
        },
        description:
          'Directive name to its sources, e.g. `{ "img-src": ["\'self\'", "https:"] }`. What the wiki\'s own features need is added to it per site as it is sent, where the policy restricts the resource concerned. `frame-ancestors` is the framing setting\'s and `report-to` is not supported.'
      }
    }
  })

  /**
   * FRAMING SETTINGS - Who may embed the wiki's documents in a frame
   */
  app.addSchema({
    $id: 'FramingSettings',
    type: 'object',
    required: ['mode', 'origins'],
    properties: {
      mode: {
        type: 'string',
        enum: FRAMING_MODES,
        description:
          "Applies regardless of what the CSP mode is. `NONE` is `X-Frame-Options: DENY` and `SELF` is `SAMEORIGIN`, on every response as before. `ORIGINS` is `frame-ancestors 'self'` plus `origins` on HTML documents, and no `X-Frame-Options`, which cannot express a list. Applies at once."
      },
      origins: {
        type: 'array',
        maxItems: 50,
        items: { type: 'string', maxLength: 255 },
        description:
          'CSP host or scheme sources, such as `https://intranet.example.com` or `https://*.example.com`.'
      }
    }
  })

  /**
   * PROXY TRUST - Which reverse proxies are believed about a request
   */
  app.addSchema({
    $id: 'ProxyTrust',
    type: 'object',
    required: ['mode'],
    properties: {
      mode: {
        type: 'string',
        enum: PROXY_TRUST_MODES,
        description:
          'Which proxies are believed about where a request came from (`X-Forwarded-For`, `X-Forwarded-Proto`). `NONE` ignores the headers. `ADDRESSES` believes the listed proxies: the client is the first address, from the connection outwards, that is not one of them. `HOPS` believes that many proxies, regardless of their addresses, and is only safe where nothing can reach the wiki around them. `ALL` believes everything, so a client can choose its own address: an installation upgraded with it keeps it, and it cannot be chosen otherwise. Applies at once.'
      },
      addresses: {
        type: 'array',
        maxItems: 100,
        items: { type: 'string', maxLength: 64 },
        description:
          'For `ADDRESSES`: the proxies, as single addresses or CIDR subnets (`10.0.0.5`, `10.0.0.0/24`, `fd00::/8`). Anybody at a listed address can choose the address the wiki sees them at.'
      },
      hops: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_PROXY_HOPS,
        description: 'For `HOPS`: how many proxies are in front of the wiki.'
      },
      cloudflare: {
        type: 'boolean',
        description:
          'For `ADDRESSES`: whether Cloudflare is believed as well, at the addresses it publishes, on top of the listed ones. While it is, the wiki downloads that list from Cloudflare once a day. Off when left out.'
      }
    }
  })

  /**
   * CLOUDFLARE RANGES - The addresses Cloudflare connects from
   */
  app.addSchema({
    $id: 'CloudflareRanges',
    type: 'object',
    properties: {
      ranges: {
        type: 'array',
        items: { type: 'string' },
        description: 'The ranges in use, as CIDR subnets.'
      },
      updatedAt: {
        type: ['string', 'null'],
        format: 'date-time',
        description:
          'When they were last downloaded from Cloudflare. Null while the list is the one that came with this version of Wiki.js.'
      }
    }
  })

  /**
   * RATE LIMIT SETTINGS - One of the limits in `rateLimits`
   */
  app.addSchema({
    $id: 'RateLimitSettings',
    type: 'object',
    required: ['isEnabled', 'max', 'window', 'ban'],
    properties: {
      isEnabled: {
        type: 'boolean',
        description: 'Off, nothing is counted and nothing refused.'
      },
      max: {
        type: 'integer',
        minimum: 1,
        maximum: 1_000_000,
        description:
          'How many are allowed within the window. The one that exceeds it earns the ban.'
      },
      window: {
        type: 'string',
        maxLength: 16,
        description:
          'How long they are counted over, as a duration — e.g. `30s`, `5m`, `2h`, `1d`. A year at most.'
      },
      ban: {
        type: 'string',
        maxLength: 16,
        description:
          'How long a client is refused for once it goes over, as a duration. Attempts made while banned do not extend it. A year at most.'
      }
    }
  })

  /**
   * SECURITY CONFIG - Used both ways: as the response, and as a partial update body
   */
  app.addSchema({
    $id: 'SecurityConfig',
    type: 'object',
    properties: {
      corsMode: {
        type: 'string',
        enum: CORS_MODES,
        description:
          '`OFF` sends no CORS headers at all, i.e. same-origin only. `REFLECT` echoes the request origin back.'
      },
      corsConfig: {
        type: 'string',
        maxLength: 8192,
        description:
          'Hostnames or origins, one per line or comma-separated, for `HOSTNAMES` mode, a hostname alone standing for `https://` only; a regular expression for `REGEX` mode, tested against the full origin. Ignored otherwise.'
      },
      csp: { $ref: 'CspSettings#' },
      framing: { $ref: 'FramingSettings#' },
      enforceHsts: {
        type: 'boolean'
      },
      hstsDuration: {
        type: 'integer',
        minimum: 0,
        description: 'Seconds. Must be greater than zero when HSTS is enforced.'
      },
      enforceSameOriginReferrerPolicy: {
        type: 'boolean',
        description: '`Referrer-Policy: same-origin` when on, `no-referrer` when off.'
      },
      disallowOpenRedirect: {
        type: 'boolean',
        description: 'Stored, but nothing redirects on user input yet.'
      },
      forceAssetDownload: {
        type: 'boolean',
        description:
          "Whether every asset but an image is sent as a download (`Content-Disposition: attachment`) rather than opened in the browser. Either way every asset is served under a sandboxing Content-Security-Policy, PDFs excepted, so that one opened in place runs nothing in the wiki's origin."
      },
      proxyTrust: { $ref: 'ProxyTrust#' },
      trustForwardedHost: {
        type: 'boolean',
        description:
          'Whether a proxy trusted by `proxyTrust` is also believed about the hostname the wiki was asked for (`X-Forwarded-Host`). Only for a proxy that sets or overwrites the header: one that passes it on lets a client name any hostname. Off by default. Applies at once.'
      },
      refuseUnknownHostnames: {
        type: 'boolean',
        description:
          'Whether the REST API answers 404 at a hostname no site is configured with, unless the request carries a valid API key or personal access token. Protects a wiki only its visitors can reach from pages on other domains (DNS rebinding). Changes nothing while a site has the catch-all hostname `*`, and needs a reverse proxy to pass the original `Host` on. On for a new installation. Applies at once.'
      },
      privateFetchAllowList: {
        type: 'array',
        maxItems: 100,
        items: { type: 'string', maxLength: 64 },
        description:
          'Non-public addresses the wiki may still reach when it downloads a URL it was handed — an identity provider’s picture, an image the HedgeDoc import copies — as single addresses or CIDR subnets (`10.0.0.5`, `10.0.0.0/24`, `fd00::/8`). EMPTY — the default — allows none: only the public internet is reached, since such a URL comes from a claim or content somebody else controls. Applies at once.'
      },
      storageAllowLocalCredentials: {
        type: 'boolean',
        description:
          'Whether a storage target left without credentials may connect as this server: an IAM role, a workload or managed identity, the AWS / Google / Azure SDK environment variables and credential files, and for a git target the server’s own SSH keys, SSH agent, ssh config and git credential helpers, plus a private key read from a file path. Such a target still connects only to its provider’s own endpoint, never to a custom one. Off — the default — every credential has to be entered in the target’s configuration. Applies at once.'
      },
      storageAllowPrivateNetworks: {
        type: 'boolean',
        description:
          'Whether a storage target may connect to a private address — `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `fc00::/7` and the other ranges that are not on the public internet — such as a MinIO, Git or SFTP server inside the wiki’s own network. Loopback is `storageAllowLoopback`. A cloud metadata service (`169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254`, `100.100.100.200`, …) is never reachable. Off by default. Applies at once.'
      },
      storageAllowLoopback: {
        type: 'boolean',
        description:
          'Whether a storage target may connect to this machine itself: `127.0.0.0/8`, `::1` and `0.0.0.0`. Off by default. Applies at once.'
      },
      storageAllowExternalPaths: {
        type: 'boolean',
        description:
          'Whether a folder a storage target writes into — a Local Disk target’s path, a git target’s working copy — may be anywhere on this server rather than a folder of its own inside the data directory. Even on, it may not be the wiki’s installation folder or anything inside it but the data directory, nor contain the data directory, and two targets may not share a folder. Off by default. Applies at once.'
      },
      storageAllowAnyHostKey: {
        type: 'boolean',
        description:
          'Whether a git or SFTP storage target may be set to accept any SSH host key, i.e. to connect without checking that the server is the one it was before. Whoever answers in the server’s place is then sent the target’s content and, with password authentication, its password. Off, a target cannot be set to, and one that already is refuses to connect. Off by default. Applies at once.'
      },
      webhookAllowPrivateNetworks: {
        type: 'boolean',
        description:
          'Whether a webhook may be delivered to a private address — `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `fc00::/7` and the other ranges that are not on the public internet — such as an automation or chat server inside the wiki’s own network. Loopback is `webhookAllowLoopback`. A cloud metadata service (`169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254`, `100.100.100.200`, …) is never reachable. Off by default. Applies at once.'
      },
      webhookAllowLoopback: {
        type: 'boolean',
        description:
          'Whether a webhook may be delivered to this machine itself: `127.0.0.0/8`, `::1` and `0.0.0.0`. Off by default. Applies at once.'
      },
      uploadMaxFileSize: {
        type: 'integer',
        minimum: 1,
        description: 'Bytes. Stored, but there is no upload endpoint yet.'
      },
      uploadMaxFiles: {
        type: 'integer',
        minimum: 1,
        description: 'Stored, but there is no upload endpoint yet.'
      },
      uploadScanSVG: {
        type: 'boolean',
        description:
          'Whether an uploaded SVG is sanitized before it is stored: scripts, event handlers, embedded HTML and script links are taken out, and only elements and attributes that draw are kept. Applies to every asset upload, the images added to live notes and the logo, favicon and login background of a site included — and to a file renamed to `.svg`, and to one imported from a storage target or a backup.'
      },
      rateLimits: {
        type: 'object',
        properties: Object.fromEntries(
          RATE_LIMIT_NAMES.map((name) => [
            name,
            { $ref: 'RateLimitSettings#', description: RATE_LIMIT_DESCRIPTIONS[name] }
          ])
        ),
        description:
          'How often something may be done, counted in the database so that a limit holds across instances. In an update, a limit that is left out stays as it is. Applies at once.'
      }
    }
  })
}
