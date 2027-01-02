/**
 * A save made against an older version is refused where it would undo what somebody else saved since,
 * and nowhere else: the editor sends every field on every save, so most saves made against an older
 * version have nothing to undo.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { pageHistory } from './pageHistory.ts'
import type { NewerVersion } from './pageHistory.ts'
import { PageSaveConflict, pages } from './pages.ts'

const SITE = '00000000-0000-4000-8000-000000000001'
const PAGE = '00000000-0000-4000-8000-000000000002'
const BASE = '00000000-0000-4000-8000-000000000003'

/** The page as the newer versions left it. */
const STORED = {
  id: PAGE,
  title: 'Guide',
  content: 'theirs',
  tags: ['new'],
  config: { showToc: true }
}

function version(id: string, changedFields: string[] | null, authorName = 'Alex'): NewerVersion {
  return { id, changedFields, authorName, versionDate: new Date('2027-01-02T10:00:00Z') }
}

describe('a save against an older version', () => {
  let previous: unknown

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    const rows = { from: () => rows, where: () => rows, limit: async () => [STORED] }
    ;(globalThis as any).WIKI = { db: { select: () => rows }, models: { pageHistory } }
  })

  afterEach(() => {
    mock.restoreAll()
    ;(globalThis as any).WIKI = previous
  })

  async function save(newer: NewerVersion[], values: Record<string, any>) {
    mock.method(pageHistory, 'since', async () => newer)
    try {
      await pages.assertNothingUndone(SITE, PAGE, BASE, values)
      return null
    } catch (err) {
      assert.ok(err instanceof PageSaveConflict)
      assert.equal(err.statusCode, 409)
      return err.conflict
    }
  }

  test('goes through when nothing was saved since', async () => {
    assert.equal(await save([], { content: 'mine' }), null)
  })

  test('is refused when it would replace newer content', async () => {
    const conflict = await save([version('v2', ['content'])], { title: 'Guide', content: 'mine' })
    assert.equal(conflict?.versionId, 'v2')
    assert.equal(conflict?.authorName, 'Alex')
  })

  test('goes through when it leaves what they changed as it is', async () => {
    assert.equal(await save([version('v2', ['tags'])], { content: 'mine', tags: ['new'] }), null)
  })

  test('is refused when it would put back a tag they changed', async () => {
    assert.ok(await save([version('v2', ['tags'])], { content: 'mine', tags: ['old'] }))
  })

  test('goes through when it saves what is already stored', async () => {
    assert.equal(
      await save([version('v2', ['content', 'config'])], {
        content: 'theirs',
        config: { showToc: true }
      }),
      null
    )
  })

  test('names who saved the change in the way, and the newest version to save over', async () => {
    const conflict = await save([version('v3', ['title'], 'Sam'), version('v2', ['content'])], {
      title: 'Guide',
      content: 'mine'
    })
    assert.equal(conflict?.versionId, 'v3')
    assert.equal(conflict?.authorName, 'Alex')
  })

  test('is refused for any change when what was changed since is not known', async () => {
    assert.ok(await save([version('v2', null)], { content: 'mine' }))
    assert.equal(await save([version('v2', null)], { content: 'theirs' }), null)
  })
})
