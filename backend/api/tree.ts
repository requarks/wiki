import type { FastifyInstance, FastifyRequest } from 'fastify'
import {
  MAX_OFFSET,
  TREE_ORDER_BY,
  type TreeItemType,
  type TreeOrderBy,
  type TreeRow
} from '../models/tree.ts'
import { audit } from '../helpers/audit.ts'
import { requestUserId } from '../helpers/requester.ts'
import {
  decodeTreePath,
  encodeTreePath,
  normalizeFolderPath,
  normalizeNewPagePath,
  normalizePagePath,
  refuseNoteImagesPath
} from '../helpers/common.ts'
import type { RulePageRef } from '../helpers/pageRules.ts'
import type { PageActor, RelinkResult } from '../models/pages.ts'
import type { FolderMove } from '../models/tree.ts'
import {
  actorFrom,
  mayOnPage,
  relinkedAudit,
  relinkedResponse,
  relinkedSchema,
  SOURCE_PERMISSIONS,
  unlockedFor,
  unpublishedFor,
  userRequired
} from './pages.ts'

interface TreeQuery {
  parentId?: string
  parentPath?: string
  locale?: string
  types?: string
  tags?: string
  limit?: number
  offset?: number
  orderBy?: TreeOrderBy
  orderByDirection?: 'asc' | 'desc'
  depth?: number
  includeAncestors?: boolean
  includeRootFolders?: boolean
}

interface FolderBody {
  parentId?: string | null
  parentPath?: string | null
  pathName: string
  title: string
  locale?: string
}

/**
 * The locale content belongs to when the request does not say.
 *
 * A site always has a primary locale, and an instance that never turned locales on has exactly that
 * one — so this is the answer for most requests rather than a fallback.
 */
function defaultLocale(siteId: string): string {
  return WIKI.sites[siteId]?.config?.locales?.primary ?? 'en'
}

/**
 * A folder path as `createFolder` files a new folder's parent: each segment lowercased and
 * NFC-normalized, which is what `encodeTreePath` writes into the ltree.
 *
 * A rule is matched against stored paths, so this is the spelling a permission check over where a
 * folder is going has to be asked of, and the one the model is then handed — asked as the request
 * spelled it, `HR` would miss a rule over `hr` and then be filed under `hr` regardless.
 */
function asStoredFolderPath(path?: string | null): string {
  return decodeTreePath(encodeTreePath(path))
}

/** Comma-separated query lists, which is how the browser sends a multi-valued filter here. */
function splitList(value?: string): string[] | null {
  const items = value
    ?.split(',')
    .map((v) => v.trim())
    .filter(Boolean)
  return items && items.length > 0 ? items : null
}

const siteIdParam = {
  type: 'object',
  properties: {
    siteId: {
      type: 'string',
      format: 'uuid'
    }
  },
  required: ['siteId']
}

const folderIdParam = {
  type: 'object',
  properties: {
    siteId: {
      type: 'string',
      format: 'uuid'
    },
    folderId: {
      type: 'string',
      format: 'uuid'
    }
  },
  required: ['siteId', 'folderId']
}

/**
 * Tree API Routes
 *
 * The tree is what the file manager and the navigation browse: one listing that interleaves folders,
 * pages and assets. Folders are the only kind created here — a page or an asset gets its tree entry
 * from whatever created it.
 */
/**
 * A request to any route in this file, every one of which addresses a site in its path.
 *
 * The helpers below take the site from it rather than from a parameter of their own: a page rule
 * may be limited to particular sites, so every check needs one, and there are a dozen call sites
 * that would each have to remember to pass the same value.
 */
type SiteRequest = FastifyRequest<{ Params: { siteId: string } }>

/** A folder's own slash-separated path, which is what a rule over that branch addresses. */
/**
 * A folder as the `Folder` schema describes one.
 *
 * Five routes answer with a folder and each of them has to unpack the same two things out of the
 * row -- the ltree path as a readable one, and the parts of `meta` that are a folder's own rather
 * than the model's bookkeeping. Kept in one place so that adding a third cannot reach four routes
 * and miss the fifth.
 */
function toFolderResponse(folder: TreeRow) {
  return {
    ...folder,
    folderPath: decodeTreePath(folder.folderPath),
    childrenCount: folder.meta?.children ?? 0,
    // -> Absent rather than zero on a folder nobody has coloured; see `setFolderColor`
    ...(folder.meta?.hue ? { hue: folder.meta.hue } : {})
  }
}

function folderPathOf(folder: { folderPath?: string | null; fileName: string }): string {
  const parent = decodeTreePath(folder.folderPath)
  return parent ? `${parent}/${folder.fileName}` : folder.fileName
}

/**
 * Whether the caller holds a page permission over a folder, judged on the folder's own path.
 *
 * A folder is not a page and has no permissions of its own, so what governs it is what governs the
 * branch it opens: a rule denying `read:pages` under `geography` hides the folder as well as the
 * pages in it, and only somebody who may reorganise pages there may rename or remove it.
 */
function mayOnFolder(req: SiteRequest, permission: string, path: string, locale: string): boolean {
  return WIKI.models.groups.checkAccess(WIKI.models.groups.actorForRequest(req), permission, {
    siteId: req.params.siteId,
    path,
    locale
  })
}

