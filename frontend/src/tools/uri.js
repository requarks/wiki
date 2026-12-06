/**
 * Percent-encoding and URI parsing, for the URI tool (`ToolUri.vue`).
 *
 * Three ways of encoding, since they are three different questions: `encodeURIComponent` (a value to
 * put inside a URI), `encodeURI` (a whole URI, its delimiters left alone) and RFC 3986's strict form,
 * which leaves only the unreserved characters as they are -- what a signature base string or a
 * canonical request is built from, where `encodeURIComponent` leaving `!'()*` alone is the bug.
 *
 * Parsing is the browser's `URL`, i.e. the WHATWG URL Standard: what the wiki's readers' browsers
 * will actually make of an address, normalisation included.
 */

import { domainToUnicode } from './punycode'

/** The unreserved characters of RFC 3986 section 2.3. */
const UNRESERVED = /^[A-Za-z0-9\-._~]$/

/** The ports a special scheme implies, which `URL` drops from `port` when they are written. */
const DEFAULT_PORTS = { http: '80', https: '443', ws: '80', wss: '443', ftp: '21' }

/**
 * Text percent-encoded as UTF-8. `plus` writes a space as `+`, the form encoding of
 * `application/x-www-form-urlencoded`; it is not offered for `uri`, which leaves a literal `+` alone
 * and so could not be told apart from an encoded space.
 *
 * @param {'component' | 'uri' | 'strict'} mode
 * @returns {{ value: string } | { error: 'surrogate' }}
 */
export function percentEncode(text, mode, { plus = false } = {}) {
  // -> A lone surrogate has no UTF-8 encoding; `encodeURIComponent` throws on one
  if (!text.isWellFormed()) {
    return { error: 'surrogate' }
  }
  let value
  if (mode === 'component') {
    value = encodeURIComponent(text)
  } else if (mode === 'uri') {
    value = encodeURI(text)
  } else {
    value = ''
    for (const byte of new TextEncoder().encode(text)) {
      const char = String.fromCharCode(byte)
      value +=
        byte < 128 && UNRESERVED.test(char)
          ? char
          : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
    }
  }
  if (plus && mode !== 'uri') {
    value = value.replaceAll('%20', '+')
  }
  return { value }
}

/**
 * Percent-encoded text back to what it encodes, the escapes read as UTF-8 bytes. `plus` reads `+` as
 * a space. Unlike `decodeURIComponent`, the error says where: the position of a `%` not followed by
 * two hexadecimal digits, or that the bytes are not UTF-8.
 *
 * @returns {{ value: string } | { error: 'escape', position: number, text: string } | { error: 'utf8' }}
 */
export function percentDecode(text, { plus = false } = {}) {
  const encoder = new TextEncoder()
  const bytes = []
  for (let index = 0; index < text.length;) {
    const char = text[index]
    if (char === '%') {
      const hex = text.slice(index + 1, index + 3)
      if (!/^[0-9a-f]{2}$/i.test(hex)) {
        return { error: 'escape', position: index + 1, text: text.slice(index, index + 3) }
      }
      bytes.push(Number.parseInt(hex, 16))
      index += 3
    } else if (char === '+' && plus) {
      bytes.push(32)
      index++
    } else {
      const whole = String.fromCodePoint(text.codePointAt(index))
      bytes.push(...encoder.encode(whole))
      index += whole.length
    }
  }
  try {
    return { value: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)) }
  } catch {
    return { error: 'utf8' }
  }
}

/** Percent-decoded where that works, else as it is: a path holding a stray `%` still shows. */
function decodedOrRaw(text) {
  const decoded = percentDecode(text)
  return decoded.error ? text : decoded.value
}

/**
 * A URI's parts, as the browser parses it. Null for anything `URL` refuses, which includes every
 * relative reference: there is no base to resolve it against.
 */
export function parseUri(input) {
  let url
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  const scheme = url.protocol.slice(0, -1)
  const unicodeHost = url.hostname ? domainToUnicode(url.hostname) : null
  return {
    scheme,
    username: url.username,
    password: url.password,
    host: url.hostname,
    // -> Only where it differs: most hosts are ASCII already
    unicodeHost: unicodeHost && unicodeHost !== url.hostname ? unicodeHost : '',
    port: url.port,
    defaultPort: url.port === '' ? (DEFAULT_PORTS[scheme] ?? '') : '',
    path: url.pathname,
    decodedPath: decodedOrRaw(url.pathname),
    query: url.search.slice(1),
    params: [...url.searchParams],
    fragment: url.hash.slice(1),
    decodedFragment: decodedOrRaw(url.hash.slice(1)),
    // -> `URL` answers the string "null" for a scheme with no origin, such as `mailto`
    origin: url.origin === 'null' ? '' : url.origin,
    href: url.href
  }
}
