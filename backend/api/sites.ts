import { validate as uuidValidate } from 'uuid'
import { audit } from '../helpers/audit.ts'
import { CustomError, isRedirectTarget, normalizePastedDestination } from '../helpers/common.ts'
import { maintenanceForRequest, MAINTENANCE_MODES } from '../helpers/maintenance.ts'
import type { MaintenanceMode } from '../helpers/maintenance.ts'
import { hostnameChangeRefusal } from '../helpers/requestTrust.ts'
import { detectImageMime, detectSvg, imageMimeTypes, svgMimeType } from '../helpers/images.ts'
import { siteAssetKinds } from '../models/sites.ts'
import type { SiteAssetKind } from '../models/sites.ts'
import type { FastifyInstance } from 'fastify'

/** How large one of a site's own images may be uploaded, before it is re-encoded. */
const imageUploadLimit = 10 * 1024 * 1024

/**
 * Site properties stored in the `config` JSONB column rather than as their own table column.
 * Anything listed here is merged into the existing config on update.
 */
const SITE_CONFIG_KEYS = [
  'title',
  'description',
  'company',
  'contentLicense',
  'footerExtra',
  'banner',
  'maintenance',
  'cookieConsent',
  'dataRooms',
  'pageExtensions',
  'colorizeBrokenLinks',
  'logoText',
  'sitemap',
  'discoverable',
  'auth',
  'authStrategies',
  'defaults',
  'editors',
  'features',
  'locales',
  'navigation',
  'robots',
  'uploads'
] as const

/**
 * Sites API Routes
 */
