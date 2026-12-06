/**
 * DNS record work for the DNS record helper (`ToolDnsRecord.vue`): TXT character-strings, SPF and
 * DMARC records, and DS records from a DNSKEY.
 *
 * Everything is worked out from what is pasted. Nothing is looked up, so an SPF `include` is counted
 * as the one lookup it costs at this level and not followed.
 */

import { parseDotted } from './ipv4'
import { parseIpv6 } from './ipv6'
import { shaDigest } from './shaDigest'

const encoder = new TextEncoder()

// TXT

/** The most bytes one character-string holds (RFC 1035 §3.3). */
export const TXT_STRING_MAX = 255

/** A character-string in zone-file form: quoted, `"` and `\` escaped, control bytes as `\DDD`. */
function quote(str) {
  let escaped = ''
  for (const char of str) {
    const code = char.codePointAt(0)
    if (char === '"' || char === '\\') {
      escaped += `\\${char}`
    } else if (code < 0x20 || code === 0x7f) {
      escaped += `\\${String(code).padStart(3, '0')}`
    } else {
      escaped += char
    }
  }
  return `"${escaped}"`
}

/**
 * A long value cut into character-strings of at most 255 bytes, never inside a character -- a
 * multi-byte one is kept whole, so each string is valid UTF-8 on its own.
 *
 * @returns {{ strings: Array<{ text: string, bytes: number }>, presentation: string, bytes: number }}
 */
export function splitTxt(value) {
  const strings = []
  let text = ''
  let bytes = 0
  for (const char of value) {
    const size = encoder.encode(char).length
    if (bytes + size > TXT_STRING_MAX) {
      strings.push({ text, bytes })
      text = ''
      bytes = 0
    }
    text += char
    bytes += size
  }
  if (text || strings.length < 1) {
    strings.push({ text, bytes })
  }
  return {
    strings,
    presentation: strings.map((s) => quote(s.text)).join(' '),
    bytes: strings.reduce((sum, s) => sum + s.bytes, 0)
  }
}

/**
 * The value of a TXT record from its zone-file form: every quoted string, joined. What comes before
 * the first quote (owner, TTL, class, type), parentheses and comments are ignored.
 *
 * @returns {{ value: string, count: number } | { error: 'noStrings' | 'unterminated' }}
 */
export function joinTxt(input) {
  const bytes = []
  let count = 0
  let i = 0
  while (i < input.length) {
    const char = input[i]
    if (char === ';') {
      // -> A comment runs to the end of its line
      while (i < input.length && input[i] !== '\n') i++
      continue
    }
    if (char !== '"') {
      i++
      continue
    }
    i++
    let closed = false
    while (i < input.length) {
      const c = input[i]
      if (c === '"') {
        closed = true
        i++
        break
      }
      if (c === '\\') {
        const digits = /^\d{3}/.exec(input.slice(i + 1, i + 4))
        if (digits) {
          bytes.push(Number(digits[0]) & 0xff)
          i += 4
        } else {
          bytes.push(...encoder.encode(input[i + 1] ?? ''))
          i += 2
        }
        continue
      }
      // -> One code point at a time, so a character outside the BMP is encoded whole
      const point = String.fromCodePoint(input.codePointAt(i))
      bytes.push(...encoder.encode(point))
      i += point.length
    }
    if (!closed) {
      return { error: 'unterminated' }
    }
    count++
  }
  if (count < 1) {
    return { error: 'noStrings' }
  }
  return { value: new TextDecoder().decode(new Uint8Array(bytes)), count }
}

// SPF

/** The most DNS-querying terms an SPF check may evaluate (RFC 7208 §4.6.4). */
export const SPF_LOOKUP_LIMIT = 10

const QUALIFIERS = { '+': 'pass', '-': 'fail', '~': 'softfail', '?': 'neutral' }
const LOOKUP_MECHANISMS = new Set(['include', 'a', 'mx', 'ptr', 'exists'])
const DOMAIN = /^[^\s/]+$/

