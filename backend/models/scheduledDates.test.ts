/**
 * A `scheduled` page with neither date is open to everybody at once, so neither creating a page nor
 * editing one may leave it that way.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { pages } from './pages.ts'

const SITE = '00000000-0000-4000-8000-000000000001'
const ACTOR = { id: '00000000-0000-4000-8000-000000000002' } as any
const START = '2027-01-05T05:00:00Z'
const END = '2027-01-11T05:00:00Z'
const REFUSED = { name: 'pageMissingScheduledDates' }
/** What the database answers with here: a page that gets that far was not refused over its dates. */
const ACCEPTED = /reached the database/

describe('creating a scheduled page', () => {
  let previous: unknown

  beforeEach(() => {
    previous = (globalThis as any).WIKI
    ;(globalThis as any).WIKI = {
      sites: { [SITE]: {} },
      db: {
        select: () => {
          throw new Error('reached the database')
        }
      }
    }
  })

  afterEach(() => {
    ;(globalThis as any).WIKI = previous
  })

  function create(input: Record<string, any>, options = {}) {
    return pages.createPage(
      SITE,
      { path: 'guide', locale: 'en', title: 'Guide', content: 'Text', ...input } as any,
      ACTOR,
      options
    )
  }

  test('is refused with neither date, empty or absent', async () => {
    await assert.rejects(create({ publishState: 'scheduled' }), REFUSED)
    await assert.rejects(
      create({ publishState: 'scheduled', publishStartDate: '', publishEndDate: null }),
      REFUSED
    )
  })

  test('goes through with either date', async () => {
    await assert.rejects(create({ publishState: 'scheduled', publishStartDate: START }), ACCEPTED)
    await assert.rejects(create({ publishState: 'scheduled', publishEndDate: END }), ACCEPTED)
  })

  test('asks nothing of a page in any other state', async () => {
    await assert.rejects(create({}), ACCEPTED)
    await assert.rejects(create({ publishState: 'draft' }), ACCEPTED)
    await assert.rejects(create({ publishState: 'published' }), ACCEPTED)
  })

  test('asks nothing of a copy of a stored page', async () => {
    await assert.rejects(create({ publishState: 'scheduled' }, { isCopy: true }), ACCEPTED)
  })
})
