/**
 * Structured Field Values for HTTP (RFC 9651), parsed and serialized by the algorithms of its §4.2
 * and §4.1, step for step, for the Structured Fields tool (`ToolStructuredFields.vue`).
 *
 * The data model, as returned:
 * - a bare item is `{ type, value }`, `type` one of `integer`, `decimal`, `string`, `token`,
 *   `binary` (value a Uint8Array), `boolean`, `date` (value whole seconds) or `displayString`
 * - an item is `{ kind: 'item', bare, params }`
 * - an inner list is `{ kind: 'innerList', items, params }`
 * - parameters and dictionaries are arrays of `[key, value]` pairs, in order, where a repeated key
 *   overwrites the value in the place it first had (§4.2.2, §4.2.3.2)
 */

import { bytesToBase64 } from './asn1'

export class SfvError extends Error {
  /**
   * @param {string} code A key under `tools.structuredFields.error`.
   * @param {number} position The character the parser had reached.
   */
  constructor(code, position) {
    super(`${code} at ${position}`)
    this.code = code
    this.position = position
  }
}

const DIGIT = /^[0-9]$/
const ALPHA = /^[A-Za-z]$/
const LCALPHA = /^[a-z]$/
const KEY_CHAR = /^[a-z0-9_\-.*]$/
const TCHAR = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]$/
const BASE64_CHAR = /^[A-Za-z0-9+/=]$/
const LCHEX = /^[0-9a-f]$/

// PARSING

class Parser {
  constructor(input) {
    this.input = input
    this.pos = 0
  }

  get empty() {
    return this.pos >= this.input.length
  }

  peek() {
    return this.input[this.pos]
  }

  consume() {
    return this.input[this.pos++]
  }

  fail(code) {
    throw new SfvError(code, this.pos)
  }

  discardSp() {
    while (this.peek() === ' ') this.pos++
  }

  discardOws() {
    while (this.peek() === ' ' || this.peek() === '\t') this.pos++
  }

  // §4.2.1
  parseList() {
    const members = []
    while (!this.empty) {
      members.push(this.parseItemOrInnerList())
      this.discardOws()
      if (this.empty) return members
      if (this.consume() !== ',') {
        this.pos--
        this.fail('expectedComma')
      }
      this.discardOws()
      if (this.empty) this.fail('trailingComma')
    }
    return members
  }

  // §4.2.1.1
  parseItemOrInnerList() {
    return this.peek() === '(' ? this.parseInnerList() : this.parseItem()
  }

  // §4.2.1.2
  parseInnerList() {
    this.consume()
    const items = []
    while (!this.empty) {
      this.discardSp()
      if (this.peek() === ')') {
        this.consume()
        return { kind: 'innerList', items, params: this.parseParameters() }
      }
      items.push(this.parseItem())
      if (this.peek() !== ' ' && this.peek() !== ')') {
        this.fail(this.empty ? 'unterminatedInnerList' : 'expectedSpaceOrParen')
      }
    }
    return this.fail('unterminatedInnerList')
  }

  // §4.2.2
  parseDictionary() {
    const dictionary = []
    while (!this.empty) {
      const key = this.parseKey()
      let member
      if (this.peek() === '=') {
        this.consume()
        member = this.parseItemOrInnerList()
      } else {
        member = {
          kind: 'item',
          bare: { type: 'boolean', value: true },
          params: this.parseParameters()
        }
      }
      setOrdered(dictionary, key, member)
      this.discardOws()
      if (this.empty) return dictionary
      if (this.consume() !== ',') {
        this.pos--
        this.fail('expectedComma')
      }
      this.discardOws()
      if (this.empty) this.fail('trailingComma')
    }
    return dictionary
  }

  // §4.2.3
  parseItem() {
    const bare = this.parseBareItem()
    return { kind: 'item', bare, params: this.parseParameters() }
  }

  // §4.2.3.1
  parseBareItem() {
    const char = this.peek()
    if (char === '-' || DIGIT.test(char ?? '')) return this.parseIntegerOrDecimal()
    if (char === '"') return this.parseString()
    if (char === '*' || ALPHA.test(char ?? '')) return this.parseToken()
    if (char === ':') return this.parseByteSequence()
    if (char === '?') return this.parseBoolean()
    if (char === '@') return this.parseDate()
    if (char === '%') return this.parseDisplayString()
    return this.fail(this.empty ? 'expectedItem' : 'unexpectedChar')
  }

  // §4.2.3.2
  parseParameters() {
    const params = []
    while (!this.empty && this.peek() === ';') {
      this.consume()
      this.discardSp()
      const key = this.parseKey()
      let value = { type: 'boolean', value: true }
      if (this.peek() === '=') {
        this.consume()
        value = this.parseBareItem()
      }
      setOrdered(params, key, value)
    }
    return params
  }

