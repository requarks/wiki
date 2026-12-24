/**
 * What an icon body from upstream may hold, since it is drawn into pages after they were sanitized;
 * and that the rules it shares with uploaded SVGs still leave those what they are meant to keep.
 *
 * `npm test` from `backend/`.
 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { sanitizeIconBody, sanitizeSvg } from './images.ts'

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