/** The `updateLinks` of the two routes that give everything under a folder a new address. */
const updateLinksProperty = {
  type: 'boolean',
  default: false,
  description:
    'Rewrite the links of every page pointing at the old address of a page in this folder so they point at the new one. Links to files are left as they are.'
}

const UPDATE_LINKS_DESCRIPTION =
  'With `updateLinks`, every page linking by path to a page that moved is edited to point at its new address — its source and its stored render, as one new version with the move as its reason. Each needs `write:pages` of its own; a page the caller may not edit, or whose link could not be found in its source, is left alone and reported under `relinked.skipped`.'

/**
 * Point the links to the pages of a folder at where they now are, when the request asked for it.
 *
 * After the move rather than part of it, as it is for a single page: the move is complete on its own,
 * and what follows is a set of ordinary edits to other pages, each needing `write:pages` there.
 *
 * @returns Null when it was not asked for, or when nothing under the folder moved.
 */
async function relinkFolder(
  req: SiteRequest,
  move: FolderMove,
  actor: PageActor | null
): Promise<RelinkResult | null> {
  const { from, to } = move
  if (!actor || (from.locale === to.locale && from.path === to.path)) {
    return null
  }
  return WIKI.models.pages.relinkMovedFolder(req.params.siteId, move, actor, (linking) =>
    mayOnPage(req, 'write:pages', linking)
  )
}

/** What is being done to a whole branch, which decides what each entry under it is asked for. */
type BranchAction = 'delete' | 'move' | 'duplicate'

/**
 * Whether the caller may do to everything under a folder what doing it to the folder does to them.
 *
 * Deleting, moving or copying a folder is the same act on every folder, page and file below it, at
 * any depth, so each of them is held to what that act would need on its own, at its own path:
 *
 * | Action    | Folder                       | Page                                         | File                          |
 * | --------- | ---------------------------- | -------------------------------------------- | ----------------------------- |
 * | delete    | `manage:pages`               | `delete:pages`                               | `manage:assets`               |
 * | move      | `manage:pages` here and there | `manage:pages` here and there               | `manage:assets` here and there |
 * | duplicate | `manage:pages` there         | source here, `write:pages` (`write:tags`) there | `write:assets` there       |
 *
 * And every one of them has to be VISIBLE to the caller as well: `read:pages` on a folder or a page,
 * `read:assets` on a file, and for a page that is not live, being one of its editors. Otherwise a rule
 * hiding something further down is undone by moving or copying its parent to where the rule does not
 * reach, and deleting the parent destroys what the caller was never shown.
 *
 * What the caller holds on the folder itself decides nothing here. A rule is resolved per entry and
 * the most specific one wins, so a DENY written for one page deep inside refuses the whole branch.
 * The refusal does not say which entry it was, since naming one the caller may not read is the very
 * thing this is here to prevent.
 *
 * @param from The folder's own slash-separated path.
 * @param to For a move or a copy, where the folder's own path ends up; every entry under it lands at
 *           its own path with that prefix swapped.
 */
async function mayOnBranch(
  req: SiteRequest,
  folder: TreeRow,
  action: BranchAction,
  to?: { path: string; locale: string }
): Promise<boolean> {
  // -> Above every rule, so there is nothing to look up
  if (WIKI.models.groups.holdsSystemPermission(req)) {
    return true
  }
  const actor = WIKI.models.groups.actorForRequest(req)
  const unpublished = unpublishedFor(req)
  const from = folderPathOf(folder)
  const branch = await WIKI.models.tree.getBranch(folder)

  return branch.every((entry) => {
    const here: RulePageRef = {
      siteId: req.params.siteId,
      path: entry.path,
      locale: entry.locale,
      // -> A tag rule addresses pages; folders and files are matched on their path alone
      ...(entry.type === 'page' ? { tags: entry.tags } : {})
    }
    const there: RulePageRef | null = to
      ? { ...here, path: `${to.path}${entry.path.slice(from.length)}`, locale: to.locale }
      : null
    const may = (permission: string, ref: RulePageRef | null) =>
      ref !== null && WIKI.models.groups.checkAccess(actor, permission, ref)

    switch (entry.type) {
      case 'folder': {
        if (!may('read:pages', here)) {
          return false
        }
        switch (action) {
          case 'delete':
            return may('manage:pages', here)
          case 'move':
            return may('manage:pages', here) && may('manage:pages', there)
          case 'duplicate':
            return may('manage:pages', there)
        }
        return false
      }
      case 'page': {
        if (!may('read:pages', here) || (!entry.isLive && !(unpublished && unpublished(here)))) {
          return false
        }
        switch (action) {
          case 'delete':
            return may('delete:pages', here)
          case 'move':
            return may('manage:pages', here) && may('manage:pages', there)
          case 'duplicate':
            // -> The copy is a new page made from this one's source, as creating it by hand would be
            //    -- and it carries the password, so a protected page is copied only by somebody already
            //    past it, as opening its source in the editor would ask
            return (
              SOURCE_PERMISSIONS.some((permission) => may(permission, here)) &&
              (!entry.hasPassword || unlockedFor(req, { ...here, id: entry.id })) &&
              may('write:pages', there) &&
              (entry.tags.length === 0 || may('write:tags', there))
            )
        }
        return false
      }
      case 'asset': {
        if (!may('read:assets', here)) {
          return false
        }
        switch (action) {
          case 'delete':
            return may('manage:assets', here)
          case 'move':
            return may('manage:assets', here) && may('manage:assets', there)
          case 'duplicate':
            return may('write:assets', there)
        }
        return false
      }
    }
    return false
  })
}

