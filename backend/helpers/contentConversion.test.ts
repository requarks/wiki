/**
 * The conversions of a page's own content that run on the event loop: 2.x formulas to 3.x's, and a
 * render back to markdown. The larger inputs took from seconds to minutes when the work grew with the
 * square of them, so each is only given a limit no linear reading comes near.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { convertMath } from './contentFixes.ts'
import { htmlToMarkdown } from './htmlToMarkdown.ts'

function inTime<T>(work: () => T): T {
  const start = performance.now()
  const result = work()
  assert.ok(performance.now() - start < 2000, 'took too long')
  return result
}

describe('display formulas', () => {
  test('close on their own line or a later one', () => {
    assert.equal(convertMath('$$a$$'), '::block-katex\n```latex\na\n```\n::')
    assert.equal(convertMath('$$\na\nb\n$$\nc'), '::block-katex\n```latex\na\nb\n```\n::\nc')
  })

  test('do not close past a fence or the end of their list item', () => {
    for (const source of ['$$a\n```\nx\n```\n$$', '- x\n\n  $$a\nb\n$$c', '$$a\nb']) {
      assert.equal(convertMath(source), source)
    }
  })

  test('a page of openings is read once', () => {
    const unclosed = '$$a\n'.repeat(40_000)
    assert.equal(
      inTime(() => convertMath(unclosed)),
      unclosed
    )
    const outdented = `${'  $$a\n'.repeat(40_000)}x\n$$`
    assert.equal(
      inTime(() => convertMath(outdented)),
      outdented
    )
  })
})

describe('bare URLs', () => {
  test('end where linkify would end them', () => {
    const link = (url: string) => `[${url}](${url})`
    assert.equal(
      htmlToMarkdown('<p>(see https://a.example/b).</p>'),
      `(see ${link('https://a.example/b')}).`
    )
    assert.match(htmlToMarkdown('<p>https://a.example/b_(c)</p>'), /\(c\\?\)/)
  })

  test('a long tail is trimmed in one go', () => {
    inTime(() => htmlToMarkdown(`<p>zz://${')'.repeat(200_000)}</p>`))
  })
})

describe('merged cells', () => {
  test('are written out as the cells they covered', () => {
    const markdown = htmlToMarkdown(
      '<table><tr><th>a</th><th>b</th></tr><tr><td colspan="2">c</td></tr></table>'
    )
    assert.match(markdown, /\| c\s*\|\s*\|/)
  })

  test('are not written out without end', () => {
    const wide = '<td colspan="40000" rowspan="60000">x</td>'
    const markdown = inTime(() =>
      htmlToMarkdown(`<table><tr>${wide}</tr>${'<tr></tr>'.repeat(5000)}</table>`)
    )
    assert.ok(markdown.length < 1_000_000)
  })
})
