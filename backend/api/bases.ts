import { inArray } from 'drizzle-orm'
import { validate as uuidValidate } from 'uuid'

import { audit } from '../helpers/audit.ts'
import { applyView, type FieldDef } from '../helpers/records/index.ts'
import { liveCondition, maySeeUnpublished } from '../helpers/publishing.ts'
import { actorFrom, mayOnPage, unlockedFor, unpublishedFor, userRequired } from './pages.ts'
import { pages as pagesTable, users as usersTable } from '../db/schema.ts'
import { BASE_EDITOR } from '../models/pages.ts'
import { and, eq, sql } from 'drizzle-orm'

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { BaseOp, BaseRow } from '../models/bases.ts'
import type { Page } from '../models/pages.ts'

/*
  A base, over REST: its structure and records, the changes made to it, and its history.

  No route-level permissions: a base is a page, and every route here turns on the page rules at it —
  `read:pages` to read it, `write:pages` to change its records, `manage:pages` as well to change its
  tables, fields and views while its structure is locked, `read:history` for its history. Asked of the
  page in each handler (`loadBase`), so a route here cannot be used to learn about a base the caller
  may not read: "not there", "not live" and "not yours to read" are one 404.

  Addressed by the base PAGE's id, which is what the browser holds and what the rules are about.
*/

const params = {
  type: 'object',
  properties: {
    siteId: { type: 'string', format: 'uuid' },
    pageId: { type: 'string', format: 'uuid', description: 'The id of the base’s page.' }
  },
  required: ['siteId', 'pageId']
}

/** The largest batch of changes a request may carry: a paste of a whole sheet. */
const CHANGES_BODY_LIMIT = 32 * 1024 * 1024

/** A JSON object of any shape, for the parts of a response that are a base's own data. */
const anyObject = { type: 'object', additionalProperties: true }

const changeSchema = {
  type: 'object',
  additionalProperties: true,
  properties: {
    seq: { type: 'integer' },
    userId: { type: ['string', 'null'] },
    via: { type: ['string', 'null'] },
    at: { type: 'string' },
    ops: { type: 'array', items: anyObject },
    bulk: { type: 'boolean' },
    tableIds: { type: 'array', items: { type: 'string' } },
    client: anyObject
  }
}

interface LoadedBase {
  page: Page
  base: BaseRow
}

/**
 * The base at a page, as this requester may read it, or a reply already sent.
 *
 * Read the way a reader reads the page: not there while it is not live and they may not see it, not
 * there without `read:pages`, and refused while its password has not been given.
 */
async function loadBase(
  req: FastifyRequest<{ Params: { siteId: string; pageId: string } }>,
  reply: FastifyReply
): Promise<LoadedBase | null> {
  const page = await WIKI.models.pages.getPage({
    siteId: req.params.siteId,
    id: req.params.pageId,
    unpublished: unpublishedFor(req),
    unlocked: (target) => unlockedFor(req, target)
  })
  if (!page || page.editor !== BASE_EDITOR || !mayOnPage(req, 'read:pages', page)) {
    reply.notFound('This base does not exist.')
    return null
  }
  if (page.isLocked) {
    reply.forbidden('This page is protected by a password.')
    return null
  }
  const base = await WIKI.models.bases.getForPage(page.id)
  if (!base || base.deletedAt) {
    reply.notFound('This base does not exist.')
    return null
  }
  return { page, base }
}

/** What this requester may do with a base, for the browser to offer only that. */
function rightsFor(req: FastifyRequest, page: Page, base: BaseRow) {
  const signedIn = Boolean(actorFrom(req))
  const canEdit = signedIn && mayOnPage(req, 'write:pages', page) && !page.isEditLocked
  const canManage = mayOnPage(req, 'manage:pages', page)
  return {
    canEdit,
    canEditStructure: canEdit && (!base.structureLocked || canManage),
    canManage,
    canReadHistory: mayOnPage(req, 'read:history', page)
  }
}

/** The changes a request may hold up to `CHANGES_BODY_LIMIT` of, checked before it is read. */
const pendingCommits = new WeakMap<FastifyRequest, LoadedBase & { mayEditStructure: boolean }>()

