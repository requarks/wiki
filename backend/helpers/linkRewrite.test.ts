/**
 * What `sourceLinkHrefs` finds, and that what it does not find costs no more to read: the source comes
 * from anybody who may write a page, up to a million characters of it, on the event loop.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { rewriteSourceLinks, sourceLinkHrefs } from './linkRewrite.ts'
import type { SourceSyntax } from './linkRewrite.ts'

describe('sourceLinkHrefs', () => {
  const cases: [SourceSyntax, string, string[]][] = [
    ['markdown', '[a](/a) ![b](</b c.png>) [d](/d_(1).png)', ['/b c.png', '/a', '/d_(1).png']],
    ['markdown', '[a](<open\n[b](</b>)', ['/b']],
    ['markdown', '[a]: /a\n[b]: </b>', ['/b', '/a']],
    ['adoc', 'link:/a[A] and link:/b[B]', ['/a', '/b']],
    ['adoc', 'link:open link:/b[B]', ['/b']],
    ['adoc', 'link:++/a b++[A]', ['/a b']],
    ['adoc', 'image::my file.png[] image:b.png[]', ['my file.png', 'b.png']],
    ['adoc', 'image:open\nimage:b.png[]', ['b.png']]
  ]
  for (const [syntax, source, expected] of cases) {
    test(`${syntax}: ${JSON.stringify(source)}`, () => {
      assert.deepEqual(sourceLinkHrefs(source, syntax).sort(), expected.sort())
    })
  }

  const unclosed: [SourceSyntax, string][] = [
    ['markdown', ']('],
    ['markdown', '](<'],
    ['markdown', ']((a'],
    ['adoc', 'link:'],
    ['adoc', 'link:++'],
    ['adoc', 'image:a ']
  ]
  for (const [syntax, token] of unclosed) {
    test(`${syntax}: reads a long line of ${JSON.stringify(token)} once`, () => {
      const source = token.repeat(Math.floor(500_000 / token.length))
      const started = performance.now()
      sourceLinkHrefs(source, syntax)
      assert.ok(performance.now() - started < 2000)
    })
  }
})

describe('rewriteSourceLinks', () => {
  test('leaves the characters it marks places with alone where the text holds them itself', () => {
    const { content } = rewriteSourceLinks(
      '[a](/old) \uE0000\uE000\uE0000\uE000',
      'markdown',
      new Map([['/old', '/new']])
    )
    assert.equal(content, '[a](/new) \uE0000\uE000\uE0000\uE000')
  })
})