  // §4.2.3.3
  parseKey() {
    const first = this.peek() ?? ''
    if (!LCALPHA.test(first) && first !== '*') this.fail('invalidKey')
    let key = ''
    while (!this.empty && KEY_CHAR.test(this.peek())) {
      key += this.consume()
    }
    return key
  }

  // §4.2.4
  parseIntegerOrDecimal() {
    let type = 'integer'
    let sign = 1
    let number = ''
    if (this.peek() === '-') {
      this.consume()
      sign = -1
    }
    if (this.empty) this.fail('emptyNumber')
    if (!DIGIT.test(this.peek())) this.fail('expectedDigit')
    while (!this.empty) {
      const char = this.consume()
      if (DIGIT.test(char)) {
        number += char
      } else if (type === 'integer' && char === '.') {
        if (number.length > 12) {
          this.pos--
          this.fail('decimalTooLong')
        }
        number += char
        type = 'decimal'
      } else {
        this.pos--
        break
      }
      if (type === 'integer' && number.length > 15) this.fail('integerTooLong')
      if (type === 'decimal' && number.length > 16) this.fail('decimalTooLong')
    }
    if (type === 'integer') {
      return { type, value: sign * Number.parseInt(number, 10) }
    }
    if (number.endsWith('.')) this.fail('decimalNoFraction')
    if (number.length - number.indexOf('.') - 1 > 3) this.fail('decimalFraction')
    return { type, value: sign * Number.parseFloat(number) }
  }

  // §4.2.5
  parseString() {
    this.consume()
    let output = ''
    while (!this.empty) {
      const char = this.consume()
      if (char === '\\') {
        if (this.empty) this.fail('unterminatedString')
        const next = this.consume()
        if (next !== '"' && next !== '\\') {
          this.pos--
          this.fail('invalidEscape')
        }
        output += next
      } else if (char === '"') {
        return { type: 'string', value: output }
      } else if (char < ' ' || char > '~') {
        this.pos--
        this.fail('invalidStringChar')
      } else {
        output += char
      }
    }
    return this.fail('unterminatedString')
  }

  // §4.2.6
  parseToken() {
    let output = ''
    while (!this.empty) {
      const char = this.peek()
      if (!TCHAR.test(char) && char !== ':' && char !== '/') break
      output += this.consume()
    }
    return { type: 'token', value: output }
  }

  // §4.2.7
  parseByteSequence() {
    this.consume()
    const end = this.input.indexOf(':', this.pos)
    if (end < 0) this.fail('unterminatedBinary')
    const content = this.input.slice(this.pos, end)
    for (let i = 0; i < content.length; i++) {
      if (!BASE64_CHAR.test(content[i])) {
        this.pos += i
        this.fail('invalidBase64')
      }
    }
    const start = this.pos
    this.pos = end + 1
    // -> Padding is synthesized where it is missing, as the RFC asks parsers to tolerate
    const unpadded = content.replace(/=+$/, '')
    if (unpadded.includes('=') || unpadded.length % 4 === 1) {
      throw new SfvError('invalidBase64', start)
    }
    try {
      return { type: 'binary', value: Uint8Array.from(atob(unpadded), (c) => c.charCodeAt(0)) }
    } catch {
      throw new SfvError('invalidBase64', start)
    }
  }

  // §4.2.8
  parseBoolean() {
    this.consume()
    const char = this.consume()
    if (char === '1') return { type: 'boolean', value: true }
    if (char === '0') return { type: 'boolean', value: false }
    this.pos--
    return this.fail('invalidBoolean')
  }

  // §4.2.9
  parseDate() {
    this.consume()
    const start = this.pos
    const number = this.parseIntegerOrDecimal()
    if (number.type === 'decimal') {
      throw new SfvError('dateDecimal', start)
    }
    return { type: 'date', value: number.value }
  }

  // §4.2.10
  parseDisplayString() {
    this.consume()
    if (this.peek() !== '"') this.fail('expectedQuote')
    this.consume()
    const bytes = []
    while (!this.empty) {
      const char = this.consume()
      if (char < ' ' || char > '~') {
        this.pos--
        this.fail('invalidStringChar')
      }
      if (char === '%') {
        const hex = this.input.slice(this.pos, this.pos + 2)
        if (hex.length < 2 || !LCHEX.test(hex[0]) || !LCHEX.test(hex[1]))
          this.fail('invalidPercent')
        this.pos += 2
        bytes.push(Number.parseInt(hex, 16))
      } else if (char === '"') {
        try {
          return {
            type: 'displayString',
            value: new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
          }
        } catch {
          this.pos--
          return this.fail('invalidUtf8')
        }
      } else {
        bytes.push(char.charCodeAt(0))
      }
    }
    return this.fail('unterminatedString')
  }
}

