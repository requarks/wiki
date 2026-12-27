/**
 * Finding the one file in the form `curl -F "file=@report.pdf"` sends.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { singleFileOf } from './multipart.ts'

const BOUNDARY = '------------------------d74496d66958873e'
const TYPE = `multipart/form-data; boundary=${BOUNDARY}`

function part(filename: string | null, data: string | Buffer): Buffer {
  const name = filename === null ? '' : `; filename="${filename}"`
  return Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"${name}\r\nContent-Type: application/octet-stream\r\n\r\n`
    ),
    Buffer.from(data as string),
    Buffer.from('\r\n')
  ])
}

function form(...parts: Buffer[]): Buffer {
  return Buffer.concat([...parts, Buffer.from(`--${BOUNDARY}--\r\n`)])
}

describe('singleFileOf', () => {
  test('gives the bytes back exactly, line breaks and dashes at their ends included', () => {
    for (const data of [
      Buffer.from([0, 13, 10, 13, 10, 45, 45, 255, 13, 10]),
      Buffer.from(`\r\n--${BOUNDARY.slice(0, -1)}`),
      Buffer.alloc(0)
    ]) {
      const file = singleFileOf(TYPE, form(part('dump.bin', data)))
      assert.equal(file?.name, 'dump.bin')
      assert.deepEqual(file?.data, data)
    }
  })

  test('reads a name as each version of curl writes it', () => {
    const nameOf = (filename: string) => singleFileOf(TYPE, form(part(filename, 'x')))?.name
    assert.equal(nameOf('rapport é漢.txt'), 'rapport é漢.txt')
    assert.equal(nameOf('a; b.txt'), 'a; b.txt')
    assert.equal(nameOf('a%22b.txt'), 'a"b.txt')
    assert.equal(nameOf('a\\"b\\\\c.txt'), 'a"b\\c.txt')
  })

  test('takes a quoted boundary', () => {
    const type = `multipart/form-data; boundary="${BOUNDARY}"`
    assert.equal(singleFileOf(type, form(part('a.txt', 'x')))?.name, 'a.txt')
  })

  test('refuses anything but one named file', () => {
    assert.equal(singleFileOf(TYPE, form(part('a.txt', 'x'), part('b.txt', 'y'))), null)
    assert.equal(singleFileOf(TYPE, form(part(null, 'x'))), null)
    assert.equal(singleFileOf(TYPE, form(part('', 'x'))), null)
    assert.equal(singleFileOf(TYPE, form()), null)
    assert.equal(singleFileOf(TYPE, part('a.txt', 'cut short')), null)
    assert.equal(singleFileOf(TYPE, Buffer.from('hello')), null)
    assert.equal(singleFileOf(TYPE, Buffer.alloc(0)), null)
    assert.equal(singleFileOf('multipart/form-data', form(part('a.txt', 'x'))), null)
  })
})
