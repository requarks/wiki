import { existsSync } from 'node:fs'
import os from 'node:os'
import { filesize } from 'filesize'
import { isNil } from 'es-toolkit/predicate'
import { gte, sql } from 'drizzle-orm'
import {
  groups as groupsTable,
  hooks as hooksTable,
  pages as pagesTable,
  tags as tagsTable,
  users as usersTable
} from '../db/schema.ts'
import { describeInstanceKey } from '../core/dataRoomKeys.ts'
import maintenance from '../core/maintenance.ts'
import { audit } from '../helpers/audit.ts'
import { requestUserId } from '../helpers/requester.ts'
import { cloudflareRanges } from '../helpers/cloudflare.ts'
import { CustomError } from '../helpers/common.ts'
import { CONTENT_FIXES } from '../helpers/contentFixes.ts'
import { isImageEditingAvailable } from '../helpers/images.ts'
import { isServedHostname, seenUnder } from '../helpers/requestTrust.ts'
import type { ContentFix } from '../helpers/contentFixes.ts'
import type { ProxyTrust } from '../helpers/requestTrust.ts'
import { actorFrom, userRequired } from './pages.ts'
import { COMMENT_MAX_LENGTH, COMMENT_MIN_LENGTH, HANDLE_PATTERN } from '../models/comments.ts'
import type { DatedCommentInput } from '../models/comments.ts'
import { SAMPLE_ACCOUNT_DOMAIN } from '../models/users.ts'
import { PAGE_PROBLEM_CHECKS } from '../models/pageProblems.ts'
import { purgeTimeframes } from '../models/pageHistory.ts'
import { FALLBACK_DICTIONARY } from '../models/search.ts'
import type { PurgeTimeframe } from '../models/pageHistory.ts'
import type { FastifyInstance } from 'fastify'

/** The fixes a Check and Fix Content run may be asked for — see `helpers/contentFixes.ts`. */
const CONTENT_FIXES_SCHEMA = {
  type: 'array',
  items: { type: 'string', enum: [...CONTENT_FIXES] },
  minItems: 1,
  uniqueItems: true
}

/**
 * The tag the admin area's Generate Sample Content puts on every page it writes, and the only thing
 * Purge Sample Content goes looking for.
 *
 * **Also written in `frontend/src/helpers/sampleContent.js`**, which is what does the generating —
 * the three workspaces share no package, so the two have to be kept in step by hand. Changing one
 * without the other leaves content that nothing will clean up.
 */
const SAMPLE_CONTENT_TAG = 'test'

/** The Cloudflare ranges in use, as the API answers with them. */
function currentCloudflareRanges() {
  return { ranges: cloudflareRanges(), updatedAt: WIKI.config.cloudflare.updatedAt }
}

/** One comment of the sample discussion, as `POST /sample-content/comments` takes it. */
interface SampleComment {
  author?: string
  guestName?: string
  content: string
  createdAt: string
  editedAt?: string
}

/** The JSON Schema of a {@link SampleComment}, shared by the comments that start a thread and their replies. */
const sampleCommentProperties = {
  author: {
    type: 'string',
    pattern: HANDLE_PATTERN.source,
    description: 'The handle of one of `authors`. Leave out, and give `guestName`, for a guest.'
  },
  guestName: {
    type: 'string',
    minLength: 1,
    maxLength: 255,
    description: 'The name a guest comment is posted under.'
  },
  content: {
    type: 'string',
    minLength: COMMENT_MIN_LENGTH,
    maxLength: COMMENT_MAX_LENGTH
  },
  createdAt: {
    type: 'string',
    format: 'date-time'
  },
  editedAt: {
    type: 'string',
    format: 'date-time',
    description: 'When it was last changed, for a comment that is to read as edited.'
  }
} as const

/**
 * Every instance connected to this database, with how it is using the connection pool.
 *
 * There is no instance registry: an instance is only known by the connections it holds, which it
 * labels `Wiki.js - <instance id>:<purpose>`. Two of those purposes hold a listener rather than
 * doing query work, so they are counted apart.
 *
 * A management CLI command connects under the same label, as `cli-<pid>` (`boot()` in `cli.ts`), and is
 * left out: it is not an instance, and is gone when the command ends.
 *
 * Shared by the list route and the dashboard count, so that the number on the dashboard is the
 * number of rows the instances page shows.
 */
async function getInstances(): Promise<Record<string, any>[]> {
  const instRaw = await WIKI.db.execute(
    sql`
      SELECT usename, client_addr, application_name, backend_start, state_change
      FROM pg_stat_activity
      WHERE datname = ${WIKI.dbManager.dbName}
        AND application_name LIKE 'Wiki.js%'
        AND application_name !~ '^Wiki[.]js - cli-[0-9]+:'`
  )
  const insts: Record<string, any> = {}
  for (const inst of instRaw.rows as any[]) {
    const instId = inst.application_name.substring(10, 20)
    const conType = [':MAIN', ':WORKER'].some((ct) => inst.application_name.endsWith(ct))
      ? 'main'
      : 'sub'
    const backendStart = toInstantString(inst.backend_start)
    const stateChange = toInstantString(inst.state_change)
    const curInst = insts[instId] ?? {
      activeConnections: 0,
      activeListeners: 0,
      dbFirstSeen: null,
      dbLastSeen: null,
      ip: null
    }
    insts[instId] = {
      id: instId,
      activeConnections:
        conType === 'main' ? curInst.activeConnections + 1 : curInst.activeConnections,
      activeListeners: conType === 'sub' ? curInst.activeListeners + 1 : curInst.activeListeners,
      dbUser: inst.usename,
      dbFirstSeen: pickInstant(curInst.dbFirstSeen, backendStart, 'earliest'),
      dbLastSeen: pickInstant(curInst.dbLastSeen, stateChange, 'latest'),
      ip: inst.client_addr ?? curInst.ip
    }
  }
  return Object.values(insts)
}

/**
 * A `pg_stat_activity` timestamp as an ISO string, or null where postgres withheld it.
 *
 * Postgres returns the row of a session the querying role holds no stats privilege over (it is not
 * a member of that session's user, and lacks `pg_read_all_stats`) but nulls its timestamps and
 * address. That covers this instance's own connections when it logs in as one role and acts as
 * another (`ALTER ROLE … SET role`), a common least-privilege setup — the connection still counts.
 *
 * `db.execute()` with a raw SQL template returns timestamps as postgres-format strings
 * (`2026-07-25 13:17:36.230177+00`), which Temporal.Instant.from parses as-is, space separator and
 * hour-only offset included. Rendered with millisecond precision to match the rest of the codebase,
 * which is also what lets {@link pickInstant} compare them as strings.
 */
function toInstantString(value: string | null): string | null {
  return value ? Temporal.Instant.from(value).toString({ smallestUnit: 'millisecond' }) : null
}

/** Whether this process runs in a container, by the marks Docker, Podman and Kubernetes leave. */
const IS_CONTAINER =
  existsSync('/.dockerenv') ||
  existsSync('/run/.containerenv') ||
  Boolean(process.env.KUBERNETES_SERVICE_HOST)

/**
 * The memory this process may use, in bytes: the container's limit where there is one, and all of the
 * host's otherwise. `os.totalmem()` alone is the host's even in a container.
 */
function availableMemory(): number {
  // -> 0 where it cannot be told, and a number far above any real memory where there is no limit
  return Math.min(process.constrainedMemory() || Infinity, os.totalmem())
}

/**
 * How large and how busy the database is, and the last migration it had.
 *
 * Connections come from `pg_stat_database` rather than `pg_stat_activity`, which hides what the
 * sessions of other roles are from a role without `pg_read_all_stats`. They are counted across the whole
 * server, as `max_connections` is. The size is null for a role without the privilege to ask for it,
 * where asking anyway is an error.
 */
async function getDatabaseInfo() {
  const [stats, migrations] = await Promise.all([
    WIKI.db.execute(sql`
      SELECT
        CASE WHEN has_database_privilege(current_database(), 'CONNECT')
          THEN pg_database_size(current_database()) END AS size,
        (SELECT sum(numbackends) FROM pg_stat_database WHERE datid <> 0) AS connections,
        current_setting('max_connections') AS "maxConnections"
    `),
    WIKI.db.execute(sql`
      SELECT name, count(*) OVER () AS total
      FROM ${sql.identifier(WIKI.config.db.schema)}.migrations ORDER BY id DESC LIMIT 1
    `)
  ])
  const { size, connections, maxConnections } = stats.rows[0] as Record<string, string | null>
  return {
    size: size === null ? null : filesize(Number(size)),
    connections: Number(connections),
    maxConnections: Number(maxConnections),
    lastMigration: (migrations.rows[0]?.name as string | undefined) ?? null,
    // -> A count is a bigint, which the driver hands over as a string
    migrationsTotal: Number(migrations.rows[0]?.total ?? 0)
  }
}

/** The earlier or later of two ISO instants, either of which may be unknown. */
function pickInstant(
  a: string | null,
  b: string | null,
  which: 'earliest' | 'latest'
): string | null {
  if (!a || !b) {
    return a ?? b
  }
  return (which === 'earliest' ? a < b : a > b) ? a : b
}

/**
 * System API Routes
 */
