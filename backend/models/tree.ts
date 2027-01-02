import { and, asc, desc, eq, exists, inArray, ne, not, or, sql, type SQL } from 'drizzle-orm'
import { alias, type PgColumn } from 'drizzle-orm/pg-core'
import { liveCondition } from '../helpers/publishing.ts'
import type { RulePageRef } from '../helpers/pageRules.ts'
import { pages as pagesTable, tree as treeTable } from '../db/schema.ts'
import {
  CustomError,
  decodeTreeLabel,
  decodeTreePath,
  encodeTreeLabel,
  encodeTreePath,
  generateHash,
  generatePathHash,
  isValidPathSegment,
  MAX_PAGE_PATH_LENGTH,
  MAX_PATH_SEGMENT_BYTES,
  normalizeNewPagePath,
  normalizePagePath,
  pathLength,
  refuseNoteImagesPath,
  treeLabelSql
} from '../helpers/common.ts'
import type { AccessActor } from './groups.ts'
import type { MovedPage, PageActor } from './pages.ts'

/** What a tree entry can be. Mirrors the `treeType` enum in the schema. */
export type TreeItemType = 'folder' | 'page' | 'asset'

/** The fields a tree listing can be sorted on. */
export const TREE_ORDER_BY = ['createdAt', 'fileName', 'title', 'updatedAt'] as const

export type TreeOrderBy = (typeof TREE_ORDER_BY)[number]

/**
 * A tree entry as exposed by the API.
 *
 * One shape for all three kinds rather than three: a folder listing interleaves them, and the type
 * field is what tells them apart. The kind-specific fields are absent on the kinds they do not apply
 * to.
 */
export interface TreeItem {
  id: string
  type: TreeItemType
  /** How many folders deep the entry sits, 0 being the root. */
  depth: number
  /** Slash-separated, without a leading or trailing slash. Empty at the root. */
  folderPath: string
  fileName: string
  title: string
  tags: string[]
  /** The locale the entry belongs to, which a page rule may be limited to. */
  locale: string
  createdAt: Date
  updatedAt: Date
  /** Folders only — how many entries the folder holds. */
  childrenCount?: number
  /**
   * Folders only — how far the folder icon is rotated around the colour wheel, in degrees.
   *
   * Absent on a folder nobody has coloured, which is the same thing as zero: the icon is drawn
   * yellow and a rotation of nothing leaves it there.
   */
  hue?: number
  /** Folders only — whether this folder is a parent of the one being listed, not a child of it. */
  isAncestor?: boolean
  /** Assets only. */
  fileSize?: number
  fileExt?: string
  mimeType?: string
  /** Image assets only — in pixels, as displayed. Absent when the dimensions were never read. */
  width?: number
  height?: number
  /** Pages only. */
  editor?: string
  description?: string
  /** Pages only — whether the page is an idea on a feedback board, i.e. sits directly in its folder. */
  isFeedbackIdea?: boolean
}

/**
 * One row of a browse listing.
 *
 * A page and a folder can sit at the very same path — `/foo/bar` the page, `/foo/bar/…` the folder of
 * pages under it — and a reader thinks of those as one thing with two ways in, so they come back as
 * one entry carrying both flags rather than as two rows with the same name.
 */
export interface BrowseItem {
  /** Slash-separated path of the entry: the page's own URL, and the folder to list on the way down. */
  path: string
  fileName: string
  title: string
  /** The page's icon, as an Iconify reference. Null for a folder with no page at its path. */
  icon: string | null
  isPage: boolean
  isFolder: boolean
  /**
   * The page's own tags, empty for an entry that is only a folder. Not shown — the response schema
   * drops it — but a rule may address pages by tag and `browse` filters its listing by `read:pages`,
   * which cannot be decided without them.
   */
  tags: string[]
}

/** One level of a browse listing: what a folder holds, plus what the folder itself is called. */
export interface BrowseLevel {
  /** The folder that was listed, slash-separated. Empty at the site root. */
  path: string
  /**
   * The folder's title. Empty at the site root, which is not a folder and has no row of its own, and
   * for a folder the caller may not read that holds something they may.
   */
  title: string
  items: BrowseItem[]
  /**
   * Whether the folder holds more than `MAX_BROWSE` entries the caller may see, the rest of which were
   * dropped.
   */
  truncated: boolean
}

/** One page of a reader-facing listing, as the index block draws it. */
export interface ListedPage {
  id: string
  /** Slash-separated path of the page, i.e. its URL within the site. */
  path: string
  title: string
  description: string
  /** The page's icon, as an Iconify reference. Empty when it has none. */
  icon: string
  /** The color the icon is drawn in — see `PAGE_ICON_COLORS`. Empty for the site's primary color. */
  iconColor: string
  /**
   * The page's own tags. Carried for the same reason as on a browse item — the caller filters the
   * list by `read:pages`, and a tag rule is not answerable without them — and answered too, for an
   * index block that lists them. Only on a page the reader may open, whose tags it already shows.
   */
  tags: string[]
  /**
   * When the page last changed, from its tree row: the date a folder listing shows, and the one an
   * `updatedAt` ordering sorts by, so a block drawing it agrees with its own order.
   */
  updatedAt: Date
}

/**
 * An entry that went with a deleted folder, and where it used to sit.
 *
 * What the caller needs to finish the job: the row behind it to delete, and enough to say what was
 * deleted once nothing in the database records that any more.
 */
export interface DeletedEntry {
  id: string
  /** Slash-separated, without the file name. Empty at the site root. */
  folderPath: string
  fileName: string
  locale: string
}

/** An entry under a folder, as `getBranch` describes it for a permission check. */
export interface BranchEntry {
  /** The tree row's id, which for a page is the page's own. */
  id: string
  type: TreeItemType
  /** Slash-separated path of the entry itself, from the site root. */
  path: string
  locale: string
  /** A page's own tags, which a rule may address it by. */
  tags: string[]
  /** Whether a page is live. Always false for a folder or an asset. */
  isLive: boolean
  /** Whether a page is password protected. Always false for a folder or an asset. */
  hasPassword: boolean
}

/** A raw `tree` row, as the model passes it around internally. */
export interface TreeRow {
  id: string
  folderPath: string | null
  fileName: string
  type: TreeItemType
  locale: string
  title: string
  tags: string[]
  meta: Record<string, any>
  siteId: string
  createdAt: Date
  updatedAt: Date
}

/** Folders are addressed by URL, so their file name is restricted to what reads well in one. */
const reTitle = /^[^<>"]+$/

/** Ceiling on how many entries one listing returns, and how deep it may recurse. */
const MAX_LIMIT = 1000

/** The furthest into a listing a window may start: everything before it is read to be counted. */
export const MAX_OFFSET = 100_000
const MAX_DEPTH = 10

/** Ceiling on how many entries one browse level returns. */
const MAX_BROWSE = 500

/** How many `name-1`, `name-2`… variants an upload will try before giving up on the name. */
const MAX_NAME_ATTEMPTS = 100

/**
 * Whether a write was refused by `tree_folder_path_key` for putting a second folder at a path.
 *
 * Every folder write looks for one first, but another write can get there between that look and its
 * own — and then this is how it hears. Drizzle wraps the driver's error, hence `cause`.
 */
function isFolderPathTaken(err: any): boolean {
  const cause = err?.cause ?? err
  return cause?.code === '23505' && cause?.constraint === 'tree_folder_path_key'
}

/**
 * The ltree path of a folder's *contents*, i.e. the value its children carry in `folderPath`.
 *
 * The folder's own name is a `fileName`, which is stored as written, so it is encoded on the way onto
 * the end of its parent's path — the two are never the same string, see `encodeTreeLabel`.
 */
function childPathOf(folder: { folderPath?: string | null; fileName: string }): string {
  const label = encodeTreeLabel(folder.fileName)
  return folder.folderPath ? `${folder.folderPath}.${label}` : label
}

/** What moving or renaming a folder did: the folder as it now is, and every page that moved with it. */
export interface FolderMove {
  folder: TreeRow
  /** Where the folder was, its own name included. The same as `to` when nothing moved. */
  from: { locale: string; path: string }
  to: { locale: string; path: string }
  /** Empty when nothing moved. What `pages.relinkMovedFolder` takes. */
  pages: MovedPage[]
}

/** A folder row, as the navigation automations are told about it. */
function automatedFolder(row: {
  id: string
  locale: string
  folderPath?: string | null
  fileName: string
  title: string
}) {
  return {
    id: row.id,
    locale: row.locale,
    path: decodeTreePath(childPathOf(row)),
    title: row.title
  }
}

/**
 * Queue the `folder:*` webhooks for a folder, called from the same places the navigation automations
 * are told about it — so every way a folder comes, moves or goes is covered, the folders created on
 * the way to a deeper one and the ones the empty-folder cleanup takes included.
 *
 * Paths are slash-separated with no leading slash, as a page's are. The title is metadata, as a page's
 * is, so a webhook that does not ask for metadata does not get it.
 *
 * @param previous Where the folder was and what it was called, for `folder:rename`
 */
async function emitFolderHook(
  event: 'folder:create' | 'folder:rename' | 'folder:delete',
  siteId: string,
  row: Parameters<typeof automatedFolder>[0],
  previous?: { locale: string; path: string; title: string }
): Promise<void> {
  const folder = automatedFolder(row)
  await WIKI.models.hooks.emit(event, {
    id: folder.id,
    siteId,
    locale: folder.locale,
    path: folder.path,
    ...(previous && { previousLocale: previous.locale, previousPath: previous.path }),
    metadata: {
      title: folder.title,
      ...(previous && { previousTitle: previous.title })
    }
  })
}

/**
 * Split an ltree path into the (folderPath, fileName) pair that addresses the entry itself: the
 * parent's path still encoded, as `folderPath` is compared, and the last label decoded, as `fileName`
 * is.
 */
function splitPath(path: string): { folderPath: string; fileName: string } {
  const parts = path.split('.')
  return {
    folderPath: parts.slice(0, -1).join('.'),
    fileName: decodeTreeLabel(parts.at(-1) ?? '')
  }
}

/**
 * The name a folder is created or renamed to, normalized as a page path is written, or an error if
 * what is left cannot be one.
 */
function folderNameFrom(pathName: string): string {
  const name = normalizeNewPagePath(pathName)
  if (!isValidPathSegment(name)) {
    throw new CustomError(
      'treeInvalidPath',
      `A folder path name may only contain letters, numbers and hyphens, and be at most ${MAX_PATH_SEGMENT_BYTES} bytes long.`
    )
  }
  return name
}

/**
 * Turn a row into the shape the API returns.
 */
function toTreeItem(row: TreeRow, depth: number, parentPath: string): TreeItem {
  const folderPath = row.folderPath ?? ''
  return {
    id: row.id,
    type: row.type,
    depth,
    folderPath: decodeTreePath(folderPath),
    fileName: row.fileName,
    title: row.title,
    tags: row.tags ?? [],
    locale: row.locale,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.type === 'folder' && {
      childrenCount: row.meta?.children ?? 0,
      // -> No default: an uncoloured folder carries no hue rather than a zero, which is what lets the
      //    interface draw it with no filter at all
      ...(row.meta?.hue ? { hue: row.meta.hue } : {}),
      // -> Shorter than the folder being listed means it sits above it, so it came from
      //    `includeAncestors` / `includeRootFolders` rather than from the listing itself
      isAncestor: folderPath.length < parentPath.length
    }),
    ...(row.type === 'asset' && {
      fileSize: row.meta?.fileSize ?? 0,
      fileExt: row.meta?.fileExt ?? '',
      mimeType: row.meta?.mimeType ?? '',
      // -> No default, unlike the rest: a file whose dimensions were never read has none rather than
      //    being zero pixels across, and the file manager shows the row only for one that has them
      ...(row.meta?.width && row.meta?.height
        ? { width: row.meta.width, height: row.meta.height }
        : {})
    }),
    ...(row.type === 'page' && {
      editor: row.meta?.editor ?? '',
      description: row.meta?.description ?? '',
      // -> Answered from the in-memory list of boards, so a listing costs no query for it
      isFeedbackIdea: Boolean(
        WIKI.models.feedback.boardOfIdea(
          row.siteId,
          row.locale,
          [decodeTreePath(folderPath), row.fileName].filter(Boolean).join('/'),
          row.meta?.editor || 'markdown'
        )
      )
    })
  }
}

/**
 * What a page has to be for a reader to be shown that it exists, as far as SQL can say.
 *
 * Deliberately the same rule the page view itself applies (see `pages.getPage`'s `unpublished`), so
 * that a menu never offers a page that would answer 404 — nor hides one that would open. With
 * `unpublished` false a page has to be live; with a predicate every state comes back and the rows are
 * held to it by `isListable`, since who may see a page that is not live is a page rule's answer.
 *
 * A password-protected page is listed. It is not hidden but locked: opening it puts the reader in
 * front of the unlock prompt, which is exactly where someone who has the password wants to end up,
 * and its title is metadata rather than protected content.
 *
 * The columns come in one by one rather than as a table, because this is applied both to `pages` and
 * to an alias of it, and an alias is a different type.
 *
 * @param unpublished As for `pages.getPage`. `isBrowsable` applies either way: it is the author saying
 *                    "not in the tree", not an access rule.
 */
