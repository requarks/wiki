import { audit } from '../helpers/audit.ts'
import { CustomError } from '../helpers/common.ts'
import { isValidTag } from '../helpers/tags.ts'
import { TAG_ACTIONS } from '../models/tags.ts'
import { actorFrom, unpublishedFor, userRequired } from './pages.ts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { TagAction } from '../models/tags.ts'

/** As long as a tag may be renamed to. */
const TAG_MAX_LENGTH = 100

const AUDIT_BY_ACTION = {
  rename: 'renameTag',
  normalize: 'normalizeTag',
  delete: 'deleteTag'
} as const satisfies Record<TagAction, string>

/**
 * Whether the caller may write the page rules of a group, and so may change what those rules apply to
 * by changing tags. `manage:sites` alone may not: a tag taken off the pages a DENY rule names, or
 * given the name an ALLOW rule names, opens them to somebody the rules kept out — the caller included.
 */
function mayWritePageRules(req: FastifyRequest): boolean {
  const { permissions } = WIKI.models.groups.actorForRequest(req)
  return ['write:groups', 'manage:groups', 'manage:system'].some((permission) =>
    permissions.includes(permission)
  )
}

const SITE_PARAMS = {
  type: 'object',
  properties: {
    siteId: {
      type: 'string',
      format: 'uuid'
    }
  },
  required: ['siteId']
}

/**
 * Tag API Routes
 *
 * Tags are derived from the pages that carry them rather than stored on their own — see
 * `models/tags.ts` for why.
 */
