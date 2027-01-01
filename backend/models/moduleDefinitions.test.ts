/**
 * One unusable module must cost the wiki that module and nothing else: not the ones listed after it,
 * and not the settings and credentials stored for it, which are wanted again once it is fixed.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'

import { authentication } from './authentication.ts'
import { storage } from './storage.ts'

/** Every way of getting a definition wrong, by the directory it is in. Null for no file at all. */
const UNUSABLE: Record<string, string | null> = {
  'a-missing': null,
  'b-empty': '',
  'c-invalid': 'title: [unclosed',
  'd-text': 'just some text',
  'e-list': '- title: One',
  'f-props': 'isAvailable: true\nprops: nope',
  'g-prop': 'isAvailable: true\nprops:\n  apiKey:',
  'h-enum': 'isAvailable: true\nprops:\n  region: { type: String, enum: eu }'
}

const USABLE = 'title: Good\nisAvailable: true\nprops:\n  apiKey: String'

describe('a module whose definition cannot be used', () => {
  let root: string
  let previous: unknown
  let warnings: string[]

  beforeEach(async () => {
    previous = (globalThis as any).WIKI
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'wiki-modules-'))
    warnings = []
    ;(globalThis as any).WIKI = {
      SERVERPATH: root,
      data: {},
      logger: {
        debug() {},
        info() {},
        error() {},
        warn: (message: string) => warnings.push(message)
      }
    }
  })

  afterEach(async () => {
    mock.restoreAll()
    storage.definitions = []
    storage.installedKeys = null
    ;(globalThis as any).WIKI = previous
    await fs.rm(root, { recursive: true, force: true })
  })

  async function install(type: string, modules: Record<string, string | null>) {
    for (const [key, definition] of Object.entries(modules)) {
      const dir = path.join(root, 'modules', type, key)
      await fs.mkdir(dir, { recursive: true })
      if (definition !== null) {
        await fs.writeFile(path.join(dir, 'definition.yml'), definition)
      }
    }
  }

  function assertSkipped(keys: string[]) {
    assert.equal(warnings.length, keys.length)
    for (const key of keys) {
      assert.ok(
        warnings.some((w) => w.includes(` ${key}: `)),
        `nothing was said about ${key}`
      )
    }
  }

  /** What `syncSite` removes, for a site holding a row for each of these modules. */
  async function rowsDropped(modules: string[]): Promise<number> {
    let dropped = 0
    ;(globalThis as any).WIKI.db = {
      select: () => ({
        from: () => ({ where: async () => modules.map((module) => ({ module })) })
      }),
      insert: () => ({ values: async () => {} }),
      delete: () => ({
        where: async () => {
          dropped++
        }
      })
    }
    await storage.syncSite('site')
    return dropped
  }

  test('leaves the other authentication modules available', async () => {
    await install('authentication', { ...UNUSABLE, 'z-good': USABLE })
    await authentication.refreshStrategiesFromDisk()
    assert.deepEqual(
      authentication.getModules().map((m) => m.key),
      ['z-good']
    )
    assertSkipped(Object.keys(UNUSABLE))
  })

  test('leaves the other storage modules available', async () => {
    const wrongTypes = 'contentTypes:\n  defaultTypesEnabled: images'
    await install('storage', { ...UNUSABLE, 'i-types': wrongTypes, 'z-good': USABLE })
    await storage.refreshFromDisk()
    assert.deepEqual(
      storage.definitions.map((d) => d.key),
      ['z-good']
    )
    assertSkipped([...Object.keys(UNUSABLE), 'i-types'])
  })

  test('is listed by its key when all it lacks is a usable title, or props', async () => {
    const modules = { one: 'isAvailable: true', two: 'isAvailable: true\ntitle: 42' }
    await install('authentication', modules)
    await install('storage', modules)
    await authentication.refreshStrategiesFromDisk()
    await storage.refreshFromDisk()
    assert.deepEqual(
      authentication
        .getModules()
        .map((m) => m.title)
        .sort(),
      ['42', 'one']
    )
    assert.deepEqual(storage.definitions.map((d) => d.title).sort(), ['42', 'one'])
  })

  test('keeps its storage targets, which only removing the module drops', async () => {
    await install('storage', { broken: 'nope', good: USABLE })
    await storage.refreshFromDisk()
    assert.equal(await rowsDropped(['broken', 'good']), 0)
    assert.equal(await rowsDropped(['broken', 'good', 'removed']), 1)
  })

  test('drops no storage target when the modules cannot be listed at all', async () => {
    await storage.refreshFromDisk()
    assert.equal(await rowsDropped(['db', 's3']), 0)
  })

  test('keeps the settings of a strategy using it when that strategy is saved', async () => {
    await install('authentication', { broken: 'nope', good: USABLE })
    await authentication.refreshStrategiesFromDisk()
    mock.method(authentication, 'activateStrategies', async () => {})

    for (const [module, expected] of [
      ['broken', { displayName: 'Renamed' }],
      ['good', { displayName: 'Renamed', config: { apiKey: 'secret' } }]
    ] as const) {
      const config = module === 'good' ? { apiKey: 'secret' } : {}
      mock.method(authentication, 'getStrategyById', async () => ({ module, config }) as any)
      let saved: unknown
      ;(globalThis as any).WIKI.db = {
        update: () => ({
          set: (values: unknown) => {
            saved = values
            return { where: async () => ({ rowCount: 1 }) }
          }
        })
      }
      await authentication.updateStrategy('id', { displayName: 'Renamed', config: {} })
      assert.deepEqual(saved, expected)
    }
  })
})
