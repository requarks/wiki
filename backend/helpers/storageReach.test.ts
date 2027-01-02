/**
 * What the admin area warns about before saving a storage configuration. A file missed here stops
 * loading without anybody having been told, and one counted for nothing teaches people to click
 * through the warning.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { storageReach } from './storageReach.ts'
import type { ReachGroup, ReachTarget } from './storageReach.ts'

const db = (...activeTypes: string[]): ReachTarget => ({
  id: 'db',
  isDatabase: true,
  isEnabled: true,
  activeTypes
})
const target = (id: string, ...activeTypes: string[]): ReachTarget => ({
  id,
  isDatabase: false,
  isEnabled: true,
  activeTypes
})
const off = (tgt: ReachTarget): ReachTarget => ({ ...tgt, isEnabled: false })
const files = (inDatabase: boolean, typeBefore = 'images', typeAfter = typeBefore): ReachGroup => ({
  typeBefore,
  typeAfter,
  inDatabase,
  count: 3
})

const NONE = { unavailable: 0, unverified: 0 }
const UNAVAILABLE = { unavailable: 3, unverified: 0 }
const UNVERIFIED = { unavailable: 0, unverified: 3 }

describe('files a storage change puts out of reach', () => {
  test('nothing changed', () => {
    const targets = [db('images'), target('s3', 'images')]
    assert.deepEqual(storageReach([files(true), files(false)], targets, targets), NONE)
  })

  test('disabling the only target holding them', () => {
    const s3 = target('s3', 'images')
    assert.deepEqual(storageReach([files(false)], [db(), s3], [db(), off(s3)]), UNAVAILABLE)
  })

  test('disabling a target whose files are in the database too', () => {
    const s3 = target('s3', 'images')
    const before = [db('images'), s3]
    assert.deepEqual(storageReach([files(true)], before, [db('images'), off(s3)]), NONE)
  })

  test('the database claiming the type does not mean it has the file', () => {
    const s3 = target('s3', 'images')
    const before = [db('images'), s3]
    assert.deepEqual(storageReach([files(false)], before, [db('images'), off(s3)]), UNAVAILABLE)
  })

  test('unticking a type on the database with nowhere else for it', () => {
    assert.deepEqual(storageReach([files(true)], [db('images')], [db()]), UNAVAILABLE)
  })

  test('unticking it on the database while another target claims it', () => {
    const s3 = target('s3', 'images')
    assert.deepEqual(storageReach([files(true)], [db('images'), s3], [db(), s3]), UNVERIFIED)
    // -> Already offloaded, so the database gives up nothing
    assert.deepEqual(storageReach([files(false)], [db('images'), s3], [db(), s3]), NONE)
  })

  test('a target enabled by the same change holds nothing yet', () => {
    const s3 = target('s3', 'images')
    assert.deepEqual(storageReach([files(true)], [db('images'), off(s3)], [db(), s3]), UNAVAILABLE)
  })

  test('a raised threshold turning large files into another type', () => {
    const targets = [db('images', 'others'), target('s3', 'large')]
    assert.deepEqual(storageReach([files(false, 'large', 'others')], targets, targets), UNAVAILABLE)
  })

  test('a lowered threshold moving files to a target that never received them', () => {
    const targets = [db('images', 'others'), target('s3', 'large')]
    assert.deepEqual(storageReach([files(true, 'others', 'large')], targets, targets), UNAVAILABLE)
  })

  test('a changed type every holder also stores', () => {
    const targets = [db('others', 'large')]
    assert.deepEqual(storageReach([files(true, 'others', 'large')], targets, targets), NONE)
  })

  test('files already out of reach are not blamed on the change', () => {
    const s3 = target('s3', 'images')
    assert.deepEqual(storageReach([files(true)], [db(), off(s3)], [db(), off(s3)]), NONE)
    assert.deepEqual(storageReach([files(true)], [db(), s3], [db('images'), off(s3)]), NONE)
  })

  test('groups add up, each under its own count', () => {
    const before = [db('images', 'documents'), target('s3', 'images')]
    const after = [db(), target('s3', 'images')]
    assert.deepEqual(storageReach([files(true), files(true, 'documents')], before, after), {
      unavailable: 3,
      unverified: 3
    })
  })
})
