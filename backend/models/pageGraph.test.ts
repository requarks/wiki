/**
 * The page graph names a folder only to somebody who may read the folder itself. A rule can open one
 * page of a branch it closes, and drawing that page must not give away the title of what it sits in.
 *
 * Asked through the route, with the real page rules, since what a caller may see is decided there.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import treeRoutes from '../api/tree.ts'
import { pages as pagesTable, tree as treeTable } from '../db/schema.ts'
import { encodeTreePath } from '../helpers/common.ts'
import { groups } from './groups.ts'
import { pageGraph } from './pageGraph.ts'

const SITE = '00000000-0000-4000-8000-000000000001'

const rule = (mode: string, match: string, path: string, locales: string[] = []) => ({
  id: `${mode}:${match}:${path}`,
  name: '',
  roles: ['read:pages'],
  mode,
  match,
  path,
  tags: [],
  locales,
  sites: []
})

const page = (path: string) => ({
  id: path,
  locale: 'en',
  path,
  title: `Page ${path}`,
  tags: [],
  isLive: true,
  hasPassword: false,
  editor: 'markdown',
  alias: null,
  relations: []
})

const folder = (path: string, title: string) => {
  const parts = path.split('/')
  return {
    folderPath: encodeTreePath(parts.slice(0, -1).join('/')),
    fileName: parts.at(-1)!,
    title,
    meta: { hue: 90 }
  }
}

const PAGES = [page('open/page'), page('private/deep/visible'), page('private/hidden')]
const FOLDERS = [
  folder('open', 'Open Folder'),
  folder('private', 'Secret Folder'),
  folder('private/deep', 'Secret Subfolder')
]

/** The route's own handler, called as Fastify would once the request is validated. */
async function graphHandler(): Promise<(req: any) => Promise<any>> {
  let found: ((req: any) => Promise<any>) | undefined
  const app: any = new Proxy(
    {},
    {
      get: () => (path: unknown, _options: unknown, handler: any) => {
        if (path === '/sites/:siteId/tree/graph') {
          found = handler
        }
      }
    }
  )
  await treeRoutes(app)
  assert.ok(found, 'the graph route is registered')
  return found
}

describe('the folders of the page graph', () => {
  let previous: unknown
  let rules: ReturnType<typeof rule>[]

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    // -> Every query answers with all of its table's rows: what is tested is what is done with them
    const from = (table: unknown) => {
      const rows = table === pagesTable ? PAGES : table === treeTable ? FOLDERS : []
      const query: any = Promise.resolve(rows)
      for (const step of ['innerJoin', 'where', 'orderBy', 'limit']) {
        query[step] = () => query
      }
      return query
    }
    ;(globalThis as any).WIKI = {
      db: { select: () => ({ from }) },
      sites: { [SITE]: { config: { locales: { primary: 'en' } } } },
      models: { groups, pageGraph, feedback: { ruleRefFor: (ref: unknown) => ref } }
    }
    mock.method(groups, 'actorForRequest', () => ({ permissions: [], groupIds: ['guests'] }) as any)
    mock.method(groups as any, 'rulesForGroups', () => rules)
  })

  afterEach(() => {
    mock.restoreAll()
    ;(globalThis as any).WIKI = previous
  })

  const graph = async () =>
    (await graphHandler())({ params: { siteId: SITE }, query: {}, session: {} })

  test('a folder the caller may not read is left out, though a page in it is drawn', async () => {
    rules = [
      rule('ALLOW', 'START', ''),
      rule('DENY', 'SUBTREE', 'private'),
      rule('ALLOW', 'EXACT', 'private/deep/visible')
    ]
    const reply = await graph()
    assert.deepEqual(
      reply.pages.map((p: any) => p.path),
      ['open/page', 'private/deep/visible']
    )
    assert.deepEqual(reply.folders, [{ path: 'open', title: 'Open Folder', hue: 90 }])
    assert.ok(!JSON.stringify(reply).includes('Secret'))
  })

  test('each folder is judged on its own path', async () => {
    rules = [rule('ALLOW', 'SUBTREE', 'private/deep')]
    const reply = await graph()
    assert.deepEqual(
      reply.folders.map((f: any) => f.path),
      ['private/deep']
    )
  })

  test('a rule for the locale being drawn applies when the request names none', async () => {
    rules = [rule('ALLOW', 'START', '', ['en'])]
    const reply = await graph()
    assert.deepEqual(
      reply.folders.map((f: any) => f.path),
      ['open', 'private', 'private/deep']
    )
  })
})
