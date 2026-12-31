/**
 * Who passkeys, profile editing and personal access tokens are for.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { hasAudience, isInAudience } from './authAudience.ts'

const STAFF = '00000000-0000-4000-8000-00000000000a'
const USERS = '00000000-0000-4000-8000-00000000000b'

describe('isInAudience', () => {
  test('everybody and nobody do not look at the groups', () => {
    assert.equal(isInAudience({ mode: 'ALL', groups: [] }, []), true)
    assert.equal(isInAudience({ mode: 'NONE', groups: [] }, [STAFF]), false)
  })

  test('ONLY takes a member of any listed group', () => {
    const audience = { mode: 'ONLY' as const, groups: [STAFF] }
    assert.equal(isInAudience(audience, [USERS, STAFF]), true)
    assert.equal(isInAudience(audience, [USERS]), false)
  })

  test('ONLY with no group left is nobody', () => {
    assert.equal(isInAudience({ mode: 'ONLY', groups: [] }, [STAFF]), false)
  })

  test('EXCEPT refuses a member of a listed group, regardless of the others they belong to', () => {
    const audience = { mode: 'EXCEPT' as const, groups: [STAFF] }
    assert.equal(isInAudience(audience, [USERS, STAFF]), false)
    assert.equal(isInAudience(audience, [USERS]), true)
    assert.equal(isInAudience({ mode: 'EXCEPT', groups: [] }, [STAFF]), true)
  })
})

describe('hasAudience', () => {
  test('is false only when nobody can be in it', () => {
    assert.equal(hasAudience({ mode: 'ALL', groups: [] }), true)
    assert.equal(hasAudience({ mode: 'EXCEPT', groups: [STAFF] }), true)
    assert.equal(hasAudience({ mode: 'ONLY', groups: [STAFF] }), true)
    assert.equal(hasAudience({ mode: 'ONLY', groups: [] }), false)
    assert.equal(hasAudience({ mode: 'NONE', groups: [] }), false)
  })
})
