import { audit } from '../helpers/audit.ts'
import { maskSensitiveProps } from '../helpers/common.ts'
import { STORAGE_DIRECT_ACCESS_FALLBACKS, STORAGE_TARGET_STATUSES } from '../models/storage.ts'
import { userRequired } from './pages.ts'
import type { FastifyInstance } from 'fastify'
import type { StorageSiteConfigInput, StorageTargetInput } from '../models/storage.ts'

/**
 * Storage API Routes
 */
async function routes(app: FastifyInstance) {
  /**
   * GET SITE STORAGE CONFIGURATION
   */
  app.get<{ Params: { siteId: string } }>(
    '/sites/:siteId/storage',
    {
      config: {
        /*
          A site's storage configuration is a site's own setting — where this site's content is
          written and which target it is served from — so it belongs to whoever manages sites, the
          way its analytics, comments and blocks do. What a target holds is not instance-wide: the
          modules are installed with the wiki and this only says which of them this site uses.

          Credentials are not what makes it `manage:system` either, because they never come back:
          every `sensitive` prop is masked on the way out, here and in `PUT` below. Nor can they be
          sent somewhere else: a stored secret is kept only while the target's `credentialScope`
          props (its host, or the repository on it) stay as they were — see `storage.buildConfig`.
        */
        permissions: ['manage:storage']
      },
      schema: {
        summary: 'Get the storage configuration of a site',
        description:
          'The site-wide settings, plus one target per storage module installed in `modules/storage`, whether or not it has ever been enabled. A configuration value belonging to a prop marked `sensitive` is write-only and comes back masked, never as the stored secret. Where a given file is written and where it is read from are both derived from this configuration rather than recorded per file, so changing it changes where content is looked for, not where it already sits.',
        tags: ['Storage'],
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
        response: {
          200: {
            description: 'Storage configuration of the site',
            type: 'object',
            properties: {
              largeThreshold: {
                type: 'string',
                description:
                  'Size at or above which an asset counts as a large file, e.g. `5MB`. One answer for the whole site: a file has to be the same kind of thing to every target.'
              },
              sitePrefix: {
                type: 'boolean',
                description:
                  'Whether the paths a target stores content under are filed inside a folder named after the site. Off by default, since a target belongs to one site and its configured root is therefore already the folder of that site; turn it on for two sites sharing a location.'
              },
              localePrefix: {
                type: 'boolean',
                description:
                  'Whether the paths a target stores content under are bracketed by locale. On by default. Off, the site stores its primary locale only, directly under the root - content in any other locale has no path and is not written to a path-based target at all.'
              },
              stripLeadingH1: {
                type: 'boolean',
                description:
                  'Whether a markdown or AsciiDoc page is stored with its title as a leading H1 (`# Title` or `= Title`). Off by default. On, an import takes the H1 a file opens with off the body and uses it as the page title, and every such page written to a path-based target gets its title put back as that H1.'
              },
              mapReadmeToHome: {
                type: 'boolean',
                description:
                  'Whether the home page is filed as the README at the root of the tree rather than as `home`. Off by default. On, a root `README`, `README.md`, `README.MD` or `README.adoc` is imported as the home page, and a markdown or AsciiDoc home page is written back under whichever README of its format is already there - `README.md` or `README.adoc` when none is.'
              },
              syncInterval: {
                type: 'string',
                description:
                  'How often a target with a remote is synchronized, e.g. `5m` or `1h`. Applies to every target of the site that has a remote at all; the others have nothing to synchronize with and ignore it.'
              },
              directAccessFallback: {
                type: 'string',
                enum: [...STORAGE_DIRECT_ACCESS_FALLBACKS],
                description:
                  'What happens when a target set to hand out direct links cannot sign one. `stream` serves the bytes through the wiki instead, so a signing misconfiguration costs performance rather than breaking every image; `error` fails the request, so it cannot go unnoticed. Either way the target records a warning.'
              },
              targets: {
                type: 'array',
                items: { $ref: 'StorageTarget#' }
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
      const layout = WIKI.models.storage.pathLayoutFor(req.params.siteId)
      return {
        largeThreshold: WIKI.models.storage.largeThresholdFor(req.params.siteId),
        sitePrefix: layout.sitePrefix,
        localePrefix: layout.localePrefix,
        stripLeadingH1: WIKI.models.storage.stripLeadingH1For(req.params.siteId),
        mapReadmeToHome: WIKI.models.storage.mapReadmeToHomeFor(req.params.siteId),
        syncInterval: `${WIKI.models.storage.syncIntervalFor(req.params.siteId)}m`,
        directAccessFallback: WIKI.models.storage.directAccessFallbackFor(req.params.siteId),
        /*
          Masked here rather than in the model: the targets the model hands out are the ones the
          storage modules read their credentials from, so this is the last point at which a secret
          can be taken out without taking it away from the code that needs it.

          A prop declared `sensitive` is write-only. The mask comes back with the rest of the
          configuration on a save and is understood as "unchanged" — see `buildConfig`.
        */
        targets: (await WIKI.models.storage.getSiteTargets(req.params.siteId)).map((target) => ({
          ...target,
          config: maskSensitiveProps(target.props, target.config)
        }))
      }
    }
  )

  /**
   * GET SITE STORAGE STATUS
   */
  app.get<{ Params: { siteId: string } }>(
    '/sites/:siteId/storage/status',
    {
      config: {
        permissions: ['manage:storage']
      },
      schema: {
        summary: "Get the health of a site's storage targets",
        description:
          'How each enabled target is behaving, and nothing else - no configuration and no credentials. A target that is disabled is absent rather than reported: it is not being asked to do anything, so what it last recorded is history. Answered from the same cache the upload path resolves through, so it is current without costing a query.',
        tags: ['Storage'],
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
        response: {
          200: {
            description: 'Health of the site storage targets',
            type: 'object',
            properties: {
              targets: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    title: { type: 'string' },
                    isEnabled: { type: 'boolean' },
                    state: {
                      type: 'object',
                      properties: {
                        status: {
                          type: 'string',
                          enum: [...STORAGE_TARGET_STATUSES]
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
    async (req, reply) => {
      const site = await WIKI.models.sites.getSiteById({ id: req.params.siteId })
      if (!site) {
        return reply.notFound('Site does not exist.')
      }
      return { targets: await WIKI.models.storage.healthFor(req.params.siteId) }
    }
  )

  /**
   * UPDATE SITE STORAGE CONFIGURATION
   */
  app.put<{
    Params: { siteId: string }
    Body: StorageSiteConfigInput & { targets?: StorageTargetInput[] }
  }>(
    '/sites/:siteId/storage',
    {
      config: {
        // -> The same site-bound setting the `GET` above answers with; see the note there
        permissions: ['manage:storage']
      },
      schema: {
        summary: 'Update the storage configuration of a site',
        description:
          'Only the targets listed are affected, and within each of them only the fields provided. Everything is validated before any of it is written, so a rejected request changes nothing. Changing the path layout moves nothing: content already stored stays where the previous layout put it, and a target holding it has export and import actions for putting that right.',
        tags: ['Storage'],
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
            largeThreshold: {
              type: 'string',
              maxLength: 32,
              description: 'A size such as `5MB`. Applies to every target of the site.'
            },
            sitePrefix: {
              type: 'boolean',
              description: 'Prepend the site id to every path. Applies to every target of the site.'
            },
            localePrefix: {
              type: 'boolean',
              description:
                'Prepend the locale to every path. Applies to every target of the site. Turning it off leaves every locale but the primary one without a path to be stored under.'
            },
            stripLeadingH1: {
              type: 'boolean',
              description:
                'Take the H1 a markdown or AsciiDoc file opens with as the page title on import, and write the title back as that H1. Applies to every target of the site.'
            },
            mapReadmeToHome: {
              type: 'boolean',
              description:
                'File the home page as the README at the root of the tree. Applies to every target of the site. Nothing already stored is renamed.'
            },
            syncInterval: {
              type: 'string',
              maxLength: 32,
              description:
                'A whole number of minutes or hours, such as `5m` or `1h`. The scheduler ticks once a minute, so this is honoured to the minute and cannot be shorter than one.'
            },
            directAccessFallback: {
              type: 'string',
              enum: [...STORAGE_DIRECT_ACCESS_FALLBACKS],
              description: 'What to do when a direct link cannot be signed.'
            },
            targets: {
              type: 'array',
              items: { $ref: 'StorageTargetInput#' }
            }
          }
        },
        response: {
          200: {
            description: 'Storage configuration updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              updated: {
                type: 'integer',
                description:
                  'How many target rows were written. A target already in the requested state still counts.'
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

      // -> Validated as a whole first: a partially applied storage configuration is worse than a
      //    refused one, since the admin area saves every target at once
      const invalidConfig = WIKI.models.storage.validateSiteConfig(req.body)
      if (invalidConfig) {
        return reply.badRequest(invalidConfig)
      }
      const current = await WIKI.models.storage.getSiteTargets(req.params.siteId)
      const patches = []
      for (const patch of req.body.targets ?? []) {
        const target = current.find((t) => t.id === patch.id)
        if (!target) {
          return reply.notFound(`Storage target ${patch.id} does not exist.`)
        }
        patches.push({ target, patch })
      }
      // -> Every target's folders as they will stand after this request, the ones it moves included,
      //    since a folder may not overlap any of them. The same rules hold for every caller, and
      //    what a target may reach beyond its own configuration is the storage settings' to say
      //    (`security.storagePolicy`), which take `manage:system` rather than `manage:storage`
      const roots = await WIKI.models.storage.localRoots(patches)
      for (const { target, patch } of patches) {
        const invalid = WIKI.models.storage.validateTarget(target, patch, { roots })
        if (invalid) {
          return reply.badRequest(invalid)
        }
      }

      await WIKI.models.storage.updateSiteConfig(req.params.siteId, req.body)

      let updated = 0
      for (const { target, patch } of patches) {
        if (await WIKI.models.storage.updateTarget(req.params.siteId, target, patch)) {
          updated++
        }
      }

      /*
        Which targets were written and which site-wide settings were touched — never the target
        configs themselves, which are where the S3 secret keys and the SSH passwords live. A target's
        module and title are enough to say what was changed.
      */
      await audit(req, 'admin', 'updateStorage', {
        siteId: req.params.siteId,
        targets: patches.map(({ target, patch }) => ({
          targetId: target.id,
          module: target.module,
          title: target.title,
          changedFields: Object.keys(patch).filter((key) => key !== 'id')
        })),
        changedFields: Object.keys(req.body).filter((key) => key !== 'targets')
      })

      return {
        ok: true,
        message: 'Storage configuration updated successfully.',
        updated
      }
    }
  )

  /**
   * CHECK A STORAGE CONFIGURATION CHANGE
   */
  app.post<{
    Params: { siteId: string }
    Body: Pick<StorageSiteConfigInput, 'largeThreshold'> & { targets?: StorageTargetInput[] }
  }>(
    '/sites/:siteId/storage/check',
    {
      config: {
        permissions: ['manage:storage'],
        // -> A POST for its body only: it changes nothing
        maintenance: 'read'
      },
      schema: {
        summary: 'Check what a storage configuration change would put out of reach',
        description:
          'Takes what would be sent to update the configuration and counts the files that would no longer be found, without changing anything. A file is only looked for on the enabled targets storing its content type, so only `largeThreshold` and, per target, `isEnabled` and `contentTypes` matter here. Anything else is ignored, a changed bucket, folder or path layout included.',
        tags: ['Storage'],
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
            largeThreshold: {
              type: 'string',
              maxLength: 32,
              description: 'A size such as `5MB`.'
            },
            targets: {
              type: 'array',
              items: { $ref: 'StorageTargetInput#' }
            }
          }
        },
        response: {
          200: {
            description: 'Files the change would put out of reach',
            type: 'object',
            properties: {
              unavailable: {
                type: 'integer',
                description:
                  'Files left with none of the targets that may be holding them. They stop loading until the change is undone.'
              },
              unverified: {
                type: 'integer',
                description:
                  'Files that lose a target holding them and keep another one that only has them if they were uploaded since it was enabled, or exported to it. The wiki does not record which.'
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
      const invalidConfig = WIKI.models.storage.validateSiteConfig(req.body)
      if (invalidConfig) {
        return reply.badRequest(invalidConfig)
      }
      return WIKI.models.storage.reachAfter(req.params.siteId, req.body)
    }
  )

  /**
   * EXECUTE STORAGE TARGET ACTION
   */
  app.post<{ Params: { siteId: string; targetId: string; action: string } }>(
    '/sites/:siteId/storage/targets/:targetId/actions/:action',
    {
      config: {
        // -> An action moves this site's content between this site's targets, so it is the same
        //    authority as configuring them
        permissions: ['manage:storage']
      },
      schema: {
        summary: 'Run an action on a storage target',
        description:
          'The actions a target offers are listed with it, and only an enabled target can run one. An action runs to completion before the request is answered, so moving a large amount of content can take a while.',
        tags: ['Storage'],
        params: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid'
            },
            targetId: {
              type: 'string',
              format: 'uuid'
            },
            action: {
              type: 'string',
              maxLength: 255
            }
          },
          required: ['siteId', 'targetId', 'action']
        },
        response: {
          200: {
            description: 'Action completed successfully',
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
      const target = await WIKI.models.storage.getSiteTargetById(
        req.params.siteId,
        req.params.targetId
      )
      if (!target) {
        return reply.notFound('Storage target does not exist.')
      }
      if (!target.isEnabled) {
        return reply.conflict('The storage target must be enabled before running an action.')
      }
      if (!target.actions.some((act) => act.handler === req.params.action)) {
        return reply.badRequest(`${target.title} has no "${req.params.action}" action.`)
      }
      // -> An action may create content, and content records who authored it. An API key is not a
      //    who, so these are reserved to a logged-in administrator.
      const actorId = req.session?.authenticated ? req.session.user?.id : null
      if (!actorId) {
        return reply.unauthorized(userRequired(req, 'Running a storage action'))
      }

      try {
        const message = await WIKI.models.storage.executeAction(target, req.params.action, actorId)

        /*
          The action is recorded, not what it did. An import can create hundreds of pages and each of
          those goes through `adoptStoredPage`, which is reached from a scheduled sync as well as from
          here — so those pages have their own history versions but no audit entries of their own.
          This is the entry that says a person asked for it.
        */
        await audit(req, 'admin', 'runStorageAction', {
          siteId: req.params.siteId,
          targetId: target.id,
          module: target.module,
          title: target.title,
          action: req.params.action
        })

        return {
          ok: true,
          message: message ?? 'Action completed successfully.'
        }
      } catch (err: any) {
        WIKI.logger.warn(err)
        return reply.badRequest(err.message)
      }
    }
  )
}

export default routes
