/**
 * Run with `npm test`. Covers the thumbnail made of a PDF's first page, and that a file which cannot be
 * drawn, or is built to exhaust the server, ends as no thumbnail rather than as an error.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { makePdfThumbnail } from './pdf.ts'

/** A PDF of one page, with Helvetica as `F1`, which is not embedded. */
function makePdf({
  width = 595,
  height = 842,
  content,
  isDeflated = false
}: {
  width?: number
  height?: number
  content: Buffer
  isDeflated?: boolean
}): Buffer {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>`,
    Buffer.concat([
      Buffer.from(
        `<</Length ${content.length}${isDeflated ? '/Filter/FlateDecode' : ''}>>stream\n`
      ),
      content,
      Buffer.from('\nendstream')
    ]),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'
  ]
  const parts: Buffer[] = [Buffer.from('%PDF-1.5\n')]
  const offsets: number[] = []
  let length = parts[0].length
  const push = (part: Buffer) => {
    parts.push(part)
    length += part.length
  }
  for (const [index, object] of objects.entries()) {
    offsets.push(length)
    push(
      Buffer.concat([
        Buffer.from(`${index + 1} 0 obj\n`),
        Buffer.from(object),
        Buffer.from('\nendobj\n')
      ])
    )
  }
  const start = length
  const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`
    )
  )
  return Buffer.concat(parts)
}

// -> Sharp is an optional dependency, so an install that skipped it has nothing to test here
const specifier = 'sharp'
const sharp: any = await import(specifier).then(
  (m) => m.default,
  () => null
)

describe('makePdfThumbnail', { skip: !sharp && 'Sharp is not installed' }, () => {
  let previous: unknown
  const messages: string[] = []

  before(() => {
    previous = (globalThis as any).WIKI
    ;(globalThis as any).WIKI = {
      logger: { debug: (message: string) => messages.push(message), warn() {} },
      models: {
        extensions: {
          getDefinition: (key: string) => ({ key }),
          isInstalled: async () => true,
          noteLoadFailure() {},
          hasLoadFailed: () => false
        }
      }
    }
  })

  after(() => {
    ;(globalThis as any).WIKI = previous
  })

  /** The color in the middle of a thumbnail's top and bottom edges. */
  async function edgesOf(thumbnail: Buffer) {
    const { data, info } = await sharp(thumbnail)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const at = (y: number) => {
      const start = (y * info.width + info.width / 2) * info.channels
      return [...data.subarray(start, start + 3)].map((value) => Math.round(value / 255))
    }
    return { width: info.width, height: info.height, top: at(4), bottom: at(info.height - 5) }
  }

  test('shows the top of the first page', async () => {
    // -> A red band over the top 100 points of the page, on white
    const thumbnail = await makePdfThumbnail(
      makePdf({ content: Buffer.from('1 0 0 rg 0 742 595 100 re f') }),
      320,
      200
    )
    assert.ok(thumbnail)
    assert.deepEqual(await edgesOf(thumbnail), {
      width: 320,
      height: 200,
      top: [1, 0, 0],
      bottom: [1, 1, 1]
    })
  })

  test('draws text in a standard font the file does not embed', async () => {
    const content = Buffer.from('BT /F1 48 Tf 60 700 Td (Title) Tj ET')
    assert.ok(await makePdfThumbnail(makePdf({ content }), 320, 200))
  })

  test('fills the thumbnail regardless of what size the page claims', async () => {
    for (const [width, height] of [
      [200000, 200000],
      [20, 14400],
      [14400, 20]
    ]) {
      const content = Buffer.from(`0 0 1 rg 0 0 ${width} ${height} re f`)
      const thumbnail = await makePdfThumbnail(makePdf({ width, height, content }), 320, 200)
      assert.ok(thumbnail)
      const { width: madeWidth, height: madeHeight } = await edgesOf(thumbnail)
      assert.deepEqual([madeWidth, madeHeight], [320, 200], `${width} x ${height}`)
    }
  })

  test('makes none of a blank page or of a file that is not a PDF', async () => {
    assert.equal(await makePdfThumbnail(makePdf({ content: Buffer.from('') }), 320, 200), null)
    assert.equal(await makePdfThumbnail(Buffer.from('%PDF-1.4 garbage'), 320, 200), null)
  })

  test('gives up on a file that unpacks into too much memory, and draws the next', async () => {
    // -> A gigabyte of spaces, in a megabyte
    const bomb = makePdf({ content: deflateSync(Buffer.alloc(1024 ** 3, 32)), isDeflated: true })
    messages.length = 0
    const content = Buffer.from('0 0 595 842 re f')
    const [refused, drawn] = await Promise.all([
      makePdfThumbnail(bomb, 320, 200),
      makePdfThumbnail(makePdf({ content }), 320, 200)
    ])
    assert.equal(refused, null)
    assert.equal(messages.length, 1)
    assert.ok(drawn)
  })

  test('gives up on a file that takes too long', async () => {
    const lines = Array.from(
      { length: 1_000_000 },
      (_, i) => `${i % 595} 0 m ${(i * 7) % 595} 842 l S`
    )
    messages.length = 0
    assert.equal(
      await makePdfThumbnail(makePdf({ content: Buffer.from(lines.join('\n')) }), 320, 200),
      null
    )
    assert.match(messages[0], /longer than/)
  })
})
