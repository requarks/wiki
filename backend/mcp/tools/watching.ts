import { callApi } from '../inject.ts'
import { loadPageRef, PAGE_REF_PROPERTIES, pageFields } from '../content.ts'
import { jsonResult, ToolError } from '../tool.ts'
import type { McpContext } from '../context.ts'
import type { PageRef } from '../content.ts'
import type { McpTool } from '../tool.ts'
import type { WatchedPage } from '../../models/pageWatching.ts'

/**
 * The pages the token's owner asked to be told about: their list, and adding to it or taking from it.
 *
 * All of it through the REST routes in-process (`mcp/inject.ts`), which decide what may be watched and
 * what is still listed, and write the audit entry.
 */

/** Below what the REST route answers, which is everything: every result lands in a context window. */
const WATCHING_MAX_LIMIT = 100

/**
 * A watch belongs to an account. An anonymous caller holds every `:read` scope (`holdsScope`), so the
 * scope alone would offer them a list they cannot have.
 */
const hasAccount = (ctx: McpContext): boolean => ctx.user !== null

const listWatching: McpTool<{ limit: number; offset: number }> = {
  name: 'list_watching',
  title: 'List watched pages',
  description:
    'The pages the person you are working for is watching on this wiki, most recently watched first: they are notified when one changes or is commented on. `updatedAt` is when the page last changed, `watchedAt` when they started watching it. A watched page they may no longer read is left out.',
  group: 'watching',
  category: 'profile',
  readOnly: true,
  idempotent: true,
  isAvailable: hasAccount,
  inputSchema: {
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: WATCHING_MAX_LIMIT, default: 50 },
      offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 }
    },
    additionalProperties: false
  },
  async run(ctx, args) {
    const watched = (await callApi(ctx, 'GET', `sites/${ctx.siteId}/watching`)) as (Omit<
      WatchedPage,
      'updatedAt' | 'watchedAt'
    > & { updatedAt: string; watchedAt: string })[]
    const nextOffset = args.offset + args.limit
    return jsonResult({
      pages: watched.slice(args.offset, nextOffset).map((page) => ({
        ...pageFields(ctx, { ...page, id: page.pageId }),
        watchedAt: page.watchedAt
      })),
      ...(nextOffset < watched.length ? { nextOffset } : {})
    })
  }
}

const watchPage: McpTool<PageRef> = {
  name: 'watch_page',
  title: 'Watch a page',
  description:
    'Has the person you are working for notified when a page changes or is commented on, as the Watch button on the page does. Watch a page only when they asked for it, or agreed to it when you offered — after writing a page for them, say. They are not notified of their own changes, which include the ones you make for them. Watching a page already watched changes nothing.',
  group: 'watching',
  category: 'profile',
  readOnly: false,
  idempotent: true,
  // -> Where the site sends no notifications, watching would promise something that never comes
  isAvailable: (ctx) => hasAccount(ctx) && WIKI.models.notifications.isEnabledFor(ctx.siteId),
  inputSchema: {
    type: 'object',
    properties: { ...PAGE_REF_PROPERTIES },
    additionalProperties: false
  },
  async run(ctx, args) {
    const page = await loadPageRef(ctx, args)
    // -> As the page header, which offers no Watch button on one
    if (page.editor === 'redirect') {
      throw new ToolError(
        'This page is a redirection, with no content of its own to watch. Watch the page it leads to.'
      )
    }
    await callApi(ctx, 'PUT', `sites/${ctx.siteId}/pages/${page.id}/watch`)
    return jsonResult({ page: pageFields(ctx, page), isWatching: true })
  }
}

const unwatchPage: McpTool<PageRef> = {
  name: 'unwatch_page',
  title: 'Stop watching a page',
  description:
    'Stops notifying the person you are working for about a page. Only when they asked for it. Give the `id` where you have it: it works even for a page they may no longer read. A page that was not being watched answers the same way.',
  group: 'watching',
  category: 'profile',
  readOnly: false,
  idempotent: true,
  isAvailable: hasAccount,
  inputSchema: {
    type: 'object',
    properties: { ...PAGE_REF_PROPERTIES },
    additionalProperties: false
  },
  async run(ctx, args) {
    /*
      By id, the page is not loaded, as in the route: a page that became unreadable has to stay
      unwatchable, and the answer is the same whether or not there is such a page. A path or a URL is
      looked up first, so it goes through the reading checks: whether it resolved would otherwise say
      that a page the caller may not read is there.
    */
    const page = args.id ? null : await loadPageRef(ctx, args)
    const id = page?.id ?? args.id!
    await callApi(ctx, 'DELETE', `sites/${ctx.siteId}/pages/${id}/watch`)
    return jsonResult({ page: page ? pageFields(ctx, page) : { id }, isWatching: false })
  }
}

export const watchingTools: McpTool[] = [listWatching, watchPage, unwatchPage]