/** `/n` and `//n` after an `a` or `mx`, each within its family's size. */
function validCidr(text) {
  const match = /^(?:\/(\d{1,2}))?(?:\/\/(\d{1,3}))?$/.exec(text)
  return Boolean(match) && (match[1] ?? 0) <= 32 && (match[2] ?? 0) <= 128
}

function validIp(mechanism, value) {
  const [address, length, extra] = value.split('/')
  if (extra !== undefined) {
    return false
  }
  const v4 = mechanism === 'ip4'
  if ((v4 ? parseDotted(address) : parseIpv6(address)) === null) {
    return false
  }
  return length === undefined || (/^\d{1,3}$/.test(length) && Number(length) <= (v4 ? 32 : 128))
}

/**
 * An SPF record read term by term, with what is wrong or worth knowing about it.
 *
 * Issues are `{ level: 'error' | 'warning' | 'info', code, term? }`; `code` names a locale string.
 *
 * @returns {{ terms: Array<object>, lookups: number, issues: Array<object> }}
 */
export function parseSpf(record) {
  const issues = []
  const terms = []
  const words = record.trim().split(/\s+/).filter(Boolean)
  if (words.length < 1 || words[0].toLowerCase() !== 'v=spf1') {
    return { terms, lookups: 0, issues: [{ level: 'error', code: 'spfVersion' }] }
  }

  let lookups = 0
  let allAt = -1
  const seen = new Set()
  const modifiers = new Set()

  for (const word of words.slice(1)) {
    const lower = word.toLowerCase()
    if (seen.has(lower)) {
      issues.push({ level: 'warning', code: 'spfDuplicate', term: word })
    }
    seen.add(lower)

    // -> A modifier is `name=value`; a mechanism never holds `=` before a colon or slash
    const modifier = /^([a-z][a-z0-9_.-]*)=(.*)$/i.exec(word)
    if (modifier) {
      const name = modifier[1].toLowerCase()
      const known = name === 'redirect' || name === 'exp'
      if (known && modifiers.has(name)) {
        issues.push({ level: 'error', code: 'spfModifierTwice', term: word })
      }
      modifiers.add(name)
      if (known && !DOMAIN.test(modifier[2])) {
        issues.push({ level: 'error', code: 'spfMissingDomain', term: word })
      }
      if (!known) {
        issues.push({ level: 'info', code: 'spfUnknownModifier', term: word })
      }
      if (name === 'redirect') {
        lookups++
      }
      terms.push({
        text: word,
        type: 'modifier',
        name,
        value: modifier[2],
        lookup: name === 'redirect'
      })
      continue
    }

    const match = /^([+\-~?]?)([a-z0-9]+)(.*)$/i.exec(word)
    const qualifier = match?.[1] || '+'
    const mechanism = match?.[2].toLowerCase()
    const rest = match?.[3] ?? ''
    let valid = true
    switch (mechanism) {
      case 'all':
        valid = rest === ''
        break
      case 'include':
      case 'exists':
        valid = rest.startsWith(':') && DOMAIN.test(rest.slice(1))
        break
      case 'a':
      case 'mx': {
        const [, domain, cidr] = /^(?::([^/]+))?(.*)$/.exec(rest)
        valid = (domain === undefined || DOMAIN.test(domain)) && validCidr(cidr)
        break
      }
      case 'ptr':
        valid = rest === '' || (rest.startsWith(':') && DOMAIN.test(rest.slice(1)))
        break
      case 'ip4':
      case 'ip6':
        valid = rest.startsWith(':') && validIp(mechanism, rest.slice(1))
        break
      default:
        issues.push({ level: 'error', code: 'spfUnknownMechanism', term: word })
        terms.push({ text: word, type: 'unknown' })
        continue
    }
    if (!valid) {
      issues.push({ level: 'error', code: 'spfBadTerm', term: word })
    }
    const lookup = LOOKUP_MECHANISMS.has(mechanism)
    if (lookup) {
      lookups++
    }
    if (allAt >= 0) {
      issues.push({ level: 'warning', code: 'spfAfterAll', term: word })
    }
    if (mechanism === 'all') {
      allAt = terms.length
      if (qualifier === '+') {
        issues.push({ level: 'warning', code: 'spfPassAll', term: word })
      }
    }
    if (mechanism === 'ptr') {
      issues.push({ level: 'warning', code: 'spfPtr', term: word })
    }
    terms.push({
      text: word,
      type: 'mechanism',
      qualifier: QUALIFIERS[qualifier],
      name: mechanism,
      value: rest.replace(/^:/, ''),
      lookup
    })
  }

  if (allAt >= 0 && modifiers.has('redirect')) {
    issues.push({ level: 'warning', code: 'spfRedirectIgnored' })
  }
  if (allAt < 0 && !modifiers.has('redirect')) {
    issues.push({ level: 'info', code: 'spfNoAll' })
  }
  if (lookups > SPF_LOOKUP_LIMIT) {
    issues.push({ level: 'error', code: 'spfTooManyLookups' })
  }
  if (encoder.encode(record.trim()).length > TXT_STRING_MAX) {
    issues.push({ level: 'info', code: 'spfLong' })
  }
  return { terms, lookups, issues }
}