async function routes(app: FastifyInstance) {
  /**
   * GET A BASE
   */
  app.get<{ Params: { siteId: string; pageId: string }; Querystring: { tables?: string } }>(
    '/sites/:siteId/bases/:pageId',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'Get a base',
        description:
          'The structure of a base — its tables, each with its fields and views — and the live records of the tables asked for, all as of one change number (`seq`). Every change after it arrives on the base’s socket as it is made, and can be had from `changes?since=` by a caller who may read the history. The values of a deleted field are not included.\n\nNeeds `read:pages` on the base’s page. `rights` says what else the caller may do.',
        tags: ['Bases'],
        params,
        querystring: {
          type: 'object',
          properties: {
            tables: {
              type: 'string',
              maxLength: 2000,
              description:
                'Comma-separated ids of the tables to include the records of. The first table when absent; `none` for the structure alone.'
            }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              baseId: { type: 'string' },
              seq: { type: 'integer' },
              structureLocked: { type: 'boolean' },
              editLocked: { type: 'boolean' },
              lastChange: {
                type: ['object', 'null'],
                description:
                  'When the change numbered `seq` was made (`at`) and by whom (`userId`, null for an account since deleted). Null for a base nobody has changed yet.',
                properties: {
                  at: { type: 'string', format: 'date-time' },
                  userId: { type: ['string', 'null'] }
                }
              },
              rights: {
                type: 'object',
                properties: {
                  canEdit: { type: 'boolean' },
                  canEditStructure: { type: 'boolean' },
                  canManage: { type: 'boolean' },
                  canReadHistory: { type: 'boolean' }
                }
              },
              tables: { type: 'array', items: anyObject },
              records: anyObject
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      const { page, base } = loaded
      let tableIds: string[] = []
      if (req.query.tables === 'none') {
        tableIds = []
      } else if (req.query.tables) {
        tableIds = req.query.tables.split(',').filter((id) => uuidValidate(id))
      }
      const asked = req.query.tables === undefined
      const snapshot = await WIKI.models.bases.snapshot(base.id, tableIds)
      if (asked && snapshot.tables.length > 0) {
        // -> The first table's records, read in a second snapshot only when none were named. Read again
        //    as a whole so that structure and records are of one `seq`
        const first = await WIKI.models.bases.snapshot(base.id, [snapshot.tables[0].id])
        return {
          baseId: base.id,
          seq: first.seq,
          structureLocked: first.structureLocked,
          lastChange: first.lastChange,
          editLocked: page.isEditLocked,
          rights: rightsFor(req, page, { ...base, structureLocked: first.structureLocked }),
          tables: first.tables,
          records: first.records
        }
      }
      return {
        baseId: base.id,
        seq: snapshot.seq,
        structureLocked: snapshot.structureLocked,
        lastChange: snapshot.lastChange,
        editLocked: page.isEditLocked,
        rights: rightsFor(req, page, { ...base, structureLocked: snapshot.structureLocked }),
        tables: snapshot.tables,
        records: snapshot.records
      }
    }
  )

  /**
   * LIST A TABLE'S RECORDS, THROUGH A VIEW
   */
  app.get<{
    Params: { siteId: string; pageId: string; tableId: string }
    Querystring: { view?: string; offset?: number; limit?: number }
  }>(
    '/sites/:siteId/bases/:pageId/tables/:tableId/records',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'List the records of a base table',
        description:
          'A table’s live records, in its own order — or, with `view`, filtered, sorted and grouped by that view exactly as the base shows it. Cells are keyed by field id; an empty cell is absent.\n\nNeeds `read:pages` on the base’s page.',
        tags: ['Bases'],
        params: {
          type: 'object',
          properties: {
            siteId: { type: 'string', format: 'uuid' },
            pageId: { type: 'string', format: 'uuid' },
            tableId: { type: 'string', format: 'uuid' }
          },
          required: ['siteId', 'pageId', 'tableId']
        },
        querystring: {
          type: 'object',
          properties: {
            view: { type: 'string', format: 'uuid', description: 'A view of the table to apply.' },
            offset: { type: 'integer', minimum: 0, default: 0 },
            limit: { type: 'integer', minimum: 1, maximum: 5000, default: 1000 }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              seq: { type: 'integer' },
              total: { type: 'integer', description: 'How many records match, before paging.' },
              fields: { type: 'array', items: anyObject },
              records: { type: 'array', items: anyObject }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      const snapshot = await WIKI.models.bases.snapshot(loaded.base.id, [req.params.tableId])
      const table = snapshot.tables.find((t) => t.id === req.params.tableId)
      if (!table) {
        return reply.notFound('This table does not exist in this base.')
      }
      let records = snapshot.records[table.id] ?? []
      if (req.query.view) {
        const view = table.views.find((v) => v.id === req.query.view)
        if (!view) {
          return reply.notFound('This view does not exist in this table.')
        }
        const user = actorFrom(req)
        records = applyView(records, table.fields as FieldDef[], view.config, {
          locale: loaded.page.locale,
          userId: user?.id ?? null
        }).records
      }
      const offset = req.query.offset ?? 0
      const limit = req.query.limit ?? 1000
      return {
        seq: snapshot.seq,
        total: records.length,
        fields: table.fields,
        records: records.slice(offset, offset + limit)
      }
    }
  )

  /**
   * COMMIT A CHANGE
   */
  app.post<{
    Params: { siteId: string; pageId: string }
    Body: { ops: BaseOp[]; client?: { id: string; seq: number } }
  }>(
    '/sites/:siteId/bases/:pageId/changes',
    {
      bodyLimit: CHANGES_BODY_LIMIT,
      config: {
        scope: 'pages'
      },
      /*
        Checked before the body is read, which for a large paste is megabytes: anybody could otherwise
        make the server hold one only to refuse it. The params are not through the schema yet here.
      */
      preParsing: async (req, reply, payload) => {
        const actor = actorFrom(req)
        if (!actor) {
          throw app.httpErrors.unauthorized(userRequired(req, 'Changing a base'))
        }
        const { siteId, pageId } = req.params
        if (!uuidValidate(siteId) || !uuidValidate(pageId)) {
          throw app.httpErrors.notFound('This base does not exist.')
        }
        const loaded = await loadBase(req, reply)
        if (!loaded) {
          return payload
        }
        if (!mayOnPage(req, 'write:pages', loaded.page)) {
          throw app.httpErrors.forbidden('You are not allowed to edit this base.')
        }
        // -> The edit lock, as every write to a page meets it: 423 rather than 403
        WIKI.models.pages.assertEditable(loaded.page)
        const mayEditStructure =
          !loaded.base.structureLocked || mayOnPage(req, 'manage:pages', loaded.page)
        pendingCommits.set(req, { ...loaded, mayEditStructure })
        return payload
      },
      schema: {
        summary: 'Change a base',
        description:
          'Applies a batch of operations to a base as one change, all of them or none: the change is numbered (`seq`), recorded in the base’s history with what each operation replaced, and sent to everybody with the base open. The answer is the change as applied — values normalized, and with `before` beside each — or `seq` alone when the batch changed nothing.\n\nOperations: `record.insert` `record.update` `record.move` `record.delete` `record.restore`, `field.insert` `field.update` `field.convert` `field.move` `field.delete` `field.restore`, `table.insert` `table.update` `table.move` `table.delete` `table.restore` `table.duplicate`, `view.insert` `view.update` `view.move` `view.delete` `view.restore`. Ids of new things are chosen by the caller (UUIDs), and positions are fractional keys.\n\nNeeds an account, `write:pages` on the base’s page, and the page not locked against edits (423). Changing tables, fields and views also needs `manage:pages` while the base’s structure is locked.',
        tags: ['Bases'],
        params,
        body: {
          type: 'object',
          required: ['ops'],
          additionalProperties: false,
          properties: {
            ops: {
              type: 'array',
              minItems: 1,
              maxItems: 10000,
              items: {
                type: 'object',
                required: ['op'],
                additionalProperties: true,
                properties: { op: { type: 'string', maxLength: 32 } }
              }
            },
            client: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'seq'],
              properties: {
                id: { type: 'string', maxLength: 64 },
                seq: { type: 'integer', minimum: 0 }
              },
              description:
                'The sending client and its own number for this batch, echoed on the answer and on the change as everybody receives it, so that a browser recognizes its own change whichever arrives first. Not stored.'
            }
          }
        },
        response: {
          200: changeSchema
        }
      }
    },
    async (req, reply) => {
      const loaded = pendingCommits.get(req)
      if (!loaded) {
        return reply.notFound('This base does not exist.')
      }
      const actor = actorFrom(req)!
      const change = await WIKI.models.bases.commit({
        baseId: loaded.base.id,
        actor: {
          id: actor.id,
          access: { groupIds: actor.groupIds, permissions: actor.permissions },
          mayEditStructure: loaded.mayEditStructure,
          via: req.apiKey ? 'api' : null
        },
        ops: req.body.ops,
        client: req.body.client
      })
      if (!change) {
        const current = await WIKI.models.bases.getById(loaded.base.id)
        return {
          seq: current?.seq ?? loaded.base.seq,
          ...(req.body.client ? { client: req.body.client } : {})
        }
      }
      return change
    }
  )

  /**
   * CHANGES SINCE
   */
  app.get<{ Params: { siteId: string; pageId: string }; Querystring: { since: number } }>(
    '/sites/:siteId/bases/:pageId/changes',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'List the changes made to a base after a given one',
        description:
          'What a client that missed some changes — a socket that dropped, a message lost on the way — asks for to catch up: every change after `since`, in order. When there are too many, `complete` is false and the client loads the base again instead.\n\nNeeds `read:pages` on the base’s page. The changes themselves say what was replaced and deleted, so they are only listed with `read:history` as well: without it `changes` is always empty, and `complete` says whether anything was missed.',
        tags: ['Bases'],
        params,
        querystring: {
          type: 'object',
          properties: { since: { type: 'integer', minimum: 0 } },
          required: ['since']
        },
        response: {
          200: {
            type: 'object',
            properties: {
              complete: { type: 'boolean' },
              changes: { type: 'array', items: changeSchema }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      // -> `since` is the caller's to choose, so the changes are the history by another name. Without
      //    the right to it, only whether there is anything to reload for
      if (!mayOnPage(req, 'read:history', loaded.page)) {
        return { changes: [], complete: req.query.since >= loaded.base.seq }
      }
      return WIKI.models.bases.changesSince(loaded.base.id, req.query.since)
    }
  )

  /**
   * HISTORY
   */
  app.get<{
    Params: { siteId: string; pageId: string }
    Querystring: { tableId?: string; recordId?: string; before?: number; limit?: number }
  }>(
    '/sites/:siteId/bases/:pageId/history',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'List the history of a base',
        description:
          'The changes made to a base, newest first, each with what it replaced — of the whole base, one table, or one record. A conversion or another change touching many records lists how many it touched rather than each value, except in the history of one record, which gets that record’s own.\n\nNeeds `read:pages` and `read:history` on the base’s page.',
        tags: ['Bases'],
        params,
        querystring: {
          type: 'object',
          properties: {
            tableId: { type: 'string', format: 'uuid' },
            recordId: { type: 'string', format: 'uuid' },
            before: {
              type: 'integer',
              minimum: 1,
              description: 'Only changes numbered below this, to page back.'
            },
            limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              changes: { type: 'array', items: changeSchema }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      if (!mayOnPage(req, 'read:history', loaded.page)) {
        return reply.forbidden('You are not allowed to see the history of this base.')
      }
      const changes = await WIKI.models.bases.history({
        baseId: loaded.base.id,
        tableId: req.query.tableId,
        recordId: req.query.recordId,
        before: req.query.before,
        limit: req.query.limit
      })
      return { changes }
    }
  )

  /**
   * TRASH
   */
  app.get<{ Params: { siteId: string; pageId: string }; Querystring: { tableId?: string } }>(
    '/sites/:siteId/bases/:pageId/trash',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'List what has been deleted from a base',
        description:
          'Deleted tables, and with `tableId`, that table’s deleted fields and its most recently deleted records (up to 500) — what can be restored with `table.restore`, `field.restore` and `record.restore`.\n\nNeeds `read:pages` and `read:history` on the base’s page.',
        tags: ['Bases'],
        params,
        querystring: {
          type: 'object',
          properties: { tableId: { type: 'string', format: 'uuid' } }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              tables: { type: 'array', items: anyObject },
              fields: { type: 'array', items: anyObject },
              records: { type: 'array', items: anyObject }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      if (!mayOnPage(req, 'read:history', loaded.page)) {
        return reply.forbidden('You are not allowed to see the history of this base.')
      }
      return WIKI.models.bases.trash(loaded.base.id, req.query.tableId)
    }
  )

  /**
   * LOCK OR UNLOCK THE STRUCTURE
   */
  app.put<{ Params: { siteId: string; pageId: string }; Body: { locked: boolean } }>(
    '/sites/:siteId/bases/:pageId/structure-lock',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'Lock or unlock the structure of a base',
        description:
          'While locked, changing the base’s tables, fields and views takes `manage:pages` as well as `write:pages`; anybody who may edit it can still change its records. Not part of the page, so restoring an old version never changes it.\n\nNeeds `manage:pages` on the base’s page.',
        tags: ['Bases'],
        params,
        body: {
          type: 'object',
          required: ['locked'],
          additionalProperties: false,
          properties: { locked: { type: 'boolean' } }
        },
        response: {
          200: {
            type: 'object',
            properties: { structureLocked: { type: 'boolean' } }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      if (!actorFrom(req)) {
        return reply.unauthorized(userRequired(req, 'Locking a base'))
      }
      if (!mayOnPage(req, 'manage:pages', loaded.page)) {
        return reply.forbidden('You are not allowed to lock this base.')
      }
      WIKI.models.pages.assertEditable(loaded.page)
      if (loaded.base.structureLocked !== req.body.locked) {
        await WIKI.models.bases.setStructureLock(loaded.base.id, req.body.locked)
        await audit(req, 'page', req.body.locked ? 'lockBaseStructure' : 'unlockBaseStructure', {
          pageId: loaded.page.id,
          siteId: req.params.siteId,
          locale: loaded.page.locale,
          path: loaded.page.path,
          title: loaded.page.title
        })
      }
      return { structureLocked: req.body.locked }
    }
  )

  /**
   * RESOLVE REFERENCES
   */
  app.post<{
    Params: { siteId: string; pageId: string }
    Body: { users?: string[]; pages?: string[] }
  }>(
    '/sites/:siteId/bases/:pageId/resolve',
    {
      config: {
        scope: 'pages',
        // -> Reads, changing nothing: open while a site is read-only
        maintenance: 'read'
      },
      schema: {
        summary: 'Name the users and pages a base refers to',
        description:
          'What the user and page cells of a base are drawn as, for this reader. A user is named by display name, with whether they have an avatar and are active — never their email. A page is named by title and path only when the caller may read it; any other is `restricted`, with nothing else, so that a base cannot tell a reader the title of a page the page rules hide from them. A page that no longer exists is `missing`.\n\nNeeds `read:pages` on the base’s page.',
        tags: ['Bases'],
        params,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            users: { type: 'array', maxItems: 5000, items: { type: 'string', format: 'uuid' } },
            pages: { type: 'array', maxItems: 5000, items: { type: 'string', format: 'uuid' } }
          }
        },
        response: {
          200: {
            type: 'object',
            properties: {
              users: anyObject,
              pages: anyObject
            }
          }
        }
      }
    },
    async (req, reply) => {
      const loaded = await loadBase(req, reply)
      if (!loaded) {
        return
      }
      const users: Record<string, { name: string; hasAvatar: boolean; isActive: boolean }> = {}
      const userIds = [...new Set(req.body.users ?? [])]
      if (userIds.length > 0) {
        const rows = await WIKI.db
          .select({
            id: usersTable.id,
            name: usersTable.name,
            hasAvatar: usersTable.hasAvatar,
            isActive: usersTable.isActive
          })
          .from(usersTable)
          .where(inArray(usersTable.id, userIds))
        for (const row of rows) {
          users[row.id] = { name: row.name, hasAvatar: row.hasAvatar, isActive: row.isActive }
        }
      }

      const pages: Record<
        string,
        | { status: 'ok'; title: string; path: string; locale: string; icon: string | null }
        | { status: 'restricted' | 'missing' }
      > = {}
      const pageIds = [...new Set(req.body.pages ?? [])]
      if (pageIds.length > 0) {
        const rows = await WIKI.db
          .select({
            id: pagesTable.id,
            title: pagesTable.title,
            path: pagesTable.path,
            locale: pagesTable.locale,
            icon: pagesTable.icon,
            tags: pagesTable.tags,
            isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean)
          })
          .from(pagesTable)
          .where(and(eq(pagesTable.siteId, req.params.siteId), inArray(pagesTable.id, pageIds)))
        const actor = WIKI.models.groups.actorForRequest(req)
        const signedIn = Boolean(actorFrom(req))
        for (const id of pageIds) {
          pages[id] = { status: 'missing' }
        }
        for (const row of rows) {
          const ref = {
            siteId: req.params.siteId,
            path: row.path,
            locale: row.locale,
            tags: row.tags ?? []
          }
          const readable =
            mayOnPage(req, 'read:pages', ref) &&
            (row.isLive || (signedIn && maySeeUnpublished(actor, ref)))
          pages[row.id] = readable
            ? { status: 'ok', title: row.title, path: row.path, locale: row.locale, icon: row.icon }
            : { status: 'restricted' }
        }
      }
      return { users, pages }
    }
  )
}

export default routes