async function routes(app: FastifyInstance) {
  /**
   * BROWSE THE TREE
   */
  app.get<{ Params: { siteId: string }; Querystring: TreeQuery }>(
    '/sites/:siteId/tree',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: page permissions come from a group's RULES, and every entry is
        filtered against them by the model, before the listing is paged — a caller allowed nowhere
        gets an empty listing rather than a refusal, which is the same thing the tree would look like
        if the pages were not there.
      */
      schema: {
        summary: 'Browse the tree',
        description:
          'Lists the contents of one folder. `parentId` and `parentPath` both address the folder to list, the ID winning when both are given; neither means the site root. `includeAncestors` and `includeRootFolders` add the folders above the one being listed, so that a client opening a deep folder can draw the whole branch from a single request — those entries come back with `isAncestor` set.',
        tags: ['Tree'],
        params: siteIdParam,
        querystring: {
          type: 'object',
          properties: {
            parentId: {
              type: 'string',
              format: 'uuid'
            },
            parentPath: {
              type: 'string',
              maxLength: 2048,
              description: 'Slash-separated path of the folder to list.'
            },
            locale: {
              type: 'string',
              maxLength: 10,
              description: 'Only entries in this locale. Every locale when absent.'
            },
            types: {
              type: 'string',
              pattern: '^(folder|page|asset)(,(folder|page|asset))*$',
              description: 'Comma-separated list of kinds to include, e.g. `folder,page`.'
            },
            tags: {
              type: 'string',
              description: 'Comma-separated list of tags an entry must carry all of.'
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 1000,
              default: 1000
            },
            offset: {
              type: 'integer',
              minimum: 0,
              maximum: MAX_OFFSET,
              default: 0
            },
            orderBy: {
              type: 'string',
              enum: TREE_ORDER_BY,
              default: 'title'
            },
            orderByDirection: {
              type: 'string',
              enum: ['asc', 'desc'],
              default: 'asc'
            },
            depth: {
              type: 'integer',
              minimum: 0,
              maximum: 10,
              default: 0,
              description: 'How many levels below the folder to include. 0 is the folder itself.'
            },
            includeAncestors: {
              type: 'boolean',
              default: false
            },
            includeRootFolders: {
              type: 'boolean',
              default: false
            }
          }
        },
        response: {
          200: {
            description: 'Tree entries, shallowest first',
            type: 'array',
            items: { $ref: 'TreeItem#' }
          }
        }
      }
    },
    async (req) => {
      const q = req.query
      return WIKI.models.tree.getTree({
        siteId: req.params.siteId,
        parentId: q.parentId,
        parentPath: q.parentPath,
        locale: q.locale,
        types: splitList(q.types) as TreeItemType[] | null,
        tags: splitList(q.tags),
        limit: q.limit,
        offset: q.offset,
        orderBy: q.orderBy,
        orderByDirection: q.orderByDirection,
        depth: q.depth,
        includeAncestors: q.includeAncestors,
        includeRootFolders: q.includeRootFolders,
        // -> A page that is not live is listed only for whoever may edit it, as the page view decides
        unpublished: unpublishedFor(req),
        actor: WIKI.models.groups.actorForRequest(req)
      })
    }
  )

  /**
   * PAGE GRAPH
   */
  app.get<{ Params: { siteId: string }; Querystring: { locale?: string } }>(
    '/sites/:siteId/tree/graph',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level permissions: `read:pages` is a page rule, asked of every page below, and a
        caller allowed nowhere gets an empty graph -- the same answer as the tree listing above.
      */
      schema: {
        summary: 'Get the page graph',
        description:
          'Every page of one locale the caller may read, the folders they sit in, and the links between them — what the Visualize Pages tool draws.\n\nA page that is not live — a draft, or a scheduled page outside its publishing window — is included only for a signed-in caller who may also edit it (`write:pages` or `manage:pages`), and is marked with `isPublished: false`. A link is included only when the caller may see both of its ends. Links reaching a page in another locale bring that page along, so the far end can be named. A password-protected page is drawn with no link leaving it until this session has unlocked it (`POST …/unlock`), unless the caller may edit it. A folder the caller may not read is left out of `folders`, even when a page in it is drawn.',
        tags: ['Tree'],
        params: siteIdParam,
        querystring: {
          type: 'object',
          properties: {
            locale: {
              type: 'string',
              maxLength: 10,
              description: "The site's primary locale when absent."
            }
          }
        },
        response: {
          200: { $ref: 'TreeGraph#' }
        }
      }
    },
    async (req) => {
      const siteId = req.params.siteId
      const locale = req.query.locale || defaultLocale(siteId)
      const actor = WIKI.models.groups.actorForRequest(req)
      // -> A page that is not live belongs to the people working on it, and an API key is answered as
      //    the public is -- the same line the page route draws
      const unpublished = unpublishedFor(req)
      return WIKI.models.pageGraph.graphFor({
        siteId,
        locale,
        visibility: (page) => {
          const ref = { siteId, path: page.path, locale: page.locale, tags: page.tags }
          if (!WIKI.models.groups.checkAccess(actor, 'read:pages', ref)) {
            return null
          }
          if (page.isLive) {
            return 'published'
          }
          return unpublished && unpublished(ref) ? 'draft' : null
        },
        // -> As the page's own links route: what a password-protected page links to is drawn only
        //    once this session has unlocked it, or for whoever the password does not bind
        unlocked: (page) =>
          unlockedFor(req, {
            id: page.id,
            siteId,
            path: page.path,
            locale: page.locale,
            tags: page.tags
          }),
        folderVisible: (path) => mayOnFolder(req, 'read:pages', path, locale)
      })
    }
  )

  /**
   * BROWSE THE TREE AS A READER
   */
  app.get<{ Params: { siteId: string }; Querystring: { path?: string; locale?: string } }>(
    '/sites/:siteId/tree/browse',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'Browse the tree as a reader',
        description:
          "Lists one folder for the sidebar's browse menu: the pages a reader may open and the folders holding some, with assets, hidden pages and dead-end folders left out.\n\nA page and a folder can share a path — `/foo/bar` alongside the folder of pages under it — and such a pair comes back as a single entry with both `isPage` and `isFolder` set, since a reader sees one name with two ways in.\n\nReadable without a session, because a wiki is browsed by people who are not logged in — an anonymous request sees only published pages with no password on them, which is exactly what the page view itself would serve them. Requires the site's `browse` or `listFolderChildren` feature to be on.\n\nOnly entries the caller holds `read:pages` on are listed. A folder they may not read answers 404, as one that does not exist does, unless it holds an entry they may read: then it is listed with an empty `title`.",
        tags: ['Tree'],
        params: siteIdParam,
        querystring: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              maxLength: 2048,
              description: 'Slash-separated path of the folder to list. The site root when absent.'
            },
            locale: {
              type: 'string',
              maxLength: 10,
              description: "The site's primary locale when absent."
            }
          }
        },
        response: {
          200: {
            description: 'One level of the tree',
            type: 'object',
            properties: {
              path: {
                type: 'string',
                description: 'The folder that was listed. Empty at the site root.'
              },
              title: {
                type: 'string',
                description:
                  "The folder's title. Empty at the site root, which is not a folder, and for a folder the caller may not read."
              },
              truncated: {
                type: 'boolean',
                description:
                  'Whether the folder holds more entries the caller may read than were returned.'
              },
              items: {
                type: 'array',
                items: { $ref: 'BrowseItem#' }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const site = WIKI.sites[req.params.siteId]
      if (!site) {
        return reply.notFound('This site does not exist.')
      }
      /*
        The same setting that hides the sidebar's Browse button, enforced where it counts: with
        browsing off, the tree is not something to hand out one folder at a time either.

        `listFolderChildren` opens it too, because the missing-page screen it turns on draws one
        level of exactly this listing -- the folder at the path that has no page -- and a second
        route answering the same question, filtered the same way, would be one more place for the
        two to drift apart.
      */
      const features = site.config?.features
      if (!features?.browse && !features?.listFolderChildren) {
        return reply.forbidden('Browsing is disabled on this site.')
      }
      const level = await WIKI.models.tree.browse({
        siteId: req.params.siteId,
        path: req.query.path,
        locale: req.query.locale || defaultLocale(req.params.siteId),
        unpublished: unpublishedFor(req),
        actor: WIKI.models.groups.actorForRequest(req)
      })
      // -> Not visible is the same as not there: the model answers null for both
      return level ?? reply.notFound('This folder does not exist.')
    }
  )

  /**
   * LIST PAGES AS A READER
   */
  app.get<{
    Params: { siteId: string }
    Querystring: {
      path?: string
      locale?: string
      tags?: string
      limit?: number
      orderBy?: TreeOrderBy
      orderByDirection?: 'asc' | 'desc'
      depth?: number
    }
  }>(
    '/sites/:siteId/tree/pages',
    {
      config: {
        scope: 'pages'
      },
      schema: {
        summary: 'List pages as a reader',
        description:
          "Lists the pages under a path, ordered and limited, for an index block drawn inside a page. Folders are not part of the answer — this is a list of pages, at `depth` folders below the path when asked for.\n\nReadable without a session, because the page holding the block is: an anonymous request sees only published pages, the same set the page view would serve it. Unlike `/tree/browse` it is not gated on the site's `browse` feature, which governs the sidebar's browse menu rather than what a page may render.",
        tags: ['Tree'],
        params: siteIdParam,
        querystring: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              maxLength: 2048,
              description: 'Slash-separated path to list. The site root when absent.'
            },
            locale: {
              type: 'string',
              maxLength: 10,
              description: "The site's primary locale when absent."
            },
            tags: {
              type: 'string',
              description: 'Comma-separated list of tags a page must carry all of.'
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 1000,
              default: 10
            },
            orderBy: {
              type: 'string',
              enum: TREE_ORDER_BY,
              default: 'title'
            },
            orderByDirection: {
              type: 'string',
              enum: ['asc', 'desc'],
              default: 'asc'
            },
            depth: {
              type: 'integer',
              minimum: 0,
              maximum: 10,
              default: 0,
              description: 'How many folders below the path to include. 0 is the path itself.'
            }
          }
        },
        response: {
          200: {
            description: 'The pages found',
            type: 'array',
            items: { $ref: 'ListedPage#' }
          }
        }
      }
    },
    async (req, reply) => {
      if (!WIKI.sites[req.params.siteId]) {
        return reply.notFound('This site does not exist.')
      }
      return WIKI.models.tree.listPages({
        siteId: req.params.siteId,
        path: req.query.path,
        locale: req.query.locale || defaultLocale(req.params.siteId),
        tags: splitList(req.query.tags),
        limit: req.query.limit,
        orderBy: req.query.orderBy,
        orderByDirection: req.query.orderByDirection,
        depth: req.query.depth,
        unpublished: unpublishedFor(req),
        // -> An index block is drawn inside a page, but it lists other pages: each one still has to
        //    be the reader's to see
        actor: WIKI.models.groups.actorForRequest(req)
      })
    }
  )

  /**
   * GET FOLDER
   */
  app.get<{ Params: { siteId: string; folderId: string } }>(
    '/sites/:siteId/tree/folders/:folderId',
    {
      config: {
        scope: 'pages'
      },
      // -> Checked against the folder's own path below, not against the group-wide list
      schema: {
        summary: 'Get a single folder',
        tags: ['Tree'],
        params: folderIdParam,
        response: {
          200: { $ref: 'Folder#' }
        }
      }
    },
    async (req, reply) => {
      const folder = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!folder || folder.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      const folderPath = folderPathOf(folder)
      // -> Not visible is the same as not there, so it answers as the id had matched nothing
      if (!mayOnFolder(req, 'read:pages', folderPath, folder.locale)) {
        return reply.notFound('This folder does not exist.')
      }
      return toFolderResponse(folder)
    }
  )

  /**
   * CREATE FOLDER
   */
  app.post<{ Params: { siteId: string }; Body: FolderBody }>(
    '/sites/:siteId/tree/folders',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: 'Create a folder',
        description:
          "Any folder missing between the site root and the new one is created along with it, so a path can be filled in from the middle out.\n\nNeeds `manage:pages` or `write:pages` on the new folder's path.",
        tags: ['Tree'],
        params: siteIdParam,
        body: {
          allOf: [
            { $ref: 'FolderInput#' },
            { type: 'object', required: ['pathName', 'title'] },
            {
              type: 'object',
              properties: {
                parentId: {
                  type: ['string', 'null'],
                  format: 'uuid',
                  description: 'The folder to create it in. Wins over `parentPath`.'
                },
                parentPath: {
                  type: ['string', 'null'],
                  maxLength: 2048,
                  description: 'Slash-separated path of the folder to create it in.'
                },
                locale: {
                  type: 'string',
                  maxLength: 10,
                  description: "The site's primary locale when absent."
                }
              }
            }
          ]
        },
        response: {
          200: {
            description: 'Folder created successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              folder: { $ref: 'Folder#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      /*
        Against where the folder is going. `parentPath` is the slash-separated path when given; with
        `parentId` the parent has to be looked up, and a missing one is left to the model to report.
        A parent found also decides the locale, as it does in `createFolder`: a folder cannot be in a
        different locale than the one holding it, so the one the request named is not where it lands.
      */
      let parentPath = asStoredFolderPath(req.body.parentPath)
      const parent = req.body.parentId
        ? await WIKI.models.tree.getFolderById(req.body.parentId)
        : null
      if (parent) {
        parentPath = folderPathOf(parent)
      }
      // -> Otherwise one the site offers, since it becomes part of every stored key under it
      //    (`localeToWrite`)
      const locale = parent
        ? parent.locale
        : WIKI.models.sites.localeToWrite(req.params.siteId, req.body.locale)
      // -> Under the name it will be created as, which is what a rule written for it names
      const target = [parentPath, normalizeNewPagePath(req.body.pathName)].filter(Boolean).join('/')
      // -> Refused by the rules below as well, but as something nobody may do here, which is not the
      //    reason: the name is taken
      refuseNoteImagesPath(target)
      /*
        `write:pages` as well as `manage:pages`: somebody who may write a page at a path may already
        bring the folders above it into being, since saving a page creates whatever folders its path is
        missing (`addEntry`). Refusing them the same folders asked for on their own only sent the save
        dialog's offer to create them to `manage:pages` holders. Renaming, moving and deleting a folder
        reach everything under it, and stay `manage:pages`.
      */
      if (
        !mayOnFolder(req, 'manage:pages', target, locale) &&
        !mayOnFolder(req, 'write:pages', target, locale)
      ) {
        return reply.forbidden('You are not allowed to create a folder here.')
      }
      const folder = await WIKI.models.tree.createFolder({
        siteId: req.params.siteId,
        locale,
        parentId: req.body.parentId,
        parentPath,
        pathName: req.body.pathName,
        title: req.body.title
      })
      await audit(req, 'page', 'createFolder', {
        folderId: folder.id,
        siteId: req.params.siteId,
        locale,
        path: target,
        title: req.body.title
      })

      return {
        ok: true,
        message: 'Folder created successfully.',
        folder: toFolderResponse(folder)
      }
    }
  )

  /**
   * RENAME FOLDER
   */
  app.patch<{
    Params: { siteId: string; folderId: string }
    Body: FolderBody & { updateLinks?: boolean }
  }>(
    '/sites/:siteId/tree/folders/:folderId',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: 'Rename a folder',
        description:
          'Everything under the folder moves with it. Sending the current path name back changes only the title, and leaves every descendant untouched.\n\nA new name needs `manage:pages` on the folder under both names, and, since every entry under it moves too, what moving that entry on its own would need — `manage:pages` on each folder and page, `manage:assets` on each file, at its current path and at its new one — as well as being able to see it: `read:pages` (or `read:assets`), and for a page that is not live, `write:pages` or `manage:pages` on it. One entry the caller may not move refuses the whole rename.\n\n' +
          UPDATE_LINKS_DESCRIPTION,
        tags: ['Tree'],
        params: folderIdParam,
        body: {
          allOf: [
            { $ref: 'FolderInput#' },
            {
              type: 'object',
              required: ['pathName', 'title'],
              properties: { updateLinks: updateLinksProperty }
            }
          ]
        },
        response: {
          200: {
            description: 'Folder renamed successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              folder: { $ref: 'Folder#' },
              relinked: relinkedSchema
            }
          }
        }
      }
    },
    async (req, reply) => {
      // -> Each page whose links are rewritten is a version in somebody's name, so there has to be one
      const actor = actorFrom(req)
      if (req.body.updateLinks && !actor) {
        return reply.unauthorized(userRequired(req, 'Updating links'))
      }
      const existing = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!existing || existing.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      const existingPath = folderPathOf(existing)
      if (!mayOnFolder(req, 'read:pages', existingPath, existing.locale)) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'manage:pages', existingPath, existing.locale)) {
        return reply.forbidden('You are not allowed to rename this folder.')
      }
      /*
        A new name moves everything under the folder to a new path, which is a move of the whole
        branch: asked of where it lands as well as of every entry in it. The same name back, as
        `renameFolder` reads it, changes the title alone and moves nothing.
      */
      const name =
        normalizePagePath(req.body.pathName) === existing.fileName
          ? existing.fileName
          : normalizeNewPagePath(req.body.pathName)
      if (name !== existing.fileName) {
        const renamed = {
          path: [decodeTreePath(existing.folderPath), name].filter(Boolean).join('/'),
          locale: existing.locale
        }
        if (!mayOnFolder(req, 'manage:pages', renamed.path, renamed.locale)) {
          return reply.forbidden('You are not allowed to rename this folder to this name.')
        }
        if (!(await mayOnBranch(req, existing, 'move', renamed))) {
          return reply.forbidden(
            'You are not allowed to rename this folder: you may not move everything it contains.'
          )
        }
      }
      const move = await WIKI.models.tree.renameFolder({
        folderId: req.params.folderId,
        pathName: req.body.pathName,
        title: req.body.title,
        actorId: requestUserId(req) ?? undefined,
        adoptPages: WIKI.models.groups.holdsSystemPermission(req)
      })
      const { folder } = move
      const relink = req.body.updateLinks ? await relinkFolder(req, move, actor) : null
      await audit(req, 'page', 'updateFolder', {
        folderId: req.params.folderId,
        siteId: req.params.siteId,
        locale: existing.locale,
        path: folderPathOf(folder),
        previousPath: folderPathOf(existing),
        title: folder.title,
        ...relinkedAudit(relink)
      })

      return {
        ok: true,
        message: 'Folder renamed successfully.',
        folder: toFolderResponse(folder),
        ...(relink ? { relinked: relinkedResponse(req, relink) } : {})
      }
    }
  )

  /**
   * MOVE FOLDER
   */
  app.put<{
    Params: { siteId: string; folderId: string }
    Body: { folderPath: string; locale?: string; updateLinks?: boolean }
  }>(
    '/sites/:siteId/tree/folders/:folderId/path',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: 'Move a folder to another parent',
        description:
          'Everything under the folder moves with it — pages, files, and the folders in between — and every storage target holding a copy follows. Any folder the destination needs is created.\n\nMoving needs `manage:pages` at the destination as well as at the source, since page rules are granted per path and per locale. A folder cannot be moved into its own subtree.\n\nEvery entry under it moves too, so each needs what moving it on its own would — `manage:pages` on each folder and page, `manage:assets` on each file, at its current path and at its new one — and has to be visible to the caller: `read:pages` (or `read:assets`), and for a page that is not live, `write:pages` or `manage:pages` on it. One entry the caller may not move refuses the whole move.\n\n' +
          UPDATE_LINKS_DESCRIPTION,
        tags: ['Tree'],
        params: folderIdParam,
        body: {
          type: 'object',
          required: ['folderPath'],
          properties: {
            folderPath: {
              type: 'string',
              maxLength: 255,
              description:
                'The folder to move it into, from the site root, empty for the root itself. Created if it does not exist.'
            },
            locale: {
              type: 'string',
              maxLength: 255,
              description: 'The locale to move it to. Stays in its own when absent.'
            },
            updateLinks: updateLinksProperty
          }
        },
        response: {
          200: {
            description: 'Folder moved successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              folder: { $ref: 'Folder#' },
              relinked: relinkedSchema
            }
          }
        }
      }
    },
    async (req, reply) => {
      // -> Each page whose links are rewritten is a version in somebody's name, so there has to be one
      const actor = actorFrom(req)
      if (req.body.updateLinks && !actor) {
        return reply.unauthorized(userRequired(req, 'Updating links'))
      }
      const existing = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!existing || existing.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'read:pages', folderPathOf(existing), existing.locale)) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'manage:pages', folderPathOf(existing), existing.locale)) {
        return reply.forbidden('You are not allowed to move this folder.')
      }
      /*
        And where it is going, which is a whole branch arriving somewhere the mover may have no say
        over: rules are granted per path AND per locale, so without this a folder full of pages is a
        way to write into a place they could not have created one.
      */
      const destinationLocale = WIKI.models.sites.localeToWrite(
        req.params.siteId,
        req.body.locale,
        existing.locale
      )
      // -> As `moveFolder` will resolve it, an existing folder's own spelling included: a rule is
      //    matched against stored paths, and `HR` asked as given would miss a rule over `hr`
      const destination = await WIKI.models.tree.folderPathAsFiled({
        siteId: req.params.siteId,
        locale: destinationLocale,
        path: normalizeFolderPath(req.body.folderPath)
      })
      const moved = {
        path: [destination, existing.fileName].filter(Boolean).join('/'),
        locale: destinationLocale
      }
      if (!mayOnFolder(req, 'manage:pages', moved.path, moved.locale)) {
        return reply.forbidden('You are not allowed to move this folder there.')
      }
      // -> Everything under it moves too, and each entry is asked about on its own: a rule hiding one
      //    of them would otherwise be undone by moving its parent somewhere the rule does not reach.
      //    Not asked of a move to where the folder already is, which `moveFolder` answers as a no-op.
      const isMoving =
        destination !== decodeTreePath(existing.folderPath) || destinationLocale !== existing.locale
      if (isMoving && !(await mayOnBranch(req, existing, 'move', moved))) {
        return reply.forbidden(
          'You are not allowed to move this folder there: you may not move everything it contains.'
        )
      }
      const move = await WIKI.models.tree.moveFolder({
        folderId: req.params.folderId,
        folderPath: destination,
        locale: destinationLocale,
        actorId: requestUserId(req) ?? undefined,
        adoptPages: WIKI.models.groups.holdsSystemPermission(req)
      })
      const { folder } = move
      const relink = req.body.updateLinks ? await relinkFolder(req, move, actor) : null
      // -> One entry for a move that took a whole branch with it. The pages underneath moved rather
      //    than changed, so they have no history versions of their own to point at.
      await audit(req, 'page', 'moveFolder', {
        folderId: req.params.folderId,
        siteId: req.params.siteId,
        locale: destinationLocale,
        path: folderPathOf(folder),
        previousLocale: existing.locale,
        previousPath: folderPathOf(existing),
        ...relinkedAudit(relink)
      })

      return {
        ok: true,
        message: 'Folder moved successfully.',
        folder: toFolderResponse(folder),
        ...(relink ? { relinked: relinkedResponse(req, relink) } : {})
      }
    }
  )

  /**
   * DUPLICATE FOLDER
   */
  app.post<{
    Params: { siteId: string; folderId: string }
    Body: { folderPath: string; pathName: string; title: string; locale?: string }
  }>(
    '/sites/:siteId/tree/folders/:folderId/duplicate',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: 'Duplicate a folder',
        description:
          'Copies the folder and everything under it — the folders in between, the pages and the files, each as a new entry of its own with its own copy on every storage target. Aliases, translation sets and sidebar overrides are not carried across; folder colours are.\n\nCopying needs `manage:pages` at the destination as well as at the source, since page rules are granted per path and per locale. A folder cannot be copied into its own subtree, and the name must be free where it is going.\n\nEvery entry under it is copied, and each needs what copying it by hand would: to be visible to the caller (`read:pages` or `read:assets`, and for a page that is not live, `write:pages` or `manage:pages` on it), the source of a page (`read:source`, `write:pages` or `manage:pages`), and at its new path `manage:pages` for a folder, `write:pages` for a page (and `write:tags` when it carries tags) or `write:assets` for a file. One entry the caller may not copy refuses the whole copy.',
        tags: ['Tree'],
        params: folderIdParam,
        body: {
          allOf: [
            { $ref: 'FolderInput#' },
            { type: 'object', required: ['pathName', 'title'] },
            {
              type: 'object',
              properties: {
                folderPath: {
                  type: 'string',
                  maxLength: 2048,
                  description:
                    'Slash-separated path of the folder to copy into, empty for the site root. Created if it does not exist.'
                },
                locale: {
                  type: 'string',
                  maxLength: 10,
                  description: "The source folder's own locale when absent."
                }
              }
            }
          ]
        },
        response: {
          200: {
            description: 'Folder duplicated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              folder: { $ref: 'Folder#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const actor = actorFrom(req)
      if (!actor) {
        return reply.unauthorized(userRequired(req, 'Duplicating a folder'))
      }
      const existing = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!existing || existing.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'read:pages', folderPathOf(existing), existing.locale)) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'manage:pages', folderPathOf(existing), existing.locale)) {
        return reply.forbidden('You are not allowed to duplicate this folder.')
      }
      // -> And where the copy is going, which is a whole branch of new pages arriving somewhere the
      //    copier may have no say over
      const destination = asStoredFolderPath(normalizeFolderPath(req.body.folderPath))
      const destinationLocale = WIKI.models.sites.localeToWrite(
        req.params.siteId,
        req.body.locale,
        existing.locale
      )
      const copied = {
        path: [destination, normalizeNewPagePath(req.body.pathName)].filter(Boolean).join('/'),
        locale: destinationLocale
      }
      if (!mayOnFolder(req, 'manage:pages', copied.path, copied.locale)) {
        return reply.forbidden('You are not allowed to duplicate this folder there.')
      }
      // -> Every entry under it is copied, and each is asked about on its own: a copy of something
      //    the caller may not read, landing where a rule no longer hides it, is a way to read it
      if (!(await mayOnBranch(req, existing, 'duplicate', copied))) {
        return reply.forbidden(
          'You are not allowed to duplicate this folder there: you may not copy everything it contains.'
        )
      }
      const folder = await WIKI.models.tree.duplicateFolder({
        folderId: req.params.folderId,
        folderPath: destination,
        pathName: req.body.pathName,
        title: req.body.title,
        locale: destinationLocale,
        actor
      })
      await audit(req, 'page', 'duplicateFolder', {
        folderId: folder.id,
        siteId: req.params.siteId,
        locale: destinationLocale,
        path: folderPathOf(folder),
        sourceFolderId: req.params.folderId,
        sourceLocale: existing.locale,
        sourcePath: folderPathOf(existing)
      })

      return {
        ok: true,
        message: 'Folder duplicated successfully.',
        folder: toFolderResponse(folder)
      }
    }
  )

  /**
   * SET FOLDER COLOR
   */
  app.put<{
    Params: { siteId: string; folderId: string }
    Body: { hue: number }
  }>(
    '/sites/:siteId/tree/folders/:folderId/color',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: "Set a folder's colour",
        description:
          'A hue rotation in degrees applied to the folder icon, rather than a colour: the icon is one image that the interface turns around the colour wheel. Zero is the colour every folder starts out, and clears the setting.',
        tags: ['Tree'],
        params: folderIdParam,
        body: {
          type: 'object',
          required: ['hue'],
          properties: {
            hue: {
              type: 'integer',
              minimum: 0,
              maximum: 359,
              description: 'Degrees around the colour wheel. Zero puts the folder back to yellow.'
            }
          }
        },
        response: {
          200: {
            description: 'Folder colour set successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              folder: { $ref: 'Folder#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const existing = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!existing || existing.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'manage:pages', folderPathOf(existing), existing.locale)) {
        return reply.forbidden('You are not allowed to change this folder.')
      }
      const folder = await WIKI.models.tree.setFolderColor({
        folderId: req.params.folderId,
        hue: req.body.hue
      })
      await audit(req, 'page', 'setFolderColor', {
        folderId: req.params.folderId,
        siteId: req.params.siteId,
        locale: existing.locale,
        path: folderPathOf(existing),
        hue: req.body.hue
      })

      return {
        ok: true,
        message: 'Folder colour set successfully.',
        folder: toFolderResponse(folder)
      }
    }
  )

  /**
   * DELETE FOLDER
   */
  app.delete<{ Params: { siteId: string; folderId: string } }>(
    '/sites/:siteId/tree/folders/:folderId',
    {
      config: {
        scope: 'pages'
      },
      /*
        No route-level `permissions`: that hook reads the group-wide list, and page permissions come
        from a group's RULES. Checked against the folder's own path below.
      */
      schema: {
        summary: 'Delete a folder',
        description:
          'Everything under the folder goes with it, pages and assets included. Each deleted page is recorded in its history first, so the branch can be recovered from there.\n\nNeeds `manage:pages` on the folder and, since everything under it is deleted too, what deleting each entry on its own would: `manage:pages` on each folder, `delete:pages` on each page and `manage:assets` on each file. Each has to be visible to the caller as well — `read:pages` (or `read:assets`), and for a page that is not live, `write:pages` or `manage:pages` on it. One entry the caller may not delete refuses the whole deletion, regardless of what rule grants the folder itself.',
        tags: ['Tree'],
        params: folderIdParam,
        response: {
          204: {
            description: 'Folder deleted successfully'
          }
        }
      }
    },
    async (req, reply) => {
      // -> As deleting a single page does: every page going with the folder is recorded against
      //    whoever deleted it, so there has to be somebody to record
      const actor = actorFrom(req)
      if (!actor) {
        return reply.unauthorized(userRequired(req, 'Deleting a folder'))
      }
      const existing = await WIKI.models.tree.getFolderById(req.params.folderId)
      if (!existing || existing.siteId !== req.params.siteId) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'read:pages', folderPathOf(existing), existing.locale)) {
        return reply.notFound('This folder does not exist.')
      }
      if (!mayOnFolder(req, 'manage:pages', folderPathOf(existing), existing.locale)) {
        return reply.forbidden('You are not allowed to delete this folder.')
      }
      // -> Everything under it goes too, so each entry needs what deleting it on its own would:
      //    `manage:pages` on the folder says nothing about the pages and files inside it
      if (!(await mayOnBranch(req, existing, 'delete'))) {
        return reply.forbidden(
          'You are not allowed to delete this folder: you may not delete everything it contains.'
        )
      }
      const removed = await WIKI.models.tree.deleteFolder(req.params.folderId)
      // -> The tree entries are gone; these are the rows behind them, which is where a page and an
      //    asset actually live
      await WIKI.models.pages.deleteOrphaned(req.params.siteId, removed.pages, actor)
      await WIKI.models.assets.deleteOrphaned(req.params.siteId, removed.assets, actor.id)

      // -> Counts rather than ids: a folder deletion can take hundreds of pages with it, and each of
      //    those already has its own history version recording the deletion
      await audit(req, 'page', 'deleteFolder', {
        folderId: req.params.folderId,
        siteId: req.params.siteId,
        locale: existing.locale,
        path: folderPathOf(existing),
        deletedPages: removed.pages.length,
        deletedAssets: removed.assets.length
      })

      return reply.code(204).send()
    }
  )
}

export default routes
