/**
 * A folder path is normalized to the one a permission check is asked of, so what comes out has to be
 * settled: a path that would change if it were normalized again is one the check did not see.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { markdownToPlainText, normalizeFolderPath } from './common.ts'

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

describe('markdownToPlainText', () => {
  const cases: Record<string, string> = {
    'see [the guide](/guide "Guide") first': 'see the guide first',
    '![a chart](/chart.png)': 'a chart',
    '[a](/x_(1).png) and [b](/y)': 'a and b',
    '[a [b](/c)': '[a b',
    '[not a link] (/c)': '[not a link] (/c)',
    '- **one**\n- `two`': 'one\ntwo'
  }
  for (const [given, expected] of Object.entries(cases)) {
    test(JSON.stringify(given), () => {
      assert.equal(markdownToPlainText(given), expected)
    })
  }

  for (const token of ['[', '[](', '[a](b(']) {
    test(`reads a long run of ${token} once`, () => {
      const started = performance.now()
      markdownToPlainText(token.repeat(200_000))
      assert.ok(performance.now() - started < 2000)
    })
  }
})