function pageIsVisible(
  columns: {
    isBrowsable: PgColumn
    publishState: PgColumn
    publishStartDate: PgColumn
    publishEndDate: PgColumn
  },
  unpublished: Unpublished
): (SQL | undefined)[] {
  return [eq(columns.isBrowsable, true), ...(unpublished ? [] : [liveCondition(columns)])]
}

/** Whether a page that is not live may be listed: `getPage`'s `unpublished`, minus the `true`. */
type Unpublished = false | ((page: RulePageRef) => boolean)

/** The half of `pageIsVisible` that has to be asked of each row once it is read. */
function isListable(unpublished: Unpublished, isLive: boolean, page: RulePageRef): boolean {
  return isLive || (unpublished !== false && unpublished(page))
}

/**
 * Whether an actor may be shown a tree entry at all: `read:assets` for a file, `read:pages` for a
 * page or a folder, each asked at the entry's own path.
 *
 * A folder is judged on its own path, so a DENY over a branch hides the branch itself rather than
 * leaving an empty folder to walk into. The consequence worth knowing is the other way round: a
 * folder stays listed when the rules deny everything inside it but say nothing about the folder, and
 * a reader opening it finds it empty. Hiding those would mean resolving every descendant of every
 * folder on every listing, which is not worth what it costs.
 */
function mayListEntry(actor: AccessActor, siteId: string, item: TreeItem): boolean {
  return WIKI.models.groups.checkAccess(
    actor,
    item.type === 'asset' ? 'read:assets' : 'read:pages',
    {
      siteId,
      path: item.folderPath ? `${item.folderPath}/${item.fileName}` : item.fileName,
      // -> A rule may be limited to a locale, and a feedback board belongs to one (`ruleRefFor`)
      locale: item.locale,
      tags: item.tags
    }
  )
}

/**
 * The window `offset` .. `offset + limit` of an ordered listing, counted over the rows its caller may
 * see rather than over the rows in the table.
 *
 * A page rule can be a regular expression or a set of tags, so it is asked per row and cannot go in
 * the `WHERE`. Asking it of the rows of a window the database already cut leaves that window short,
 * or empty, wherever a row the caller may not see sorts: walked one row at a time that is a map of
 * where hidden pages sort, and with a page of one's own renamed between requests, a spelling of what
 * they are called. So the rows are read in batches, in order, and the window is taken from what
 * survives -- `search.searchPages` decides before paging for the same reason. The first batch is the
 * whole window, so a listing nothing is hidden from costs the one query it always did.
 *
 * @param fetch Reads `limit` rows from `offset` of the listing. Its ordering has to be total -- ending
 *              on a unique column -- or a row could fall in two batches, or in neither.
 * @param pick  The row as returned, in a one-element array, or an empty one when it is not the
 *              caller's to see.
 */
async function visibleWindow<R, T>(
  fetch: (limit: number, offset: number) => Promise<R[]>,
  pick: (row: R) => T[],
  offset: number,
  limit: number
): Promise<T[]> {
  const wanted = offset + limit
  // -> What comes before the window is counted and let go of, not held on to
  const found: T[] = []
  let passed = 0
  let read = 0
  let batch = Math.min(wanted, MAX_LIMIT)
  while (true) {
    const rows = await fetch(batch, read)
    for (const row of rows) {
      for (const item of pick(row)) {
        if (passed < offset) {
          passed++
        } else {
          found.push(item)
        }
      }
      if (found.length >= limit) {
        return found
      }
    }
    if (rows.length < batch) {
      return found
    }
    read += batch
    // -> Rows are being refused, so the next batch reads further ahead than what is still missing
    batch = MAX_LIMIT
  }
}

/**
 * The rows of an ordered listing one at a time, read in batches for as long as they are asked for.
 *
 * For a listing that cannot tell how many rows it needs until it has looked at them, and so cannot be
 * a `visibleWindow`: `browse` merges two rows into one entry before deciding whether to keep it.
 *
 * @param fetch As for `visibleWindow`, a total ordering included.
 * @param first How many rows the first batch reads, being what a listing nothing is hidden from needs.
 */
async function* rowsInBatches<R>(
  fetch: (limit: number, offset: number) => Promise<R[]>,
  first: number
): AsyncGenerator<R> {
  let read = 0
  let batch = first
  while (true) {
    const rows = await fetch(batch, read)
    yield* rows
    if (rows.length < batch) {
      return
    }
    read += batch
    batch = MAX_LIMIT
  }
}

/**
 * Tree model
 *
 * The tree is the single index of everything addressable in a site — folders, pages and assets alike
 * — keyed by an ltree `folderPath`. Pages and assets keep their own rows elsewhere and join back on
 * the same ID; the tree row is what gives them a place and a name.
 *
 * Paths are slashes on the way in and out (`foo/bar`) and dots inside the database (`foo.bar`), which
 * is what `encodeTreePath` / `decodeTreePath` convert between. Nothing outside this model should have
 * to know about the dotted form.
 */
