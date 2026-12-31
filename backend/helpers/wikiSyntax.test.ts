/**
 * What an imported body cannot make the MediaWiki, DokuWiki and XWiki converters do. Whoever wrote the
 * page in the other wiki is not whoever imports it, and the conversion runs on the event loop.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { dokuwikiToHtml, newDokuwikiLosses } from './dokuwikiSyntax.ts'
import { mediawikiToHtml, newMediawikiLosses } from './mediawikiSyntax.ts'
import { newXwikiLosses, xwikiToHtml } from './xwikiSyntax.ts'

const nothing = () => null

function mediawiki(text: string): string {
  const site = {
    sitename: 'Test',
    prefix: '',
    namespaces: [
      { key: 0, name: '', case: 'first-letter' },
      { key: 10, name: 'Template', case: 'first-letter' }
    ]
  }
  return mediawikiToHtml(
    text,
    { title: 'Page', site: site as any, resolve: { page: nothing, file: nothing } },
    newMediawikiLosses()
  ).html
}

function dokuwiki(text: string): string {
  const resolve = {
    pagePath: nothing,
    pageTitle: nothing,
    namespace: nothing,
    filePath: nothing,
    interwiki: nothing
  }
  return dokuwikiToHtml(
    text,
    { pageId: 'a:b', resolve: resolve as any, dropTitle: false },
    newDokuwikiLosses()
  ).html
}

function xwiki(text: string): string {
  const resolve = { page: nothing, space: nothing, file: nothing, user: nothing }
  return xwikiToHtml(
    text,
    'xwiki/2.1',
    { docKey: 'A.B', resolve, dropHeading: null },
    newXwikiLosses()
  )
}

describe('a body holding the converter’s own markers', () => {
  const marker = '\uE0010\uE002'.repeat(7)

  test('has nothing written out for them', () => {
    assert.ok(mediawiki(`<nowiki>${marker}</nowiki>`).length < 100)
    assert.ok(mediawiki(`<nowiki>${'&#xE001;0&#xE002;'.repeat(7)}</nowiki>`).length < 100)
    assert.ok(dokuwiki(`%%${marker}%%`).length < 100)
    assert.ok(xwiki(`{{{${marker}}}}`).length < 100)
  })

  test('what was really lifted out is put back', () => {
    assert.match(mediawiki("a <nowiki>''b''</nowiki> c"), /a ''b'' c/)
    assert.match(dokuwiki('a %%**b**%% c'), /a \*\*b\*\* c/)
    assert.match(xwiki('a {{{**b**}}} c'), /<code>\*\*b\*\*<\/code>/)
  })
})

describe('blocks inside blocks', () => {
  const nest = (open: string, close: string, depth: number) =>
    `${open.repeat(depth)}hello${close.repeat(depth)}`

  test('are read as deep as anybody writes them', () => {
    const html = mediawiki(nest('{{quote|text=', '}}', 8))
    assert.equal(html.match(/<blockquote>/g)?.length, 8)
    assert.match(html, /hello/)
  })

  test('are kept as text past that, rather than overflowing the stack', () => {
    assert.match(mediawiki(nest('{{quote|text=', '}}', 3000)), /hello/)
    assert.match(mediawiki(`{{${'subst:'.repeat(20000)}lc:HELLO}}`), /hello/)
    assert.doesNotThrow(() => xwiki(nest('{{info}}\n', '\n{{/info}}', 3000)))
    assert.doesNotThrow(() => xwiki(nest('(((\n', '\n)))', 3000)))
    assert.doesNotThrow(() => dokuwiki(nest('<WRAP>\n', '\n</WRAP>', 3000)))
  })
})