// DMARC

const DMARC_POLICIES = ['none', 'quarantine', 'reject']

/** What each tag may hold, for the tags RFC 7489 defines. True when the value is good. */
const DMARC_TAGS = {
  v: (value) => value === 'DMARC1',
  p: (value) => DMARC_POLICIES.includes(value),
  sp: (value) => DMARC_POLICIES.includes(value),
  pct: (value) => /^\d{1,3}$/.test(value) && Number(value) <= 100,
  adkim: (value) => value === 'r' || value === 's',
  aspf: (value) => value === 'r' || value === 's',
  fo: (value) => value.split(':').every((option) => ['0', '1', 'd', 's'].includes(option.trim())),
  ri: (value) => /^\d{1,10}$/.test(value),
  rf: (value) => value.split(':').every((format) => /^[a-z0-9-]+$/i.test(format.trim())),
  rua: (value) => value.split(',').every((uri) => /^[a-z][a-z0-9+.-]*:\S+$/i.test(uri.trim())),
  ruf: (value) => value.split(',').every((uri) => /^[a-z][a-z0-9+.-]*:\S+$/i.test(uri.trim()))
}

/**
 * A DMARC record read tag by tag. Issues as `parseSpf` gives them.
 *
 * @returns {{ tags: Array<{ name: string, value: string, known: boolean }>, issues: Array<object> }}
 */
export function parseDmarc(record) {
  const issues = []
  const tags = []
  const seen = new Set()
  const parts = record
    .trim()
    .split(';')
    .map((part) => part.trim())
  // -> A trailing `;` is allowed, and leaves one empty part behind
  if (parts.at(-1) === '') {
    parts.pop()
  }
  for (const [index, part] of parts.entries()) {
    const match = /^([a-z]+)\s*=\s*(.*)$/i.exec(part)
    if (!match) {
      issues.push({ level: 'error', code: 'dmarcSyntax', term: part })
      continue
    }
    const name = match[1].toLowerCase()
    const value = match[2].trim()
    const check = DMARC_TAGS[name]
    if (seen.has(name)) {
      issues.push({ level: 'error', code: 'dmarcDuplicate', term: part })
    }
    seen.add(name)
    if (index === 0 && name !== 'v') {
      issues.push({ level: 'error', code: 'dmarcVersionFirst' })
    }
    if (!check) {
      issues.push({ level: 'warning', code: 'dmarcUnknownTag', term: part })
    } else if (!check(value)) {
      issues.push({ level: 'error', code: 'dmarcBadValue', term: part })
    } else if (
      (name === 'rua' || name === 'ruf') &&
      !/^mailto:/i.test(value.split(',')[0].trim())
    ) {
      issues.push({ level: 'warning', code: 'dmarcNotMailto', term: part })
    }
    tags.push({ name, value, known: Boolean(check) })
  }
  if (!seen.has('v')) {
    issues.push({ level: 'error', code: 'dmarcVersionFirst' })
  }
  if (!seen.has('p')) {
    issues.push({ level: 'error', code: 'dmarcNoPolicy' })
  }
  if (tags.find((tag) => tag.name === 'p')?.value === 'none' && !seen.has('rua')) {
    issues.push({ level: 'info', code: 'dmarcNoneNoReports' })
  }
  return { tags, issues }
}

