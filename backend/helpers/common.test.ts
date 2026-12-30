/**
 * A folder path is normalized to the one a permission check is asked of, so what comes out has to be
 * settled: a path that would change if it were normalized again is one the check did not see.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { normalizeFolderPath } from './common.ts'

describe('normalizeFolderPath', () => {
  const cases: Record<string, string> = {
    'docs/private': 'docs/private',
    '/docs//private/': 'docs/private',
    '../docs/./private': 'docs/private',
    'docs/ . /private': 'docs/private',
    'docs/ .. /private': 'docs/private',
    'docs/ /private': 'docs/private',
    '/ /docs/private': 'docs/private',
    'docs/private/ /': 'docs/private',
    ' docs / private ': 'docs/private',
    'docs/My Folder': 'docs/My Folder',
    ' / ': ''
  }
  for (const [given, expected] of Object.entries(cases)) {
    test(`${JSON.stringify(given)} is ${JSON.stringify(expected)}, and stays it`, () => {
      const once = normalizeFolderPath(given)
      assert.equal(once, expected)
      assert.equal(normalizeFolderPath(once), once)
    })
  }
})