class Tree {
  /**
   * List the contents of a folder.
   *
   * @param parentId UUID of the folder to list. Takes precedence over `parentPath`.
   * @param parentPath Slash-separated path of the folder to list. The site root when both are absent.
   * @param depth How many levels below the folder to include. 0, the default, is the folder itself.
   * @param includeAncestors Also return every folder between the root and the one being listed, so a
   *                         caller opening a deep folder gets the branch it hangs off in one request.
   * @param includeRootFolders Also return every folder at the root, for the same reason.
   * @param unpublished Whether a page that is not live may be listed. See `pageIsVisible` — but only
   *                    its liveness half: this is the file manager's view, so a page kept out of the
   *                    reader's tree with `isBrowsable` is still listed here.
   * @param actor Who the listing is for: only the entries they may see are listed (`mayListEntry`),
   *              and `limit` and `offset` count those entries alone (`visibleWindow`).
   */
  async getTree({
    siteId,
    parentId,
    parentPath,
    locale,
    types,
    tags,
    limit = MAX_LIMIT,
    offset = 0,
    orderBy = 'title',
    orderByDirection = 'asc',
    depth = 0,
    includeAncestors = false,
    includeRootFolders = false,
    unpublished = false,
    actor
  }: {
    siteId: string
    parentId?: string | null
    parentPath?: string | null
    locale?: string | null
    types?: TreeItemType[] | null
    tags?: string[] | null
    limit?: number
    offset?: number
    orderBy?: TreeOrderBy
    orderByDirection?: 'asc' | 'desc'
    depth?: number
    includeAncestors?: boolean
    includeRootFolders?: boolean
    unpublished?: Unpublished
    actor: AccessActor
  }): Promise<TreeItem[]> {
    if (offset < 0) {
      throw new CustomError('treeInvalidOffset', 'The offset cannot be negative.')
    }
    if (offset > MAX_OFFSET) {
      throw new CustomError('treeInvalidOffset', `The offset cannot be more than ${MAX_OFFSET}.`)
    }
    if (limit < 1 || limit > MAX_LIMIT) {
      throw new CustomError('treeInvalidLimit', `The limit must be between 1 and ${MAX_LIMIT}.`)
    }
    if (depth < 0 || depth > MAX_DEPTH) {
      throw new CustomError('treeInvalidDepth', `The depth must be between 0 and ${MAX_DEPTH}.`)
    }

    // -> Resolve what to list into the ltree path its children carry
    let path = ''
    if (parentId) {
      const parent = await this.getFolderById(parentId)
      if (parent) {
        path = childPathOf(parent)
      }
    } else if (parentPath) {
      path = encodeTreePath(parentPath)
    }

    const levels = depth > 0 ? `*{,${depth}}` : '*{0}'
    const pathQuery = path ? `${path}.${levels}` : levels

    const locations: SQL[] = [sql`${treeTable.folderPath} ~ ${pathQuery}::lquery`]
    if (includeAncestors && path) {
      // -> Each iteration drops one level off the end, walking the branch back up to the root
      const parts = path.split('.')
      for (let i = 0; i < parts.length; i++) {
        locations.push(
          and(
            eq(treeTable.folderPath, parts.slice(0, parts.length - 1 - i).join('.')),
            eq(treeTable.fileName, decodeTreeLabel(parts[parts.length - 1 - i])),
            eq(treeTable.type, 'folder')
          )!
        )
      }
    }
    if (includeRootFolders) {
      locations.push(and(eq(treeTable.folderPath, ''), eq(treeTable.type, 'folder'))!)
    }

    const conditions: (SQL | undefined)[] = [eq(treeTable.siteId, siteId), or(...locations)]
    if (locale) {
      conditions.push(eq(treeTable.locale, locale))
    }
    if (types && types.length > 0) {
      conditions.push(inArray(treeTable.type, types))
    }
    if (tags && tags.length > 0) {
      // -> `sql.param`, because a bare array in a template is read as a parameter *list* — the
      //    comma-separated form `inArray` needs — and `@>` wants one array-typed parameter
      conditions.push(sql`${treeTable.tags} @> ${sql.param(tags)}`)
    }
    if (!unpublished) {
      // -> Only pages have a publish state. A page row whose page is missing joins to nulls, which
      //    are not live either
      conditions.push(or(ne(treeTable.type, 'page'), liveCondition(pagesTable)))
    }

    const direction = orderByDirection === 'desc' ? desc : asc
    return visibleWindow(
      (batchLimit, batchOffset) =>
        WIKI.db
          .select({
            row: treeTable,
            depth: sql<number>`nlevel(${treeTable.folderPath})`.mapWith(Number),
            isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean)
          })
          .from(treeTable)
          .leftJoin(pagesTable, and(eq(treeTable.type, 'page'), eq(pagesTable.id, treeTable.id)))
          .where(and(...conditions))
          .orderBy(
            asc(sql`nlevel(${treeTable.folderPath})`),
            direction(treeTable[orderBy]),
            asc(treeTable.id)
          )
          .limit(batchLimit)
          .offset(batchOffset),
      ({ row, depth: rowDepth, isLive }) => {
        const item = toTreeItem(row as TreeRow, rowDepth, path)
        if (!mayListEntry(actor, siteId, item)) {
          return []
        }
        if (item.type !== 'page') {
          return [item]
        }
        const ref = {
          siteId,
          locale: item.locale,
          path: item.folderPath ? `${item.folderPath}/${item.fileName}` : item.fileName,
          tags: item.tags
        }
        return isListable(unpublished, isLive, ref) ? [item] : []
      },
      offset,
      limit
    )
  }

  /**
   * List the pages under a path, the way an index block on a page lists them.
   *
   * Between `getTree()` and `browse()`: it recurses and sorts like the first and hides like the
   * second. Folders are left out entirely — the block draws a list of pages, not a file browser —
   * and so is any page the reader may not open, by the same rule the page view applies.
   *
   * Two callers draw the same block from it, and asking the access question here is what keeps them
   * drawing the same list: the route the block itself fetches from, as whoever is reading, and the app
   * shell's copy of the page for a client that will not run the block, as the public.
   *
   * @param actor Who the list is for. Each page is still theirs to see, though it is listed inside a
   *   page they could open.
   * @param path Slash-separated path to list. The site root when empty.
   * @param depth How many folders below the path to include. 0, the default, is the path itself.
   * @param tags Only pages carrying every one of these tags.
   * @param unpublished Whether a page that is not live may be listed. See `pageIsVisible`.
   */
  async listPages({
    siteId,
    path,
    locale,
    tags,
    limit = 10,
    orderBy = 'title',
    orderByDirection = 'asc',
    depth = 0,
    unpublished = false,
    actor
  }: {
    siteId: string
    path?: string | null
    locale: string
    tags?: string[] | null
    limit?: number
    orderBy?: TreeOrderBy
    orderByDirection?: 'asc' | 'desc'
    depth?: number
    unpublished?: Unpublished
    actor: AccessActor
  }): Promise<ListedPage[]> {
    if (limit < 1 || limit > MAX_LIMIT) {
      throw new CustomError('treeInvalidLimit', `The limit must be between 1 and ${MAX_LIMIT}.`)
    }
    if (depth < 0 || depth > MAX_DEPTH) {
      throw new CustomError('treeInvalidDepth', `The depth must be between 0 and ${MAX_DEPTH}.`)
    }

    const encodedPath = encodeTreePath(path)
    const levels = depth > 0 ? `*{,${depth}}` : '*{0}'
    const pathQuery = encodedPath ? `${encodedPath}.${levels}` : levels

    const direction = orderByDirection === 'desc' ? desc : asc
    const fetch = (batchLimit: number, batchOffset: number) =>
      WIKI.db
        .select({
          id: treeTable.id,
          folderPath: treeTable.folderPath,
          fileName: treeTable.fileName,
          title: treeTable.title,
          tags: treeTable.tags,
          updatedAt: treeTable.updatedAt,
          description: pagesTable.description,
          icon: pagesTable.icon,
          iconColor: sql<string | null>`${pagesTable.config}->>'iconColor'`,
          isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean)
        })
        .from(treeTable)
        .innerJoin(pagesTable, eq(pagesTable.id, treeTable.id))
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, locale),
            eq(treeTable.type, 'page'),
            sql`${treeTable.folderPath} ~ ${pathQuery}::lquery`,
            ...(tags && tags.length > 0 ? [sql`${treeTable.tags} @> ${sql.param(tags)}`] : []),
            ...pageIsVisible(pagesTable, unpublished)
          )
        )
        .orderBy(direction(treeTable[orderBy]), asc(treeTable.id))
        .limit(batchLimit)
        .offset(batchOffset)

    // -> `limit` counts the pages the reader may open, or a list one short of it would say where a
    //    page they may not sorts (`visibleWindow`)
    return visibleWindow(
      fetch,
      (row) => {
        const folderPath = decodeTreePath(row.folderPath)
        const page = {
          id: row.id,
          path: folderPath ? `${folderPath}/${row.fileName}` : row.fileName,
          title: row.title,
          description: row.description ?? '',
          icon: row.icon ?? '',
          iconColor: row.iconColor ?? '',
          tags: row.tags ?? [],
          updatedAt: row.updatedAt
        }
        const ref = { siteId, locale, path: page.path, tags: page.tags }
        return isListable(unpublished, row.isLive, ref) &&
          WIKI.models.groups.checkAccess(actor, 'read:pages', ref)
          ? [page]
          : []
      },
      0,
      limit
    )
  }

  /**
   * List one folder the way a reader browses it: the pages they may open and the folders worth
   * opening, and nothing else.
   *
   * Not a variant of `getTree()`. That one is the file manager's view — every entry of every kind,
   * for someone with permission to manage them. This is the reader's: assets have no place in it,
   * a page nobody may see must not appear even as a name, and a folder whose whole contents are
   * invisible is a dead end rather than something to offer.
   *
   * The folder being listed is held to `read:pages` as its entries are, since its title and its being
   * there at all are what a rule hiding it hides. One the caller may not read is the same as one that
   * does not exist — unless it holds an entry they may read, whose own path already names the folder:
   * then the entries are listed and only the title is withheld. A wiki opened by tag depends on that,
   * a folder having no tags for such a rule to match.
   *
   * @param path Slash-separated path of the folder to list. The site root when empty.
   * @param unpublished Whether a page that is not live may be listed. See `pageIsVisible`.
   * @param actor Who the listing is for: only the entries they may read are listed, and `MAX_BROWSE`
   *              counts those entries alone.
   * @returns The level, or null when there is no such folder as far as the caller may know
   */
  async browse({
    siteId,
    path,
    locale,
    unpublished = false,
    actor
  }: {
    siteId: string
    path?: string | null
    locale: string
    unpublished?: Unpublished
    actor: AccessActor
  }): Promise<BrowseLevel | null> {
    const encodedPath = encodeTreePath(path)
    const basePath = decodeTreePath(encodedPath)
    const mayRead = (entryPath: string, tags: string[]) =>
      WIKI.models.groups.checkAccess(actor, 'read:pages', { siteId, locale, path: entryPath, tags })

    // -> What the level is called. The root is not a folder, so it has no row and no title of its own
    //    — and a path that is not a folder is nothing this can list.
    let title = ''
    let isReadable = true
    if (encodedPath) {
      const location = splitPath(encodedPath)
      const folder = await WIKI.db
        .select({ title: treeTable.title })
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, locale),
            eq(treeTable.folderPath, location.folderPath),
            eq(treeTable.fileName, location.fileName),
            eq(treeTable.type, 'folder')
          )
        )
        .limit(1)
      if (!folder[0]) {
        return null
      }
      isReadable = mayRead(basePath, [])
      if (isReadable) {
        title = folder[0].title
      }
    }

    const descendant = alias(treeTable, 'descendantTree')
    const descendantPage = alias(pagesTable, 'descendantPage')
    // -> Text rather than an ltree operator, so that the child path can be built from a bound prefix
    //    and the row's own name, encoded in SQL as `childPathOf` encodes it: `foo.bar.` + `baz`
    const childPathPrefix = encodedPath ? `${encodedPath}.` : ''

    /*
      Whether a folder holds a page a reader may open, at any depth below it.

      A folder is created for whatever is put in it, so it can end up holding only assets, only
      drafts, or nothing at all — descending into any of those lands on an empty menu. `EXISTS` stops
      at the first hit, so this costs an index lookup per folder in the level rather than a count.

      Approximate for a reader who may see SOME unpublished pages: whether they may see a particular
      one below is a page rule's answer, which SQL cannot ask, so for them any state counts here. The
      same is already true of `read:pages`, which is not asked of a folder's contents either.
    */
    const holdsVisiblePages = exists(
      WIKI.db
        .select({ one: sql`1` })
        .from(descendant)
        .innerJoin(descendantPage, eq(descendantPage.id, descendant.id))
        .where(
          and(
            eq(descendant.siteId, treeTable.siteId),
            eq(descendant.locale, treeTable.locale),
            eq(descendant.type, 'page'),
            sql`${descendant.folderPath} <@ (${childPathPrefix}::text || ${treeLabelSql(treeTable.fileName)})::ltree`,
            ...pageIsVisible(descendantPage, unpublished)
          )
        )
    )

    /*
      Ordered by file name rather than by title, so that a page and the folder at the same path are
      adjacent: an entry is complete once a row with another name comes up, which is when it can be
      judged. Display order is settled below, once the pairs are merged.
    */
    const fetchRows = (limit: number, offset: number) =>
      WIKI.db
        .select({
          type: treeTable.type,
          fileName: treeTable.fileName,
          title: treeTable.title,
          tags: treeTable.tags,
          icon: pagesTable.icon,
          isLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean),
          holdsVisiblePages: sql<boolean>`${holdsVisiblePages}`.mapWith(Boolean)
        })
        .from(treeTable)
        .leftJoin(pagesTable, eq(pagesTable.id, treeTable.id))
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, locale),
            eq(treeTable.folderPath, encodedPath),
            or(
              eq(treeTable.type, 'folder'),
              and(eq(treeTable.type, 'page'), ...pageIsVisible(pagesTable, unpublished))
            )
          )
        )
        .orderBy(asc(treeTable.fileName), asc(treeTable.id))
        .limit(limit)
        .offset(offset)

    /*
      Counted over what the caller may read rather than over the rows, for the reasons `visibleWindow`
      gives: cut first, a folder whose first `MAX_BROWSE` rows are hidden from them would come back
      short or empty with readable pages in it.

      Judged on the entry's path whichever kind it is — for a page that IS the page, and for a folder
      the branch, which is what a rule over the branch is talking about.
    */
    const items: BrowseItem[] = []
    let entry: BrowseItem | null = null
    const settle = (done: BrowseItem | null) => {
      if (done && mayRead(done.path, done.tags)) {
        items.push(done)
      }
    }
    for await (const row of rowsInBatches(fetchRows, MAX_BROWSE + 1)) {
      if (entry && entry.fileName !== row.fileName) {
        settle(entry)
        entry = null
        // -> One past the ceiling is all it takes to know the listing is truncated
        if (items.length > MAX_BROWSE) {
          break
        }
      }
      if (row.type === 'folder' && !row.holdsVisiblePages) {
        continue
      }
      const rowPath: string = basePath ? `${basePath}/${row.fileName}` : row.fileName
      if (
        row.type === 'page' &&
        !isListable(unpublished, row.isLive, {
          siteId,
          locale,
          path: rowPath,
          tags: row.tags ?? []
        })
      ) {
        continue
      }
      entry ??= {
        path: rowPath,
        fileName: row.fileName,
        title: row.title,
        icon: null,
        isPage: false,
        isFolder: false,
        tags: []
      }
      if (row.type === 'folder') {
        entry.isFolder = true
      } else {
        entry.isPage = true
        // -> The page is the thing a reader clicks, so it names the row when both exist -- and its
        //    tags are the entry's, a folder having none of its own
        entry.title = row.title
        entry.icon = row.icon
        entry.tags = row.tags ?? []
      }
    }
    settle(entry)

    if (!isReadable && items.length < 1) {
      return null
    }

    return {
      path: basePath,
      title,
      truncated: items.length > MAX_BROWSE,
      // -> Folders first, as a file browser lists them; an entry that is both belongs with them
      items: items
        .slice(0, MAX_BROWSE)
        .sort((a, b) =>
          a.isFolder === b.isFolder ? a.title.localeCompare(b.title) : a.isFolder ? -1 : 1
        )
    }
  }

  /**
   * A single tree row by ID, or null if there is no such row
   */
  async getById(id: string): Promise<TreeRow | null> {
    const results = await WIKI.db.select().from(treeTable).where(eq(treeTable.id, id)).limit(1)
    return (results[0] as TreeRow) ?? null
  }

  /**
   * A single folder by ID, or null if the ID is not a folder
   */
  async getFolderById(id: string): Promise<TreeRow | null> {
    const results = await WIKI.db
      .select()
      .from(treeTable)
      .where(and(eq(treeTable.id, id), eq(treeTable.type, 'folder')))
      .limit(1)
    return (results[0] as TreeRow) ?? null
  }

  /**
   * Everything under a folder, at any depth, in the folder's own locale.
   *
   * What a caller about to act on the whole branch has to hold its permissions against: deleting,
   * moving or copying a folder does the same thing to every entry under it, and a page rule can be
   * written for any of them. Scoped to the locale as the operations themselves are (see
   * `deleteFolder`), so that what is checked is exactly what would be touched.
   */
  async getBranch(folder: {
    siteId: string
    locale: string
    folderPath?: string | null
    fileName: string
  }): Promise<BranchEntry[]> {
    const rows = await WIKI.db
      .select({
        id: treeTable.id,
        type: treeTable.type,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName,
        locale: treeTable.locale,
        tags: treeTable.tags,
        // -> Null for anything but a page, which has no `pages` row to join
        isLive: sql<boolean>`coalesce(${liveCondition(pagesTable)}, false)`.mapWith(Boolean),
        hasPassword: sql<boolean>`coalesce(${pagesTable.password} <> '', false)`.mapWith(Boolean)
      })
      .from(treeTable)
      .leftJoin(pagesTable, eq(pagesTable.id, treeTable.id))
      .where(
        and(
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          sql`${treeTable.folderPath} <@ ${childPathOf(folder)}::ltree`
        )
      )
    return rows.map((row) => {
      const parent = decodeTreePath(row.folderPath)
      return {
        id: row.id,
        type: row.type,
        path: parent ? `${parent}/${row.fileName}` : row.fileName,
        locale: row.locale,
        tags: row.tags ?? [],
        isLive: row.type === 'page' && row.isLive,
        hasPassword: row.type === 'page' && row.hasPassword
      }
    })
  }

  /**
   * Whatever already sits at a name inside a folder, or null if the name is free.
   *
   * The question an upload has to ask before it writes anything, since what is there decides whether
   * the file replaces it, is refused, or takes the next free name. A folder that does not exist holds
   * nothing, so an unresolvable destination answers null rather than raising: the caller is about to
   * create it.
   *
   * @param parentId UUID of the folder to look in. Takes precedence over `parentPath`; the site root
   *                 when both are absent.
   */
  async getEntryAt({
    siteId,
    locale,
    parentId,
    parentPath,
    fileName
  }: {
    siteId: string
    locale: string
    parentId?: string | null
    parentPath?: string | null
    fileName: string
  }): Promise<TreeRow | null> {
    let path = ''
    if (parentId || parentPath) {
      let folder: TreeRow
      try {
        folder = await this.getFolder({ id: parentId, path: parentPath, locale, siteId })
      } catch {
        return null
      }
      path = childPathOf(folder)
    }

    const results = await WIKI.db
      .select()
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, locale),
          eq(treeTable.folderPath, path),
          eq(treeTable.fileName, fileName)
        )
      )
      .limit(1)
    return (results[0] as TreeRow) ?? null
  }

  /**
   * Resolve a folder, either by ID or by path.
   *
   * @param createIfMissing Create the folder, and any ancestor it needs, when the path has none. Only
   *                        applies when resolving by path — an ID that matches nothing is an error
   *                        either way.
   */
  async getFolder({
    id,
    path,
    locale,
    siteId,
    createIfMissing = false
  }: {
    id?: string | null
    path?: string | null
    locale?: string
    siteId?: string
    createIfMissing?: boolean
  }): Promise<TreeRow> {
    if (id) {
      const folder = await this.getFolderById(id)
      if (!folder) {
        throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
      }
      return folder
    }

    const folderAt = async (slashPath?: string | null): Promise<TreeRow | null> => {
      const { folderPath, fileName } = splitPath(encodeTreePath(slashPath))
      const results = await WIKI.db
        .select()
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId!),
            eq(treeTable.locale, locale!),
            eq(treeTable.folderPath, folderPath),
            eq(treeTable.fileName, fileName),
            eq(treeTable.type, 'folder')
          )
        )
        .limit(1)
      return (results[0] as TreeRow) ?? null
    }

    const existing = await folderAt(path)
    if (existing) {
      return existing
    }
    if (!createIfMissing) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    // -> What it would be created as is looked for before it is created: a folder created from
    //    `img_2` is called `img-2`, and asking for `img_2` again has to find it rather than collide
    //    with it
    const written = await this.folderPathAsFiled({ siteId: siteId!, locale: locale!, path })
    const found = await folderAt(written)
    if (found) {
      return found
    }
    const segments = written.split('/')
    const name = segments.pop()!
    // -> Another request writing into the same new folder may create it between the look above and
    //    this, and then that folder is the one wanted
    return this.createFolder({
      parentPath: segments.join('/'),
      pathName: name,
      title: name,
      locale: locale!,
      siteId: siteId!,
      onConflict: 'reuse'
    })
  }

  /**
   * A slash-separated folder path as the tree files it, for a path that came from outside — a file in
   * a storage target, a path somebody typed.
   *
   * Each segment is spelled the way an existing folder at that level spells it: under its own name
   * where a folder by that name is there (one created before underscores became hyphens keeps its
   * `_`), otherwise under the name `createFolder` would give it. Once one level is missing, every
   * level below it is missing too and is spelled as it would be written.
   *
   * Nothing is created, and a path is not checked for whether it could be: a segment that normalizes
   * to nothing is left as it was, for `createFolder` to refuse.
   */
  async folderPathAsFiled({
    siteId,
    locale,
    path
  }: {
    siteId: string
    locale: string
    path?: string | null
  }): Promise<string> {
    const segments = (path ?? '').split('/').filter(Boolean)
    const filed: string[] = []
    let parent = ''
    for (const [i, segment] of segments.entries()) {
      const asGiven = segment.toLowerCase().normalize('NFC')
      const asWritten = normalizeNewPagePath(segment) || asGiven
      const rows = await WIKI.db
        .select({ folderPath: treeTable.folderPath, fileName: treeTable.fileName })
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, locale),
            eq(treeTable.folderPath, parent),
            inArray(treeTable.fileName, [asGiven, asWritten]),
            eq(treeTable.type, 'folder')
          )
        )
      const row = rows.find((r) => r.fileName === asGiven) ?? rows[0]
      if (!row) {
        filed.push(
          ...segments
            .slice(i)
            .map((s) => normalizeNewPagePath(s) || s.toLowerCase().normalize('NFC'))
        )
        break
      }
      filed.push(row.fileName)
      parent = childPathOf(row)
    }
    return filed.join('/')
  }

  /**
   * Create a folder, and any of its ancestors that do not exist yet.
   *
   * @param parentId UUID of the folder to create it in. Takes precedence over `parentPath`.
   * @param parentPath Slash-separated path of the folder to create it in. The root when both are absent.
   * @param pathName The folder's own path segment. Normalized the way a page path is, so what the
   *                 folder ends up called may differ from what was asked for.
   * @param onConflict What a folder already at that path means: `error` refuses, for somebody asking
   *                   for a new folder; `reuse` returns it, for something that only needs one to be
   *                   there. An asset in the way is refused either way.
   */
  async createFolder({
    parentId,
    parentPath,
    pathName,
    title,
    locale,
    siteId,
    onConflict = 'error'
  }: {
    parentId?: string | null
    parentPath?: string | null
    pathName: string
    title: string
    locale: string
    siteId: string
    onConflict?: 'error' | 'reuse'
  }): Promise<TreeRow> {
    // -> A folder name is a segment of every page path under it, so it is normalized the same way a
    //    page path is before it is held to what a segment may contain
    const name = folderNameFrom(pathName)
    if (!reTitle.test(title)) {
      throw new CustomError('treeInvalidTitle', 'The folder title contains invalid characters.')
    }

    // -> Resolve where it goes, as the ltree path the new folder will carry
    let path = encodeTreePath(parentPath)
    let effectiveLocale = locale
    if (parentId) {
      const parent = await this.getFolderById(parentId)
      if (!parent) {
        throw new CustomError('treeInvalidParent', 'The parent folder does not exist.', 404)
      }
      path = childPathOf(parent)
      // -> A folder cannot be in a different locale than the one holding it
      effectiveLocale = parent.locale
    }
    // -> A feedback board's folder holds ideas and nothing else. The board's folder itself is fine:
    //    creating it empty is how a board gets one.
    WIKI.models.feedback.refuseNonIdea(siteId, effectiveLocale, {
      kind: 'folder',
      parentPath: decodeTreePath(path)
    })

    // -> A page here is not in the way: a folder alongside it is how `/guide` gets to be both a page
    //    and the way into `/guide/…`. An asset is, since it is served at that URL itself — the same
    //    rule `resolveName` applies coming the other way.
    const existing = await WIKI.db
      .select()
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, effectiveLocale),
          eq(treeTable.folderPath, path),
          eq(treeTable.fileName, name),
          ne(treeTable.type, 'page')
        )
      )
      .limit(1)
    if (existing.length > 0) {
      if (existing[0].type === 'folder' && onConflict === 'reuse') {
        return existing[0] as TreeRow
      }
      throw new CustomError(
        'treeFolderDuplicate',
        existing[0].type === 'folder'
          ? 'A folder with this path name already exists.'
          : 'A file with this path name already exists here.',
        409
      )
    }

    // -> A path can be created from the middle out — by an upload into a folder nobody made yet, or by
    //    a rename that left a gap — so every level above the new folder is filled in first
    if (path) {
      const parts = path.split('.')
      const expected = parts.map((label, i) => ({
        folderPath: parts.slice(0, i).join('.'),
        fileName: decodeTreeLabel(label)
      }))
      const found = await WIKI.db
        .select({ folderPath: treeTable.folderPath, fileName: treeTable.fileName })
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, effectiveLocale),
            eq(treeTable.type, 'folder'),
            or(
              ...expected.map((ancestor) =>
                and(
                  eq(treeTable.folderPath, ancestor.folderPath),
                  eq(treeTable.fileName, ancestor.fileName)
                )!
              )
            )
          )
        )
      const missing = expected.filter(
        (ancestor) =>
          !found.some(
            (row) =>
              (row.folderPath ?? '') === ancestor.folderPath && row.fileName === ancestor.fileName
          )
      )
      // -> Created under the name the path asked for, so it is held to what a folder created on its own
      //    would be: a path is only checked where it is written, and this is where these are. Checked
      //    before any is created, so that a bad segment deep in the path leaves nothing behind.
      if (missing.some((ancestor) => !isValidPathSegment(ancestor.fileName))) {
        throw new CustomError(
          'treeInvalidPath',
          'A folder path name may only contain letters, numbers and hyphens.'
        )
      }
      // -> Shallowest first, so that each one's own parent is already there to be counted against
      for (const ancestor of missing) {
        WIKI.logger.debug(
          `Creating missing parent folder ${ancestor.fileName} at path /${decodeTreePath(ancestor.folderPath)}...`
        )
        const ancestorFullPath = ancestor.folderPath
          ? `${decodeTreePath(ancestor.folderPath)}/${ancestor.fileName}`
          : ancestor.fileName
        const created = await this.insertFolderOnce({
          folderPath: ancestor.folderPath,
          fileName: ancestor.fileName,
          type: 'folder',
          title: ancestor.fileName,
          hash: generateHash(ancestorFullPath),
          locale: effectiveLocale,
          siteId,
          meta: { children: 0 },
          navigationId: await WIKI.models.navigation.ancestorNavId(
            siteId,
            effectiveLocale,
            ancestor.folderPath
          )
        })
        // -> Another request made it first, and has counted it and seen to its menu
        if (!created.isNew) {
          continue
        }
        await this.countTowardsFolderAt(siteId, effectiveLocale, ancestor.folderPath, 1)
        // -> A folder made along the way is as much a new folder as the one asked for, and each is
        //    seen before the next one down, whose parent menu it may have just become
        await WIKI.models.navigationAutomation.folderCreated(siteId, automatedFolder(created.row))
        await emitFolderHook('folder:create', siteId, created.row)
      }
    }

    const fullPath = path ? `${decodeTreePath(path)}/${name}` : name
    const inserted = await this.insertFolderOnce({
      folderPath: path,
      fileName: name,
      type: 'folder',
      title,
      hash: generateHash(fullPath),
      locale: effectiveLocale,
      siteId,
      meta: { children: 0 },
      // -> A folder has a sidebar of its own, shown at its path while there is no page there, and
      //    starts on the menu its location inherits exactly as a page does
      navigationId: await WIKI.models.navigation.ancestorNavId(siteId, effectiveLocale, path)
    })
    // -> Not there when it was looked for above, but created by another request since
    if (!inserted.isNew) {
      if (onConflict === 'reuse') {
        return inserted.row
      }
      throw new CustomError(
        'treeFolderDuplicate',
        'A folder with this path name already exists.',
        409
      )
    }

    await this.countTowardsFolderAt(siteId, effectiveLocale, path, 1)
    await WIKI.models.navigationAutomation.folderCreated(siteId, automatedFolder(inserted.row))
    await emitFolderHook('folder:create', siteId, inserted.row)

    WIKI.logger.debug(`Created folder ${inserted.row.id} successfully.`)
    // -> Read back, since an automation giving it a menu has set its navigation mode since
    return ((await this.getFolderById(inserted.row.id)) ?? inserted.row) as TreeRow
  }

  /**
   * Insert a folder row unless a folder is already at its path.
   *
   * Requests writing into a folder that does not exist yet each go to create it, and a look before
   * the insert cannot stop two of them both finding nothing: the copies came 0–6 ms apart (#8371).
   * `tree_folder_path_key` is what settles it, across every instance on the database — the insert that
   * loses does nothing, and reads back the folder that won.
   *
   * @returns The folder at that path, and whether this call is what created it
   */
  private async insertFolderOnce(
    values: typeof treeTable.$inferInsert & { folderPath: string; locale: string; siteId: string }
  ): Promise<{ row: TreeRow; isNew: boolean }> {
    const [row] = await WIKI.db.insert(treeTable).values(values).onConflictDoNothing().returning()
    if (row) {
      return { row: row as TreeRow, isNew: true }
    }
    const [existing] = await WIKI.db
      .select()
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, values.siteId),
          eq(treeTable.locale, values.locale),
          eq(treeTable.folderPath, values.folderPath),
          eq(treeTable.fileName, values.fileName),
          eq(treeTable.type, 'folder')
        )
      )
      .limit(1)
    if (!existing) {
      // -> Deleted again in the moment between the two
      throw new CustomError(
        'treeFolderConflict',
        'This folder was changed by somebody else while it was being created. Try again.',
        409
      )
    }
    return { row: existing as TreeRow, isNew: false }
  }

  /**
   * Refuse to rename, move or delete a folder holding a page that is locked against edits.
   *
   * Each of those changes every page under the folder — its path, or whether it exists — without going
   * through `pages.movePage` or `pages.deletePage`, so the lock those refuse at has to be asked here
   * too. Asked of exactly the rows the three operations touch: the folder's descendants in its own
   * locale, by the `<@` they use. Refused whole, before anything is written, rather than skipping the
   * locked pages: a folder moved without some of its pages is a folder split in two.
   *
   * Counts rather than names them: whoever is moving the folder need not be able to read every page in
   * it, and which ones are locked is the business of whoever can.
   */
  async assertNoLockedPages(folder: TreeRow): Promise<void> {
    const [row] = await WIKI.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(treeTable)
      .innerJoin(pagesTable, eq(pagesTable.id, treeTable.id))
      .where(
        and(
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          eq(treeTable.type, 'page'),
          sql`${treeTable.folderPath} <@ ${childPathOf(folder)}::ltree`,
          eq(pagesTable.isEditLocked, true)
        )
      )
    const count = row?.count ?? 0
    if (count > 0) {
      throw new CustomError(
        'treeFolderHasLockedPages',
        count === 1
          ? 'This folder contains a page that is locked against edits, so it cannot be renamed, moved or deleted until that page is unlocked.'
          : `This folder contains ${count} pages that are locked against edits, so it cannot be renamed, moved or deleted until they are unlocked.`,
        423
      )
    }
  }

  /**
   * Refuse to put a folder somewhere its pages would not fit: a page path is at most
   * `MAX_PAGE_PATH_LENGTH` characters, and renaming, moving or copying a folder rewrites the path of
   * every page under it. Asked of the longest of those pages, before anything is written — the rows
   * are rewritten in steps, and one refused by the column halfway through would leave the tree and the
   * pages disagreeing about where the folder is.
   *
   * @param folderPath Where the folder would be, as a slash-separated path ending in its own name.
   */
  async assertPagePathsFit(folder: TreeRow, folderPath: string): Promise<void> {
    const [row] = await WIKI.db
      .select({ longest: sql<number | null>`max(char_length(${pagesTable.path}))`.mapWith(Number) })
      .from(treeTable)
      .innerJoin(pagesTable, eq(pagesTable.id, treeTable.id))
      .where(
        and(
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          eq(treeTable.type, 'page'),
          sql`${treeTable.folderPath} <@ ${childPathOf(folder)}::ltree`
        )
      )
    if (!row?.longest) {
      return
    }
    const longest =
      row.longest - pathLength(decodeTreePath(childPathOf(folder))) + pathLength(folderPath)
    if (longest > MAX_PAGE_PATH_LENGTH) {
      throw new CustomError(
        'pagePathTooLong',
        `A page in this folder would have a path ${longest} characters long there, and a page path may be at most ${MAX_PAGE_PATH_LENGTH}. Choose a shorter name, or a folder higher up.`
      )
    }
  }

  /**
   * Change a folder's title alone. Nothing moves, so nothing is checked here: the caller has already
   * validated the title and decided the folder may be retitled.
   *
   * Every title change goes through this, so that the menu items opening the folder's menu follow it
   * (`navigationAutomation.folderRetitled`).
   */
  async retitleFolder(folder: TreeRow, title: string): Promise<TreeRow> {
    const updated = await WIKI.db
      .update(treeTable)
      .set({ title, updatedAt: sql`now()` })
      .where(eq(treeTable.id, folder.id))
      .returning()
    await WIKI.models.navigationAutomation.folderRetitled(
      folder.siteId,
      automatedFolder(updated[0]!),
      folder.title
    )
    return updated[0] as TreeRow
  }

  /**
   * Rename a folder, moving everything under it along with it.
   *
   * @param pathName The new path segment, normalized as on the way in. Unchanged from the current
   *                 one when only the title differs, which leaves every descendant's path untouched.
   */
  async renameFolder({
    folderId,
    pathName,
    title,
    actorId,
    adoptPages
  }: {
    folderId: string
    pathName: string
    title: string
    /** Who is renaming it, for a target that records who moved a file. */
    actorId?: string
    /** Whether they hold `manage:system` — see `feedback.guardBoardsInFolder`. */
    adoptPages: boolean
  }): Promise<FolderMove> {
    const folder = await this.getFolderById(folderId)
    if (!folder) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    // -> Normalized as it is on the way in, since this renames the segment every page path under the
    //    folder is built from. Unless it is the name the folder already has: one created before
    //    underscores became hyphens keeps its own, rather than a title change moving every page in it.
    const name =
      normalizePagePath(pathName) === folder.fileName ? folder.fileName : folderNameFrom(pathName)
    if (!reTitle.test(title)) {
      throw new CustomError('treeInvalidTitle', 'The folder title contains invalid characters.')
    }
    // -> The one way into the live notes' image folder that the route cannot see coming: it asks about
    //    the folder being renamed, and the name it is renamed to is only known here
    if (name !== folder.fileName) {
      const renamedPath = [decodeTreePath(folder.folderPath), name].filter(Boolean).join('/')
      refuseNoteImagesPath(renamedPath)
      WIKI.models.feedback.refuseAsBoardFolder(folder.siteId, folder.locale, renamedPath)
    }

    if (name === folder.fileName) {
      const retitled = await this.retitleFolder(folder, title)
      // -> Here rather than in `retitleFolder`, which an import also calls to name a folder it has
      //    just created: what a subscriber is told about there is the folder being created
      if (title !== folder.title) {
        await emitFolderHook('folder:rename', folder.siteId, retitled, {
          locale: folder.locale,
          path: decodeTreePath(childPathOf(folder)),
          title: folder.title
        })
      }
      const address = { locale: folder.locale, path: decodeTreePath(childPathOf(folder)) }
      return { folder: retitled, from: address, to: address, pages: [] }
    }

    // -> Only now: a change of title alone moves nothing, and is allowed over a locked page
    await this.assertNoLockedPages(folder)
    const destinationPath = [decodeTreePath(folder.folderPath), name].filter(Boolean).join('/')
    await this.assertPagePathsFit(folder, destinationPath)
    await WIKI.models.feedback.guardBoardsInFolder(
      folder.siteId,
      { locale: folder.locale, path: decodeTreePath(childPathOf(folder)) },
      { locale: folder.locale, path: destinationPath },
      { adoptPages }
    )

    // -> As on the way in: a page may share the name, an asset may not
    const existing = await WIKI.db
      .select({ type: treeTable.type })
      .from(treeTable)
      .where(
        and(
          ne(treeTable.id, folder.id),
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          eq(treeTable.folderPath, folder.folderPath ?? ''),
          eq(treeTable.fileName, name),
          ne(treeTable.type, 'page')
        )
      )
      .limit(1)
    if (existing.length > 0) {
      throw new CustomError(
        'treeFolderDuplicate',
        existing[0].type === 'folder'
          ? 'A folder with this path name already exists.'
          : 'A file with this path name already exists here.',
        409
      )
    }

    const oldPath = childPathOf(folder)
    const newPath = childPathOf({ folderPath: folder.folderPath, fileName: name })

    WIKI.logger.debug(`Renaming folder ${folder.id} from ${oldPath} to ${newPath}...`)

    /*
      The folder and everything under it change path together or not at all. The name was free when it
      was looked for above, but a folder created or renamed onto it since is only refused by
      `tree_folder_path_key`, and a rename refused after its contents moved would leave them under a
      path their folder does not have. The folder's own row goes first so that such a refusal comes
      before anything else is touched. Only the rows are rewritten in here: what is derived from them
      reads them back afterwards, from connections that would not see them before the commit.
    */
    const fullPath = folder.folderPath ? `${decodeTreePath(folder.folderPath)}/${name}` : name
    let updated: (typeof treeTable.$inferSelect)[]
    try {
      updated = await WIKI.db.transaction(async (tx) => {
        const renamed = await tx
          .update(treeTable)
          .set({ fileName: name, title, hash: generateHash(fullPath), updatedAt: sql`now()` })
          .where(eq(treeTable.id, folder.id))
          .returning()
        /*
          Direct children carry the old path verbatim; deeper ones carry it as a prefix, and keep
          whatever they had below it.

          Scoped to this folder's locale, as everything below is: the tree holds every translation side
          by side, so a path names one folder per locale, and without this renaming the English
          `/guides` dragged the French one's children to a path their own folder row did not have.
        */
        await tx
          .update(treeTable)
          .set({ folderPath: newPath })
          .where(
            and(
              eq(treeTable.siteId, folder.siteId),
              eq(treeTable.locale, folder.locale),
              eq(treeTable.folderPath, oldPath)
            )
          )
        await tx
          .update(treeTable)
          .set({
            folderPath: sql`${newPath}::ltree || subpath(${treeTable.folderPath}, nlevel(${newPath}::ltree))`
          })
          .where(
            and(
              eq(treeTable.siteId, folder.siteId),
              eq(treeTable.locale, folder.locale),
              sql`${treeTable.folderPath} <@ ${oldPath}::ltree`
            )
          )
        return renamed
      })
    } catch (err: any) {
      if (isFolderPathTaken(err)) {
        throw new CustomError(
          'treeFolderDuplicate',
          'A folder with this path name already exists.',
          409
        )
      }
      throw err
    }

    const movedPages = await this.refreshDescendantPaths(folder.siteId, folder.locale, newPath)

    // -> Only moved, never rewritten: none of these pages changed, so the copy a target holds is
    //    still the right contents at the wrong name
    for (const page of movedPages) {
      await WIKI.models.storage.relocatePage(
        {
          id: page.id,
          siteId: folder.siteId,
          actorId,
          locale: page.locale,
          path: page.path,
          contentType: page.contentType
        },
        // -> A folder rename never crosses locales, so the page's own is where it came from too
        { locale: page.locale, path: page.previousPath }
      )
      /*
        And the links each page WRITES, which is the other thing a path carries: a relative link
        resolved against the folder these pages used to sit in, and resolves against the renamed one
        now. The links pointing at them are deliberately left alone -- they say where the pages were,
        which is what makes them findable as the ones this rename has broken.
      */
      await WIKI.models.pageLinks.refreshById(folder.siteId, page.id)
    }
    // -> Those links are left pointing where the pages were, so they turn red -- and anything already
    //    linking to where the pages are now turns good
    await WIKI.models.pageLinks.refreshLinksTo(folder.siteId, {
      paths: movedPages.flatMap((page) => [
        { locale: page.locale, path: page.previousPath },
        { locale: page.locale, path: page.path }
      ])
    })

    // -> A storage target that lays its content out by path has every one of those files to move.
    //    Asked for after the rows are correct, so that where each file belongs is read off the tree
    //    rather than recomputed from the rename.
    const movedAssets = await WIKI.db
      .select({
        id: treeTable.id,
        locale: treeTable.locale,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName
      })
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          eq(treeTable.type, 'asset'),
          sql`${treeTable.folderPath} <@ ${newPath}::ltree`
        )
      )
    await WIKI.models.assets.relocateAssets(
      folder.siteId,
      movedAssets.map((row) => ({
        id: row.id,
        previous: {
          locale: row.locale,
          // -> Where it was: the same place it is now, with the renamed segment put back
          folderPath: decodeTreePath(row.folderPath).replace(
            decodeTreePath(newPath),
            decodeTreePath(oldPath)
          ),
          fileName: row.fileName
        }
      })),
      actorId
    )

    // -> Every asset under it is served from a different path now, and nothing about the assets
    //    themselves changed for the file cache to notice
    WIKI.models.assets.forgetAllPaths()

    // -> Links follow the branch first, so that a title changed with the name is looked for where
    //    they now point
    await WIKI.models.navigationAutomation.folderMoved(
      folder.siteId,
      automatedFolder(updated[0]!),
      {
        locale: folder.locale,
        path: decodeTreePath(oldPath)
      }
    )
    await WIKI.models.navigationAutomation.folderRetitled(
      folder.siteId,
      automatedFolder(updated[0]!),
      folder.title
    )
    await emitFolderHook('folder:rename', folder.siteId, updated[0]!, {
      locale: folder.locale,
      path: decodeTreePath(oldPath),
      title: folder.title
    })

    // -> A feedback board under it has moved with it, and page access is resolved against where
    //    each board is (`models/feedback.ts`)
    await WIKI.models.feedback.reloadBoardsEverywhere()

    WIKI.logger.debug(`Renamed folder ${folder.id} successfully.`)
    return {
      folder: updated[0] as TreeRow,
      from: { locale: folder.locale, path: decodeTreePath(oldPath) },
      to: { locale: folder.locale, path: decodeTreePath(newPath) },
      pages: movedPages.map((page) => ({
        id: page.id,
        locale: page.locale,
        path: page.path,
        previous: { locale: page.locale, path: page.previousPath }
      }))
    }
  }

  /**
   * Copy a folder, and everything under it, to another parent — another locale, and another name.
   *
   * Unlike a move, nothing here is a rewrite: every folder, page and file under the source gets a new
   * row of its own, so the two trees go their separate ways from this moment. That is also why each
   * copy goes through the model that owns it rather than through an INSERT ... SELECT — a copied page
   * is rendered, indexed, given its own history and written to every storage target, and a copied file
   * gets its own thumbnail and its own bytes on every target. A folder of a few hundred pages is
   * therefore a slow request, and deliberately so: half a copy is worse than a slow one.
   *
   * What is deliberately not carried across:
   *
   * - **Aliases**, which are unique per site: a copy cannot have the original's, and inventing one is
   *   not this operation's business.
   * - **Translation sets**: a copy is a new page, not another language's version of an existing one.
   * - **Sidebar overrides**, so the copies inherit the menu of wherever they land — which for a copy
   *   into another locale is the only sensible answer anyway.
   *
   * Folder colours ARE carried across, since they are how somebody has arranged their tree.
   *
   * @param folderPath Slash-separated path of the folder to copy into, empty for the site root.
   *                   Already in its stored spelling, and written exactly as given.
   * @param pathName What to call the copy. The name it collides on, and the one that must be free.
   * @param title The copy's title.
   * @param locale The locale to copy into. The source's own when absent.
   */
  async duplicateFolder({
    folderId,
    folderPath,
    pathName,
    title,
    locale,
    actor
  }: {
    folderId: string
    folderPath: string
    pathName: string
    title: string
    locale?: string
    /** Who is copying, which is who the copied pages and files are authored by. */
    actor: PageActor
  }): Promise<TreeRow> {
    const source = await this.getFolderById(folderId)
    if (!source) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    const siteId = source.siteId
    const destinationLocale = locale || source.locale
    // -> Taken as given: this is the path the caller's permission check was asked of, and normalizing it
    //    again here could write somewhere that check never saw
    const requested = folderPath
    const sourcePath = childPathOf(source)
    const ownPath = decodeTreePath(sourcePath)

    // -> On the paths, before anything is created: a folder copied into its own subtree would be
    //    copying into what it is still reading from
    if (
      destinationLocale === source.locale &&
      (requested === ownPath || requested.startsWith(`${ownPath}/`))
    ) {
      throw new CustomError(
        'treeFolderIntoItself',
        'A folder cannot be copied into itself or into one of its own subfolders.',
        400
      )
    }
    // -> Into a board is `createFolder`'s refusal below; this is the copy arriving AS a board's folder
    const copyFolderPath = [requested, folderNameFrom(pathName)].filter(Boolean).join('/')
    WIKI.models.feedback.refuseAsBoardFolder(siteId, destinationLocale, copyFolderPath)
    // -> Here rather than at the first page that does not fit: half a copy is worse than none
    await this.assertPagePathsFit(source, copyFolderPath)

    /*
      Read before the copy starts, and in one go: the walk below creates folders as it goes, and a
      scan that ran alongside it would find them. Shallowest first, so each entry's own parent has
      already been created by the time it is reached.
    */
    const descendants = await WIKI.db
      .select({
        id: treeTable.id,
        type: treeTable.type,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName,
        title: treeTable.title,
        // -> Cast because Drizzle types a jsonb column as `{}` until something says otherwise, and
        //    what this reads out of it is the folder's colour
        meta: sql<Record<string, any>>`${treeTable.meta}`
      })
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, source.locale),
          sql`${treeTable.folderPath} <@ ${sourcePath}::ltree`
        )
      )
      .orderBy(sql`nlevel(${treeTable.folderPath})`, treeTable.fileName)

    // -> `createFolder` is what refuses a name already taken there, so this is also the collision
    //    check -- and it makes it before creating anything, including the folders the path needs
    const copy = await this.createFolder({
      siteId,
      locale: destinationLocale,
      parentPath: requested,
      pathName,
      title
    })
    if (source.meta?.hue) {
      await this.setFolderColor({ folderId: copy.id, hue: source.meta.hue })
    }

    const copyPath = childPathOf(copy)
    const newPrefix = decodeTreePath(copyPath)
    /** Where an entry under the source sits under the copy, as a slash-separated folder path. */
    const mapFolder = (path: string | null) =>
      `${newPrefix}${decodeTreePath(path).slice(ownPath.length)}`

    WIKI.logger.debug(
      `Copying folder ${source.id} and ${descendants.length} descendant(s) to ${destinationLocale}:${copyPath}...`
    )

    for (const entry of descendants) {
      const parentPath = mapFolder(entry.folderPath)
      switch (entry.type) {
        case 'folder': {
          const folderCopy = await this.createFolder({
            siteId,
            locale: destinationLocale,
            parentPath,
            pathName: entry.fileName,
            title: entry.title
          })
          if (entry.meta?.hue) {
            await this.setFolderColor({ folderId: folderCopy.id, hue: entry.meta.hue })
          }
          break
        }
        case 'page': {
          const page = await WIKI.models.pages.getPage({
            siteId,
            id: entry.id,
            withContent: true,
            withPassword: true
          })
          if (!page) {
            break
          }
          await WIKI.models.pages.createPage(
            siteId,
            {
              path: parentPath ? `${parentPath}/${entry.fileName}` : entry.fileName,
              locale: destinationLocale,
              title: page.title,
              description: page.description ?? '',
              icon: page.icon ?? '',
              iconColor: page.iconColor,
              editor: page.editor,
              content: page.content ?? '',
              render: page.render,
              publishState: page.publishState,
              publishStartDate: page.publishStartDate?.toISOString() ?? null,
              publishEndDate: page.publishEndDate?.toISOString() ?? null,
              isBrowsable: page.isBrowsable,
              isSearchable: page.isSearchable,
              // -> Kept only where the copier holds `manage:pages` at the destination
              isTemplate: page.isTemplate,
              password: page.password ?? '',
              relations: page.relations,
              tags: page.tags,
              allowBacklinks: page.allowBacklinks,
              allowComments: page.allowComments,
              allowContributions: page.allowContributions,
              allowGlossaryLinks: page.allowGlossaryLinks,
              allowRatings: page.allowRatings,
              showLastEditedBy: page.showLastEditedBy,
              showSidebar: page.showSidebar,
              showTags: page.showTags
            },
            actor,
            // -> A copy adds no tag: what it carries is the source's, invalid or not
            { carriedTags: page.tags, isCopy: true }
          )
          break
        }
        case 'asset': {
          const content = await WIKI.models.assets.getContent(entry.id)
          if (!content) {
            // -> Its bytes are gone, which is a broken file rather than a reason to fail the copy
            WIKI.logger.warn(`Skipped copying ${entry.fileName}: it has no content.`)
            break
          }
          await WIKI.models.assets.upload({
            siteId,
            locale: destinationLocale,
            folderPath: parentPath,
            fileName: entry.fileName,
            data: content.data,
            authorId: actor.id
          })
          break
        }
      }
    }

    WIKI.logger.debug(`Copied folder ${source.id} successfully.`)
    // -> Read back rather than returned as created: the copy was an empty folder at that point, and
    //    answering with a child count of zero for a folder that now holds a branch is a lie the
    //    caller would draw
    return (await this.getFolderById(copy.id)) ?? copy
  }

  /**
   * Colour a folder's icon, or put it back to the colour every folder starts out.
   *
   * Stored as a hue rotation in degrees rather than as a colour, because that is what is actually
   * applied: the folder icon is one yellow image and the interface turns it around the colour wheel,
   * so a wiki that restyles that icon keeps every folder's choice meaningful. Zero is therefore not a
   * colour but the absence of one, and is stored by removing the key -- a folder nobody has coloured
   * and one put back to yellow are the same folder.
   *
   * `meta` also carries the folder's child count, so this edits the one key rather than replacing the
   * object: the count is maintained in postgres by whoever adds or removes an entry, and a
   * read-modify-write here would lose whatever landed in between.
   *
   * @param hue Degrees around the colour wheel, 0 to 359. Zero clears it.
   */
  async setFolderColor({ folderId, hue }: { folderId: string; hue: number }): Promise<TreeRow> {
    const folder = await this.getFolderById(folderId)
    if (!folder) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    if (!Number.isInteger(hue) || hue < 0 || hue > 359) {
      throw new CustomError('treeInvalidHue', 'A folder colour must be a hue between 0 and 359.')
    }
    const updated = await WIKI.db
      .update(treeTable)
      .set({
        meta: hue
          ? sql`jsonb_set(${treeTable.meta}, '{hue}', to_jsonb(${hue}::int))`
          : sql`${treeTable.meta} - 'hue'`,
        updatedAt: sql`now()`
      })
      .where(eq(treeTable.id, folder.id))
      .returning()
    return updated[0] as TreeRow
  }

  /**
   * Move a folder to another parent, another locale, or both — everything under it going along.
   *
   * The same rewrite a rename does, with the folder's own parent changing rather than its name, and
   * with a locale that may change too. That makes it several operations at once, and the order below
   * is what keeps them consistent:
   *
   * 1. **Nothing is created before the move is known to be legal.** The destination is resolved with
   *    `createIfMissing`, so a folder asked to move inside itself would otherwise leave a new folder
   *    behind on the way to being refused. Both refusals are therefore decided on the paths alone,
   *    before anything is looked up.
   * 2. **Pages leave their translation sets before their locale is rewritten**, since a set holds one
   *    page per locale and the index enforcing it would refuse the second arrival.
   * 3. **The rows move, then everything derived from them is rebuilt** — the hashes an entry is found
   *    by, the second copy of its path each page keeps, the sidebar each entry inherits, and the copy
   *    every storage target holds. Each of those reads the tree back rather than being computed from
   *    the move, so there is one answer to where a thing is and it is the row.
   *
   * A collision cannot come from below: the destination is refused if anything but a page is already
   * called this there, and nothing can sit under a folder path that does not exist — so once the
   * folder itself fits, every descendant does.
   *
   * @param folderPath Slash-separated path of the folder to move into, empty for the site root.
   *                   Created if it does not exist. Already as the tree files it
   *                   (`folderPathAsFiled`), and written exactly as given.
   * @param locale The locale to move it to. Stays in its own when absent.
   */
  async moveFolder({
    folderId,
    folderPath,
    locale,
    actorId,
    adoptPages
  }: {
    folderId: string
    folderPath: string
    locale?: string
    /** Who is moving it, for a target that records who moved a file. */
    actorId?: string
    /** Whether they hold `manage:system` — see `feedback.guardBoardsInFolder`. */
    adoptPages: boolean
  }): Promise<FolderMove> {
    const folder = await this.getFolderById(folderId)
    if (!folder) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    const siteId = folder.siteId
    const destinationLocale = locale || folder.locale
    const oldParentPath = folder.folderPath ?? ''
    const oldPath = childPathOf(folder)
    // -> Taken as given: this is the path the caller's permission check was asked of, and normalizing it
    //    again here could write somewhere that check never saw
    const requested = folderPath
    const ownPath = decodeTreePath(oldPath)

    // -> Decided on the paths, before the destination is resolved: resolving it would create it, and
    //    a folder moved inside itself would take its own subtree out of the tree entirely
    if (
      destinationLocale === folder.locale &&
      (requested === ownPath || requested.startsWith(`${ownPath}/`))
    ) {
      throw new CustomError(
        'treeFolderIntoItself',
        'A folder cannot be moved into itself or into one of its own subfolders.',
        400
      )
    }
    // -> Before the destination is resolved too, since resolving it may create folders on the way
    WIKI.models.feedback.refuseNonIdea(siteId, destinationLocale, {
      kind: 'folder',
      parentPath: requested
    })
    const destinationPath = [requested, folder.fileName].filter(Boolean).join('/')
    WIKI.models.feedback.refuseAsBoardFolder(siteId, destinationLocale, destinationPath)

    // -> Before the destination is resolved as well, which may create folders on the way
    await this.assertNoLockedPages(folder)
    // -> Before the destination's folders are created below, which a refusal would leave behind
    await this.assertPagePathsFit(folder, destinationPath)
    await WIKI.models.feedback.guardBoardsInFolder(
      siteId,
      { locale: folder.locale, path: ownPath },
      { locale: destinationLocale, path: destinationPath },
      { adoptPages }
    )

    const parent = requested
      ? await this.getFolder({
          path: requested,
          locale: destinationLocale,
          siteId,
          createIfMissing: true
        })
      : null
    const newParentPath = parent ? childPathOf(parent) : ''
    if (newParentPath === oldParentPath && destinationLocale === folder.locale) {
      const address = { locale: folder.locale, path: ownPath }
      return { folder, from: address, to: address, pages: [] }
    }

    // -> As on the way in: a page may share the name of the folder holding the pages below it, an
    //    asset may not, and neither may another folder
    const existing = await WIKI.db
      .select({ type: treeTable.type })
      .from(treeTable)
      .where(
        and(
          ne(treeTable.id, folder.id),
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, destinationLocale),
          eq(treeTable.folderPath, newParentPath),
          eq(treeTable.fileName, folder.fileName),
          ne(treeTable.type, 'page')
        )
      )
      .limit(1)
    if (existing.length > 0) {
      throw new CustomError(
        'treeFolderDuplicate',
        existing[0].type === 'folder'
          ? 'A folder with this path name already exists there.'
          : 'A file with this path name already exists there.',
        409
      )
    }

    const newPath = childPathOf({ folderPath: newParentPath, fileName: folder.fileName })
    const isLocaleChange = destinationLocale !== folder.locale

    WIKI.logger.debug(
      `Moving folder ${folder.id} from ${folder.locale}:${oldPath} to ${destinationLocale}:${newPath}...`
    )

    const descendants = await WIKI.db
      .select({ id: treeTable.id, type: treeTable.type })
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, folder.locale),
          sql`${treeTable.folderPath} <@ ${oldPath}::ltree`
        )
      )
    const pageIds = descendants.filter((row) => row.type === 'page').map((row) => row.id)

    /*
      In one transaction, folder first, for the reason `renameFolder` gives: a folder that took this
      path since it was looked for above is refused by `tree_folder_path_key`, and that has to undo the
      whole move rather than strand what had already gone ahead. The pages leaving their translation
      sets are part of it, since that is the first thing a move across locales changes.
    */
    const fullPath = newParentPath
      ? `${decodeTreePath(newParentPath)}/${folder.fileName}`
      : folder.fileName
    let updated: (typeof treeTable.$inferSelect)[]
    try {
      updated = await WIKI.db.transaction(async (tx) => {
        const moved = await tx
          .update(treeTable)
          .set({
            folderPath: newParentPath,
            locale: destinationLocale,
            hash: generateHash(fullPath),
            updatedAt: sql`now()`
          })
          .where(eq(treeTable.id, folder.id))
          .returning()

        if (isLocaleChange && pageIds.length > 0) {
          await WIKI.models.pages.detachFromLocaleGroups(siteId, pageIds, tx)
        }

        // -> Direct children carry the old path verbatim; deeper ones carry it as a prefix, and keep
        //    whatever they had below it
        const movedLocale = isLocaleChange ? { locale: destinationLocale } : {}
        await tx
          .update(treeTable)
          .set({ folderPath: newPath, ...movedLocale })
          .where(
            and(
              eq(treeTable.siteId, siteId),
              eq(treeTable.locale, folder.locale),
              eq(treeTable.folderPath, oldPath)
            )
          )
        await tx
          .update(treeTable)
          .set({
            // -> What is dropped is however deep the OLD path was, which is what the row carries; a
            //    rename can use either because the two are the same depth, and a move cannot
            folderPath: sql`${newPath}::ltree || subpath(${treeTable.folderPath}, nlevel(${oldPath}::ltree))`,
            ...movedLocale
          })
          .where(
            and(
              eq(treeTable.siteId, siteId),
              eq(treeTable.locale, folder.locale),
              sql`${treeTable.folderPath} <@ ${oldPath}::ltree`
            )
          )
        if (isLocaleChange && pageIds.length > 0) {
          // -> A page keeps its own copy of the locale, as it does of its path, and it is the one a
          //    reader's request resolves against
          await tx
            .update(pagesTable)
            .set({ locale: destinationLocale })
            .where(and(eq(pagesTable.siteId, siteId), inArray(pagesTable.id, pageIds)))
        }
        return moved
      })
    } catch (err: any) {
      if (isFolderPathTaken(err)) {
        throw new CustomError(
          'treeFolderDuplicate',
          'A folder with this path name already exists there.',
          409
        )
      }
      throw err
    }

    const movedPages = await this.refreshDescendantPaths(siteId, destinationLocale, newPath)

    // -> Only moved, never rewritten: none of these pages changed, so the copy a target holds is
    //    still the right contents at the wrong place
    for (const page of movedPages) {
      await WIKI.models.storage.relocatePage(
        {
          id: page.id,
          siteId,
          actorId,
          locale: destinationLocale,
          path: page.path,
          contentType: page.contentType
        },
        { locale: folder.locale, path: page.previousPath }
      )
      // -> As in `renameFolder`: every relative link these pages carry resolved against where they
      //    were. This move can cross locales as well, which changes what a link's prefix means too
      await WIKI.models.pageLinks.refreshById(siteId, page.id)
    }
    // -> As in `renameFolder`, for both ends of the move
    await WIKI.models.pageLinks.refreshLinksTo(siteId, {
      paths: movedPages.flatMap((page) => [
        { locale: folder.locale, path: page.previousPath },
        { locale: destinationLocale, path: page.path }
      ])
    })

    // -> A storage target that lays its content out by path has every one of those files to move.
    //    Asked for after the rows are correct, so that where each file belongs is read off the tree
    //    rather than recomputed from the move.
    const movedAssets = await WIKI.db
      .select({
        id: treeTable.id,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName
      })
      .from(treeTable)
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, destinationLocale),
          eq(treeTable.type, 'asset'),
          sql`${treeTable.folderPath} <@ ${newPath}::ltree`
        )
      )
    const newPrefix = decodeTreePath(newPath)
    const oldPrefix = decodeTreePath(oldPath)
    await WIKI.models.assets.relocateAssets(
      siteId,
      movedAssets.map((row) => ({
        id: row.id,
        previous: {
          locale: folder.locale,
          // -> Where it was: the same place it is now, with the moved folder's path put back. Sliced
          //    rather than replaced, since the segment that moved can occur again further down.
          folderPath: `${oldPrefix}${decodeTreePath(row.folderPath).slice(newPrefix.length)}`,
          fileName: row.fileName
        }
      })),
      actorId
    )

    // -> Every asset under it is served from a different path now, and nothing about the assets
    //    themselves changed for the file cache to notice
    WIKI.models.assets.forgetAllPaths()

    // -> What a sidebar is inherited from is where an entry SITS, and everything under here now sits
    //    somewhere else
    await WIKI.models.navigation.repointMovedSubtree({
      siteId,
      folderId: folder.id,
      locale: destinationLocale,
      folderPath: newParentPath,
      fileName: folder.fileName
    })

    // -> The folder it left holds one fewer entry, and the one it arrived in holds one more
    await this.countTowardsFolderAt(siteId, folder.locale, oldParentPath, -1)
    await this.countTowardsFolderAt(siteId, destinationLocale, newParentPath, 1)

    await WIKI.models.navigationAutomation.folderMoved(siteId, automatedFolder(updated[0]!), {
      locale: folder.locale,
      path: decodeTreePath(oldPath)
    })
    // -> A move is a rename as far as a subscriber is concerned, as `page:rename` is for a page
    await emitFolderHook('folder:rename', siteId, updated[0]!, {
      locale: folder.locale,
      path: decodeTreePath(oldPath),
      title: folder.title
    })

    // -> As for a rename: any board under it is somewhere else now
    await WIKI.models.feedback.reloadBoardsEverywhere()

    WIKI.logger.debug(`Moved folder ${folder.id} successfully.`)
    return {
      folder: updated[0] as TreeRow,
      from: { locale: folder.locale, path: oldPrefix },
      to: { locale: destinationLocale, path: newPrefix },
      pages: movedPages.map((page) => ({
        id: page.id,
        locale: destinationLocale,
        path: page.path,
        previous: { locale: folder.locale, path: page.previousPath }
      }))
    }
  }

  /**
   * Rewrite where everything at or below a folder now sits.
   *
   * Two rows carry a path and both have to be redone. The tree's own `hash` is how an entry is found
   * by its path, so leaving it would make every page and asset under the folder unreachable by URL.
   * A page then keeps a second copy of its path on `pages` -- the `path` itself and the `hash` a
   * reader's request is actually resolved through -- so leaving that would move the page in the tree
   * while still serving it from where it used to be, and nothing at all from where it now is.
   *
   * An asset has no path of its own: its tree row is the only thing that places it, and moving that
   * row is the whole job.
   *
   * The two hashes are not the same function and neither exists in postgres, so each row is rewritten
   * from here. What is deliberately not touched is `updatedAt`: the folder moved, the pages under it
   * did not change, and marking a few hundred of them as freshly edited would say otherwise.
   *
   * Scoped to ONE LOCALE, and every caller has to say which. The tree holds every translation side by
   * side under the same paths, so `folderPath <@ 'guides'` is the English subtree and the French one
   * and every other — and a rewrite that took them all in would report another locale's pages as
   * having moved, sending a storage target to move files that never went anywhere.
   *
   * @returns Where each page moved from and to, for the copies a storage target keeps of them. The
   *   old path is only knowable from here — a moment later the row no longer says where it was.
   */
  private async refreshDescendantPaths(
    siteId: string,
    locale: string,
    path: string
  ): Promise<
    { id: string; locale: string; previousPath: string; path: string; contentType: string }[]
  > {
    const rows = await WIKI.db
      .select({
        id: treeTable.id,
        type: treeTable.type,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName,
        locale: treeTable.locale,
        previousPath: pagesTable.path,
        contentType: pagesTable.contentType
      })
      .from(treeTable)
      .leftJoin(pagesTable, eq(pagesTable.id, treeTable.id))
      .where(
        and(
          eq(treeTable.siteId, siteId),
          eq(treeTable.locale, locale),
          sql`${treeTable.folderPath} <@ ${path}::ltree`
        )
      )

    const movedPages = []
    for (const row of rows) {
      const folderPath = decodeTreePath(row.folderPath)
      const fullPath = folderPath ? `${folderPath}/${row.fileName}` : row.fileName
      await WIKI.db
        .update(treeTable)
        .set({ hash: generateHash(fullPath) })
        .where(eq(treeTable.id, row.id))
      if (row.type === 'page') {
        await WIKI.db
          .update(pagesTable)
          .set({ path: fullPath, hash: generatePathHash(fullPath) })
          .where(eq(pagesTable.id, row.id))
        movedPages.push({
          id: row.id,
          locale: row.locale,
          previousPath: row.previousPath ?? fullPath,
          path: fullPath,
          contentType: row.contentType ?? 'markdown'
        })
      }
    }
    if (rows.length > 0) {
      WIKI.logger.debug(
        `Refreshed the path of ${rows.length} moved entrie(s), ${movedPages.length} of them page(s).`
      )
    }
    return movedPages
  }

  /**
   * Delete a folder and everything under it.
   *
   * @returns The deleted pages and assets, for the caller to clean up after. Where each one sat comes
   *          back with it: the tree row is the only record of that, and it is gone by then — but what
   *          was deleted is exactly what a webhook subscriber is owed.
   */
  async deleteFolder(folderId: string): Promise<{ pages: DeletedEntry[]; assets: DeletedEntry[] }> {
    const folder = await this.getFolderById(folderId)
    if (!folder) {
      throw new CustomError('treeInvalidFolder', 'This folder does not exist.', 404)
    }
    await this.assertNoLockedPages(folder)
    const path = childPathOf(folder)
    WIKI.logger.debug(`Deleting folder ${folder.id} at path ${path}...`)

    /*
      `<@` is "at or below", and the folder itself is not under its own child path, so this takes the
      descendants and leaves the row that owns them.

      Scoped to this folder's locale, as the rename and the move beside it are: the tree holds every
      translation side by side under the same paths, so without it deleting the English `/guides`
      took the French one's pages and files with it and left its folder rows behind, empty.
    */
    const deleted = await WIKI.db
      .delete(treeTable)
      .where(
        and(
          eq(treeTable.siteId, folder.siteId),
          eq(treeTable.locale, folder.locale),
          sql`${treeTable.folderPath} <@ ${path}::ltree`
        )
      )
      .returning({
        id: treeTable.id,
        type: treeTable.type,
        folderPath: treeTable.folderPath,
        fileName: treeTable.fileName,
        locale: treeTable.locale
      })

    await WIKI.db.delete(treeTable).where(eq(treeTable.id, folder.id))

    // -> Any of them may have owned a sidebar menu keyed by its own id, the folder included
    await WIKI.models.navigation.deleteNavForEntries([...deleted.map((n) => n.id), folder.id])
    await WIKI.models.navigationAutomation.folderDeleted(folder.siteId, automatedFolder(folder))
    // -> One for the folder, none for the folders under it: the pages and files under it are each
    //    announced as they are cleaned up, and a folder is only ever a place they sat
    await emitFolderHook('folder:delete', folder.siteId, folder)

    await this.countTowardsFolderAt(folder.siteId, folder.locale, folder.folderPath ?? '', -1)

    WIKI.logger.debug(`Deleted folder ${folder.id} and ${deleted.length} descendant(s).`)

    const asEntry = (row: (typeof deleted)[number]): DeletedEntry => ({
      id: row.id,
      folderPath: decodeTreePath(row.folderPath),
      fileName: row.fileName,
      locale: row.locale
    })
    return {
      pages: deleted.filter((n) => n.type === 'page').map(asEntry),
      assets: deleted.filter((n) => n.type === 'asset').map(asEntry)
    }
  }

  /**
   * Delete every folder holding no page and no asset, on every site.
   *
   * A folder is empty when nothing at all sits below it, at any depth — so a branch of folders with
   * no content anywhere in it goes in its entirety, not just the leaf. That is the whole point of it:
   * emptying a folder usually leaves the one above it empty as well, and a pass that only took the
   * leaves would have to be run again until it stopped finding things.
   *
   * Done as repeated passes of one statement rather than as a walk in memory, and each pass asks what
   * is empty NOW: a folder whose only child was an empty folder becomes empty the moment that child
   * goes, and the next pass takes it. It ends when a pass deletes nothing, which cannot be longer
   * than the tree is deep.
   *
   * Two things follow from the emptiness check living inside the DELETE rather than beside it. A page
   * or an asset written while this runs keeps its folder — the statement that would have deleted it
   * no longer matches — and nothing this runs can delete anything that is not a folder.
   *
   * @returns How many folders were deleted.
   */
  async deleteEmptyFolders(): Promise<number> {
    const child = alias(treeTable, 'childEntry')
    /*
      Whether the folder holds nothing — pages, assets and other folders alike. Folders count, because
      an empty one is what the next pass is for; anything else and the branch stays.

      The folder's own path is built from its row, as `browse` does above: `foo.bar` + `.` + `baz`,
      and `baz` alone at the root, where `folderPath` is the empty path rather than an absent one —
      the name encoded in SQL as `childPathOf` encodes it.
    */
    const holdsNothing = not(
      exists(
        WIKI.db
          .select({ one: sql`1` })
          .from(child)
          .where(
            and(
              eq(child.siteId, treeTable.siteId),
              eq(child.locale, treeTable.locale),
              sql`${child.folderPath} <@ (COALESCE(NULLIF(${treeTable.folderPath}::text, '') || '.', '') || ${treeLabelSql(treeTable.fileName)})::ltree`
            )
          )
      )
    )

    const deletedIds: string[] = []
    const deletedFolders: {
      id: string
      siteId: string
      locale: string
      folderPath: string | null
      fileName: string
      title: string
    }[] = []
    /** Each deleted folder's OWN path, which is what its children carry — i.e. what a parent is. */
    const deletedPaths = new Set<string>()
    /** How many children each folder lost, keyed the same way, applied once the passes are done. */
    const losses = new Map<
      string,
      { siteId: string; locale: string; path: string; count: number }
    >()

    for (;;) {
      const deleted = await WIKI.db
        .delete(treeTable)
        .where(and(eq(treeTable.type, 'folder'), holdsNothing))
        .returning({
          id: treeTable.id,
          siteId: treeTable.siteId,
          locale: treeTable.locale,
          folderPath: treeTable.folderPath,
          fileName: treeTable.fileName,
          title: treeTable.title
        })
      if (deleted.length < 1) {
        break
      }
      for (const row of deleted) {
        deletedFolders.push(row)
        deletedIds.push(row.id)
        deletedPaths.add(`${row.siteId}|${row.locale}|${childPathOf(row)}`)
        const parentPath = row.folderPath ?? ''
        if (!parentPath) {
          continue
        }
        const key = `${row.siteId}|${row.locale}|${parentPath}`
        const loss = losses.get(key)
        if (loss) {
          loss.count++
        } else {
          losses.set(key, { siteId: row.siteId, locale: row.locale, path: parentPath, count: 1 })
        }
      }
    }

    /*
      The children count lives on the folder, so every parent that survived has to be told what it
      lost — in one update each rather than one per child, since a run can take a great many folders.
      A parent that went in a later pass is skipped: there is no row left to correct.
    */
    for (const [key, loss] of losses) {
      if (deletedPaths.has(key)) {
        continue
      }
      await this.countTowardsFolderAt(loss.siteId, loss.locale, loss.path, -loss.count)
    }

    // -> Any of them may have owned a sidebar menu keyed by its own id
    await WIKI.models.navigation.deleteNavForEntries(deletedIds)
    // -> And any may be opened by a menu item in the menu above it, as when deleted one at a time
    for (const row of deletedFolders) {
      await WIKI.models.navigationAutomation.folderDeleted(row.siteId, automatedFolder(row))
      await emitFolderHook('folder:delete', row.siteId, row)
    }

    WIKI.logger.debug(`Deleted ${deletedIds.length} empty folder(s).`)
    return deletedIds.length
  }

  /**
   * Delete the folders some deleted pages sat in, where that left them holding nothing at all.
   *
   * What Purge Sample Content tidies up with. Sample pages are generated into folders the generator
   * did not ask for -- the tree creates each one as a page is written under it -- and left standing,
   * those folders keep the next generation from being a first one: nothing is created, so nothing
   * that answers to a folder being created (its navigation menu, say) happens again.
   *
   * Only a folder the pages were IN, at any depth above them, and only once it is empty -- no page,
   * asset or folder left under it -- so a folder holding anything that was not purged stays, and so
   * does every folder no purged page was in. Deepest first, since emptying a folder can empty the one
   * holding it. Each goes through `deleteFolder`, which is what its menu and the menu items opening
   * it are cleared up by.
   *
   * @returns How many folders were deleted
   */
  async deleteFoldersLeftEmpty(
    siteId: string,
    pages: { locale: string; path: string }[]
  ): Promise<number> {
    const candidates = new Map<string, { locale: string; path: string; depth: number }>()
    for (const page of pages) {
      const segments = page.path.split('/').slice(0, -1)
      for (let depth = segments.length; depth > 0; depth--) {
        const path = segments.slice(0, depth).join('/')
        candidates.set(`${page.locale}|${path}`, { locale: page.locale, path, depth })
      }
    }

    let deleted = 0
    for (const folder of [...candidates.values()].toSorted((a, b) => b.depth - a.depth)) {
      const { folderPath, fileName } = splitPath(encodeTreePath(folder.path))
      const rows = await WIKI.db
        .select({ id: treeTable.id })
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, folder.locale),
            eq(treeTable.type, 'folder'),
            eq(treeTable.folderPath, folderPath),
            eq(treeTable.fileName, fileName)
          )
        )
        .limit(1)
      if (!rows[0]) {
        continue
      }
      const held = await WIKI.db
        .select({ id: treeTable.id })
        .from(treeTable)
        .where(
          and(
            eq(treeTable.siteId, siteId),
            eq(treeTable.locale, folder.locale),
            sql`${treeTable.folderPath} <@ ${encodeTreePath(folder.path)}::ltree`
          )
        )
        .limit(1)
      if (held.length > 0) {
        continue
      }
      await this.deleteFolder(rows[0].id)
      deleted++
    }
    return deleted
  }

  /**
   * Add a page entry to the tree.
   *
   * @param parentId UUID of the folder to add it to. Takes precedence over `parentPath`.
   * @param parentPath Slash-separated path of the folder to add it to, created if it does not exist.
   */
  async addPage({
    id,
    parentId,
    parentPath,
    fileName,
    title,
    locale,
    siteId,
    tags = [],
    meta = {}
  }: {
    id?: string
    parentId?: string | null
    parentPath?: string | null
    fileName: string
    title: string
    locale: string
    siteId: string
    tags?: string[]
    meta?: Record<string, any>
  }): Promise<TreeRow> {
    return this.addEntry({
      id,
      type: 'page',
      parentId,
      parentPath,
      fileName,
      title,
      locale,
      siteId,
      tags,
      meta,
      // -> A page starts on the menu its location inherits: the nearest ancestor's that overrides, or
      //    the site's for its locale -- the first page written in a locale is what creates that one
      inheritNavigation: true,
      // -> A page's file name is its URL, chosen deliberately by whoever wrote it, so a clash is
      //    something to report rather than something to work around
      onConflict: 'error'
    })
  }

  /**
   * Add an asset entry to the tree.
   *
   * @param parentId UUID of the folder to add it to. Takes precedence over `parentPath`.
   * @param parentPath Slash-separated path of the folder to add it to, created if it does not exist.
   */
  async addAsset({
    id,
    parentId,
    parentPath,
    fileName,
    title,
    locale,
    siteId,
    tags = [],
    meta = {}
  }: {
    id?: string
    parentId?: string | null
    parentPath?: string | null
    fileName: string
    title: string
    locale: string
    siteId: string
    tags?: string[]
    meta?: Record<string, any>
  }): Promise<TreeRow> {
    return this.addEntry({
      id,
      type: 'asset',
      parentId,
      parentPath,
      fileName,
      title,
      locale,
      siteId,
      tags,
      meta,
      // -> Whatever the site's upload conflict behavior is, a name that is taken by the time the row
      //    is written takes the next free `name-1.ext`: the assets model settled the collisions it
      //    could see, and a file that appeared since must not fail on something the uploader did not
      //    choose and cannot see
      onConflict: 'suffix'
    })
  }

  /**
   * Rename a page or asset entry within its folder.
   *
   * @returns The updated row, or null if there is no such entry
   */
  async renameEntry({
    id,
    fileName,
    title
  }: {
    id: string
    fileName: string
    title?: string
  }): Promise<TreeRow | null> {
    const entry = await this.getById(id)
    if (!entry) {
      return null
    }
    if (entry.fileName !== fileName) {
      const existing = await WIKI.db
        .select({ id: treeTable.id })
        .from(treeTable)
        .where(
          and(
            ne(treeTable.id, entry.id),
            eq(treeTable.siteId, entry.siteId),
            eq(treeTable.locale, entry.locale),
            eq(treeTable.folderPath, entry.folderPath ?? ''),
            eq(treeTable.fileName, fileName),
            // -> A page may take the name of the folder holding the pages below it; see `resolveName`
            ...(entry.type === 'page' ? [ne(treeTable.type, 'folder')] : [])
          )
        )
        .limit(1)
      if (existing.length > 0) {
        throw new CustomError(
          'treeEntryDuplicate',
          'Something with this name already exists here.',
          409
        )
      }
    }

    const folderPath = decodeTreePath(entry.folderPath)
    const fullPath = folderPath ? `${folderPath}/${fileName}` : fileName
    const updated = await WIKI.db
      .update(treeTable)
      .set({
        fileName,
        title: title ?? entry.title,
        hash: generateHash(fullPath),
        updatedAt: sql`now()`
      })
      .where(eq(treeTable.id, entry.id))
      .returning()
    return updated[0] as TreeRow
  }

  /**
   * Remove a page or asset entry from the tree, keeping its folder's count straight.
   */
  async deleteEntry(id: string): Promise<boolean> {
    const entry = await this.getById(id)
    if (!entry) {
      return false
    }
    await WIKI.db.delete(treeTable).where(eq(treeTable.id, id))
    await this.countTowardsFolderAt(entry.siteId, entry.locale, entry.folderPath ?? '', -1)
    return true
  }

  /**
   * Insert a page or asset row, resolving its folder first and counting it against that folder.
   */
  private async addEntry({
    id,
    type,
    parentId,
    parentPath,
    fileName,
    title,
    locale,
    siteId,
    tags,
    meta,
    inheritNavigation = false,
    onConflict
  }: {
    id?: string
    type: Exclude<TreeItemType, 'folder'>
    parentId?: string | null
    parentPath?: string | null
    fileName: string
    title: string
    locale: string
    siteId: string
    tags: string[]
    meta: Record<string, any>
    /** Resolve the menu the entry inherits where it lands. Pages only: an asset has no sidebar. */
    inheritNavigation?: boolean
    onConflict: 'error' | 'suffix'
  }): Promise<TreeRow> {
    const folder =
      parentId || parentPath
        ? await this.getFolder({
            id: parentId,
            path: parentPath,
            locale,
            siteId,
            createIfMissing: true
          })
        : null
    const path = folder ? childPathOf(folder) : ''

    const name = await this.resolveName({ siteId, locale, path, type, fileName, onConflict })
    const fullPath = path ? `${decodeTreePath(path)}/${name}` : name
    const navigationId = inheritNavigation
      ? await WIKI.models.navigation.ancestorNavId(siteId, locale, path)
      : undefined

    WIKI.logger.debug(`Adding ${type} ${fullPath} to tree...`)

    const inserted = await WIKI.db
      .insert(treeTable)
      .values({
        ...(id ? { id } : {}),
        folderPath: path,
        fileName: name,
        type,
        // -> A title that was only ever the file name follows it when the name had to change, so that
        //    two uploads of `photo.png` do not both show up called `photo.png`
        title: title === fileName ? name : title,
        hash: generateHash(fullPath),
        locale,
        siteId,
        tags,
        meta,
        ...(navigationId !== undefined ? { navigationId } : {})
      })
      .returning()

    await this.countTowardsFolderAt(siteId, locale, path, 1)

    return inserted[0] as TreeRow
  }

  /**
   * Settle on a file name that nothing in the folder is already using.
   *
   * Two entries with the same name in the same folder would share a path, and therefore a hash — the
   * second one would shadow the first everywhere it is looked up by URL. An upload takes the next free
   * `name-1.ext`, the way a file manager is expected to; anything else says so instead.
   *
   * A page is the exception: a page and the folder of the pages below it are *meant* to share a name,
   * which is what `/guide` being both a page and the way into `/guide/…` is. Nothing shadows anything
   * there, because the two are never looked up the same way — a folder is only ever resolved as a
   * folder (`getFolder` asks for the type), and the page is found in `pages` by its own path hash.
   * An asset stays held to the whole folder, since it is served at that URL like a page would be and
   * `assets.upload` refuses the mirror image of this for the same reason.
   */
  private async resolveName({
    siteId,
    locale,
    path,
    type,
    fileName,
    onConflict
  }: {
    siteId: string
    locale: string
    path: string
    type: Exclude<TreeItemType, 'folder'>
    fileName: string
    onConflict: 'error' | 'suffix'
  }): Promise<string> {
    const taken = async (name: string) =>
      (
        await WIKI.db
          .select({ id: treeTable.id })
          .from(treeTable)
          .where(
            and(
              eq(treeTable.siteId, siteId),
              eq(treeTable.locale, locale),
              eq(treeTable.folderPath, path),
              eq(treeTable.fileName, name),
              ...(type === 'page' ? [ne(treeTable.type, 'folder')] : [])
            )
          )
          .limit(1)
      ).length > 0

    if (!(await taken(fileName))) {
      return fileName
    }
    if (onConflict === 'error') {
      throw new CustomError(
        'treeEntryDuplicate',
        'Something with this name already exists here.',
        409
      )
    }

    const dot = fileName.lastIndexOf('.')
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName
    const ext = dot > 0 ? fileName.slice(dot) : ''
    for (let i = 1; i <= MAX_NAME_ATTEMPTS; i++) {
      const candidate = `${stem}-${i}${ext}`
      if (!(await taken(candidate))) {
        return candidate
      }
    }
    throw new CustomError(
      'treeEntryDuplicate',
      'Too many files in this folder are already named this.',
      409
    )
  }

  /**
   * Move the children count of the folder sitting at an ltree path.
   *
   * The count lives on the folder rather than being counted on read, so it has to be kept straight by
   * whoever adds or removes something. The arithmetic is done in postgres rather than read-then-write
   * so that two concurrent uploads into the same folder cannot lose one another's increment.
   *
   * An empty path is the site root, which is not a folder and has nothing to count.
   */
  private async countTowardsFolderAt(
    siteId: string,
    locale: string,
    path: string,
    delta: number
  ): Promise<void> {
    if (!path) {
      return
    }
    const location = splitPath(path)
    await WIKI.db
      .update(treeTable)
      .set({
        meta: sql`jsonb_set(${treeTable.meta}, '{children}', to_jsonb(GREATEST(0, COALESCE((${treeTable.meta}->>'children')::int, 0) + ${delta})))`
      })
      .where(
        and(
          eq(treeTable.siteId, siteId),
          // -> The tree holds every translation side by side, so a path names one folder PER LOCALE:
          //    without this, adding a file to the English `/guides` also counted it against the French
          //    one, and a folder that moved between locales decremented a folder it never sat in
          eq(treeTable.locale, locale),
          eq(treeTable.folderPath, location.folderPath),
          eq(treeTable.fileName, location.fileName),
          eq(treeTable.type, 'folder')
        )
      )
  }
}

export const tree = new Tree()
