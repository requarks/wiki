/**
 * JSON minified and pretty-printed by its tokens, for the JSON Minifier (`ToolJsonMinify.vue`).
 *
 * Deliberately not `JSON.stringify(JSON.parse(text))`: a round trip through JavaScript values rounds
 * an integer past 2^53 (`12345678901234567890` comes back `12345678901234567000`), rewrites numbers
 * (`1.0` → `1`, `1E3` → `1000`), re-escapes strings and keeps only the last of two duplicate keys --
 * so a "minified" document would no longer be the same document. Here only the whitespace between
 * tokens changes; every number, string and key is copied as written.
 *
 * Both functions expect text that `JSON.parse` has already accepted, which is the validation.
 */

/** JSON's whitespace, and only it (RFC 8259 §2) -- a no-break space is not, and JSON.parse agrees. */
const WHITESPACE = new Set([' ', '\t', '\n', '\r'])

/**
 * The text's tokens in order, whitespace dropped: strings whole (escapes included), structural
 * characters one each, and numbers and literals as the runs between them.
 */
function tokens(text) {
  const out = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (WHITESPACE.has(ch)) {
      i++
    } else if (ch === '"') {
      let end = i + 1
      while (text[end] !== '"') {
        end += text[end] === '\\' ? 2 : 1
      }
      out.push(text.slice(i, end + 1))
      i = end + 1
    } else if ('{}[],:'.includes(ch)) {
      out.push(ch)
      i++
    } else {
      let end = i + 1
      while (end < text.length && !WHITESPACE.has(text[end]) && !'{}[],:"'.includes(text[end])) {
        end++
      }
      out.push(text.slice(i, end))
      i = end
    }
  }
  return out
}

export function minify(text) {
  return tokens(text).join('')
}

/**
 * Pretty-printed as `JSON.stringify(value, null, indent)` lays it out -- a member or element per line,
 * `": "` after a key, an empty object or array kept as `{}` / `[]` -- but with the tokens as written.
 */
export function prettify(text, indent) {
  const list = tokens(text)
  let depth = 0
  let out = ''
  const newline = () => '\n' + indent.repeat(depth)
  for (let i = 0; i < list.length; i++) {
    const token = list[i]
    if (token === '{' || token === '[') {
      const close = token === '{' ? '}' : ']'
      if (list[i + 1] === close) {
        out += token + close
        i++
      } else {
        depth++
        out += token + newline()
      }
    } else if (token === '}' || token === ']') {
      depth--
      out += newline() + token
    } else if (token === ',') {
      out += ',' + newline()
    } else if (token === ':') {
      out += ': '
    } else {
      out += token
    }
  }
  return out
}

/** UTF-8 length, which is what a file or a request body of this text weighs. */
export function byteLength(text) {
  return new TextEncoder().encode(text).length
}
