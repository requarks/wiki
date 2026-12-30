/**
 * What a limit on a client counts, for the address it came from.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { rateLimitAddress } from './network.ts'

describe('rateLimitAddress', () => {
  test('counts an IPv4 address on its own', () => {
    assert.equal(rateLimitAddress('203.0.113.4'), '203.0.113.4')
  })

  test('counts an IPv6 address by its /64, however it is written', () => {
    const key = '2001:db8:1:2::/64'
    assert.equal(rateLimitAddress('2001:db8:1:2::1'), key)
    assert.equal(rateLimitAddress('2001:db8:1:2:ffff:ffff:ffff:ffff'), key)
    assert.equal(rateLimitAddress('2001:0DB8:0001:0002:0:0:0:9'), key)
    assert.notEqual(rateLimitAddress('2001:db8:1:3::1'), key)
    assert.equal(rateLimitAddress('fe80::1%eth0'), 'fe80:0:0:0::/64')
  })

  test('counts an IPv4 client of a dual-stack listener on its own', () => {
    assert.equal(rateLimitAddress('::ffff:203.0.113.4'), '203.0.113.4')
    assert.equal(rateLimitAddress('::ffff:cb00:7105'), '203.0.113.5')
  })

  test('leaves anything that is not an address as it is', () => {
    assert.equal(rateLimitAddress('unknown'), 'unknown')
    assert.equal(rateLimitAddress(''), '')
  })
})
