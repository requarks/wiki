import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { newPageEditor } from './tools/edit.ts'
import { ToolError } from './tool.ts'

const SITE = '00000000-0000-4000-8000-000000000001'

/** A wiki with one site, the given editors turned on, and the given default for new pages. */
function wikiWith(active: string[], preferred: string) {
  const editors = Object.fromEntries(
    ['markdown', 'visual', 'asciidoc'].map((name) => [name, { isActive: active.includes(name) }])
  )
  ;(globalThis as any).WIKI = {
    sites: { [SITE]: { config: { editors } } },
    models: { mcp: { getConfig: () => ({ newPageEditor: preferred }) } }
  }
}

describe('newPageEditor', () => {
  let previous: unknown
  beforeEach(() => {
    previous = (globalThis as any).WIKI
  })
  afterEach(() => {
    ;(globalThis as any).WIKI = previous
  })

  it('uses the default when none is asked for', () => {
    wikiWith(['markdown', 'visual'], 'visual')
    assert.equal(newPageEditor(SITE), 'visual')
  })

  it('prefers the one asked for over the default', () => {
    wikiWith(['markdown', 'visual'], 'visual')
    assert.equal(newPageEditor(SITE, 'markdown'), 'markdown')
  })

  it('uses the other one where the site has turned the default off', () => {
    wikiWith(['visual'], 'markdown')
    assert.equal(newPageEditor(SITE), 'visual')
    wikiWith(['markdown'], 'visual')
    assert.equal(newPageEditor(SITE), 'markdown')
  })

  it('refuses one asked for that the site has turned off', () => {
    wikiWith(['markdown'], 'markdown')
    assert.throws(() => newPageEditor(SITE, 'visual'), ToolError)
  })

  it('refuses where the site has neither', () => {
    wikiWith(['asciidoc'], 'markdown')
    assert.throws(() => newPageEditor(SITE), ToolError)
  })
})