/**
 * A DMARC record from the builder's fields, leaving out every tag that would only restate its
 * default -- `pct=100`, `adkim=r`, `aspf=r`, `fo=0`, `ri=86400`, and `sp` where it is `p` again.
 */
export function buildDmarc({ p, sp, pct, rua, ruf, adkim, aspf, fo, ri }) {
  const tags = ['v=DMARC1', `p=${p}`]
  if (sp && sp !== p) tags.push(`sp=${sp}`)
  if (pct !== '' && pct !== null && Number(pct) !== 100) tags.push(`pct=${Number(pct)}`)
  const uris = (list) =>
    list
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((uri) => (/^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `mailto:${uri}`))
      .join(',')
  if (rua.trim()) tags.push(`rua=${uris(rua)}`)
  if (ruf.trim()) tags.push(`ruf=${uris(ruf)}`)
  if (adkim === 's') tags.push('adkim=s')
  if (aspf === 's') tags.push('aspf=s')
  if (fo.length > 0 && !(fo.length === 1 && fo[0] === '0')) tags.push(`fo=${fo.join(':')}`)
  if (ri !== '' && ri !== null && Number(ri) !== 86400) tags.push(`ri=${Number(ri)}`)
  return tags.join('; ')
}

// DS FROM DNSKEY

/** The DNSSEC algorithm mnemonics of the IANA registry. */
export const DNSSEC_ALGORITHMS = {
  1: 'RSAMD5',
  3: 'DSA',
  5: 'RSASHA1',
  6: 'DSA-NSEC3-SHA1',
  7: 'RSASHA1-NSEC3-SHA1',
  8: 'RSASHA256',
  10: 'RSASHA512',
  12: 'ECC-GOST',
  13: 'ECDSAP256SHA256',
  14: 'ECDSAP384SHA384',
  15: 'ED25519',
  16: 'ED448'
}

/** DS digest types worked out here, with the WebCrypto name for each (`shaDigest` takes the same). */
export const DS_DIGESTS = [
  { type: 1, name: 'SHA-1' },
  { type: 2, name: 'SHA-256' },
  { type: 4, name: 'SHA-384' }
]

/**
 * A domain name in canonical wire form (RFC 4034 §6.2): lowercased, each label behind its length,
 * the root's empty label last. `\.` and `\DDD` escapes are honoured. Null when a label is empty or
 * too long, or the name is.
 */
export function nameToWire(name) {
  const str = name.trim()
  if (str === '.' || str === '') {
    return str === '.' ? new Uint8Array([0]) : null
  }
  const labels = [[]]
  for (let i = 0; i < str.length; i++) {
    const char = str[i]
    if (char === '\\') {
      const digits = /^\d{3}/.exec(str.slice(i + 1, i + 4))
      if (digits) {
        labels.at(-1).push(Number(digits[0]) & 0xff)
        i += 3
      } else {
        labels.at(-1).push(...encoder.encode(str[i + 1] ?? ''))
        i += 1
      }
    } else if (char === '.') {
      labels.push([])
    } else {
      labels.at(-1).push(...encoder.encode(char.toLowerCase()))
    }
  }
  // -> A trailing dot leaves an empty last label: that is the root, written once below
  if (labels.at(-1).length === 0) {
    labels.pop()
  }
  if (labels.some((label) => label.length === 0 || label.length > 63)) {
    return null
  }
  const wire = [...labels.flatMap((label) => [label.length, ...label]), 0]
  return wire.length > 255 ? null : new Uint8Array(wire)
}

