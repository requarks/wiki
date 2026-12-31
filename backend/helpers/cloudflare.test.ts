/**
 * What is accepted as Cloudflare's list of its own addresses: everybody on it is trusted.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { parseCloudflareRanges } from './cloudflare.ts'

const answer = (ipv4: any, ipv6: any) => ({ result: { ipv4_cidrs: ipv4, ipv6_cidrs: ipv6 } })

const V4 = ['173.245.48.0/20', '104.16.0.0/13']
const V6 = ['2400:cb00::/32', '2a06:98c0::/29']

describe('parseCloudflareRanges', () => {
  test('takes both families', () => {
    assert.deepEqual(parseCloudflareRanges(answer(V4, V6)), [...V4, ...V6])
  })

  test('refuses an answer that is not the list, or half of it', () => {
    for (const bad of [null, {}, { result: null }, answer([], V6), answer(V4, undefined)]) {
      assert.throws(() => parseCloudflareRanges(bad), JSON.stringify(bad))
    }
  })

  test('refuses the whole list over one entry nobody should be trusted at', () => {
    for (const entry of ['0.0.0.0/0', '1.0.0.0/4', '10.0.0.0/8', '104.16.0.1', 'evil', V6[0]]) {
      assert.throws(() => parseCloudflareRanges(answer([...V4, entry], V6)), entry)
    }
    for (const entry of ['::/0', '2000::/3', 'fd00::/16', V4[0]]) {
      assert.throws(() => parseCloudflareRanges(answer(V4, [...V6, entry])), entry)
    }
  })
})