async function routes(app: FastifyInstance) {
  /**
   * SYSTEM INFO
   */
  app.get(
    '/info',
    {
      config: {
        permissions: ['access:admin']
      },
      schema: {
        summary: 'System Info',
        tags: ['System'],
        response: {
          200: {
            description: 'System Info',
            type: 'object',
            properties: {
              assetsSize: {
                type: 'number',
                description: 'Combined size of every asset across all sites, in bytes.'
              },
              assetsTotal: {
                type: 'number',
                description: 'Assets across all sites.'
              },
              commentsTotal: {
                type: 'number',
                description:
                  'Comments across all sites, not counting the placeholders deleted comments leave behind.'
              },
              configFile: {
                type: 'string'
              },
              cpuCores: {
                type: 'number',
                description: 'Available to the wiki: a container’s CPU limit counts, rounded down.'
              },
              currentVersion: {
                type: 'string'
              },
              database: {
                type: 'object',
                description: 'Only for a caller holding `manage:system`.',
                properties: {
                  size: {
                    type: ['string', 'null'],
                    description: 'Null when the database role may not ask for it.'
                  },
                  connections: {
                    type: 'number',
                    description: 'Open on the whole database server, not only by the wiki.'
                  },
                  maxConnections: { type: 'number' },
                  lastMigration: { type: ['string', 'null'] },
                  migrationsTotal: {
                    type: 'number',
                    description: 'How many migrations have been applied to the database.'
                  }
                }
              },
              dataRoomsKey: {
                type: 'object',
                description:
                  'Which key data rooms are encrypted under, by id and never the key itself. As the instance answering sees it: each reads its own key file. Only for a caller holding `manage:system`.',
                properties: {
                  activeKeyId: {
                    type: 'string',
                    description: 'The start of the SHA-256 of the key.'
                  },
                  source: {
                    type: 'string',
                    enum: ['stored', 'supplied', 'missing'],
                    description:
                      '`stored` in the database, `supplied` through `DATA_ROOMS_KEY_FILE`, or `missing` from this server.'
                  },
                  pendingKeyId: {
                    type: ['string', 'null'],
                    description:
                      'The key this server was supplied with to use, while the wiki still uses another: `rotate-data-rooms-key` has not been run.'
                  }
                }
              },
              dbHost: {
                type: 'string'
              },
              dbVersion: {
                type: 'string'
              },
              groupsTotal: {
                type: 'number'
              },
              hostname: {
                type: 'string'
              },
              httpPort: {
                type: 'number'
              },
              instance: {
                type: 'object',
                description:
                  'The instance answering this request. Only for a caller holding `manage:system`.',
                properties: {
                  id: { type: 'string' },
                  startedAt: { type: 'string', format: 'date-time' },
                  memoryUsed: {
                    type: 'string',
                    description:
                      'Held by the process itself, worker threads included. Programs it starts, such as git or a browser, are not.'
                  }
                }
              },
              instancesTotal: {
                type: 'number',
                description: 'Instances currently connected to this database.'
              },
              isContainer: {
                type: 'boolean',
                description: 'Whether the instance answering runs in a container.'
              },
              isMailConfigured: {
                type: 'boolean'
              },
              isApiEnabled: {
                type: 'boolean',
                description: 'Whether API keys are accepted.'
              },
              isMetricsEnabled: {
                type: 'boolean',
                description: 'Whether the Prometheus metrics endpoint is turned on.'
              },
              isMCPEnabled: {
                type: 'boolean',
                description:
                  'Whether the Model Context Protocol server at `/_mcp` is turned on. A token is answered there only if `isApiEnabled` is also true, since an AI client arrives holding a personal access token.'
              },
              isScimEnabled: {
                type: 'boolean',
                description:
                  'Whether the SCIM provisioning endpoint is turned on. Note that it cannot authenticate anybody unless `isApiEnabled` is also true, since a connector arrives holding an API key.'
              },
              isSchedulerHealthy: {
                type: 'boolean',
                description:
                  'False when no instance has refreshed the scheduler cron lock recently, i.e. scheduled jobs are no longer being queued.'
              },
              latestVersion: {
                type: 'string'
              },
              latestVersionReleaseDate: {
                type: 'string',
                format: 'date-time'
              },
              liveNotesTotal: {
                type: 'number',
                description: 'Live notes across all sites.'
              },
              loginsPastDay: {
                type: 'number'
              },
              nodeVersion: {
                type: 'string'
              },
              operatingSystem: {
                type: 'string'
              },
              pagesTotal: {
                type: 'number'
              },
              platform: {
                type: 'string'
              },
              ramTotal: {
                type: 'string',
                description: 'Available to the wiki: a container’s memory limit, where it has one.'
              },
              tagsTotal: {
                type: 'number'
              },
              upgradeCapable: {
                type: 'boolean'
              },
              usersTotal: {
                type: 'number'
              },
              webhooksTotal: {
                type: 'number'
              },
              workingDirectory: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const assetsTotals = await WIKI.models.assets.totals()
      return {
        assetsSize: assetsTotals.bytes,
        assetsTotal: assetsTotals.count,
        commentsTotal: await WIKI.models.comments.countAll(),
        configFile: WIKI.configSvc.configFile,
        cpuCores: os.availableParallelism(),
        currentVersion: WIKI.version,
        // -> The rest of this route answers anybody in the admin area, who has no business with these
        ...(WIKI.models.groups.holdsSystemPermission(req) && {
          database: await getDatabaseInfo(),
          dataRoomsKey: describeInstanceKey(),
          instance: {
            id: WIKI.INSTANCE_ID,
            startedAt: WIKI.startedAt.toString({ smallestUnit: 'millisecond' }),
            memoryUsed: filesize(process.memoryUsage.rss())
          }
        }),
        dbHost: WIKI.dbManager.dbHost,
        dbVersion: WIKI.dbManager.VERSION,
        groupsTotal: await WIKI.db.$count(groupsTable),
        hostname: os.hostname(),
        httpPort: 0,
        instancesTotal: (await getInstances()).length,
        isApiEnabled: WIKI.config.api.isEnabled === true,
        isContainer: IS_CONTAINER,
        isMailConfigured: WIKI.config?.mail?.host?.length > 2,
        isMetricsEnabled: WIKI.config.metrics.isEnabled === true,
        isMCPEnabled: WIKI.models.mcp.isEnabled(),
        isScimEnabled: WIKI.models.scim.isEnabled(),
        isSchedulerHealthy: await WIKI.models.jobs.isHealthy(),
        latestVersion: WIKI.config.update.version,
        latestVersionReleaseDate: WIKI.config.update.versionDate,
        liveNotesTotal: await WIKI.models.liveNotes.countAll(),
        loginsPastDay: await WIKI.db.$count(
          usersTable,
          gte(usersTable.lastLoginAt, sql`NOW() - INTERVAL '1 DAY'`)
        ),
        nodeVersion: process.version.substring(1),
        operatingSystem: `${os.type()} (${os.platform()}) ${os.release()} ${os.arch()}`,
        pagesTotal: await WIKI.db.$count(pagesTable),
        platform: os.platform(),
        ramTotal: filesize(availableMemory()),
        tagsTotal: await WIKI.db.$count(tagsTable),
        upgradeCapable: !isNil(process.env.UPGRADE_COMPANION),
        usersTotal: await WIKI.db.$count(usersTable),
        webhooksTotal: await WIKI.db.$count(hooksTable),
        workingDirectory: process.cwd()
      }
    }
  )

  /**
   * SYSTEM FLAGS
   */
  app.get(
    '/flags',
    {
      config: {
        publicAccess: true
      },
      schema: {
        summary: 'System Flags',
        description:
          'Readable without authentication: the frontend needs `experimental` before anyone has logged in, to know which unfinished features to reveal. A flag must therefore never carry anything sensitive.',
        tags: ['System'],
        response: {
          200: { $ref: 'SystemFlags#' }
        }
      }
    },
    async () => {
      return WIKI.models.flags.getFlags()
    }
  )

  /**
   * UPDATE SYSTEM FLAGS
   */
  app.put<{ Body: Record<string, any> }>(
    '/flags',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the system flags',
        description:
          'Accepts any subset of the flags. All of them take effect immediately, without a restart: `authDebug` and `sqlLog` write to the server log at info level, and `experimental` is picked up by the frontend on its next load.',
        tags: ['System'],
        body: { $ref: 'SystemFlags#' },
        response: {
          200: {
            description: 'System flags updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const patch = WIKI.models.flags.pickFlags(req.body)
      if (Object.keys(patch).length < 1) {
        return reply.badRequest('No system flags provided to update.')
      }
      if (!(await WIKI.models.flags.updateFlags(patch))) {
        return reply.internalServerError('Failed to save the system flags.')
      }

      await audit(req, 'admin', 'updateFlags', patch)

      return {
        ok: true,
        message: 'System flags updated successfully.'
      }
    }
  )

  /**
   * GET SECURITY CONFIGURATION
   */
  app.get(
    '/security',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the security configuration',
        description:
          'The referrer policy, HSTS, CORS and `uploadMaxFileSize` are applied when the HTTP server starts, so changing those takes effect on the next restart. The rest — the Content-Security-Policy and framing settings included — is read per request.',
        tags: ['System'],
        response: {
          200: { $ref: 'SecurityConfig#' }
        }
      }
    },
    async () => {
      return WIKI.models.security.getConfig()
    }
  )

  /**
   * UPDATE SECURITY CONFIGURATION
   */
  app.put<{ Body: Record<string, any> }>(
    '/security',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the security configuration',
        description:
          'Accepts any subset of the fields. The referrer policy, HSTS, CORS and `uploadMaxFileSize` are read when the HTTP server starts and therefore apply after a restart; `csp`, `framing`, `proxyTrust`, `trustForwardedHost`, `refuseUnknownHostnames`, `forceAssetDownload`, `rateLimits`, `privateFetchAllowList`, the `storageAllow*` settings and the `webhookAllow*` settings are read per request and apply at once. `csp`, `framing` and `proxyTrust` are each replaced whole. Refused when the request making the change would be refused by it, as by turning `refuseUnknownHostnames` on behind a proxy that does not pass the hostname on.',
        tags: ['System'],
        body: { $ref: 'SecurityConfig#' },
        response: {
          200: {
            description: 'Security configuration updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const patch = WIKI.models.security.pickFields(req.body)
      if (Object.keys(patch).length < 1) {
        return reply.badRequest('No security settings provided to update.')
      }

      const invalid = WIKI.models.security.validate(patch)
      if (invalid) {
        return reply.badRequest(invalid)
      }

      const next = { ...WIKI.models.security.getConfig(), ...patch }
      if (next.refuseUnknownHostnames && !req.apiKey) {
        const { hostname } = seenUnder(req, next.proxyTrust, next.trustForwardedHost)
        if (!isServedHostname(hostname, Object.keys(WIKI.sitesMappings))) {
          return reply.badRequest(
            `With these settings the wiki would refuse this very request: it arrives for the hostname "${hostname}", which no site has. Behind a reverse proxy, have it pass the original Host header on.`
          )
        }
      }

      if (!(await WIKI.models.security.updateConfig(patch))) {
        return reply.internalServerError('Failed to save the security configuration.')
      }

      // -> The security settings are the one configuration blob recorded in full: none of them is a
      //    secret, and what a CSP or a rate limit was set to is precisely what gets asked about later
      await audit(req, 'admin', 'updateSecurity', patch)

      return {
        ok: true,
        message: 'Security configuration updated successfully.'
      }
    }
  )

  /**
   * PREVIEW A PROXY SETTING
   */
  app.post<{ Body: { proxyTrust: ProxyTrust; trustForwardedHost: boolean } }>(
    '/security/proxy-preview',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Show what this request looks like under a proxy setting',
        description:
          'Nothing is saved: the connection and headers of the request itself, and the client address and hostname the wiki would take from them with the settings given.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['proxyTrust', 'trustForwardedHost'],
          properties: {
            proxyTrust: { $ref: 'ProxyTrust#' },
            trustForwardedHost: { type: 'boolean' }
          }
        },
        response: {
          200: {
            description: 'The request as it was received, and as it would be read',
            type: 'object',
            properties: {
              message: {
                type: 'string',
                description: 'Why the setting cannot be saved, or empty when it can.'
              },
              connectionAddress: {
                type: 'string',
                description:
                  'Who is connected to the server: the browser, or the proxy nearest to the wiki.'
              },
              forwardedFor: {
                type: 'string',
                description: 'The `X-Forwarded-For` header as it arrived, or empty.'
              },
              forwardedHost: {
                type: 'string',
                description: 'The `X-Forwarded-Host` header as it arrived, or empty.'
              },
              host: { type: 'string', description: 'The `Host` header as it arrived.' },
              clientAddress: { type: 'string', description: 'The address the wiki would use.' },
              hostname: { type: 'string', description: 'The hostname the wiki would use.' }
            }
          }
        }
      }
    },
    async (req) => {
      const { proxyTrust, trustForwardedHost } = WIKI.models.security.pickFields(req.body)
      const message = WIKI.models.security.validate({ proxyTrust }) ?? ''
      return {
        message,
        // -> A setting that cannot be read is shown as trusting nobody
        ...seenUnder(
          req,
          message ? { mode: 'NONE', addresses: [], hops: 1, cloudflare: false } : proxyTrust,
          trustForwardedHost
        )
      }
    }
  )

  /**
   * GET THE CLOUDFLARE ADDRESS RANGES
   */
  app.get(
    '/security/cloudflare-ranges',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the Cloudflare address ranges in use',
        description:
          'The addresses Cloudflare is recognized at when `proxyTrust.cloudflare` is on. Answers with the list the wiki has, without contacting Cloudflare.',
        tags: ['System'],
        response: {
          200: { $ref: 'CloudflareRanges#' }
        }
      }
    },
    async () => currentCloudflareRanges()
  )

  /**
   * REFRESH THE CLOUDFLARE ADDRESS RANGES
   */
  app.post(
    '/security/cloudflare-ranges/refresh',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Download the Cloudflare address ranges',
        description:
          'Contacts Cloudflare for the list it publishes and applies it at once, on every instance. The same as the daily job does while `proxyTrust.cloudflare` is on. When it fails, the ranges in use stay.',
        tags: ['System'],
        response: {
          200: { $ref: 'CloudflareRanges#' }
        }
      }
    },
    async (req, reply) => {
      try {
        await WIKI.models.security.refreshCloudflareRanges()
      } catch (err: any) {
        return WIKI.config.offline
          ? reply.badRequest(err.message)
          : reply.badGateway(`The list could not be downloaded from Cloudflare: ${err.message}`)
      }
      await audit(req, 'admin', 'refreshCloudflareRanges', {
        ranges: WIKI.config.cloudflare.ranges.length
      })
      return currentCloudflareRanges()
    }
  )

  /**
   * PREVIEW A CONTENT-SECURITY-POLICY
   */
  app.post<{ Body: { csp: any; framing: any } }>(
    '/security/csp-preview',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Preview the Content-Security-Policy each site would send',
        description:
          "Takes a policy and a framing setting that need not be saved, and answers with the headers each site's documents would carry, and what each of the site's features adds to the policy. Nothing is stored. The per-response nonce is shown as `'nonce-…'`.",
        tags: ['System'],
        body: {
          type: 'object',
          required: ['csp', 'framing'],
          properties: {
            csp: { $ref: 'CspSettings#' },
            framing: { $ref: 'FramingSettings#' }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              message: {
                type: 'string',
                description: 'Why the draft could not be saved as it is, or empty when it could.'
              },
              sites: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    title: { type: 'string' },
                    hostname: { type: 'string' },
                    xFrameOptions: {
                      type: 'string',
                      description: 'The `X-Frame-Options` header, or empty when none is sent.'
                    },
                    header: {
                      type: 'string',
                      description:
                        'The enforced `Content-Security-Policy` header, or empty when none is sent.'
                    },
                    reportOnlyHeader: {
                      type: 'string',
                      description:
                        'The `Content-Security-Policy-Report-Only` header, or empty when none is sent.'
                    },
                    requirements: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          kind: {
                            type: 'string',
                            enum: ['wiki', 'analytics', 'comments', 'block']
                          },
                          key: { type: 'string' },
                          title: { type: 'string' },
                          sources: {
                            type: 'object',
                            additionalProperties: { type: 'array', items: { type: 'string' } }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { csp, framing } = WIKI.models.security.pickFields(req.body)
      const message = WIKI.models.security.validate({ csp, framing }) ?? ''
      return {
        ok: !message,
        message,
        sites: await WIKI.models.security.previewPolicy(csp, framing)
      }
    }
  )

  /**
   * LIST CSP VIOLATION REPORTS
   */
  app.get(
    '/security/csp-reports',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'List what browsers reported the Content-Security-Policy blocking',
        description:
          'One entry per kind of violation — directive, what was blocked, and whether it was blocked or only reported — the most recently seen first. Posted by browsers to an endpoint anybody can reach, so an entry is what a browser said rather than proof of anything.',
        tags: ['System'],
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                directive: { type: 'string' },
                blocked: { type: 'string' },
                disposition: { type: 'string', enum: ['enforce', 'report'] },
                documentUrl: { type: 'string' },
                sourceFile: { type: 'string' },
                lineNumber: { type: ['integer', 'null'] },
                count: { type: 'integer' },
                firstSeenAt: { type: 'string', format: 'date-time' },
                lastSeenAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      }
    },
    async () => {
      return WIKI.models.cspReports.list()
    }
  )

  /**
   * CLEAR CSP VIOLATION REPORTS
   */
  app.delete(
    '/security/csp-reports',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Forget every Content-Security-Policy violation report',
        tags: ['System'],
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              deleted: { type: 'integer' }
            }
          }
        }
      }
    },
    async (req) => {
      const deleted = await WIKI.models.cspReports.clear()
      await audit(req, 'admin', 'clearCspReports', { deleted })
      return { ok: true, deleted }
    }
  )

  /**
   * GET SEARCH CONFIGURATION
   */
  app.get(
    '/search',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the search configuration',
        description:
          'Search is postgres full-text. `availableDictionaries` lists the text search configurations this database has, which is what a locale may be mapped to.',
        tags: ['System'],
        response: {
          200: {
            description: 'Search configuration',
            type: 'object',
            properties: {
              termHighlighting: {
                type: 'boolean'
              },
              dictOverrides: {
                type: 'object',
                description:
                  'Locale code to postgres dictionary, e.g. `{ "en": "english" }`. Overrides the built-in mapping.',
                additionalProperties: { type: 'string' }
              },
              availableDictionaries: {
                type: 'array',
                description:
                  'Text search configurations this database has, schema-qualified where the wiki search path does not reach them (`public.chinese`).',
                items: { type: 'string' }
              },
              mappings: {
                type: 'array',
                description:
                  'The mapping in force: the built-in defaults with `dictOverrides` laid over them, one entry per language or locale code. A regional locale (`pt-BR`) uses its own entry when it has one, otherwise its language entry; a locale with neither, or whose dictionary is not installed, is indexed with `fallbackDictionary`.',
                items: {
                  type: 'object',
                  properties: {
                    locale: { type: 'string' },
                    dictionary: { type: 'string' },
                    source: { type: 'string', enum: ['builtin', 'override'] },
                    builtin: {
                      type: 'string',
                      nullable: true,
                      description: 'The built-in dictionary an override replaces, if any.'
                    },
                    installed: { type: 'boolean' }
                  }
                }
              },
              fallbackDictionary: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async () => {
      const availableDictionaries = await WIKI.models.search.getAvailableDictionaries()
      return {
        ...WIKI.models.search.getConfig(),
        availableDictionaries,
        mappings: WIKI.models.search.effectiveMappings(availableDictionaries),
        fallbackDictionary: FALLBACK_DICTIONARY
      }
    }
  )

  /**
   * UPDATE SEARCH CONFIGURATION
   */
  app.put<{ Body: { termHighlighting?: boolean; dictOverrides?: Record<string, string> } }>(
    '/search',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the search configuration',
        description:
          'Every dictionary named in `dictOverrides` must exist in this database, otherwise indexing would fail later, long after the setting was accepted. Changing a mapping affects pages the next time they are indexed — rebuild the index to apply it to existing content.',
        tags: ['System'],
        body: {
          type: 'object',
          properties: {
            termHighlighting: {
              type: 'boolean'
            },
            dictOverrides: {
              type: 'object',
              description: 'Locale code to postgres dictionary. Replaces the stored mapping.',
              additionalProperties: { type: 'string' }
            }
          }
        },
        response: {
          200: {
            description: 'Search configuration updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (req.body.termHighlighting === undefined && req.body.dictOverrides === undefined) {
        return reply.badRequest('No search settings provided to update.')
      }

      if (req.body.dictOverrides) {
        const available = await WIKI.models.search.getAvailableDictionaries()
        for (const [locale, dictionary] of Object.entries(req.body.dictOverrides)) {
          if (!/^[a-z]{2,3}(?:[-_][A-Za-z]{2,4})?$/.test(locale)) {
            return reply.badRequest(`"${locale}" is not a valid locale code.`)
          }
          if (!available.includes(dictionary)) {
            return reply.badRequest(
              `"${dictionary}" is not a text search dictionary in this database.`
            )
          }
        }
      }

      const previousConfig = WIKI.config.search
      WIKI.config.search = {
        ...previousConfig,
        ...(req.body.termHighlighting !== undefined && {
          termHighlighting: req.body.termHighlighting
        }),
        ...(req.body.dictOverrides !== undefined && { dictOverrides: req.body.dictOverrides })
      }

      if (!(await WIKI.configSvc.saveToDb(['search']))) {
        WIKI.config.search = previousConfig
        return reply.internalServerError('Failed to save the search configuration.')
      }

      await audit(req, 'admin', 'updateSearchConfig', {
        ...(req.body.termHighlighting !== undefined
          ? { termHighlighting: req.body.termHighlighting }
          : {}),
        ...(req.body.dictOverrides !== undefined ? { dictOverrides: req.body.dictOverrides } : {})
      })

      return {
        ok: true,
        message: 'Search configuration updated successfully.'
      }
    }
  )

  /**
   * REBUILD SEARCH INDEX
   */
  app.post(
    '/search/rebuild',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Rebuild the search index',
        description:
          'Queues a job that recomputes the search vector of every page from its stored content, using the dictionary mapping in force. Runs in the background: the response only says the job was queued.',
        tags: ['System'],
        response: {
          200: {
            description: 'Rebuild queued successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              id: {
                type: 'string',
                format: 'uuid',
                description: 'ID of the queued job, which the scheduler view lists.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const added = await WIKI.scheduler.addJob({ task: 'rebuildSearchIndex' })
      if (!added?.id) {
        return reply.internalServerError('The scheduler could not queue the rebuild.')
      }

      await audit(req, 'admin', 'rebuildSearchIndex', { jobId: added.id })

      return {
        ok: true,
        message: 'Search index rebuild queued successfully.',
        id: added.id
      }
    }
  )

  /**
   * LIST EXTENSIONS
   */
  app.get(
    '/extensions',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'List optional extensions',
        description:
          'Third-party tooling that unlocks extra functionality, with whether each one is present on this system. Detection runs per request, so installing a tool shows up without a restart.',
        tags: ['System'],
        response: {
          200: {
            description: 'List of extensions',
            type: 'array',
            items: { $ref: 'Extension#' }
          }
        }
      }
    },
    async () => {
      return WIKI.models.extensions.getExtensions()
    }
  )

  /**
   * INSTALL EXTENSION
   */
  app.post<{ Params: { extensionKey: string } }>(
    '/extensions/:extensionKey/install',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Install or reinstall an extension',
        description:
          'Only extensions flagged `isInstallable` can be installed from here — the npm packages, which are Sharp and Puppeteer. For Sharp this is mostly a repair: it already ships as an optional dependency, and refetching it replaces a prebuilt binary that is missing or does not match this OS and architecture. Puppeteer is not shipped at all, so this is a first install, and it fetches a Chromium build of a few hundred megabytes unless the server points at one it already has through `PUPPETEER_EXECUTABLE_PATH`. Git comes from the operating system and answers 409 pointing at the documentation. Runs npm and can take minutes — allow the request a correspondingly long timeout.',
        tags: ['System'],
        params: {
          type: 'object',
          properties: {
            extensionKey: {
              type: 'string',
              maxLength: 255
            }
          },
          required: ['extensionKey']
        },
        response: {
          200: {
            description: 'Extension installed successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              restartRequired: {
                type: 'boolean',
                description:
                  'True when this server already tried and failed to load the module. Node replays a failed module load for the life of the process, so the repaired files cannot be used until the server restarts.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const definition = WIKI.models.extensions.getDefinition(req.params.extensionKey)
      if (!definition) {
        return reply.notFound('Extension does not exist.')
      }
      if (!WIKI.models.extensions.isCompatible(definition)) {
        return reply.conflict('This extension is not compatible with this system.')
      }
      if (definition.isInstallable !== true) {
        return reply.conflict(
          `${definition.title} must be installed manually. See the documentation for instructions.`
        )
      }

      try {
        await WIKI.models.extensions.install(definition)
      } catch (err: any) {
        // -> The message carries npm's own output, which is the only thing that explains a failure
        //    like a missing build toolchain. An administrator is the only caller.
        return reply.internalServerError(err.message)
      }

      // -> A fresh install is usable at once, since nothing has tried to load it yet. Repairing one this
      //    process already choked on is a different story, and saying so beats leaving an administrator
      //    to wonder why nothing changed.
      const restartRequired = WIKI.models.extensions.hasLoadFailed(definition)

      await audit(req, 'admin', 'installExtension', {
        extensionKey: req.params.extensionKey,
        title: definition.title,
        restartRequired
      })

      return {
        ok: true,
        message: restartRequired
          ? `${definition.title} was reinstalled, but this server has to be restarted before it can use it.`
          : `${definition.title} installed successfully.`,
        restartRequired
      }
    }
  )

  /**
   * GET API STATE
   */
  app.get(
    '/api',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the API state',
        description:
          'Whether API keys are accepted. While this is off, every request presenting a key is rejected, no matter how valid the key is.',
        tags: ['System'],
        response: {
          200: {
            description: 'API state',
            type: 'object',
            properties: {
              isEnabled: {
                type: 'boolean'
              }
            }
          }
        }
      }
    },
    async () => {
      return { isEnabled: WIKI.config.api.isEnabled === true }
    }
  )

  /**
   * SET API STATE
   */
  app.put<{ Body: { isEnabled: boolean } }>(
    '/api',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Turn the API on or off',
        description:
          'Turning it off stops every API key from authenticating, without revoking any of them. Session-authenticated requests, i.e. the admin area itself, are unaffected.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['isEnabled'],
          properties: {
            isEnabled: {
              type: 'boolean'
            }
          }
        },
        response: {
          200: {
            description: 'API state updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              isEnabled: {
                type: 'boolean'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const previousConfig = WIKI.config.api
      WIKI.config.api = { ...previousConfig, isEnabled: req.body.isEnabled }

      if (!(await WIKI.configSvc.saveToDb(['api']))) {
        WIKI.config.api = previousConfig
        return reply.internalServerError('Failed to save the API state.')
      }

      await audit(req, 'admin', 'updateApiState', { isEnabled: req.body.isEnabled })

      return {
        ok: true,
        message: req.body.isEnabled ? 'API enabled successfully.' : 'API disabled successfully.',
        isEnabled: req.body.isEnabled
      }
    }
  )

  /**
   * GET METRICS CONFIGURATION
   */
  app.get(
    '/metrics',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the metrics endpoint configuration',
        description:
          'Whether the Prometheus metrics endpoint is turned on, the path it answers at, and who may scrape it without credentials.',
        tags: ['System'],
        response: {
          200: { $ref: 'MetricsConfig#' }
        }
      }
    },
    async () => {
      return WIKI.models.metrics.getConfig()
    }
  )

  /**
   * UPDATE METRICS CONFIGURATION
   */
  app.put<{ Body: Record<string, any> }>(
    '/metrics',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the metrics endpoint configuration',
        description:
          'Accepts any subset of the fields, and applies at once on every instance — nothing here is read at boot. While the endpoint is enabled it takes its path over from the page tree, so a wiki page at that path becomes unreachable until it is turned off again.',
        tags: ['System'],
        body: { $ref: 'MetricsConfig#' },
        response: {
          200: {
            description: 'Metrics endpoint configuration updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const patch = WIKI.models.metrics.pickFields(req.body)
      if (Object.keys(patch).length < 1) {
        return reply.badRequest('No valid metrics setting was provided.')
      }

      const invalid = WIKI.models.metrics.validate(patch)
      if (invalid) {
        return reply.badRequest(invalid)
      }

      if (!(await WIKI.models.metrics.updateConfig(patch))) {
        return reply.internalServerError('Failed to save the metrics configuration.')
      }

      // -> Fields rather than values, as the other configuration routes do. `isEnabled` is the
      //    exception because whether the endpoint is open at all is the part that gets asked about.
      await audit(req, 'admin', 'updateMetricsState', {
        fields: Object.keys(patch).sort(),
        ...(patch.isEnabled === undefined ? {} : { isEnabled: patch.isEnabled })
      })

      return {
        ok: true,
        message: 'Metrics configuration saved successfully.'
      }
    }
  )

  /**
   * GET SCIM CONFIGURATION
   */
  app.get(
    '/scim',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the SCIM provisioning configuration',
        description:
          'Whether the SCIM 2.0 endpoint at `/_scim/v2` is turned on, and how it behaves. Instance-wide: users and groups are not per site, so neither is provisioning.',
        tags: ['System'],
        response: {
          200: { $ref: 'ScimConfig#' }
        }
      }
    },
    async () => {
      return WIKI.models.scim.getConfig()
    }
  )

  /**
   * UPDATE SCIM CONFIGURATION
   */
  app.put<{ Body: Record<string, any> }>(
    '/scim',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the SCIM provisioning configuration',
        description:
          'Accepts any subset of the fields, and applies at once on every instance — nothing here is read at boot. Turning the endpoint on does not by itself let anything in: a connector also needs an API key belonging to a group that holds `manage:scim`.',
        tags: ['System'],
        body: { $ref: 'ScimConfig#' },
        response: {
          200: {
            description: 'SCIM configuration updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const patch = WIKI.models.scim.pickFields(req.body)
      if (Object.keys(patch).length < 1) {
        return reply.badRequest('No valid SCIM setting was provided.')
      }

      const invalid = WIKI.models.scim.validate(patch)
      if (invalid) {
        return reply.badRequest(invalid)
      }

      if (!(await WIKI.models.scim.updateConfig(patch))) {
        return reply.internalServerError('Failed to save the SCIM configuration.')
      }

      // -> Fields rather than values, with `isEnabled` spelled out for the same reason the metrics
      //    route spells it out: whether a directory may write to the user list is the part that gets
      //    asked about afterwards.
      await audit(req, 'admin', 'updateScimState', {
        fields: Object.keys(patch).sort(),
        ...(patch.isEnabled === undefined ? {} : { isEnabled: patch.isEnabled })
      })

      return {
        ok: true,
        message: 'SCIM configuration saved successfully.'
      }
    }
  )

  /**
   * GET SCIM STATUS
   */
  app.get(
    '/scim/status',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the SCIM provisioning status',
        description:
          'How many users and groups a directory currently owns, and the last SCIM request this instance answered.',
        tags: ['System'],
        response: {
          200: { $ref: 'ScimStatus#' }
        }
      }
    },
    async () => {
      return WIKI.models.scim.getStats()
    }
  )

  /**
   * PREVIEW THE METRICS EXPOSITION
   */
  app.get<{ Querystring: { includeRuntime?: boolean; includeWiki?: boolean } }>(
    '/metrics/preview',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Preview the metrics exposition',
        description:
          'The Prometheus text a scrape would be answered with, for the admin area to show. Works whether or not the endpoint is enabled, and ignores the path and the anonymous-access settings entirely — this is the API talking, not the endpoint. `includeRuntime` and `includeWiki` override the stored settings so an unsaved selection can be previewed; either one left out falls back to what is stored.',
        tags: ['System'],
        querystring: {
          type: 'object',
          properties: {
            includeRuntime: {
              type: 'boolean'
            },
            includeWiki: {
              type: 'boolean'
            }
          }
        },
        response: {
          200: {
            description: 'The exposition',
            type: 'object',
            properties: {
              contentType: {
                type: 'string',
                description: 'The `Content-Type` the endpoint answers with.'
              },
              body: {
                type: 'string',
                description: 'The exposition itself. Empty when neither group is included.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      try {
        return await WIKI.models.metrics.render({
          includeRuntime: req.query.includeRuntime,
          includeWiki: req.query.includeWiki
        })
      } catch (err: any) {
        WIKI.logger.warn(`Failed to collect metrics for preview: ${err.message}`)
        return reply.internalServerError('Failed to collect metrics.')
      }
    }
  )

  /**
   * LIST SYSTEM INSTANCES
   */
  app.get(
    '/instances',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'List System Instances',
        tags: ['System'],
        response: {
          200: {
            description: 'List of all system instances',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: {
                  type: 'string'
                },
                activeConnections: {
                  type: 'number'
                },
                activeListeners: {
                  type: 'number'
                },
                dbUser: {
                  type: 'string'
                },
                dbFirstSeen: {
                  type: 'string',
                  format: 'date-time',
                  nullable: true
                },
                dbLastSeen: {
                  type: 'string',
                  format: 'date-time',
                  nullable: true
                },
                ip: {
                  type: 'string',
                  nullable: true
                }
              }
            }
          }
        }
      }
    },
    async () => {
      return getInstances()
    }
  )

  /**
   * DISCONNECT WEBSOCKET SESSIONS
   */
  app.post(
    '/websockets/disconnect',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Close every websocket connection, on every instance',
        description:
          'The sockets are the editors of live collaborative editing (`/_collab`) and the admin terminal’s log stream (`/_terminal`). Closing one is not a refusal: the code sent is a plain "come back", so an editor reconnects on its own and picks up the room it was in, and its unsaved text survives as long as somebody else is still in that room. Every other instance is told to do the same over the event bus, and does it as it hears it — `count` is this instance’s own, since a socket is held by the instance the browser reached and nothing reports back.',
        tags: ['System'],
        response: {
          200: {
            description: 'Websocket connections closed successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Connections that were open on this instance and have been closed.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = maintenance.disconnectWebsockets()
      WIKI.events.outbound.emit('disconnectWebsockets')

      await audit(req, 'admin', 'disconnectWebsockets', { count })

      return {
        ok: true,
        message: `Closed ${count} websocket connection(s) on this instance.`,
        count
      }
    }
  )

  /**
   * FLUSH CACHE
   */
  app.post(
    '/cache/flush',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Flush the caches, on every instance',
        description:
          'Throws away everything an instance holds that the database is the real copy of: the file and icon caches, in memory and on disk, and the site, group, page-rule and locale state that answers every request. Nothing is lost and nothing is disabled — what is read on every request is refilled before this answers, and the rest as it is asked for again. Every other instance is told to do the same over the event bus, and does it as it hears it.',
        tags: ['System'],
        response: {
          200: {
            description: 'Cache flushed successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req) => {
      await maintenance.flushCaches()
      WIKI.events.outbound.emit('flushCaches')

      await audit(req, 'admin', 'flushCache', {})

      return {
        ok: true,
        message: 'The cache has been flushed.'
      }
    }
  )

  /**
   * GET API KEY CERTIFICATE STATE
   */
  app.get(
    '/certificates',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'When the API key signing certificates were generated',
        description:
          'The moment the current keypair came into being — at install, or the last time an administrator regenerated it. Every key issued before it was signed by a keypair that no longer exists and cannot authenticate, which is what `isInvalidated` on a key reports.',
        tags: ['System'],
        response: {
          200: {
            description: 'Certificate state',
            type: 'object',
            properties: {
              generatedAt: {
                type: 'string',
                format: 'date-time',
                description: 'RFC 3339 Date Time'
              }
            }
          }
        }
      }
    },
    async () => {
      return { generatedAt: WIKI.models.apiKeys.certificatesGeneratedAt() }
    }
  )

  /**
   * REGENERATE API KEY CERTIFICATES
   */
  app.post(
    '/certificates',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Replace the API key signing certificates',
        description:
          'Generates a new keypair and a new passphrase for it. An API key is a token signed with that keypair, so every key ever issued stops authenticating at once, on every instance — this is what takes back a key that has escaped and cannot be revoked one at a time. The key rows are left as they are, still listed and still not revoked: what has to happen next is that each one is reissued. Logins are unaffected — session cookies are signed with a secret of their own.',
        tags: ['System'],
        response: {
          200: {
            description: 'Certificates regenerated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              invalidatedKeys: {
                type: 'number',
                description:
                  'Keys that were neither revoked nor expired, and have just stopped working.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const invalidatedKeys = await WIKI.models.apiKeys.regenerateCertificates()
      if (invalidatedKeys === null) {
        return reply.internalServerError('Failed to save the new certificates.')
      }

      await audit(req, 'admin', 'regenerateCertificates', { invalidatedKeys })

      return {
        ok: true,
        message: `Certificates regenerated successfully. ${invalidatedKeys} API key(s) will have to be reissued.`,
        invalidatedKeys
      }
    }
  )

  /**
   * PURGE REVOKED API KEYS
   */
  app.post(
    '/api-keys/purge',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Delete every revoked API key',
        description:
          'Clears revoked keys out of the list for good. Nothing about access changes — a revoked key already authenticates nothing — so this trades the record that the key ever existed for a shorter list. Keys that are merely invalidated are kept: one of those is a key nobody has made a decision about, and its row is what tells its owner to reissue it.',
        tags: ['System'],
        response: {
          200: {
            description: 'Revoked keys purged successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Keys deleted.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = await WIKI.models.apiKeys.purgeRevoked()

      await audit(req, 'admin', 'purgeApiKeys', { count })

      return {
        ok: true,
        message: `Purged ${count} revoked API key(s).`,
        count
      }
    }
  )

  /**
   * DELETE UNBOUND USERS
   */
  app.post(
    '/unbound-users/purge',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Delete every user nothing is bound to',
        description:
          'Deletes, in one go, every account that `DELETE /users/:userId` would delete without refusing: one that authored no page, no asset and no pending edit submission. Accounts that wrote a comment are kept too. Never deleted: system users, members of a group holding manage:system, and the account making the request.',
        tags: ['System'],
        response: {
          200: {
            description: 'Unbound users deleted successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Users deleted.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = await WIKI.models.users.deleteUnboundUsers(requestUserId(req))

      await audit(req, 'admin', 'deleteUnboundUsers', { count })

      return {
        ok: true,
        message: `Deleted ${count} unbound user(s).`,
        count
      }
    }
  )

  /**
   * INVALIDATE USER SESSIONS
   */
  app.post(
    '/sessions/invalidate',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Rotate the session secret and end every session',
        description:
          'Logs everybody out, this caller included, and gives @fastify/session a new secret to sign cookies with. The two happen together on purpose: ending the sessions takes effect immediately and everywhere, since they are rows every instance shares, while the new secret is only picked up when an instance restarts — the plugins are handed it at startup. API keys are unaffected; their keypair carries its own passphrase.',
        tags: ['System'],
        response: {
          200: {
            description: 'Sessions invalidated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Sessions that were open and have been ended.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const count = await WIKI.models.sessions.rotateSecret()
      if (count === null) {
        return reply.internalServerError('Failed to save the new session secret.')
      }

      // -> Before the session goes, since that is where the entry's actor comes from
      await audit(req, 'admin', 'invalidateSessions', { count })

      /*
        This request's own session, which the rows above no longer include but which would come
        straight back without this: @fastify/session writes the session it is holding as the response
        is sent, so deleting the row from under it only means it is written again a moment later, and
        the one account that would stay logged in is the one that asked for everybody to be logged
        out. Destroying it detaches it from the request, which is what that hook skips on.
      */
      await req.session.destroy()

      return {
        ok: true,
        message: `Ended ${count} session(s) and rotated the session secret.`,
        count
      }
    }
  )

  /**
   * PURGE PAGE HISTORY
   */
  app.post<{ Body: { olderThan: PurgeTimeframe } }>(
    '/history/purge',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Purge page history older than a timeframe',
        description:
          'Deletes every version older than the cutoff, on every site. Pages themselves are untouched — a page row holds what it says now — so this shortens timelines and takes away what a page can be rolled back to, nothing more. With one exception: the versions of a page that was DELETED are all that is left of it, so purging past the day it went is what finally discards it. Nothing here can be undone.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['olderThan'],
          properties: {
            olderThan: {
              type: 'string',
              enum: Object.keys(purgeTimeframes),
              description: 'How far back to keep. Everything older than this is deleted.'
            }
          }
        },
        response: {
          200: {
            description: 'Page history purged successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Versions deleted.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = await WIKI.models.pageHistory.purge(req.body.olderThan)

      // -> Worth recording precisely because of what it destroys: the versions this took away are
      //    what page audit entries older than it point at
      await audit(req, 'admin', 'purgePageHistory', { olderThan: req.body.olderThan, count })

      return {
        ok: true,
        message: `Purged ${count} page version(s).`,
        count
      }
    }
  )

  /**
   * PURGE SAMPLE CONTENT
   *
   * The other half of the admin area's Generate Sample Content, which is a development convenience:
   * it fills a fresh instance with pages to look at instead of making somebody write dummy content to
   * test against. Every page it writes carries the `test` tag, and this deletes exactly those.
   *
   * The tag is the whole of the contract, which is what makes this usable on content nothing here
   * generated — tag a page `test` by hand and this takes it too. Said plainly in the description
   * rather than left as a surprise.
   */
  app.post<{ Body: { siteId: string } }>(
    '/sample-content/purge',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Delete every page tagged `test` on a site',
        description:
          "The counterpart to the admin area's Generate Sample Content, which tags everything it writes `test`. Membership of that tag is the only thing consulted, so a page tagged by hand is deleted too. A folder the purged pages sat in is deleted too once nothing at all is left in it, so that generating the content again creates its folders afresh — and so does whatever answers to a folder being created, such as its navigation menu; one still holding anything else stays standing, as does every folder no purged page was in. Each page is deleted the way the file manager deletes one — its history records the deletion, and its copy on every storage target goes with it. Its comments go with it, and then so does every sample account (see `POST /system/sample-content/comments`) that no remaining comment is credited to.",
        tags: ['System'],
        body: {
          type: 'object',
          required: ['siteId'],
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            }
          }
        },
        response: {
          200: {
            description: 'Sample content purged successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Pages deleted.'
              },
              folders: {
                type: 'number',
                description: 'Folders deleted for being left empty by the purge.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (!WIKI.sites[req.body.siteId]) {
        return reply.badRequest('This site does not exist.')
      }
      const purged = await WIKI.models.pages.deletePagesByTag(req.body.siteId, SAMPLE_CONTENT_TAG, {
        id: req.session.user!.id,
        ...WIKI.models.groups.actorForRequest(req)
      })
      const count = purged.length
      const folders = await WIKI.models.tree.deleteFoldersLeftEmpty(req.body.siteId, purged)
      // -> Their comments went with the pages, so the accounts that wrote only those are unused now
      const accounts = await WIKI.models.users.deleteUnusedSampleAccounts()
      await audit(req, 'admin', 'purgeSampleContent', {
        siteId: req.body.siteId,
        count,
        folders,
        accounts
      })

      return {
        ok: true,
        message: `Purged ${count} page(s) tagged ${SAMPLE_CONTENT_TAG}, ${folders} folder(s) left empty and ${accounts} sample account(s).`,
        count,
        folders
      }
    }
  )

  /**
   * STORE SAMPLE CONTENT ICONS
   *
   * The icons the sample pages use, stored before the pages are written so that the wiki can serve
   * them without the Iconify API — what the icon picker does when an author chooses one. The same
   * work as `POST /icons/materialize`, behind a route of its own because this one is an administrator
   * acting and is recorded, while a pick in the editor is not.
   */
  app.post<{ Body: { icons: string[] } }>(
    '/sample-content/icons',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Store the icons the sample content uses',
        description:
          "Used by the admin area's Generate Sample Content, before it writes the pages. Fetches each icon from upstream and writes it to the database, as `POST /icons/materialize` does; icons already stored are a no-op. Unlike that route, a call is recorded in the audit log.",
        tags: ['System'],
        body: {
          type: 'object',
          required: ['icons'],
          properties: {
            icons: {
              type: 'array',
              minItems: 1,
              maxItems: 128,
              items: {
                type: 'string',
                maxLength: 320,
                description: 'An icon reference shaped `prefix:name`.'
              }
            }
          }
        },
        response: {
          200: {
            description: 'Icons stored, or the ones that could not be',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              message: { type: 'string' },
              failed: {
                type: 'array',
                items: { type: 'string' },
                description: 'References that could not be stored.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const failed = await WIKI.models.icons.materializeIcons(req.body.icons)

      // -> Counts rather than the references themselves: the list is the sample set's, not a choice
      await audit(req, 'admin', 'materializeIcons', {
        requested: req.body.icons.length,
        failed: failed.length
      })

      return {
        ok: failed.length < 1,
        message:
          failed.length < 1
            ? 'Icons are stored and ready to be served.'
            : `${failed.length} of ${req.body.icons.length} icons could not be stored.`,
        failed
      }
    }
  )

  /**
   * GENERATE SAMPLE COMMENTS
   *
   * The discussion on the sample content's talk page. Generate Sample Content writes its pages through
   * the ordinary page endpoint, but a comment posted through the ordinary comment endpoint is written
   * by whoever is signed in, and a talk page with one participant is not what a talk page looks like.
   * So the threads are handed over whole, with who wrote each comment and when, and stored as given.
   *
   * The authors are real accounts — see `users.ensureSampleAccounts` for why, and for why none of them
   * can sign in. Purge Sample Content deletes them once the comments they wrote are gone.
   *
   * Nothing is notified and no webhook fires: nobody posted anything.
   */
  app.post<{
    Body: {
      siteId: string
      pageId: string
      authors: Array<{ handle: string; name: string }>
      threads: Array<SampleComment & { replies?: SampleComment[] }>
    }
  }>(
    '/sample-content/comments',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Write the sample discussion onto a page',
        description: `Used by the admin area's Generate Sample Content. Creates each author as an account that cannot sign in (no password, unverified), under the reserved \`${SAMPLE_ACCOUNT_DOMAIN}\` address domain (an existing one is reused), then stores the threads with the dates given. Replies are one level deep, as everywhere else. Nothing is notified. Purge Sample Content deletes these accounts once no comment is credited to them.`,
        tags: ['System'],
        body: {
          type: 'object',
          required: ['siteId', 'pageId', 'authors', 'threads'],
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            },
            pageId: {
              type: 'string',
              format: 'uuid'
            },
            authors: {
              type: 'array',
              maxItems: 50,
              items: {
                type: 'object',
                required: ['handle', 'name'],
                properties: {
                  handle: {
                    type: 'string',
                    pattern: HANDLE_PATTERN.source
                  },
                  name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 255
                  }
                }
              }
            },
            threads: {
              type: 'array',
              maxItems: 200,
              items: {
                type: 'object',
                required: ['content', 'createdAt'],
                properties: {
                  ...sampleCommentProperties,
                  replies: {
                    type: 'array',
                    maxItems: 200,
                    items: {
                      type: 'object',
                      required: ['content', 'createdAt'],
                      properties: sampleCommentProperties
                    }
                  }
                }
              }
            }
          }
        },
        response: {
          200: {
            description: 'Sample comments written successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Comments written, replies included.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId, pageId, authors, threads } = req.body
      if (!WIKI.sites[siteId]) {
        return reply.badRequest('This site does not exist.')
      }
      if (!(await WIKI.models.comments.pageRef(siteId, pageId))) {
        return reply.notFound('This page does not exist on this site.')
      }
      const handles = new Set(authors.map((author) => author.handle))
      for (const comment of threads.flatMap((thread) => [thread, ...(thread.replies ?? [])])) {
        if (comment.author ? !handles.has(comment.author) : !comment.guestName) {
          return reply.badRequest(
            comment.author
              ? `"${comment.author}" is not one of the authors.`
              : 'A comment needs either an author or a guest name.'
          )
        }
      }

      const accountIds = await WIKI.models.users.ensureSampleAccounts(authors)
      const names = new Map(authors.map((author) => [author.handle, author.name]))
      const toInput = (comment: SampleComment): DatedCommentInput => {
        const createdAt = new Date(comment.createdAt)
        return {
          content: comment.content,
          authorId: comment.author ? accountIds.get(comment.author)! : null,
          authorName: comment.author ? names.get(comment.author)! : comment.guestName!,
          // -> A guest's comment carries the address it was posted with; an account's carries none
          authorEmail: comment.author ? '' : `guest@${SAMPLE_ACCOUNT_DOMAIN}`,
          createdAt,
          updatedAt: comment.editedAt ? new Date(comment.editedAt) : createdAt
        }
      }
      const count = await WIKI.models.comments.insertThreads(
        pageId,
        threads.map((thread) => ({
          ...toInput(thread),
          replies: (thread.replies ?? []).map(toInput)
        }))
      )
      await audit(req, 'admin', 'generateSampleComments', { siteId, pageId, count })

      return {
        ok: true,
        message: `Wrote ${count} sample comment(s).`,
        count
      }
    }
  )

  /**
   * PURGE EMPTY FOLDERS
   *
   * Housekeeping rather than a destruction: a folder is created for whatever is put in it and stays
   * behind when that is deleted or moved away, so a wiki that has been reorganised a few times
   * accumulates folders nobody can see anything in.
   *
   * Every site at once, deliberately. What is empty is a question about the tree and not about a
   * particular site, and an administrator clearing up after a reorganisation would otherwise run this
   * once per site.
   */
  app.post(
    '/empty-folders/purge',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Delete every folder with no page or asset in it',
        description:
          'On every site and in every locale. A folder counts as empty when nothing sits below it at any depth, so a folder holding only empty folders goes as well, and with it the branch above it once its last folder is gone. Nothing that is not a folder is ever deleted — the emptiness check is part of the statement that does the deleting, so a page or an asset written while this runs keeps the folder it was put in.',
        tags: ['System'],
        response: {
          200: {
            description: 'Empty folders purged successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Folders deleted.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = await WIKI.models.tree.deleteEmptyFolders()
      await audit(req, 'admin', 'purgeEmptyFolders', { count })

      return {
        ok: true,
        message: `Deleted ${count} empty folder(s).`,
        count
      }
    }
  )

  /**
   * REBUILD PAGE RATINGS
   *
   * The totals cached on every page, counted again from the ratings themselves.
   *
   * A page's cache is rewritten whenever one of its ratings is, so this is for the rows that changed
   * without that happening — a deleted account's ratings going with it by cascade, most often. One
   * statement per direction rather than a job: it is an aggregate over one table, not a read of every
   * page's content.
   */
  app.post(
    '/page-ratings/rebuild',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Recount the ratings cached on every page',
        description:
          'On every site. Rewrites the rating totals each page carries from the individual ratings recorded for it, and clears them on a page nobody has rated. Every page is locked for the length of the recount, so a rating given meanwhile waits for it rather than being left out.',
        tags: ['System'],
        response: {
          200: {
            description: 'Page ratings rebuilt successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              count: {
                type: 'number',
                description: 'Pages whose cached totals were wrong and have been corrected.'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const count = await WIKI.models.pageRatings.rebuildAll()
      await audit(req, 'admin', 'rebuildPageRatings', { count })

      return {
        ok: true,
        message: `Corrected the ratings of ${count} page(s).`,
        count
      }
    }
  )

  /**
   * SCAN FOR PAGE PROBLEMS
   *
   * One batch of a read-only scan of every page on every site — see `models/pageProblems.ts` for the
   * checks. The admin screen calls this until `cursor` comes back null, which is what gives it a
   * progress bar and a way to stop without a job to cancel. A GET, and not audited: nothing is written.
   */
  app.get<{ Querystring: { cursor?: string } }>(
    '/page-problems',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Scan pages for problems, one batch at a time',
        description:
          'Checks every page on every site for broken or out-of-step data: empty content or render, unreadable settings documents, unknown or disabled editors, broken redirections, tree entries that are missing, misplaced, stale or orphaned, path hashes and aliases, inactive locales, orphaned translation groups, publishing dates, the search index and sidebar menus. Nothing is changed.\n\nCall without a cursor to start; the first reply also says how many pages there are and how many rows the whole scan will read. Call again with the `cursor` each reply returns until it is null. `GET /system/page-problems/checks` lists what is checked.',
        tags: ['System'],
        querystring: {
          type: 'object',
          properties: {
            cursor: {
              type: 'string',
              pattern: '^[pt]:([0-9a-f-]{36})?$',
              description: 'Where the previous batch stopped. Omit to start a scan.'
            }
          }
        },
        response: {
          200: {
            description: 'One batch of the scan',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              pages: {
                type: 'number',
                description: 'Pages the scan checks, on every site. First batch only.'
              },
              total: {
                type: 'number',
                description:
                  'Rows the whole scan reads — the pages, then every page entry in the file tree — which is what progress is measured against. First batch only.'
              },
              scanned: { type: 'number', description: 'Rows this batch read.' },
              cursor: {
                type: ['string', 'null'],
                description: 'What to send for the next batch; null once the scan is complete.'
              },
              problems: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    check: { type: 'string' },
                    severity: { type: 'string', enum: ['error', 'warning'] },
                    pageId: { type: ['string', 'null'], format: 'uuid' },
                    siteId: { type: 'string', format: 'uuid' },
                    locale: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                    url: {
                      type: ['string', 'null'],
                      description: 'Where to open the page; null for a tree entry with no page.'
                    },
                    params: {
                      type: 'object',
                      additionalProperties: { type: ['string', 'number'] },
                      description: 'Details filled into the problem’s message.'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const batch = await WIKI.models.pageProblems.scan(req.query.cursor)
      return {
        ok: true,
        ...(req.query.cursor ? {} : await WIKI.models.pageProblems.size()),
        ...batch
      }
    }
  )

  /**
   * What the page problem scan checks, so the admin screen can list them before a scan has run —
   * and so that the list, the severities and the grouping are the server's alone.
   */
  app.get(
    '/page-problems/checks',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'List the checks the page problem scan runs',
        tags: ['System'],
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              checks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: { type: 'string' },
                    group: { type: 'string' },
                    severity: { type: 'string', enum: ['error', 'warning'] }
                  }
                }
              }
            }
          }
        }
      }
    },
    async () => ({ ok: true, checks: PAGE_PROBLEM_CHECKS })
  )

  /**
   * RERENDER ALL PAGES
   *
   * Every page rendered again from its source, by the admin's own browser rather than by Puppeteer —
   * so it works on every instance, and it is the way to put right a wiki whose renders went blank or
   * stale with no headless browser to fix them. The browser drives it: this starts a run and lists the
   * pages, `sources` hands out their content a batch at a time, and each render comes back through the
   * PUT below. Stopping is not asking again, as for the page problem scan.
   *
   * A POST, though it changes nothing, because it is where a run starts and so where the audit log
   * records one. The renders themselves are not recorded one by one: a run is thousands of them, and
   * a row each would bury everything else in the log under one button press.
   */
  app.post(
    '/page-renders',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Start re-rendering every page from its source',
        description:
          'Lists every page on every site whose editor the frontend can render — markdown, visual and AsciiDoc — for the admin area to render one by one in the browser, which is what lets this work without the Puppeteer extension. Fetch the sources with `POST /system/page-renders/sources` and store each render with `PUT /system/page-renders/{pageId}`. Pages of other editors have no source to render and are only counted.',
        tags: ['System'],
        response: {
          200: {
            description: 'The pages to render',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              skipped: {
                type: 'number',
                description: 'Pages left out because their editor cannot be rendered.'
              },
              pages: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    siteId: { type: 'string', format: 'uuid' },
                    locale: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                    editor: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { pages, skipped } = await WIKI.models.rendering.listForRerender()
      await audit(req, 'admin', 'rerenderPages', { pages: pages.length })
      return { ok: true, pages, skipped }
    }
  )

  app.post<{ Body: { ids: string[] } }>(
    '/page-renders/sources',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Fetch the sources of a batch of pages to re-render',
        description:
          'Each page comes with the site’s config for its editor and its page extensions, which are what to render it with, and a hash of its content to send back with the render. A page that has gone, or whose editor cannot be rendered, is left out of the reply.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['ids'],
          properties: {
            ids: {
              type: 'array',
              items: { type: 'string', format: 'uuid' },
              maxItems: 50
            }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              pages: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    siteId: { type: 'string', format: 'uuid' },
                    path: { type: 'string' },
                    editor: { type: 'string' },
                    content: { type: 'string' },
                    contentHash: { type: 'string' },
                    config: { type: 'object', additionalProperties: true },
                    pageExtensions: { type: 'array', items: { type: 'string' } },
                    proseOnly: {
                      type: 'boolean',
                      description:
                        'True for an idea on a feedback board that is still as it was submitted: render it with the markdown ideas are submitted in, not a page’s.'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => ({
      ok: true,
      pages: await WIKI.models.rendering.sourcesForRerender(req.body.ids)
    })
  )

  app.put<{ Params: { pageId: string }; Body: { render: string; contentHash: string } }>(
    '/page-renders/:pageId',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Store a page render produced by the browser',
        description:
          'Sanitized like any render, against what the page’s current render shows it was allowed to carry — not against the caller’s permissions, so a re-render never brings back a script or a style that was stripped from the page when it was saved. Answers 409 when the page’s content has changed since its source was fetched, since the render would describe the content before that change.',
        tags: ['System'],
        params: {
          type: 'object',
          required: ['pageId'],
          properties: {
            pageId: { type: 'string', format: 'uuid' }
          }
        },
        body: {
          type: 'object',
          required: ['render', 'contentHash'],
          properties: {
            render: { type: 'string' },
            contentHash: { type: 'string' }
          }
        },
        response: {
          200: {
            description: 'Render stored',
            type: 'object',
            properties: {
              ok: { type: 'boolean' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const outcome = await WIKI.models.rendering.storeRerender(
        req.params.pageId,
        req.body.render,
        req.body.contentHash
      )
      switch (outcome) {
        case 'missing':
          return reply.notFound('This page no longer exists.')
        case 'changed':
          return reply.conflict('The page was changed while it was being rendered.')
        case 'unsupported':
          return reply.badRequest('Pages of this editor cannot be rendered.')
      }
      return { ok: true }
    }
  )

  /**
   * CHECK AND FIX CONTENT
   *
   * A site's pages brought up to date: tags in kebab-case, and three things Wiki.js 2.x wrote with a
   * class turned into the syntax 3.x writes them with. Driven by the admin's browser a batch at a time,
   * as Rerender All Pages is — a fix to the source changes the render, and the renderer is in the
   * frontend. This starts a run and lists the pages; `preview` says what the fixes would do to a batch
   * of them, new source included; and each page is saved through the PUT, which works the fixes out
   * again for itself and takes nothing from the browser but the render. See `models/contentFixes.ts`.
   *
   * The run is recorded in the audit log once, here. Every page it changes gets a version of its own,
   * attributed to whoever ran it, so the pages need no audit entry each.
   */
  app.post<{ Body: { siteId: string; fixes: ContentFix[] } }>(
    '/content-fixes',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Start checking and fixing the content of a site',
        description:
          'Lists every page on the site that one of the selected fixes could apply to — every page for `tags`, the markdown and visual pages for the rest — and hands out the id of the run, which every save of it sends back so that a git storage target publishes the run as one commit. With `tags` selected, also lists the page rules naming a tag that normalizing would rename, which would stop matching the pages they were written for.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['siteId', 'fixes'],
          properties: {
            siteId: { type: 'string', format: 'uuid' },
            fixes: CONTENT_FIXES_SCHEMA
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              runId: { type: 'string', format: 'uuid' },
              pages: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    locale: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                    editor: { type: 'string' }
                  }
                }
              },
              tagRuleConflicts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    group: { type: 'string' },
                    rule: { type: 'string' },
                    tag: { type: 'string' },
                    normalized: { type: 'string' }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId, fixes } = req.body
      if (!WIKI.sites[siteId]) {
        return reply.badRequest('This site does not exist.')
      }
      const pages = await WIKI.models.contentFixes.pagesFor(siteId, fixes)
      const tagRuleConflicts = fixes.includes('tags')
        ? await WIKI.models.contentFixes.tagRuleConflicts(siteId)
        : []
      await audit(req, 'admin', 'fixContent', { siteId, fixes, pages: pages.length })
      return { ok: true, runId: crypto.randomUUID(), pages, tagRuleConflicts }
    }
  )

  app.post<{ Body: { siteId: string; ids: string[]; fixes: ContentFix[] } }>(
    '/content-fixes/preview',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Work out what the fixes would change in a batch of pages',
        description:
          'Answers only for the pages a fix would change. Each comes with the fixes that apply to it, its tags as they would be, and — when a fix changes the source — the new source with the site’s config for its editor and its page extensions, for the browser to render. `contentHash` is to be sent back with the save.',
        tags: ['System'],
        body: {
          type: 'object',
          required: ['siteId', 'ids', 'fixes'],
          properties: {
            siteId: { type: 'string', format: 'uuid' },
            ids: {
              type: 'array',
              items: { type: 'string', format: 'uuid' },
              maxItems: 50
            },
            fixes: CONTENT_FIXES_SCHEMA
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              pages: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    locale: { type: 'string' },
                    path: { type: 'string' },
                    title: { type: 'string' },
                    editor: { type: 'string' },
                    url: { type: 'string' },
                    applied: { type: 'array', items: { type: 'string' } },
                    isEditLocked: { type: 'boolean' },
                    content: { type: 'string' },
                    contentHash: { type: 'string' },
                    tags: { type: 'array', items: { type: 'string' } },
                    config: { type: 'object', additionalProperties: true },
                    pageExtensions: { type: 'array', items: { type: 'string' } },
                    proseOnly: {
                      type: 'boolean',
                      description:
                        'True for an idea on a feedback board that is still as it was submitted: render it with the markdown ideas are submitted in, not a page’s.'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => ({
      ok: true,
      pages: await WIKI.models.contentFixes.previewBatch(
        req.body.siteId,
        req.body.ids,
        req.body.fixes
      )
    })
  )

  app.put<{
    Params: { pageId: string }
    Body: {
      siteId: string
      runId: string
      fixes: ContentFix[]
      contentHash: string
      render?: string
    }
  }>(
    '/content-fixes/:pageId',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Apply the fixes to a page and save it',
        description:
          'The fixes are applied again to the page as it stands, and the page saved like any edit: a version in its history, attributed to the caller, with the fixes it got as the reason for change. `render` is the browser’s render of the source `preview` gave, required when a fix changes the source, and sanitized against what the page’s current render shows it was allowed to carry — not against the caller’s permissions. Answers 409 when the source has changed since the preview, and 423 for a page locked against edits. Every save of one run must send the same `runId`.',
        tags: ['System'],
        params: {
          type: 'object',
          required: ['pageId'],
          properties: {
            pageId: { type: 'string', format: 'uuid' }
          }
        },
        body: {
          type: 'object',
          required: ['siteId', 'runId', 'fixes', 'contentHash'],
          properties: {
            siteId: { type: 'string', format: 'uuid' },
            runId: { type: 'string', format: 'uuid' },
            fixes: CONTENT_FIXES_SCHEMA,
            contentHash: { type: 'string' },
            render: { type: 'string' }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              changed: {
                type: 'boolean',
                description: 'False when the page no longer needed any of the fixes.'
              },
              applied: { type: 'array', items: { type: 'string' } },
              versionId: { type: ['string', 'null'], format: 'uuid' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const actor = actorFrom(req)
      if (!actor) {
        return reply.forbidden(userRequired(req, 'Fixing content'))
      }
      const { siteId, runId, fixes, contentHash, render } = req.body
      const outcome = await WIKI.models.contentFixes.fixPage(
        siteId,
        req.params.pageId,
        { fixes, contentHash, render, batchId: runId },
        actor
      )
      switch (outcome.status) {
        case 'missing':
          return reply.notFound('This page no longer exists.')
        case 'changed':
          return reply.conflict('The page was changed while it was being fixed.')
        case 'locked':
          throw new CustomError('pageEditLocked', 'This page is locked and cannot be edited.', 423)
        case 'renderMissing':
          return reply.badRequest('A fix changes the source of this page, so a render is required.')
        case 'unchanged':
          return { ok: true, changed: false, applied: [], versionId: null }
      }
      return { ok: true, changed: true, applied: outcome.applied, versionId: outcome.versionId }
    }
  )

  /**
   * REBUILD PAGE LINKS
   *
   * What every page points at, worked out again from the render each one already stores.
   *
   * Not a repair anybody should need after an ordinary edit: a page's links are rewritten every time
   * its render is. It is for the two cases where there was nothing to derive them from at the time —
   * content that predates the table, and a site whose locale prefixes or page extensions changed,
   * which changes what a link already written in a page addresses without touching the page.
   */
  app.post(
    '/page-links/rebuild',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Rebuild the page link index',
        description:
          'Queues a job that re-reads the stored render of every page on every site and records what each one links to. Runs in a worker thread because it touches all the content in the instance, so the response only says the job was queued.',
        tags: ['System'],
        response: {
          200: {
            description: 'Rebuild queued successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              id: {
                type: 'string',
                format: 'uuid',
                description: 'ID of the queued job, which the scheduler view lists.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const added = await WIKI.scheduler.addJob({ task: 'rebuildPageLinks' })
      if (!added?.id) {
        return reply.internalServerError('The scheduler could not queue the rebuild.')
      }

      await audit(req, 'admin', 'rebuildPageLinks', { jobId: added.id })

      return {
        ok: true,
        message: 'Page link rebuild queued successfully.',
        id: added.id
      }
    }
  )

  /**
   * REGENERATE ASSET THUMBNAILS
   *
   * A thumbnail is made whenever a file's bytes are written, so this is for the files that arrived
   * while Sharp was not installed, and PDFs uploaded before they were given one. Refused outright without it, rather than queueing a job that could
   * only do nothing.
   */
  app.post(
    '/thumbnails/regenerate',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Regenerate the thumbnail of every image and PDF',
        description:
          'Queues a job that reads every image and PDF on every site back from storage and makes its thumbnail again. A file that cannot be read keeps the thumbnail it has. Runs in the background, continuing in further jobs when there are more files than one can get through, so the response only says the job was queued. Needs the Sharp extension, and answers 503 without it.',
        tags: ['System'],
        response: {
          200: {
            description: 'Regeneration queued successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              id: {
                type: 'string',
                format: 'uuid',
                description: 'ID of the queued job, which the scheduler view lists.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (!(await isImageEditingAvailable())) {
        return reply.serviceUnavailable(
          'Making thumbnails needs the Sharp extension, which is not available on this server. It can be installed under Administration → Extensions.'
        )
      }
      const added = await WIKI.scheduler.addJob({ task: 'regenerateThumbnails' })
      if (!added?.id) {
        return reply.internalServerError('The scheduler could not queue the regeneration.')
      }

      await audit(req, 'admin', 'regenerateThumbnails', { jobId: added.id })

      return {
        ok: true,
        message: 'Thumbnail regeneration queued successfully.',
        id: added.id
      }
    }
  )

  /**
   * CHECK FOR UPDATE
   */
  app.post(
    '/checkForUpdate',
    {
      config: {
        permissions: ['access:admin']
      },
      schema: {
        summary: 'Check for Updates',
        tags: ['System'],
        response: {
          200: {
            description: 'Update Info',
            type: 'object',
            properties: {
              current: {
                type: 'string'
              },
              latest: {
                type: 'string'
              },
              latestDate: {
                type: 'string',
                format: 'date-time'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      // -> The task skips itself offline, which here would answer with whatever was stored last
      if (WIKI.config.offline) {
        return reply.badRequest('Wiki.js is in offline mode and cannot check for updates.')
      }

      const renderJob = await WIKI.scheduler.addJob({
        task: 'checkVersion',
        maxRetries: 0,
        promise: true
      })
      // NOTE: `addJob` resolves to undefined if enqueueing failed, in which case this throws —
      // preserving the existing behavior.
      await renderJob!.promise

      await audit(req, 'admin', 'checkForUpdate', { latest: WIKI.config.update.version })

      return {
        current: WIKI.version,
        latest: WIKI.config.update.version,
        latestDate: WIKI.config.update.versionDate
      }
    }
  )
}

export default routes