async function routes(app: FastifyInstance) {
  // -> An image upload is the raw file rather than a multipart form: one file, no fields, and no
  //    dependency to add. Registered inside this plugin, so every other route keeps rejecting an
  //    image body outright.
  app.addContentTypeParser(
    [...imageMimeTypes, svgMimeType],
    { parseAs: 'buffer', bodyLimit: imageUploadLimit },
    (req, body, done) => {
      done(null, body)
    }
  )

  app.get(
    '/',
    {
      config: {
        /*
          `manage:sites` as well as `access:admin`, because managing sites starts with seeing which
          ones there are — the admin area's site selector is filled from here, and every site-bound
          screen hangs off it. `read:sites` used to stand where `manage:sites` does and was never a
          permission anybody could hold: nothing validates a name, and one that is not on the list
          the group editor offers simply never matches.
        */
        permissions: ['manage:sites', 'access:admin']
      },
      schema: {
        summary: 'List all sites',
        tags: ['Sites'],
        response: {
          200: {
            description: 'List of all sites',
            type: 'array',
            items: { $ref: 'Site#' }
          }
        }
      }
    },
    async () => {
      const sites = await WIKI.models.sites.getAllSites()
      return sites.map((s: any) => ({
        ...s.config,
        id: s.id,
        hostname: s.hostname,
        isEnabled: s.isEnabled,
        // -> See the note in `api/bootstrap.ts`: the stored block is not the one that is served
        comments: WIKI.models.comments.publicConfigFor(s.id),
        // -> Instance-wide, but drawn per page: whether a version an assistant wrote is marked
        showAiBadge: WIKI.models.mcp.getConfig().showAiBadge
      }))
    }
  )

  app.get<{ Params: { siteIdorHostname: string }; Querystring: { strict?: boolean } }>(
    '/:siteIdorHostname',
    {
      config: {
        maintenance: 'open',
        publicAccess: true
      },
      schema: {
        summary: 'Get site info',
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteIdorHostname: {
              type: 'string',
              description: 'Either a site ID, hostname or "current" to use the request hostname.',
              anyOf: [{ format: 'uuid' }, { enum: ['current'] }, { pattern: '^[a-z0-9.-]+$' }]
            }
          },
          required: ['siteIdorHostname']
        },
        querystring: {
          type: 'object',
          properties: {
            strict: {
              type: 'boolean',
              description:
                'Whether to only return a site that exactly matches the hostname. Wildcard sites will not be matched.',
              default: false
            }
          }
        },
        response: {
          200: {
            description: 'Site info',
            type: 'object',
            $ref: 'Site#'
          }
        }
      }
    },
    async (req, reply) => {
      let site: any
      if (req.params.siteIdorHostname === 'current' && req.hostname) {
        site = await WIKI.models.sites.getSiteByHostname({
          hostname: req.hostname,
          strict: req.query.strict
        })
      } else if (uuidValidate(req.params.siteIdorHostname)) {
        site = await WIKI.models.sites.getSiteById({ id: req.params.siteIdorHostname })
      } else {
        site = await WIKI.models.sites.getSiteByHostname({
          hostname: req.params.siteIdorHostname,
          strict: req.query.strict
        })
      }
      if (site) {
        return {
          ...site.config,
          id: site.id,
          hostname: site.hostname,
          isEnabled: site.isEnabled,
          comments: WIKI.models.comments.publicConfigFor(site.id),
          // -> Instance-wide, but drawn per page: whether a version an assistant wrote is marked
          showAiBadge: WIKI.models.mcp.getConfig().showAiBadge,
          // -> What the cookie consent banner offers a choice about
          hasAnalytics: WIKI.models.analytics.servesTags(site.id),
          // -> Whether this requester is held back by it, and its bypass list only for an admin
          maintenance: maintenanceForRequest(req, site.id)
        }
      } else {
        return reply.notFound('Site does not exist.')
      }
    }
  )

  /**
   * CREATE SITE
   */
  app.post<{ Body: { hostname: string; title: string } }>(
    '/',
    {
      config: {
        // -> `create:sites` stood beside this one and matched nobody; see the note on the listing above
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Create a new site',
        tags: ['Sites'],
        body: {
          type: 'object',
          required: ['hostname', 'title'],
          properties: {
            hostname: {
              type: 'string',
              minLength: 1,
              maxLength: 255,
              pattern: '^(\\*|[a-z0-9.-]+)$'
            },
            title: {
              type: 'string',
              minLength: 1,
              maxLength: 255
            }
          },
          examples: [
            {
              hostname: 'wiki.example.org',
              title: 'My Wiki Site'
            }
          ]
        },
        response: {
          200: {
            description: 'Site created successfully',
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
                format: 'uuid'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      // -> Validate inputs
      if (
        !req.body.hostname ||
        req.body.hostname.length < 1 ||
        !/^(\\*)|([a-z0-9\-.:]+)$/.test(req.body.hostname)
      ) {
        throw new CustomError('siteCreateInvalidHostname', 'Invalid Site Hostname')
      }
      if (!req.body.title || req.body.title.length < 1 || !/^[^<>"]+$/.test(req.body.title)) {
        throw new CustomError('siteCreateInvalidTitle', 'Invalid Site Title')
      }

      // -> Check for duplicate hostname
      if (!(await WIKI.models.sites.isHostnameUnique(req.body.hostname))) {
        if (req.body.hostname === '*') {
          throw new CustomError(
            'siteCreateDuplicateCatchAll',
            'A site with a catch-all hostname already exists! Cannot have 2 catch-all hostnames.'
          )
        } else {
          throw new CustomError(
            'siteCreateDuplicateHostname',
            'A site with a this hostname already exists! Cannot have duplicate hostnames.'
          )
        }
      }

      // -> Create site
      try {
        const result = await WIKI.models.sites.createSite(req.body.hostname, {
          title: req.body.title
        })

        await audit(req, 'admin', 'createSite', {
          siteId: result.id,
          hostname: req.body.hostname,
          title: req.body.title
        })

        return {
          ok: true,
          message: 'Site created successfully.',
          id: result.id
        }
      } catch (err: any) {
        WIKI.logger.warn(err)
        return reply.internalServerError()
      }
    }
  )

  /**
   * UPDATE SITE
   */
  app.put<{
    Params: { siteId: string }
    Body: {
      isEnabled?: boolean
      hostname?: string
      title?: string
      description?: string
      company?: string
      contentLicense?: string
      footerExtra?: string
      banner?: { isEnabled?: boolean; title?: string; content?: string }
      maintenance?: { mode?: MaintenanceMode; bypassGroups?: string[] }
      cookieConsent?: { isEnabled?: boolean; message?: string }
      dataRooms?: {
        defaultLifetimeDays?: number
        maxLifetimeDays?: number
        allowNeverExpire?: boolean
        maxRoomSize?: number
      }
      pageExtensions?: string[]
      colorizeBrokenLinks?: boolean
      logoText?: boolean
      sitemap?: boolean
      discoverable?: boolean
      auth?: Record<string, any>
      authStrategies?: Array<{ id: string; order?: number; isVisible?: boolean }>
      defaults?: Record<string, any>
      editors?: Record<string, { isActive?: boolean; config?: Record<string, any> }>
      features?: Record<string, any>
      navigation?: {
        addPagesToParentMenu?: boolean
        addPagesPlacement?: 'alphabetical' | 'end'
        removePagesFromParentMenu?: boolean
        migrateLinksOnMove?: boolean
        migrateLinksPlacement?: 'alphabetical' | 'end'
        updateLabelsOnRename?: boolean
        createFolderMenus?: boolean
        deleteOrphanedMenus?: boolean
        includeStorageOperations?: boolean
        showParentLink?: boolean
        showFolderPages?: boolean
        truncateItems?: boolean
      }
      locales?: {
        primary?: string
        active?: string[]
        forcePrefix?: boolean
        showMenu?: boolean
      }
      robots?: Record<string, any>
      uploads?: Record<string, any>
    }
  }>(
    '/:siteId',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Update a site',
        description:
          "Every site setting except its theme and its storage, which have routes and permissions of their own — see `PUT /sites/{siteId}/theme` (`manage:theme`) and `PUT /sites/{siteId}/storage` (`manage:storage`). The three do not overlap, so changing all of a site's settings takes all three.",
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['siteId']
        },
        body: {
          type: 'object',
          properties: {
            isEnabled: {
              type: 'boolean'
            },
            hostname: {
              type: 'string',
              minLength: 1,
              maxLength: 255,
              pattern: '^(\\*|[a-z0-9.-]+)$'
            },
            title: {
              type: 'string',
              minLength: 1,
              maxLength: 255
            },
            description: {
              type: 'string'
            },
            company: {
              type: 'string'
            },
            contentLicense: {
              type: 'string'
            },
            footerExtra: {
              type: 'string'
            },
            banner: {
              $ref: 'Site#/properties/banner'
            },
            // -> Not a `$ref` to the site's own: `isBypassed` is computed per request, never stored
            maintenance: {
              type: 'object',
              additionalProperties: false,
              properties: {
                mode: {
                  type: 'string',
                  enum: [...MAINTENANCE_MODES]
                },
                bypassGroups: {
                  type: 'array',
                  maxItems: 100,
                  uniqueItems: true,
                  items: { type: 'string', format: 'uuid' }
                }
              }
            },
            cookieConsent: {
              $ref: 'Site#/properties/cookieConsent'
            },
            pageExtensions: {
              type: 'array',
              items: {
                type: 'string',
                pattern: '^[a-z0-9]+$'
              }
            },
            colorizeBrokenLinks: {
              $ref: 'Site#/properties/colorizeBrokenLinks'
            },
            logoText: {
              type: 'boolean'
            },
            sitemap: {
              type: 'boolean'
            },
            discoverable: {
              type: 'boolean'
            },
            auth: {
              $ref: 'Site#/properties/auth'
            },
            authStrategies: {
              $ref: 'Site#/properties/authStrategies'
            },
            dataRooms: {
              $ref: 'Site#/properties/dataRooms'
            },
            defaults: {
              $ref: 'Site#/properties/defaults'
            },
            editors: {
              $ref: 'Site#/properties/editors'
            },
            features: {
              $ref: 'Site#/properties/features'
            },
            locales: {
              $ref: 'Site#/properties/locales'
            },
            navigation: {
              $ref: 'Site#/properties/navigation'
            },
            robots: {
              $ref: 'Site#/properties/robots'
            },
            uploads: {
              $ref: 'Site#/properties/uploads'
            }
          },
          examples: [
            {
              hostname: 'wiki.example.org',
              title: 'My Wiki Site'
            }
          ]
        },
        response: {
          200: {
            description: 'Site updated successfully',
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
      // -> Validate inputs
      if (req.body.title !== undefined && !/^[^<>"]+$/.test(req.body.title)) {
        throw new CustomError('siteUpdateInvalidTitle', 'Invalid Site Title')
      }
      // -> Each is navigated to by the browser; see `isRedirectTarget` for why that narrows them
      for (const key of ['loginRedirect', 'welcomeRedirect', 'logoutRedirect'] as const) {
        const value = req.body.auth?.[key]
        if (value !== undefined && value !== '' && !isRedirectTarget(value)) {
          throw new CustomError(
            'siteUpdateInvalidRedirect',
            `${key} must be a path on this wiki or an http(s) URL.`
          )
        }
      }

      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }

      // -> Check for duplicate hostname
      if (
        req.body.hostname !== undefined &&
        req.body.hostname !== site.hostname &&
        !(await WIKI.models.sites.isHostnameUnique(req.body.hostname))
      ) {
        if (req.body.hostname === '*') {
          throw new CustomError(
            'siteUpdateDuplicateCatchAll',
            'A site with a catch-all hostname already exists! Cannot have 2 catch-all hostnames.'
          )
        } else {
          throw new CustomError(
            'siteUpdateDuplicateHostname',
            'A site with a this hostname already exists! Cannot have duplicate hostnames.'
          )
        }
      }

      if (req.body.hostname !== undefined) {
        const refusal = hostnameChangeRefusal(
          req,
          Object.values(WIKI.sites).map((s: any) =>
            s.id === site.id ? req.body.hostname : s.hostname
          )
        )
        if (refusal) {
          throw new CustomError('siteUpdateHostnameUnreachable', refusal)
        }
      }

      // -> Validate locales against the installed ones, and against what the site ends up with once
      //    the patch is merged, so that a partial update cannot leave the primary locale inactive
      if (req.body.locales) {
        const installedCodes = (await WIKI.models.locales.getInstalledLocales()).map(
          (lc: any) => lc.code
        )
        const active = req.body.locales.active ?? site.config.locales?.active ?? []
        const primary = req.body.locales.primary ?? site.config.locales?.primary

        if (active.length < 1) {
          throw new CustomError(
            'siteUpdateNoActiveLocale',
            'At least one active locale is required.'
          )
        }
        const unknownCodes = [...active, primary].filter(
          (code) => code && !installedCodes.includes(code)
        )
        if (unknownCodes.length > 0) {
          throw new CustomError(
            'siteUpdateUnknownLocale',
            `Locale is not installed: ${[...new Set(unknownCodes)].join(', ')}`
          )
        }
        if (!active.includes(primary)) {
          throw new CustomError(
            'siteUpdatePrimaryLocaleNotActive',
            'The primary locale must be one of the active locales.'
          )
        }
      }

      // -> Maintenance mode, judged against what the site ends up with once the patch is merged
      if (req.body.maintenance) {
        const bypassGroups: string[] =
          req.body.maintenance.bypassGroups ?? site.config.maintenance?.bypassGroups ?? []
        if (req.body.maintenance.bypassGroups) {
          // -> The guests group IS the anonymous visitor: letting it through is turning the mode off
          //    for the public while it still reads as on
          if (bypassGroups.includes(WIKI.data.systemIds.guestsGroupId)) {
            throw new CustomError(
              'siteUpdateMaintenanceGuests',
              'The Guests group cannot bypass maintenance mode.'
            )
          }
          const known = new Set((await WIKI.models.groups.getAllGroups()).map((g) => g.id))
          const unknown = bypassGroups.filter((id) => !known.has(id))
          if (unknown.length > 0) {
            throw new CustomError('siteUpdateUnknownGroup', `No such group: ${unknown.join(', ')}`)
          }
        }
        /*
          Nobody may switch on a mode that holds THEM back. The site's settings are behind the mode
          like everything else, so an administrator with `manage:sites` who is in none of the bypass
          groups would be refused the very save that turns it off again, and only `manage:system`
          could undo it.
        */
        const mode = req.body.maintenance.mode ?? site.config.maintenance?.mode ?? 'off'
        const actor = WIKI.models.groups.actorForRequest(req)
        if (
          mode !== 'off' &&
          !actor.permissions.includes('manage:system') &&
          !bypassGroups.some((id) => actor.groupIds.includes(id))
        ) {
          throw new CustomError(
            'siteUpdateMaintenanceLockout',
            'Add one of your own groups to the maintenance bypass list first: otherwise this maintenance mode would also apply to you, and you could not turn it off again.'
          )
        }
      }

      // -> Against what the site ends up with once the patch is merged, like the locales above
      if (req.body.dataRooms) {
        const dataRooms = { ...site.config.dataRooms, ...req.body.dataRooms }
        if (dataRooms.defaultLifetimeDays > dataRooms.maxLifetimeDays) {
          throw new CustomError(
            'siteUpdateDataRoomLifetime',
            'The default lifetime of a data room cannot be longer than the longest allowed.'
          )
        }
      }

      // -> Split the patch between real columns and the config JSONB blob
      const config: Record<string, any> = {}
      for (const key of SITE_CONFIG_KEYS) {
        if (req.body[key] !== undefined) {
          config[key] = req.body[key]
        }
      }

      /*
        The pasted-uploads destination is stored in one form, so that what the admin area reads back is
        what an upload will do with it -- `assets/`, `./assets` and `assets` are the same folder, and
        the editor should not have to know that.
      */
      if (config.uploads?.pastedDestination !== undefined) {
        config.uploads.pastedDestination = normalizePastedDestination(
          config.uploads.pastedDestination
        )
      }

      // -> Update site
      try {
        await WIKI.models.sites.updateSite(req.params.siteId, {
          hostname: req.body.hostname,
          isEnabled: req.body.isEnabled,
          ...(Object.keys(config).length < 1 ? {} : { config })
        })

        // -> The config is a large nested blob covering everything from the theme to the storage
        //    layout, so its top-level sections are what is recorded rather than the whole of it
        await audit(req, 'admin', 'updateSite', {
          siteId: req.params.siteId,
          ...(req.body.hostname !== undefined ? { hostname: req.body.hostname } : {}),
          ...(req.body.isEnabled !== undefined ? { isEnabled: req.body.isEnabled } : {}),
          changedFields: [
            ...(req.body.hostname !== undefined ? ['hostname'] : []),
            ...(req.body.isEnabled !== undefined ? ['isEnabled'] : []),
            ...Object.keys(config).map((section) => `config.${section}`)
          ]
        })

        return {
          ok: true,
          message: 'Site updated successfully.'
        }
      } catch (err: any) {
        WIKI.logger.warn(err)
        return reply.internalServerError()
      }
    }
  )

  /**
   * UPDATE SITE THEME
   *
   * Its own route rather than a section of `PUT /:siteId`, because it is its own permission:
   * `manage:theme` is how a wiki hands somebody the look of a site without handing them its
   * hostname, its locales, its authentication or its page defaults. Folding the theme into the
   * general update would mean either refusing a theme manager outright — which is what happened
   * before this existed, since the admin area offers them the screen — or granting them every
   * other setting in the same body.
   *
   * `manage:sites` is NOT accepted here, and that is the point rather than an oversight: a site's
   * settings are split across three permissions that do not overlap (`manage:sites`, `manage:theme`,
   * `manage:storage`), so somebody who is to change all of them holds all three.
   *
   * There is no matching `GET`: a site's theme is public, served with the site itself to every
   * reader that has to draw it, so `GET /sites/{siteIdorHostname}` already answers with it and a
   * second copy behind a permission would say the same thing less usefully.
   */
  app.put<{ Params: { siteId: string }; Body: Record<string, any> }>(
    '/:siteId/theme',
    {
      config: {
        // -> `manage:theme` alone. The three permissions covering a site's settings are deliberately
        //    disjoint, so holding `manage:sites` says nothing about the look of the site
        permissions: ['manage:theme']
      },
      schema: {
        summary: "Update a site's theme",
        description:
          "The site's appearance: its colors, fonts, layout choices and the raw CSS, head and body it injects into every page. Merged onto what is stored, so a partial body leaves the rest alone.\n\nThe three `inject*` fields are served into the document as written — that is what they are for — so this route is a trust boundary, and `manage:theme` is a permission to hand out on that understanding.",
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['siteId']
        },
        body: { $ref: 'Site#/properties/theme' },
        response: {
          200: {
            description: 'Site theme updated successfully',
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
      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }
      await WIKI.models.sites.updateSite(req.params.siteId, { config: { theme: req.body } })

      // -> Which fields were set, never their values: `injectCSS` and friends are whole stylesheets
      //    and scripts, and the audit log records what was touched rather than copying content into it
      await audit(req, 'admin', 'updateSiteTheme', {
        siteId: req.params.siteId,
        changedFields: Object.keys(req.body)
      })

      return {
        ok: true,
        message: 'Site theme updated successfully.'
      }
    }
  )

  /**
   * APPLY TOC DEPTH TO ALL PAGES
   *
   * The site default only reaches pages created after it is set, so this is how an administrator
   * brings the existing ones in line. The depth is taken from the body rather than read from the
   * stored default, so what is applied is what the confirmation showed, saved or not.
   */
  app.post<{ Params: { siteId: string }; Body: { min: number; max: number } }>(
    '/:siteId/defaults/toc-depth/apply',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Apply a ToC depth to every page of a site',
        description:
          "Sets the table of contents depth of every page in the site, overriding what each page had. Not a save: no version is recorded and no page's last-updated date moves. Edit-locked pages are left unchanged and counted in `skippedLocked`.",
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['siteId']
        },
        body: {
          type: 'object',
          properties: {
            min: { type: 'integer', minimum: 1, maximum: 6 },
            max: { type: 'integer', minimum: 1, maximum: 6 }
          },
          required: ['min', 'max'],
          additionalProperties: false
        },
        response: {
          200: {
            description: 'ToC depth applied',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              updated: { type: 'integer' },
              skippedLocked: { type: 'integer' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { min, max } = req.body
      if (min > max) {
        return reply.badRequest('The minimum depth cannot be greater than the maximum.')
      }
      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }
      const result = await WIKI.models.pages.applyTocDepth(req.params.siteId, { min, max })

      await audit(req, 'admin', 'applySiteTocDepth', {
        siteId: req.params.siteId,
        updated: result.updated
      })

      return { ok: true, ...result }
    }
  )

  /**
   * UPLOAD SITE IMAGE
   */
  app.put<{ Params: { siteId: string; kind: SiteAssetKind } }>(
    '/:siteId/images/:kind',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: "Replace one of a site's images",
        description: `The body is the raw image, not a multipart form — send the file itself with its \`Content-Type\`. At most ${imageUploadLimit / 1024 / 1024} MB, and it must really be one of the accepted formats: the bytes are checked, not the declared type.\n\nA raster upload is re-encoded to the size and format the image is served at — 512x512 WebP for a logo, 180x180 PNG for a favicon, 1920x1080 WebP for a login background — when the Sharp extension is installed, and stored as uploaded when it is not. An SVG is never re-encoded, and neither is an animated GIF or WebP uploaded as a logo or a login background, which re-encoding would reduce to its first frame. It is sanitized — scripts, event handlers and anything else that does not draw are removed — when the security settings' \`uploadScanSVG\` is on, which also refuses one that has no \`svg\` root element, and is stored as uploaded when it is off.\n\nA logo also gets a PNG copy at most 256x64, SVG included, which is what the site's emails show; it needs the Sharp extension, and without it the emails show the site's name alone. It is served from \`/_site/<siteId>/logoMail\`.\n\nServed afterwards from \`/_site/<siteId>/<kind>\`, which falls back to the built-in default until something is uploaded.`,
        tags: ['Sites'],
        consumes: [...imageMimeTypes, svgMimeType],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            },
            kind: {
              type: 'string',
              description: 'Which of the site images to replace.',
              enum: [...siteAssetKinds]
            }
          },
          required: ['siteId', 'kind']
        },
        response: {
          200: {
            description: 'Image uploaded successfully',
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
      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }

      const data = req.body
      if (!Buffer.isBuffer(data) || data.length < 1) {
        throw new CustomError('siteImageEmpty', 'No image was sent.')
      }
      // -> The declared content type got the request this far; what the bytes actually are is what
      //    decides, since they are what gets stored and served back
      if (!detectImageMime(data) && !detectSvg(data)) {
        throw new CustomError(
          'siteImageInvalidImage',
          'Not an SVG, PNG, JPEG, WebP or GIF image, whatever the request said it was.'
        )
      }

      await WIKI.models.sites.setAsset(req.params.siteId, req.params.kind, data)

      await audit(req, 'admin', 'updateSiteImage', {
        siteId: req.params.siteId,
        kind: req.params.kind
      })

      return {
        ok: true,
        message: 'Image uploaded successfully.'
      }
    }
  )

  /**
   * CLEAR SITE IMAGE
   */
  app.delete<{ Params: { siteId: string; kind: SiteAssetKind } }>(
    '/:siteId/images/:kind',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: "Remove one of a site's images",
        description:
          'Leaves the built-in default to be served in its place again. Succeeds even if there was no image to remove.',
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            },
            kind: {
              type: 'string',
              description: 'Which of the site images to remove.',
              enum: [...siteAssetKinds]
            }
          },
          required: ['siteId', 'kind']
        },
        response: {
          200: {
            description: 'Image cleared successfully',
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
      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }

      await WIKI.models.sites.clearAsset(req.params.siteId, req.params.kind)

      await audit(req, 'admin', 'deleteSiteImage', {
        siteId: req.params.siteId,
        kind: req.params.kind
      })

      return {
        ok: true,
        message: 'Image cleared successfully.'
      }
    }
  )

  /**
   * DELETE SITE
   */
  app.delete<{ Params: { siteId: string }; Querystring: { force?: boolean } }>(
    '/:siteId',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Delete a site',
        description:
          'A site still holding pages or assets is refused with 409, unless `force` is set — which takes `manage:system`, and deletes all of its content with it.',
        tags: ['Sites'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['siteId']
        },
        querystring: {
          type: 'object',
          properties: {
            force: {
              type: 'boolean',
              default: false,
              description:
                'Delete the site along with all of its content: pages, their history and comments, assets and the page tree. Requires `manage:system`.'
            }
          }
        },
        response: {
          204: {
            description: 'Site deleted successfully'
          }
        }
      }
    },
    async (req, reply) => {
      // -> Read before it goes, so that the entry can say which site this was rather than only which
      //    id it had
      const doomed = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      const force = req.query.force === true
      // -> Deleting every page and file on a site is not a site setting, so `manage:sites` alone
      //    does not buy it
      if (force && !WIKI.models.groups.actorForRequest(req).permissions.includes('manage:system')) {
        return reply.forbidden('Only an administrator with manage:system may force a site delete.')
      }
      const refusal = hostnameChangeRefusal(
        req,
        Object.values(WIKI.sites)
          .filter((s: any) => s.id !== req.params.siteId)
          .map((s: any) => s.hostname)
      )
      if (refusal) {
        return reply.conflict(refusal)
      }
      try {
        if ((await WIKI.models.sites.countSites()) <= 1) {
          reply.conflict('Cannot delete the last site. At least 1 site must exist at all times.')
        } else if (await WIKI.models.sites.deleteSite(req.params.siteId, { force })) {
          await audit(req, 'admin', 'deleteSite', {
            siteId: req.params.siteId,
            hostname: doomed?.hostname ?? null,
            title: doomed?.config?.title ?? null,
            force
          })
          reply.code(204)
        } else {
          reply.badRequest('Site does not exist.')
        }
      } catch (err: any) {
        // -> Pages, assets and the page tree all reference the site without a cascade, so a site
        //    still holding content cannot be removed. That is a conflict to
        //    report, not a server fault.
        if (err.cause?.code === '23503' || err.code === '23503') {
          return reply.conflict(
            'Cannot delete a site that still holds content. Delete its pages and assets first.'
          )
        }
        reply.send(err)
      }
    }
  )
}

export default routes
