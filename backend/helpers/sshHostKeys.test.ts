/**
 * What an administrator may type as a storage target's known host keys, and which server each line
 * counts for. The hashed name and the fingerprints are `ssh-keygen`'s own output for these keys.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  formatKnownHosts,
  hostKeyAlgorithms,
  knownHostKeysFor,
  parseKnownHosts,
  sshEndpoint,
  sshFingerprint,
  sshHostKeyFrom,
  sshHostLabel
} from './sshHostKeys.ts'

const ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIJRysus5HfvYVa7UWCikmsajpJzHol+BBqF1aKQSD3r'
const ECDSA =
  'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBJHzDxaVXOT2G4RAl19RNbnYR0dBHsseziHIFXRL+BhuQ4mAaITMmMQx2u8cI4MYoQ97mFlqdq43bSN/mzEoJ70='
const HASHED = '|1|qkHa8cPjN/rt/1d+NI6o5Rq7J64=|oVd+WLfIqZfdVahHuQisZVA93Bw='

const server = sshEndpoint('git.example.com', 22)
const custom = sshEndpoint('git.example.com', 2222)

describe('knownHostKeysFor', () => {
  const found: Record<string, [string, typeof server]> = {
    'a key on its own': [ED25519, server],
    'a key on its own with a comment': [`${ED25519} root@server`, server],
    'a named line': [`git.example.com ${ED25519}`, server],
    'a line naming several hosts': [`other.example.com,git.example.com ${ED25519}`, server],
    'a line in another case': [`Git.Example.COM ${ED25519}`, server],
    'a line with a port': [`[git.example.com]:2222 ${ED25519}`, custom],
    'a line without the port': [`git.example.com ${ED25519}`, custom],
    'a hashed line': [`${HASHED} ${ED25519}`, server],
    'a line among comments': [
      `# git.example.com:22 SSH-2.0\r\n\r\ngit.example.com ${ED25519}\r\n`,
      server
    ]
  }
  for (const [name, [text, endpoint]] of Object.entries(found)) {
    test(`takes ${name}`, () => {
      const keys = knownHostKeysFor(text, endpoint)
      assert.deepEqual(
        keys.map(({ type, key }) => `${type} ${key}`),
        [ED25519]
      )
    })
  }

  const ignored: Record<string, [string, typeof server]> = {
    'another host': [`example.com ${ED25519}`, server],
    'another port': [`[git.example.com]:2222 ${ED25519}`, server],
    'another hashed host': [`${HASHED} ${ED25519}`, sshEndpoint('example.com', 22)]
  }
  for (const [name, [text, endpoint]] of Object.entries(ignored)) {
    test(`leaves out ${name}`, () => {
      assert.deepEqual(knownHostKeysFor(text, endpoint), [])
    })
  }
})

describe('parseKnownHosts', () => {
  const [type, key] = ED25519.split(' ')
  const refused: Record<string, string> = {
    'a marker': `@cert-authority *.example.com ${ED25519}`,
    'a pattern': `*.example.com ${ED25519}`,
    'a fingerprint': 'SHA256:uNiVztksCsDhcc0u9e8BrDJhfYXCH1sRSnnNYCqFs4s',
    'a private key': '-----BEGIN OPENSSH PRIVATE KEY-----',
    'a truncated key': `git.example.com ${type} ${key.slice(0, 12)}`,
    'a key of another type than it says': `git.example.com ssh-rsa ${key}`
  }
  for (const [name, text] of Object.entries(refused)) {
    test(`refuses ${name}, saying where`, () => {
      assert.throws(() => parseKnownHosts(`# a comment\n${text}`), /line 2/)
    })
  }
})

test('sshEndpoint refuses a host that would not be one name in a file', () => {
  for (const host of ['', 'a b', 'a,b', 'a\nb', "a'b", 'a*', '$(id)']) {
    assert.throws(() => sshEndpoint(host, 22), /not a valid host name/)
  }
  assert.equal(sshHostLabel(sshEndpoint('[2001:DB8::1]', 22)), '2001:db8::1')
  assert.equal(sshHostLabel(sshEndpoint('[2001:db8::1]', 2222)), '[2001:db8::1]:2222')
})

test('a key written out reads back the same', () => {
  const keys = knownHostKeysFor(`${ED25519}\n${ECDSA}`, custom)
  assert.equal(keys.length, 2)
  assert.deepEqual(knownHostKeysFor(formatKnownHosts(custom, keys), custom), keys)
})

test('sshFingerprint is the one ssh-keygen prints', () => {
  const [entry] = parseKnownHosts(ED25519)
  assert.equal(sshFingerprint(entry), 'SHA256:qe6S4EP6DzXhqAbz3sCV+tVZv/DMSl6/KAsowG75PIc')
  assert.equal(sshHostKeyFrom(Buffer.from('not a key at all')), null)
})

test('hostKeyAlgorithms puts what is known first and leaves nothing out', () => {
  const known = hostKeyAlgorithms(parseKnownHosts(ECDSA))
  assert.equal(known[0], 'ecdsa-sha2-nistp256')
  assert.deepEqual(known.toSorted(), hostKeyAlgorithms([]).toSorted())
})
