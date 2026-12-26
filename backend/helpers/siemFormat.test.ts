import assert from 'node:assert/strict'
import { test } from 'node:test'
import { epochMs, plainIp, toCef, toEcs, toLeef, toSiemEvent, toSyslog } from './siemFormat.ts'

const context = { host: 'wiki.example.com', version: '3.0.0' }
const entry = {
  id: '0b6f3c1e-0000-4000-8000-000000000001',
  ts: '2026-12-26T10:00:00.123Z',
  kind: 'page',
  action: 'createPage',
  clientIP: '::ffff:203.0.113.9',
  userId: '0b6f3c1e-0000-4000-8000-000000000002',
  meta: {
    title: 'a=b|c\\d\nCEF:0|forged',
    actor: { name: 'Ana', email: 'ana@example.com', ip: '203.0.113.9' }
  }
}
const event = toSiemEvent(entry, context)

test('an event carries the actor once, beside the meta', () => {
  assert.deepEqual(event.actor, { id: entry.userId, name: 'Ana', email: 'ana@example.com' })
  assert.deepEqual(event.meta, { title: entry.meta.title })
  assert.equal(event.message, 'page/createPage by Ana <ana@example.com> from 203.0.113.9')
  assert.equal(epochMs(event), Date.UTC(2026, 11, 26, 10, 0, 0, 123))
})

test('an entry nobody was signed in for is anonymous', () => {
  const anonymous = toSiemEvent({ ...entry, userId: null, clientIP: '', meta: {} }, context)
  assert.deepEqual(anonymous.actor, { id: null, name: null, email: null })
  assert.equal(anonymous.message, 'page/createPage by anonymous')
})

test('a meta too large for a field is left out', () => {
  const large = toSiemEvent({ ...entry, meta: { ids: 'x'.repeat(40_000) } }, context)
  assert.deepEqual(large.meta, { truncated: true })
})

test('only an address is an address', () => {
  assert.equal(plainIp('::ffff:10.0.0.1'), '10.0.0.1')
  assert.equal(plainIp('2001:db8::1'), '2001:db8::1')
  assert.equal(plainIp('cli'), '')
})

test('ECS leaves out a source address it does not have', () => {
  assert.deepEqual(toEcs(event).source, { ip: '203.0.113.9' })
  assert.equal('source' in toEcs({ ...event, clientIP: '' }), false)
  assert.equal(typeof toEcs(event).wikijs.audit.details, 'string')
})

test('CEF escapes what would start another field or record', () => {
  const hostile = toCef({
    ...event,
    action: 'a|b\\c',
    actor: { id: null, name: null, email: 'x=1 suser=root\nCEF:0|forged' }
  })
  assert.equal(hostile.split('\n').length, 1)
  assert.ok(hostile.startsWith('CEF:0|Requarks|Wiki.js|3.0.0|a\\|b\\\\c|'))
  assert.ok(hostile.includes('suser=x\\=1 suser\\=root CEF:0|forged'))
})

test('CEF puts an IPv6 address in a field that takes one', () => {
  const cef = toCef({ ...event, clientIP: '2001:db8::1' })
  assert.ok(cef.includes(' c6a2=2001:db8::1 '))
  assert.equal(cef.includes(' src='), false)
})

test('LEEF keeps a tab or a line break in a value from ending it', () => {
  const leef = toLeef({ ...event, actor: { id: null, name: 'a\tsrc=1.1.1.1\nb', email: null } })
  assert.equal(leef.split('\n').length, 1)
  assert.ok(leef.split('\t').includes('usrName=a src=1.1.1.1 b'))
})

test('syslog messages are RFC 5424, on one line', () => {
  const message = toSyslog({ ...event, host: 'my wiki' }, { format: 'json', facility: 13 })
  assert.ok(
    message.startsWith('<110>1 2026-12-26T10:00:00.123Z mywiki wikijs - createPage - {"id":')
  )
  assert.equal(message.split('\n').length, 1)
  assert.ok(toSyslog({ ...event, host: '' }, { format: 'cef', facility: 16 }).startsWith('<134>1 '))
})
