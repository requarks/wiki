/**
 * A folder that moves gives every page under it a new address, and the links to all of them are
 * rewritten together, so that a page linking to several of them is saved once.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { pages } from './pages.ts'

const SITE = '00000000-0000-4000-8000-000000000001'
const ACTOR = { id: '00000000-0000-4000-8000-000000000009' } as any

const MOVE = {
  from: { locale: 'en', path: 'guides' },
  to: { locale: 'en', path: 'docs/guides' },
  pages: [
    {
      id: 'one',
      locale: 'en',
      path: 'docs/guides/one',
      previous: { locale: 'en', path: 'guides/one' }
    },
    {
      id: 'two',
      locale: 'en',
      path: 'docs/guides/sub/two',
      previous: { locale: 'en', path: 'guides/sub/two' }
    }
  ]
}

const CONTENT =
  'See [one](/guides/one), [two](guides/sub/two#setup) and [other](/other). `[one](/guides/one)`'

describe('the links to the pages of a folder that moved', () => {
  let previous: unknown
  let links: any[]
  let linking: any
  let documented: any[]

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    links = [
      { pageId: 'index', href: '/guides/one', targetLocale: 'en', targetPath: 'guides/one' },
      {
        pageId: 'index',
        href: 'guides/sub/two#setup',
        targetLocale: 'en',
        targetPath: 'guides/sub/two'
      }
    ]
    linking = {
      id: 'index',
      siteId: SITE,
      locale: 'en',
      path: 'index',
      title: 'Index',
      tags: [],
      editor: 'markdown',
      content: CONTENT,
      render: '<p><a href="/guides/one">one</a> <a href="guides/sub/two#setup">two</a></p>',
      relations: [],
      isEditLocked: false
    }
    documented = []
    const rows = { from: () => rows, where: () => rows, limit: async () => [linking] }
    const written = { set: () => written, where: async () => [] }
    ;(globalThis as any).WIKI = {
      db: { select: () => rows, update: () => written },
      logger: { warn() {} },
      sites: { [SITE]: { config: { locales: { primary: 'en', active: ['en'] } } } },
      models: {
        pages,
        pageLinks: { linksTo: async () => links },
        glossary: {
          async relinkDocumentation(_site: string, from: unknown, to: any) {
            documented.push([from, to.path])
            return { updated: [`term-${to.id}`], cleared: [] }
          }
        },
        locales: {
          urlPrefixesFor: () => new Map(),
          shortCodeFor: (code: string) => code,
          translator: async () => ({
            t: (key: string, named: any) => `${key} ${named.from} ${named.to}`
          })
        }
      }
    }
    mock.method(pages, 'urlFor', (_site: string, _locale: string, path: string) => `/${path}`)
  })

  afterEach(() => {
    mock.restoreAll()
    ;(globalThis as any).WIKI = previous
  })

  test('are rewritten in one save per linking page', async () => {
    const save = mock.method(pages, 'updatePage', async () => ({ versionId: 'v1' }) as any)
    const result = await pages.relinkMovedFolder(SITE, MOVE, ACTOR, () => true)

    assert.equal(save.mock.callCount(), 1)
    const patch = (save.mock.calls[0].arguments as any)[2]
    assert.equal(
      patch.content,
      'See [one](/docs/guides/one), [two](docs/guides/sub/two#setup) and [other](/other). `[one](/guides/one)`'
    )
    assert.equal(patch.reasonForChange, 'fileman.folderUpdateLinksReason /guides /docs/guides')
    assert.deepEqual(result.updated, [{ id: 'index', versionId: 'v1' }])
    assert.deepEqual(result.skipped, [])
  })

  test('take the glossary terms of every page with them', async () => {
    mock.method(pages, 'updatePage', async () => ({ versionId: 'v1' }) as any)
    const result = await pages.relinkMovedFolder(SITE, MOVE, ACTOR, () => true)
    assert.deepEqual(result.glossary.updated, ['term-one', 'term-two'])
    assert.equal(documented.length, 2)
  })

  test('are left alone on a page the mover may not edit, and reported', async () => {
    const save = mock.method(pages, 'updatePage', async () => null)
    const result = await pages.relinkMovedFolder(SITE, MOVE, ACTOR, () => false)
    assert.equal(save.mock.callCount(), 0)
    assert.equal(result.skipped.length, 1)
    assert.equal(result.skipped[0]?.reason, 'forbidden')
  })

  test('are not looked for when nothing moved', async () => {
    const save = mock.method(pages, 'updatePage', async () => null)
    links = []
    const result = await pages.relinkMovedFolder(
      SITE,
      { from: MOVE.from, to: MOVE.from, pages: [] },
      ACTOR,
      () => true
    )
    assert.equal(save.mock.callCount(), 0)
    assert.deepEqual(result.glossary, { updated: [], cleared: [] })
  })
})