function setOrdered(pairs, key, value) {
  const existing = pairs.find((pair) => pair[0] === key)
  if (existing) {
    existing[1] = value
  } else {
    pairs.push([key, value])
  }
}

/**
 * A field value of the given top-level type (§4.2): `list`, `dictionary` or `item`.
 *
 * @throws {SfvError}
 */
export function parseField(input, type) {
  for (let i = 0; i < input.length; i++) {
    if (input.charCodeAt(i) > 0x7f) {
      throw new SfvError('nonAscii', i)
    }
  }
  const parser = new Parser(input)
  parser.discardSp()
  let output
  if (type === 'list') {
    output = parser.parseList()
  } else if (type === 'dictionary') {
    output = parser.parseDictionary()
  } else {
    output = parser.parseItem()
  }
  parser.discardSp()
  if (!parser.empty) {
    parser.fail('trailingCharacters')
  }
  return output
}

// SERIALIZING

function serializeKey(key) {
  return key
}

/** §4.1.5: rounded to three decimal places, half to even, never ending in a bare point. */
function serializeDecimal(value) {
  const scaled = value * 1000
  let rounded = Math.round(scaled)
  if (Math.abs(scaled % 1) === 0.5 && rounded % 2 !== 0) {
    rounded -= 1
  }
  const negative = rounded < 0
  const digits = String(Math.abs(rounded)).padStart(4, '0')
  const integer = digits.slice(0, -3)
  const fraction = digits.slice(-3).replace(/0+$/, '') || '0'
  return `${negative ? '-' : ''}${integer}.${fraction}`
}

function serializeDisplayString(value) {
  let output = '%"'
  for (const byte of new TextEncoder().encode(value)) {
    if (byte === 0x25 || byte === 0x22 || byte < 0x20 || byte > 0x7e) {
      output += `%${byte.toString(16).padStart(2, '0')}`
    } else {
      output += String.fromCharCode(byte)
    }
  }
  return `${output}"`
}

export function serializeBareItem(bare) {
  switch (bare.type) {
    case 'integer':
    case 'date':
      return `${bare.type === 'date' ? '@' : ''}${bare.value}`
    case 'decimal':
      return serializeDecimal(bare.value)
    case 'string':
      return `"${bare.value.replace(/[\\"]/g, (char) => `\\${char}`)}"`
    case 'token':
      return bare.value
    case 'binary':
      return `:${bytesToBase64(bare.value)}:`
    case 'boolean':
      return bare.value ? '?1' : '?0'
    default:
      return serializeDisplayString(bare.value)
  }
}

function serializeParams(params) {
  return params
    .map(([key, value]) =>
      value.type === 'boolean' && value.value === true
        ? `;${serializeKey(key)}`
        : `;${serializeKey(key)}=${serializeBareItem(value)}`
    )
    .join('')
}

function serializeMember(member) {
  if (member.kind === 'innerList') {
    return `(${member.items.map(serializeMember).join(' ')})${serializeParams(member.params)}`
  }
  return `${serializeBareItem(member.bare)}${serializeParams(member.params)}`
}

/** The canonical form of a parsed field (§4.1). Empty for an empty list or dictionary. */
export function serializeField(value, type) {
  if (type === 'list') {
    return value.map(serializeMember).join(', ')
  }
  if (type === 'dictionary') {
    return value
      .map(([key, member]) =>
        member.kind === 'item' && member.bare.type === 'boolean' && member.bare.value === true
          ? `${serializeKey(key)}${serializeParams(member.params)}`
          : `${serializeKey(key)}=${serializeMember(member)}`
      )
      .join(', ')
  }
  return serializeMember(value)
}

// TREE

/**
 * The parsed value as rows for a table: depth, a label (an index, a key or a parameter name), what
 * the row is (`item`, `innerList` or `param`), the bare type, and the bare value as data.
 *
 * @returns {Array<{ depth: number, label: string, kind: string, type?: string, bare?: object }>}
 */
export function flattenField(value, type) {
  const rows = []
  const visitParams = (params, depth) => {
    for (const [key, bare] of params) {
      rows.push({ depth, label: `;${key}`, kind: 'param', type: bare.type, bare })
    }
  }
  const visitMember = (member, label, depth) => {
    if (member.kind === 'innerList') {
      rows.push({ depth, label, kind: 'innerList' })
      member.items.forEach((item, index) => visitMember(item, `[${index}]`, depth + 1))
      visitParams(member.params, depth + 1)
    } else {
      rows.push({ depth, label, kind: 'item', type: member.bare.type, bare: member.bare })
      visitParams(member.params, depth + 1)
    }
  }
  if (type === 'list') {
    value.forEach((member, index) => visitMember(member, `[${index}]`, 0))
  } else if (type === 'dictionary') {
    for (const [key, member] of value) {
      visitMember(member, key, 0)
    }
  } else {
    visitMember(value, '', 0)
  }
  return rows
}
