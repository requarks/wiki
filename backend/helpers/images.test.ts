/**
 * What an icon body from upstream may hold, since it is drawn into pages after they were sanitized;
 * and that the rules it shares with uploaded SVGs still leave those what they are meant to keep. Also
 * that an image Sharp cannot read is not taken for Sharp being broken.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import {
  detectImageMime,
  isImageEditingAvailable,
  makeImageRendition,
  makeImageThumbnail,
  resizeImageToSquareJpeg,
  sanitizeIconBody,
  sanitizeSvg
} from './images.ts'

const PATH = '<path fill="currentColor" d="M0 0h24v24H0z"/>'

describe('sanitizeIconBody', () => {
  const kept: Record<string, string> = {
    'a plain shape': PATH,
    'a gradient by fragment':
      '<defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path fill="url(#a)" d="M0 0"/>',
    'a clip path and a use':
      '<clipPath id="b"><path id="c" d="M0 0"/></clipPath><use href="#c" clip-path="url(#b)"/>',
    'an animation':
      '<circle cx="12" cy="12" r="0"><animate id="s" attributeName="r" begin="0;s.end+0.5s" dur="1s" values="0;11"/></circle>'
  }
  for (const [name, body] of Object.entries(kept)) {
    test(`keeps ${name} as it is`, () => {
      assert.deepEqual(sanitizeIconBody(body), { body, removed: false })
    })
  }

  const refused: Record<string, string> = {
    'a handler': '<animate onbegin="alert(1)" attributeName="x" dur="1s"/>',
    'a handler after a slash': '<animate/onbegin=alert(1) attributeName=x dur=1s />',
    'a handler against a quote': '<animate attributeName="x" dur="1s"onbegin="alert(1)"/>',
    'a handler in capitals': '<path ONCLICK="alert(1)" d="M0 0"/>',
    'an image': '<image/onerror=alert(1) href=x />',
    'markup past the end of the svg': '</svg><img/onerror=alert(1) src=x>',
    'a script': '<script>alert(1)</script>',
    'an encoded script link': '<a href="java&#115;cript:alert(1)"><path d="M0 0"/></a>',
    'an animated link': '<use href="#a"><set attributeName="href" to="javascript:alert(1)"/></use>',
    'a stylesheet': '<style>body{display:none}</style>',
    'an external use': '<use href="//evil.example/a.svg#b"/>',
    'an external paint': '<path fill="url( \'https://evil.example/a\')" d="M0 0"/>',
    'an external paint, escaped': '<path style="fill:u\\72l(https://evil.example/a)" d="M0 0"/>',
    'CDATA HTML reads as a comment':
      '<title><g><![CDATA[><img src=x onerror=alert(1)>]]></g></title>',
    'CDATA in a shape': '<g><![CDATA[><img src=x onerror=alert(1)>]]></g>',
    'a processing instruction': '<?xml-stylesheet href="https://evil.example/a.css"?>',
    'a doctype': '<!DOCTYPE svg [<!ENTITY a "alert(1)">]>',
    'HTML in a foreign object': '<foreignObject><iframe src="x"/></foreignObject>'
  }
  for (const [name, body] of Object.entries(refused)) {
    test(`takes out ${name}`, () => {
      const result = sanitizeIconBody(body + PATH)
      assert.equal(result.removed, true)
      assert.doesNotMatch(
        result.body,
        /alert|evil|<(?:a|style|img|image|iframe|script|title)\b|CDATA|display:none/i
      )
    })
  }

  test('is empty when nothing of it may stay', () => {
    assert.equal(sanitizeIconBody('<script>alert(1)</script>').body, '')
  })
})

describe('sanitizeSvg', () => {
  test('keeps the stylesheet, link and image an icon may not have', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[.a{fill:red}]]></style><a href="https://example.com"><image href="data:image/png;base64,AA=="/></a></svg>'
    assert.equal(sanitizeSvg(Buffer.from(svg))?.toString(), svg)
  })

  test('takes out handlers and script links', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><a href="java&#9;script:alert(1)"><path d="M0 0"/></a><script>alert(1)</script></svg>'
    assert.equal(
      sanitizeSvg(Buffer.from(svg))?.toString(),
      '<svg xmlns="http://www.w3.org/2000/svg"><a><path d="M0 0"/></a></svg>'
    )
  })
})

// -> Sharp is an optional dependency, so an install that skipped it has nothing to test here
const specifier = 'sharp'
const sharp: any = await import(specifier).then(
  (m) => m.default,
  () => null
)

describe('raster images', { skip: !sharp && 'Sharp is not installed' }, () => {
  let previous: unknown
  const loadFailures = new Set<string>()

  before(() => {
    previous = (globalThis as any).WIKI
    ;(globalThis as any).WIKI = {
      logger: { debug() {}, warn() {} },
      models: {
        extensions: {
          getDefinition: (key: string) => ({ key }),
          isInstalled: async () => true,
          noteLoadFailure: (name: string) => loadFailures.add(name),
          hasLoadFailed: () => loadFailures.has('sharp')
        }
      }
    }
  })

  after(() => {
    ;(globalThis as any).WIKI = previous
  })

  test('refuses a malformed image, and leaves image editing available', async () => {
    const malformed = Buffer.from('ffd8ffe000104a464946000101000001', 'hex')
    assert.equal(detectImageMime(malformed), 'image/jpeg')
    await assert.rejects(resizeImageToSquareJpeg(malformed, 180), {
      name: 'imageUnreadable',
      statusCode: 400
    })
    assert.equal(await isImageEditingAvailable(), true)
  })

  test('makes a square JPEG of a readable image', async () => {
    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: 'red' } })
      .png()
      .toBuffer()
    const resized = await resizeImageToSquareJpeg(png, 180)
    assert.ok(resized)
    const { format, width, height } = await sharp(resized).metadata()
    assert.deepEqual({ format, width, height }, { format: 'jpeg', width: 180, height: 180 })
  })

  /** A picture with enough in it that shrinking it is worth something. */
  const photo = (width: number, height: number) =>
    sharp({
      create: {
        width,
        height,
        channels: 3,
        background: 'gray',
        noise: { type: 'gaussian', mean: 128, sigma: 40 }
      }
    })

  test('shrinks an image whole, by its shorter side', async () => {
    for (const [width, height, expected] of [
      [1500, 1000, [720, 480]],
      [1000, 1500, [480, 720]]
    ] as const) {
      const rendition = await makeImageRendition(await photo(width, height).jpeg().toBuffer(), 480)
      assert.ok(rendition)
      const meta = await sharp(rendition).metadata()
      assert.equal(meta.format, 'webp')
      assert.deepEqual([meta.width, meta.height], expected)
    }
  })

  test('turns a photo the way its EXIF orientation says', async () => {
    const sideways = await photo(1500, 1000).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const rendition = await sharp(await makeImageRendition(sideways, 480)).metadata()
    assert.deepEqual([rendition.width, rendition.height], [480, 720])

    // -> Red on the left as stored, so along the top once turned
    const halves = await sharp({
      create: { width: 400, height: 400, channels: 3, background: 'blue' }
    })
      .composite([
        {
          input: { create: { width: 200, height: 400, channels: 3, background: 'red' } },
          left: 0,
          top: 0
        }
      ])
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer()
    const { data, info } = await sharp(await makeImageThumbnail(halves, 320, 200))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => {
      const start = (y * info.width + x) * info.channels
      return [...data.subarray(start, start + 3)].map((value) => Math.round(value / 255))
    }
    assert.deepEqual(at(20, 10), [1, 0, 0])
    assert.deepEqual(at(300, 10), [1, 0, 0])
    assert.deepEqual(at(20, 190), [0, 0, 1])
  })

  test('leaves alone an image that has no smaller copy worth serving', async () => {
    const small = await photo(600, 480).jpeg().toBuffer()
    assert.equal(await makeImageRendition(small, 480), null)

    const frames = await photo(600, 1200).raw().toBuffer()
    const animated = await sharp(frames, {
      raw: { width: 600, height: 1200, channels: 3, pageHeight: 600 }
    })
      .gif()
      .toBuffer()
    assert.equal((await sharp(animated).metadata()).pages, 2)
    assert.equal(await makeImageRendition(animated, 480), null)

    // -> An `acTL` chunk after the header (8 + 25 bytes) is what makes a PNG an animated one
    const png = await photo(600, 600).png().toBuffer()
    assert.ok(await makeImageRendition(png, 480))
    const acTL = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.alloc(12)])
    const apng = Buffer.concat([png.subarray(0, 33), acTL, png.subarray(33)])
    assert.equal(await makeImageRendition(apng, 480), null)

    const malformed = Buffer.from('ffd8ffe000104a464946000101000001', 'hex')
    assert.equal(await makeImageRendition(malformed, 480), null)
  })
})
