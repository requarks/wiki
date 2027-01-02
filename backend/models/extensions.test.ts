/**
 * Puppeteer being installed says nothing about the browser it drives. A wiki that took one for the
 * other answered that a page was queued for rendering when nothing could ever render it.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { browserBuildFolder, browserProblem, extensions } from './extensions.ts'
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

/**
 * npm deletes what neither the manifest nor the command names, so reinstalling Sharp on its own took
 * Puppeteer away.
 */
describe('what npm is asked for', () => {
  const pinned = { ...PUPPETEER, installVersion: '25.12.0' }
  const sharp: ExtensionDefinition = {
    key: 'sharp',
    title: 'Sharp',
    description: '',
    detect: { type: 'module', value: 'sharp' },
    isInstallable: true
  }
  const git: ExtensionDefinition = {
    key: 'git',
    title: 'Git',
    description: '',
    detect: { type: 'command', value: 'git' },
    isInstallable: false
  }

  beforeEach(() => {
    extensions.definitions = [git, pinned, sharp]
  })

  afterEach(() => {
    mock.restoreAll()
    extensions.definitions = []
  })

  test('names the installed extensions the manifest does not declare', async () => {
    mock.method(extensions, 'isInstalled', async () => true)
    assert.deepEqual(await extensions.npmRequestsFor(sharp), ['sharp', 'puppeteer@25.12.0'])
    assert.deepEqual(await extensions.npmRequestsFor(pinned), ['puppeteer@25.12.0'])
  })

  test('does not bring in one that is not installed', async () => {
    mock.method(extensions, 'isInstalled', async () => false)
    assert.deepEqual(await extensions.npmRequestsFor(sharp), ['sharp'])
  })
})

/**
 * npm takes a package whose folder is there as installed, so a reinstall used to repair nothing. These
 * run against a stand-in for npm, a shell script found first on PATH.
 */
describe('a reinstall', { skip: process.platform === 'win32' }, () => {
  const definition: ExtensionDefinition = {
    key: 'imager',
    title: 'Imager',
    description: '',
    detect: { type: 'module', value: 'imager' },
    isInstallable: true
  }
  const previous = { WIKI: globalThis.WIKI, PATH: process.env.PATH }
  let root: string

  const file = (name: string) => path.join(root, 'node_modules', name)
  const read = (name: string) => fs.readFile(file(name), 'utf8').catch(() => null)
  const write = async (name: string, content: string) => {
    await fs.mkdir(path.dirname(file(name)), { recursive: true })
    await fs.writeFile(file(name), content)
  }
  /** What npm does when asked. It runs in `root`, where the previous copy must be out of its way. */
  const npm = (script: string) =>
    fs.writeFile(path.join(root, 'bin/npm'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })

  const FETCH = `
    [ -e node_modules/imager ] && { echo 'up to date'; exit 0; }
    mkdir -p node_modules/imager && echo '{}' > node_modules/imager/package.json`
  const FETCH_BINARY = `
    mkdir -p node_modules/@imager/linux && echo '{}' > node_modules/@imager/linux/package.json
    echo new > node_modules/@imager/linux/imager.node`

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-extensions-'))
    await fs.mkdir(path.join(root, 'bin'))
    process.env.PATH = `${path.join(root, 'bin')}:${previous.PATH}`
    globalThis.WIKI = {
      SERVERPATH: root,
      logger: { info() {}, warn() {}, debug() {} }
    } as any
    extensions.definitions = [definition]
    await write(
      'imager/package.json',
      JSON.stringify({ optionalDependencies: { '@imager/linux': '1', '@imager/darwin': '1' } })
    )
    await write('@imager/linux/package.json', '{}')
    await write('@imager/linux/imager.node', 'old')
    await write('@imager/shared/package.json', '{}')
  })

  afterEach(async () => {
    globalThis.WIKI = previous.WIKI
    process.env.PATH = previous.PATH
    extensions.definitions = []
    await fs.rm(root, { recursive: true, force: true })
  })

  /** Nothing of the copy that was moved aside is left in `node_modules`. */
  async function assertTidy() {
    assert.deepEqual((await fs.readdir(path.join(root, 'node_modules'))).sort(), [
      '@imager',
      'imager'
    ])
  }

  test('replaces the package and its binaries, and nothing else', async () => {
    await npm(FETCH + FETCH_BINARY)
    await extensions.install(definition)
    assert.equal(await read('@imager/linux/imager.node'), 'new\n')
    assert.equal(await read('@imager/shared/package.json'), '{}')
    await assertTidy()
  })

  test('puts the previous copy back when npm fails halfway', async () => {
    await npm(`${FETCH}\necho 'no space left' >&2; exit 1`)
    await assert.rejects(extensions.install(definition), /no space left/)
    assert.match((await read('imager/package.json'))!, /optionalDependencies/)
    assert.equal(await read('@imager/linux/imager.node'), 'old')
    await assertTidy()
  })

  test('puts the previous copy back when npm brings no binary', async () => {
    await npm(FETCH)
    await assert.rejects(extensions.install(definition), /not complete/)
    assert.equal(await read('@imager/linux/imager.node'), 'old')
    await assertTidy()
  })

  test('is refused while another is running', async () => {
    await npm(`sleep 0.2\n${FETCH}${FETCH_BINARY}`)
    const first = extensions.install(definition)
    await assert.rejects(extensions.install(definition), /already being installed/)
    await first
    await extensions.install(definition)
  })
})

test('a browser build is only recognised where Puppeteer downloads one', () => {
  assert.equal(
    browserBuildFolder('/c/chrome-headless-shell/linux-1/chrome-headless-shell-linux64/shell'),
    '/c/chrome-headless-shell/linux-1'
  )
  assert.equal(browserBuildFolder('/usr/bin/chromium'), null)
})