async function routes(app: FastifyInstance) {
  /**
   * LIST TAGS
   */
  app.get<{ Params: { siteId: string }; Querystring: { limit?: number } }>(
    '/sites/:siteId/tags',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: a tag exists because a readable page carries it, so the answer
        is filtered per page below rather than refused outright.
      */
      schema: {
        summary: 'List the tags in use on a site',
        description:
          'Every tag carried by at least one page the caller may read, most used first, counted over those pages only. This is what the tag field offers as suggestions while a page is being edited, and what the search screen filters by.',
        tags: ['Pages'],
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
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 5000,
              default: 1000
            }
          }
        },
        response: {
          200: {
            description: 'Tags in use, most used first',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tag: {
                  type: 'string'
                },
                usageCount: {
                  type: 'integer',
                  description: 'How many pages carry the tag.'
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.tags.getTags(req.params.siteId, {
        limit: req.query.limit,
        actor: WIKI.models.groups.actorForRequest(req),
        unpublished: unpublishedFor(req)
      })
    }
  )

  /**
   * LIST TAGS FOR THE ADMIN AREA
   */
  app.get<{ Params: { siteId: string } }>(
    '/sites/:siteId/tags/manage',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'List every tag of a site, for managing them',
        description:
          "Every tag carried by a page of the site, counted over all of its pages — not only those the caller may read, since changing a tag changes it on every page. `normalized` is what normalizing the tag would call it, null when nothing usable is left of it.\n\n`references` is what names tags without being a page: it does not follow a tag that is renamed or deleted. The page rules among them are listed only for a caller who may write a group's page rules; `isInPageRules` says for everyone whether a tag is named by one, and such a tag can only be changed by such a caller.",
        tags: ['Pages'],
        params: SITE_PARAMS,
        response: {
          200: {
            type: 'object',
            properties: {
              tags: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    tag: { type: 'string' },
                    usageCount: { type: 'integer' },
                    normalized: { type: ['string', 'null'] },
                    isInPageRules: { type: 'boolean' }
                  }
                }
              },
              references: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    kind: {
                      type: 'string',
                      enum: ['pageRule', 'approvalRule', 'banner', 'feedbackBoard']
                    },
                    name: { type: 'string' },
                    group: { type: 'string' },
                    tags: { type: 'array', items: { type: 'string' } }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId } = req.params
      if (!WIKI.sites[siteId]) {
        return reply.notFound('This site does not exist.')
      }
      const tags = await WIKI.models.tags.getTags(siteId, { limit: Number.MAX_SAFE_INTEGER })
      const pageRules = await WIKI.models.tags.pageRuleReferences(siteId)
      const ruled = new Set(pageRules.flatMap((rule) => rule.tags.map((tag) => tag.toLowerCase())))
      return {
        tags: tags.map((entry) => ({
          ...entry,
          normalized: WIKI.models.tags.normalized(entry.tag),
          isInPageRules: ruled.has(entry.tag.toLowerCase())
        })),
        references: [
          ...(mayWritePageRules(req) ? pageRules : []),
          ...(await WIKI.models.tags.siteReferences(siteId))
        ]
      }
    }
  )

  /**
   * RENAME, NORMALIZE OR DELETE A TAG
   *
   * Driven by the browser a batch at a time, as Check and Fix Content is: every page is an ordinary
   * save, and a tag may be on thousands. A POST rather than a DELETE or PATCH on the tag, which is not
   * a resource with an address — older ones may hold any character at all.
   *
   * Recorded in the audit log once, with the first batch. Every page changed gets a version of its own.
   */
  app.post<{
    Params: { siteId: string }
    Body: { action: TagAction; tag: string; to?: string; runId?: string; after?: string }
  }>(
    '/sites/:siteId/tags/manage',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Rename, normalize or delete a tag on every page',
        description:
          "Changes the tag on a batch of the pages carrying it and answers with `next`, to be sent back as `after` along with `runId` until it is null. `total`, given with the first batch only, is how many pages carried the tag. Stopping early leaves it on the pages not reached; sending the change again finishes it.\n\nEvery page is saved like any edit: a version in its history, attributed to the caller. A page locked against edits keeps the tag and is counted in `locked`.\n\nRenaming to a tag already in use merges the two. Tags are compared exactly, case included. Normalizing applies the same transformation as Check and Fix Content, and takes the tag off its pages when nothing usable is left of it.\n\nRules, banners, boards and page contents naming the tag are not changed. When a group's page rule names the tag — or the one it is renamed to — the change also needs permission to write page rules (`write:groups` or `manage:groups`), since it alters who may access the pages.",
        tags: ['Pages'],
        params: SITE_PARAMS,
        body: {
          type: 'object',
          required: ['action', 'tag'],
          additionalProperties: false,
          properties: {
            action: { type: 'string', enum: [...TAG_ACTIONS] },
            tag: { type: 'string', minLength: 1 },
            to: {
              type: 'string',
              maxLength: TAG_MAX_LENGTH,
              description: 'The new name. Required by `rename`, ignored by the others.'
            },
            runId: { type: 'string', format: 'uuid' },
            after: { type: 'string', format: 'uuid' }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              runId: { type: 'string', format: 'uuid' },
              total: { type: 'integer' },
              changed: { type: 'integer' },
              locked: { type: 'integer' },
              failed: { type: 'integer' },
              next: { type: ['string', 'null'], format: 'uuid' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const actor = actorFrom(req)
      if (!actor) {
        return reply.forbidden(userRequired(req, 'Changing a tag'))
      }
      const { siteId } = req.params
      if (!WIKI.sites[siteId]) {
        return reply.notFound('This site does not exist.')
      }
      const { action, tag, after = null } = req.body
      let to: string | null = null
      if (action === 'rename') {
        to = req.body.to?.trim() ?? ''
        if (!isValidTag(to)) {
          throw new CustomError(
            'tagInvalid',
            'A tag may only contain letters, numbers, spaces, hyphens, underscores and dots.'
          )
        }
      } else if (action === 'normalize') {
        to = WIKI.models.tags.normalized(tag)
      }
      if (to === tag) {
        throw new CustomError('tagUnchanged', 'The tag already has this name.')
      }
      // -> Asked of every batch, and not only of the first: nothing ties a batch to one before it
      if (!mayWritePageRules(req) && (await WIKI.models.tags.changesPageRules(siteId, tag, to))) {
        throw new CustomError(
          'tagInPageRules',
          'A group page rule names this tag, so changing it would change who can access its pages. This requires a permission to edit groups.',
          403
        )
      }

      const isFirst = !req.body.runId
      const runId = req.body.runId ?? crypto.randomUUID()
      const total = isFirst ? await WIKI.models.tags.countPages(siteId, tag) : undefined
      if (total === 0) {
        return reply.notFound('No page of this site carries this tag.')
      }
      const batch = await WIKI.models.tags.changeBatch(
        siteId,
        { action, tag, to },
        { batchId: runId, after },
        actor
      )
      if (isFirst) {
        await audit(req, 'admin', AUDIT_BY_ACTION[action], {
          siteId,
          tag,
          ...(to === null ? {} : { to }),
          pages: total
        })
      }
      return { ok: true, runId, ...(isFirst ? { total } : {}), ...batch }
    }
  )

  /**
   * LIST TAGS ACROSS EVERY SITE
   */
  app.get<{ Querystring: { limit?: number } }>(
    '/tags',
    {
      config: {
        /*
          A page rule is not a site's: one may name several sites, or none and mean all of them, so
          the group editor's tag field cannot be filled from one site's list. Gated on reading
          groups for that reason — it exists to be that field's options, and whoever may read a
          group already sees the tags its rules name.
        */
        permissions: ['read:groups', 'manage:groups']
      },
      schema: {
        summary: 'List the tags in use across every site',
        description:
          "Every tag carried by at least one page on the instance, most used first. This is what the group editor's page-rule tag field offers, since a rule is not limited to one site.\n\nUnlike the per-site listing this is not narrowed to the pages the caller may read: a rule acts on a tag whether or not the person writing it can see the pages carrying it, so a filtered list would hide tags the rule still matches.",
        tags: ['Pages'],
        querystring: {
          type: 'object',
          properties: {
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 5000,
              default: 1000
            }
          }
        },
        response: {
          200: {
            description: 'Tags in use, most used first',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tag: {
                  type: 'string'
                },
                usageCount: {
                  type: 'integer',
                  description: 'How many pages carry the tag, counted across every site.'
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.tags.getAllTags({ limit: req.query.limit })
    }
  )
}

export default routes