function base64ToBytes(text) {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

/**
 * A DNSKEY from what was pasted: the RDATA alone (`257 3 13 base64…`) or a whole record, whose owner
 * is then taken as the name. Comments and parentheses are dropped and the key may span lines.
 *
 * @returns {{ owner: string | null, flags: number, protocol: number, algorithm: number, key: Uint8Array }
 *   | { error: 'syntax' | 'base64' }}
 */
export function parseDnskey(input) {
  const tokens = input
    .replace(/;[^\n]*/g, ' ')
    .replace(/[()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  let owner = null
  let rdata = tokens
  const typeAt = tokens.findIndex((token) => token.toUpperCase() === 'DNSKEY')
  if (typeAt >= 0) {
    rdata = tokens.slice(typeAt + 1)
    // -> The owner is the first token when it is not a TTL or class
    if (typeAt > 0 && !/^\d+$/.test(tokens[0]) && !/^(IN|CH|HS)$/i.test(tokens[0])) {
      owner = tokens[0]
    }
  }
  const [flags, protocol, algorithm, ...keyParts] = rdata
  if (
    ![flags, protocol, algorithm].every((n) => /^\d{1,5}$/.test(n ?? '')) ||
    keyParts.length < 1
  ) {
    return { error: 'syntax' }
  }
  const key = base64ToBytes(keyParts.join(''))
  if (!key || key.length < 1) {
    return { error: 'base64' }
  }
  return {
    owner,
    flags: Number(flags),
    protocol: Number(protocol),
    algorithm: Number(algorithm),
    key
  }
}

/** The DNSKEY RDATA on the wire: flags, protocol, algorithm, key. */
export function dnskeyRdata({ flags, protocol, algorithm, key }) {
  return new Uint8Array([
    (flags >> 8) & 0xff,
    flags & 0xff,
    protocol & 0xff,
    algorithm & 0xff,
    ...key
  ])
}

/** The key tag (RFC 4034 appendix B), with the RSA/MD5 exception of B.1. */
export function keyTag(dnskey) {
  if (dnskey.algorithm === 1) {
    const { key } = dnskey
    return key.length < 3 ? 0 : (key[key.length - 3] << 8) | key[key.length - 2]
  }
  let acc = 0
  for (const [i, byte] of dnskeyRdata(dnskey).entries()) {
    acc += i & 1 ? byte : byte << 8
  }
  acc += (acc >> 16) & 0xffff
  return acc & 0xffff
}

/**
 * The DS records for a DNSKEY at `owner`, one per digest type in `DS_DIGESTS`: each digest is over
 * the owner's canonical wire form followed by the DNSKEY RDATA (RFC 4034 §5.1.4).
 *
 * @returns {Promise<Array<{ type: number, name: string, digest: string, record: string }>>}
 */
export async function dsRecords(owner, dnskey) {
  const wire = nameToWire(owner)
  const rdata = dnskeyRdata(dnskey)
  const data = new Uint8Array(wire.length + rdata.length)
  data.set(wire)
  data.set(rdata, wire.length)
  const tag = keyTag(dnskey)
  const fqdn = owner.trim().endsWith('.') ? owner.trim() : `${owner.trim()}.`
  return Promise.all(
    DS_DIGESTS.map(async ({ type, name }) => {
      // -> `shaDigest` rather than WebCrypto alone, so DS records work on a plain-http wiki too
      const hash = await shaDigest(name, data)
      const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
      return {
        type,
        name,
        digest,
        record: `${fqdn} IN DS ${tag} ${dnskey.algorithm} ${type} ${digest}`
      }
    })
  )
}
