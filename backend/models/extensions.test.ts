/**
 * Puppeteer being installed says nothing about the browser it drives. A wiki that took one for the
 * other answered that a page was queued for rendering when nothing could ever render it.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { browserProblem, extensions } from './extensions.ts'
import { rendering } from './rendering.ts'
import type { ExtensionDefinition } from './extensions.ts'

const MISSING = '/nowhere/chromium'

const PUPPETEER: ExtensionDefinition = {
  key: 'puppeteer',
  title: 'Puppeteer',
  description: '',
  detect: { type: 'module', value: 'puppeteer', hasBrowser: true },
  isInstallable: true
}

describe('the browser Puppeteer needs', () => {
  let previous: string | undefined

  beforeEach(() => {
    previous = process.env.PUPPETEER_EXECUTABLE_PATH
    delete process.env.PUPPETEER_EXECUTABLE_PATH
  })

  afterEach(() => {
    delete process.env.PUPPETEER_EXECUTABLE_PATH
    if (previous !== undefined) {
      process.env.PUPPETEER_EXECUTABLE_PATH = previous
    }
  })

  test('is no problem when it is there', async () => {
    assert.equal(await browserProblem(process.execPath), null)
  })

  test('is to be reinstalled when its download is missing', async () => {
    const problem = await browserProblem(MISSING)
    assert.match(problem!, /\/nowhere\/chromium/)
    assert.match(problem!, /Reinstall/)
    assert.doesNotMatch(problem!, /PUPPETEER_EXECUTABLE_PATH/)
  })

  test('names the variable that points nowhere, which reinstalling would not fix', async () => {
    process.env.PUPPETEER_EXECUTABLE_PATH = MISSING
    const problem = await browserProblem(MISSING)
    assert.match(problem!, /PUPPETEER_EXECUTABLE_PATH/)
    assert.doesNotMatch(problem!, /Reinstall/)
  })
})

describe('rendering on the server', () => {
  let previous: unknown

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    ;(globalThis as any).WIKI = { models: { extensions } }
    extensions.definitions = [PUPPETEER]
  })

  afterEach(() => {
    mock.restoreAll()
    extensions.definitions = []
    ;(globalThis as any).WIKI = previous
  })

  /** An instance where the package is there or not, and has something wrong with it or not. */
  function given(isInstalled: boolean, problem: string | null) {
    mock.method(extensions, 'isInstalled', async () => isInstalled)
    mock.method(extensions, 'getProblem', async () => problem)
  }

  test('is available with the package and its browser', async () => {
    given(true, null)
    assert.equal(await rendering.isAvailable(), true)
    await rendering.ensureCanRender('markdown')
  })

  test('is not available without the package', async () => {
    given(false, null)
    assert.equal(await rendering.isAvailable(), false)
    await assert.rejects(rendering.ensureCanRender('markdown'), /not installed/)
  })

  test('is not available without the browser, and says why', async () => {
    given(true, 'The browser is missing.')
    assert.equal(await rendering.isAvailable(), false)
    await assert.rejects(rendering.ensureCanRender('markdown'), /The browser is missing\./)
  })
})
