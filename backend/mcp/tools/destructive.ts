import { decodeTreePath, normalizeNewPagePath, normalizePagePath } from '../../helpers/common.ts'
import { callApi } from '../inject.ts'
import { mayOnPage, pageUrl } from '../context.ts'
import { loadPageRef, PAGE_REF_PROPERTIES, pageFields, primaryLocale } from '../content.ts'
import { jsonResult, ToolError } from '../tool.ts'
import type { PageRef } from '../content.ts'
import type { McpTool } from '../tool.ts'

/**
 * Moving and deleting pages, and deleting the empty folders that leaves behind: a reorganisation of
 * the wiki rather than knowledge added to it, so its own group, off by default
 * (`mcp.tools.destructive`) — no token, however it was scoped, reaches these until an administrator
 * turns them on.
 *
 * Through the REST routes in-process, which hold the checks — `manage:pages` at both ends of a move,
 * `delete:pages` for a deletion, `manage:pages` on a folder and everything under it — and the work
 * that follows: links rewritten on a move, the recycle bin and the watchers' notification on a
 * deletion, a deleted folder's menus.
 */

const movePage: McpTool<PageRef & { newPath: string; newLocale?: string; updateLinks: boolean }> = {
  name: 'move_page',
  title: 'Move a page',
  description:
    "Moves a page to a new path (and, with `newLocale`, to another locale). With `updateLinks` (the default), every page linking to the old address is edited to point at the new one; pages that could not be updated are listed. A reorganisation affects everybody's bookmarks and links — move a page only when the person you are working for asked for it.",
  group: 'destructive',
  category: 'pages',
  readOnly: false,
  destructive: true,
  inputSchema: {
    type: 'object',
    properties: {
      ...PAGE_REF_PROPERTIES,
      newPath: {
        type: 'string',
        minLength: 1,
        maxLength: 2048,
        description: 'Where the page goes, without a locale prefix.'
      },
      newLocale: { type: 'string', maxLength: 10 },
      updateLinks: { type: 'boolean', default: true }
    },
    required: ['newPath'],
    additionalProperties: false
  },
  async run(ctx, args) {
    const page = await loadPageRef(ctx, args)
    const result = await callApi(ctx, 'PUT', `sites/${ctx.siteId}/pages/${page.id}/path`, {
      body: {
        path: normalizeNewPagePath(args.newPath),
        ...(args.newLocale ? { locale: args.newLocale } : {}),
        updateLinks: args.updateLinks
      }
    })
    const moved = result?.page
    if (!moved) {
      throw new ToolError('The page was not moved.')
    }
    return jsonResult({
      ...pageFields(ctx, moved),
      previousUrl: pageUrl(ctx, page.locale, page.path),
      ...(result.relinked
        ? {
            linksUpdated: result.relinked.updated,
            ...(result.relinked.skippedCount > 0
              ? {
                  linksNotUpdatedCount: result.relinked.skippedCount,
                  // -> Named only where the caller may read the page, as the route names them
                  linksNotUpdated: (result.relinked.skipped ?? []).map((skip: any) => ({
                    title: skip.title,
                    url: pageUrl(ctx, skip.locale, skip.path),
                    reason: skip.reason
                  }))
                }
              : {})
          }
        : {})
    })
  }
}

const deletePage: McpTool<PageRef> = {
  name: 'delete_page',
  title: 'Delete a page',
  description:
    'Deletes a page, into the recycle bin, from which a person holding delete:pages can restore it. Its watchers are told. Delete a page only when the person you are working for asked for it; for a page that is merely out of date, update it or flag it with post_comment instead.',
  group: 'destructive',
  category: 'pages',
  readOnly: false,
  destructive: true,
  inputSchema: {
    type: 'object',
    properties: { ...PAGE_REF_PROPERTIES },
    additionalProperties: false
  },
  async run(ctx, args) {
    const page = await loadPageRef(ctx, args)
    await callApi(ctx, 'DELETE', `sites/${ctx.siteId}/pages/${page.id}`)
    return jsonResult({
      deleted: pageFields(ctx, page),
      note: 'The page is in the recycle bin. A person holding delete:pages there can restore it from the file manager.'
    })
  }
}

const deleteFolder: McpTool<{ id?: string; path?: string; locale?: string }> = {
  name: 'delete_folder',
  title: 'Delete an empty folder',
  description:
    'Deletes an empty folder, with its own sidebar menu and the menus of any empty folders under it. A folder is not removed when its last page is moved or deleted, so this is how it goes after that. Only an empty folder: one holding a page or a file anywhere below it is refused. Move or delete what is in it first, if the person you are working for asked for that. Name the folder with `path` (and `locale`), as browse_tree lists it, or with `id`, as get_navigation names it.',
  group: 'destructive',
  category: 'pages',
  readOnly: false,
  destructive: true,
  inputSchema: {
    type: 'object',
    properties: {
      id: {
        type: 'string',
        format: 'uuid',
        description: 'The folder id, as get_navigation names a folder.'
      },
      path: {
        type: 'string',
        minLength: 1,
        maxLength: 2048,
        description:
          'The folder path without any locale prefix, e.g. guides/setup. Goes with `locale`.'
      },
      locale: {
        type: 'string',
        maxLength: 10,
        description: "The locale of `path`. The site's primary locale when absent."
      }
    },
    additionalProperties: false
  },
  async run(ctx, args) {
    let folderId = args.id ?? null
    let named = args.id ?? ''
    if (!folderId) {
      if (!args.path) {
        throw new ToolError('Name the folder with `path` or `id`.')
      }
      const locale = args.locale || primaryLocale(ctx)
      const path = normalizePagePath(args.path)
      named = `${path} in ${locale}`
      folderId = await WIKI.models.navigation.folderIdAt(ctx.siteId, locale, path)
    }
    const folder = folderId ? await WIKI.models.tree.getFolderById(folderId) : null
    const parent = decodeTreePath(folder?.folderPath)
    const path = folder ? (parent ? `${parent}/${folder.fileName}` : folder.fileName) : ''
    // -> A folder the caller may not read is not there, as for a page: answered before anything
    //    about what it holds can show through
    if (
      !folder ||
      folder.siteId !== ctx.siteId ||
      !mayOnPage(ctx, 'read:pages', { siteId: ctx.siteId, path, locale: folder.locale })
    ) {
      throw new ToolError(`There is no folder ${named}.`)
    }
    // -> The route deletes the whole branch, pages and files included. An agent only clears up an
    //    empty one: emptying it is a decision about each page, made through delete_page and move_page
    const branch = await WIKI.models.tree.getBranch(folder)
    if (branch.some((entry) => entry.type !== 'folder')) {
      throw new ToolError(
        `The folder ${path} is not empty: it holds pages or files. Only an empty folder can be deleted here; move or delete what is in it first.`
      )
    }
    await callApi(ctx, 'DELETE', `sites/${ctx.siteId}/tree/folders/${folder.id}`)
    return jsonResult({
      deleted: {
        folder: { id: folder.id, path, locale: folder.locale },
        ...(branch.length > 0 ? { subFolders: branch.map((entry) => entry.path) } : {})
      }
    })
  }
}

export const destructiveTools: McpTool[] = [movePage, deletePage, deleteFolder]
