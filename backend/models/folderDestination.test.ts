/**
 * A folder or a file is written to the path its permission check was asked of, and to no other. The
 * routes check the destination they resolved and hand it over, so a model that spells it again is a
 * way past a rule: `docs/./private` misses a DENY over `docs/private`, and must not then land there.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { encodeTreePath } from '../helpers/common.ts'
import { assets } from './assets.ts'
import { tree } from './tree.ts'

const SITE = '00000000-0000-4000-8000-000000000001'
const ID = '00000000-0000-4000-8000-000000000002'

/** Paths that reach a model as they are, and that normalizing again would turn into another. */
const UNSETTLED = ['docs/./private', 'docs/../private', ' /docs/private', 'docs/ ']

/** Stands in for the database refusing the destination, and ends the call where it is resolved. */
class Refused extends Error {}

describe('a destination is written as it was checked', () => {
  let previous: unknown
  let deleteEntry: ReturnType<typeof mock.method>

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    // -> What each call does before the destination is resolved, none of which is what is asked here
    const nothing = async () => null
    const row = {
      id: ID,
      siteId: SITE,
      locale: 'en',
      type: 'folder',
      folderPath: encodeTreePath('src'),
      fileName: 'thing',
      meta: {}
    }
    const rows = { from: () => rows, where: () => rows, orderBy: async () => [] }
    ;(globalThis as any).WIKI = {
      db: { select: () => rows },
      logger: { debug() {} },
      models: {
        tree,
        feedback: { refuseNonIdea() {}, refuseAsBoardFolder() {}, async guardBoardsInFolder() {} }
      }
    }
    mock.method(tree, 'getFolderById', async () => row as any)
    mock.method(tree, 'getById', async () => ({ ...row, type: 'asset' }) as any)
    mock.method(tree, 'getEntryAt', nothing)
    mock.method(tree, 'assertNoLockedPages', async () => {})
    mock.method(tree, 'assertPagePathsFit', async () => {})
    deleteEntry = mock.method(tree, 'deleteEntry', async () => true)
    mock.method(
      assets,
      'getAsset',
      async () => ({ id: ID, folderPath: 'src', fileName: 'thing.pdf' }) as any
    )
    mock.method(assets as any, 'guardAgainstPageCollision', nothing)
    mock.method(assets as any, 'refuseInFeedbackBoard', nothing)
  })

  afterEach(() => {
    mock.restoreAll()
    ;(globalThis as any).WIKI = previous
  })

  for (const folderPath of UNSETTLED) {
    test(`moveFolder to ${JSON.stringify(folderPath)}`, async () => {
      const getFolder = mock.method(tree, 'getFolder', async () => {
        throw new Refused()
      })
      await assert.rejects(
        tree.moveFolder({ folderId: ID, folderPath, adoptPages: false }),
        Refused
      )
      assert.equal((getFolder.mock.calls[0].arguments as any)[0].path, folderPath)
    })

    test(`duplicateFolder to ${JSON.stringify(folderPath)}`, async () => {
      const createFolder = mock.method(tree, 'createFolder', async () => {
        throw new Refused()
      })
      await assert.rejects(
        tree.duplicateFolder({
          folderId: ID,
          folderPath,
          pathName: 'copy',
          title: 'Copy',
          actor: {} as any
        }),
        Refused
      )
      assert.equal((createFolder.mock.calls[0].arguments as any)[0].parentPath, folderPath)
    })

    test(`moveAsset to ${JSON.stringify(folderPath)}, which keeps its entry when refused`, async () => {
      const getFolder = mock.method(tree, 'getFolder', async () => {
        throw new Refused()
      })
      await assert.rejects(assets.moveAsset(SITE, ID, { folderPath }), Refused)
      assert.equal((getFolder.mock.calls[0].arguments as any)[0].path, folderPath)
      assert.equal(deleteEntry.mock.callCount(), 0)
    })
  }
})
