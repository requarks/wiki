/**
 * A DER reader for the X.509 decoder (`ToolX509.vue`, by way of `x509.js`), and for the JWT tool,
 * which takes the public key out of a pasted certificate.
 *
 * DER only: definite lengths, so BER's indefinite form is refused rather than guessed at. Nothing
 * here checks that an encoding is minimal; it is a viewer, and a viewer that refused a slightly
 * non-canonical certificate would be less use than one that showed it.
 */

export class Asn1Error extends Error {
  /**
   * @param {string} code `truncated`, `indefinite`, `lengthTooLong`, `tooDeep` or `trailing`.
   * @param {number} offset Where in the bytes the problem is.
   */
  constructor(code, offset) {
    super(`${code} at ${offset}`)
    this.code = code
    this.offset = offset
  }
}

/** Nesting deeper than this is refused: no real structure comes near it, and recursion has a floor. */
const MAX_DEPTH = 64

export const TAG_CLASSES = ['universal', 'application', 'context', 'private']

const UNIVERSAL_TAGS = {
  1: 'BOOLEAN',
  2: 'INTEGER',
  3: 'BIT STRING',
  4: 'OCTET STRING',
  5: 'NULL',
  6: 'OBJECT IDENTIFIER',
  10: 'ENUMERATED',
  12: 'UTF8String',
  16: 'SEQUENCE',
  17: 'SET',
  18: 'NumericString',
  19: 'PrintableString',
  20: 'T61String',
  22: 'IA5String',
  23: 'UTCTime',
  24: 'GeneralizedTime',
  26: 'VisibleString',
  28: 'UniversalString',
  30: 'BMPString'
}

/** A modest table: the algorithms, curves, name attributes and extensions certificates carry. */
export const OID_NAMES = {
  // -> Algorithms
  '1.2.840.113549.1.1.1': 'rsaEncryption',
  '1.2.840.113549.1.1.4': 'md5WithRSAEncryption',
  '1.2.840.113549.1.1.5': 'sha1WithRSAEncryption',
  '1.2.840.113549.1.1.8': 'mgf1',
  '1.2.840.113549.1.1.10': 'RSASSA-PSS',
  '1.2.840.113549.1.1.11': 'sha256WithRSAEncryption',
  '1.2.840.113549.1.1.12': 'sha384WithRSAEncryption',
  '1.2.840.113549.1.1.13': 'sha512WithRSAEncryption',
  '1.2.840.10040.4.1': 'dsa',
  '1.2.840.10045.2.1': 'ecPublicKey',
  '1.2.840.10045.4.1': 'ecdsa-with-SHA1',
  '1.2.840.10045.4.3.2': 'ecdsa-with-SHA256',
  '1.2.840.10045.4.3.3': 'ecdsa-with-SHA384',
  '1.2.840.10045.4.3.4': 'ecdsa-with-SHA512',
  '1.3.101.110': 'X25519',
  '1.3.101.111': 'X448',
  '1.3.101.112': 'Ed25519',
  '1.3.101.113': 'Ed448',
  '1.3.14.3.2.26': 'sha1',
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
  '2.16.840.1.101.3.4.1.2': 'aes128-CBC',
  '2.16.840.1.101.3.4.1.42': 'aes256-CBC',
  '1.2.840.113549.1.5.12': 'PBKDF2',
  '1.2.840.113549.1.5.13': 'PBES2',
  // -> Curves
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521',
  '1.3.132.0.10': 'secp256k1',
  // -> Name attributes
  '2.5.4.3': 'CN',
  '2.5.4.4': 'SN',
  '2.5.4.5': 'serialNumber',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '2.5.4.9': 'street',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '2.5.4.12': 'title',
  '2.5.4.15': 'businessCategory',
  '2.5.4.17': 'postalCode',
  '2.5.4.42': 'GN',
  '2.5.4.97': 'organizationIdentifier',
  '0.9.2342.19200300.100.1.1': 'UID',
  '0.9.2342.19200300.100.1.25': 'DC',
  '1.2.840.113549.1.9.1': 'emailAddress',
  '1.3.6.1.4.1.311.60.2.1.3': 'jurisdictionC',
  // -> Extensions
  '2.5.29.14': 'subjectKeyIdentifier',
  '2.5.29.15': 'keyUsage',
  '2.5.29.17': 'subjectAltName',
  '2.5.29.18': 'issuerAltName',
  '2.5.29.19': 'basicConstraints',
  '2.5.29.30': 'nameConstraints',
  '2.5.29.31': 'cRLDistributionPoints',
  '2.5.29.32': 'certificatePolicies',
  '2.5.29.35': 'authorityKeyIdentifier',
  '2.5.29.36': 'policyConstraints',
  '2.5.29.37': 'extKeyUsage',
  '2.5.29.54': 'inhibitAnyPolicy',
  '1.3.6.1.5.5.7.1.1': 'authorityInfoAccess',
  '1.3.6.1.5.5.7.1.24': 'tlsFeature',
  '1.3.6.1.4.1.11129.2.4.2': 'signedCertificateTimestampList',
  // -> Extended key usages, access methods and policies
  '1.3.6.1.5.5.7.3.1': 'serverAuth',
  '1.3.6.1.5.5.7.3.2': 'clientAuth',
  '1.3.6.1.5.5.7.3.3': 'codeSigning',
  '1.3.6.1.5.5.7.3.4': 'emailProtection',
  '1.3.6.1.5.5.7.3.8': 'timeStamping',
  '1.3.6.1.5.5.7.3.9': 'OCSPSigning',
  '2.5.29.37.0': 'anyExtendedKeyUsage',
  '1.3.6.1.5.5.7.48.1': 'ocsp',
  '1.3.6.1.5.5.7.48.2': 'caIssuers',
  '2.5.29.32.0': 'anyPolicy',
  '2.23.140.1.1': 'extendedValidation',
  '2.23.140.1.2.1': 'domainValidated',
  '2.23.140.1.2.2': 'organizationValidated',
  // -> PKCS #7 / #9
  '1.2.840.113549.1.7.1': 'data',
  '1.2.840.113549.1.7.2': 'signedData',
  '1.2.840.113549.1.9.14': 'extensionRequest'
}

// BYTES

export function bytesToHex(bytes, separator = '') {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(separator)
}

/** Base64 (standard or URL-safe, padded or not, whitespace ignored) to bytes. Null when it is not. */
export function base64ToBytes(str) {
  const cleaned = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.replace(/=+$/, '').length % 4 === 1) {
    return null
  }
  try {
    return Uint8Array.from(atob(cleaned.replace(/=+$/, '')), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

export function bytesToBase64(bytes) {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}

// PARSING

/**
 * One TLV and, for a constructed one, its children.
 *
 * @typedef {object} Asn1Node
 * @property {number} tagClass 0 universal, 1 application, 2 context-specific, 3 private.
 * @property {boolean} constructed
 * @property {number} tagNumber
 * @property {number} offset Where the identifier starts.
 * @property {number} headerLength Identifier and length octets.
 * @property {number} length Of the contents.
 * @property {Uint8Array} content
 * @property {Asn1Node[]} [children] A constructed node's.
 * @property {Asn1Node[]} [encapsulated] DER found inside an OCTET STRING or BIT STRING.
 */

function readNode(bytes, offset, end, depth) {
  if (depth > MAX_DEPTH) {
    throw new Asn1Error('tooDeep', offset)
  }
  let pos = offset
  if (pos >= end) {
    throw new Asn1Error('truncated', pos)
  }
  const first = bytes[pos++]
  const tagClass = first >> 6
  const constructed = (first & 0x20) !== 0
  let tagNumber = first & 0x1f
  if (tagNumber === 0x1f) {
    // -> High tag number: base 128, the top bit marking "more"
    tagNumber = 0
    let byte
    do {
      if (pos >= end) {
        throw new Asn1Error('truncated', pos)
      }
      byte = bytes[pos++]
      tagNumber = tagNumber * 128 + (byte & 0x7f)
    } while (byte & 0x80)
  }
  if (pos >= end) {
    throw new Asn1Error('truncated', pos)
  }
  let length = bytes[pos++]
  if (length === 0x80) {
    throw new Asn1Error('indefinite', offset)
  }
  if (length > 0x80) {
    const count = length & 0x7f
    if (count > 4) {
      throw new Asn1Error('lengthTooLong', offset)
    }
    length = 0
    for (let i = 0; i < count; i++) {
      if (pos >= end) {
        throw new Asn1Error('truncated', pos)
      }
      length = length * 256 + bytes[pos++]
    }
  }
  const contentStart = pos
  if (contentStart + length > end) {
    throw new Asn1Error('truncated', offset)
  }
  const node = {
    tagClass,
    constructed,
    tagNumber,
    offset,
    headerLength: contentStart - offset,
    length,
    content: bytes.subarray(contentStart, contentStart + length)
  }
  if (constructed) {
    node.children = readSequence(bytes, contentStart, contentStart + length, depth + 1)
  } else if (tagClass === 0 && (tagNumber === 4 || tagNumber === 3)) {
    node.encapsulated = tryEncapsulated(bytes, node, depth)
  }
  return node
}

function readSequence(bytes, start, end, depth) {
  const children = []
  let pos = start
  while (pos < end) {
    const child = readNode(bytes, pos, end, depth)
    children.push(child)
    pos = child.offset + child.headerLength + child.length
  }
  return children
}

/*
  DER wrapped in a string, the way an extension's value or a public key is carried. Only tried where
  the contents open with a SEQUENCE or a SET and parse to the last byte -- anything looser finds
  structure in signatures and random key material.
*/
function tryEncapsulated(bytes, node, depth) {
  const start = node.offset + node.headerLength + (node.tagNumber === 3 ? 1 : 0)
  const end = node.offset + node.headerLength + node.length
  if (node.tagNumber === 3 && node.content[0] !== 0) {
    return undefined
  }
  if (start >= end || (bytes[start] !== 0x30 && bytes[start] !== 0x31)) {
    return undefined
  }
  try {
    return readSequence(bytes, start, end, depth + 1)
  } catch {
    return undefined
  }
}

/** Parse one DER value, which must take up all of `bytes`. */
export function parseDer(bytes) {
  const node = readNode(bytes, 0, bytes.length, 0)
  const end = node.headerLength + node.length
  if (end !== bytes.length) {
    throw new Asn1Error('trailing', end)
  }
  return node
}

// VALUES

export function isUniversal(node, tagNumber) {
  return node?.tagClass === 0 && node.tagNumber === tagNumber
}

export function isContext(node, tagNumber) {
  return node?.tagClass === 2 && node.tagNumber === tagNumber
}

export function decodeOid(content) {
  const arcs = []
  let value = 0n
  for (let i = 0; i < content.length; i++) {
    value = value * 128n + BigInt(content[i] & 0x7f)
    if (!(content[i] & 0x80)) {
      if (arcs.length === 0) {
        // -> The first subidentifier packs two arcs: 40 * first + second, the first at most 2
        const first = value < 40n ? 0n : value < 80n ? 1n : 2n
        arcs.push(first, value - first * 40n)
      } else {
        arcs.push(value)
      }
      value = 0n
    }
  }
  return arcs.join('.')
}

/** A two's-complement INTEGER. */
export function decodeInteger(content) {
  let value = 0n
  for (const byte of content) {
    value = value * 256n + BigInt(byte)
  }
  if (content.length > 0 && content[0] & 0x80) {
    value -= 1n << BigInt(content.length * 8)
  }
  return value
}

/** UTCTime or GeneralizedTime, as an ISO 8601 string Temporal can read. Null when malformed. */
export function decodeTime(node) {
  const text = new TextDecoder('latin1').decode(node.content)
  const utc = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?Z$/.exec(text)
  const general = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:[.,](\d+))?Z$/.exec(text)
  if (isUniversal(node, 23) && utc) {
    // -> RFC 5280: a two-digit year of 50 or more is 19xx, below that 20xx
    const year = Number(utc[1]) >= 50 ? `19${utc[1]}` : `20${utc[1]}`
    return `${year}-${utc[2]}-${utc[3]}T${utc[4]}:${utc[5]}:${utc[6] ?? '00'}Z`
  }
  if (isUniversal(node, 24) && general) {
    const fraction = general[7] ? `.${general[7]}` : ''
    return `${general[1]}-${general[2]}-${general[3]}T${general[4]}:${general[5]}:${general[6] ?? '00'}${fraction}Z`
  }
  return null
}

/** The text of a string type, or null where the tag is not one. */
export function decodeString(node) {
  if (node.tagClass !== 0) {
    return null
  }
  switch (node.tagNumber) {
    case 12:
      return new TextDecoder('utf-8').decode(node.content)
    case 18:
    case 19:
    case 22:
    case 26:
    case 20:
      return new TextDecoder('latin1').decode(node.content)
    case 30:
      return new TextDecoder('utf-16be').decode(node.content)
    case 28: {
      let out = ''
      for (let i = 0; i + 3 < node.content.length; i += 4) {
        const view = new DataView(node.content.buffer, node.content.byteOffset + i, 4)
        out += String.fromCodePoint(view.getUint32(0))
      }
      return out
    }
    default:
      return null
  }
}

// TREE

/** How many bytes of a value the tree shows before it cuts it short. */
const TREE_VALUE_BYTES = 48

/** The most rows the tree lists. */
export const TREE_ROW_LIMIT = 4000

function tagLabel(node) {
  if (node.tagClass === 0) {
    return UNIVERSAL_TAGS[node.tagNumber] ?? `[UNIVERSAL ${node.tagNumber}]`
  }
  if (node.tagClass === 2) {
    return `[${node.tagNumber}]`
  }
  return `[${TAG_CLASSES[node.tagClass].toUpperCase()} ${node.tagNumber}]`
}

function shortHex(bytes) {
  const hex = bytesToHex(bytes.subarray(0, TREE_VALUE_BYTES), ' ')
  return bytes.length > TREE_VALUE_BYTES ? `${hex} …` : hex
}

function valueText(node) {
  if (node.constructed) {
    return ''
  }
  if (node.tagClass === 0) {
    switch (node.tagNumber) {
      case 1:
        return node.content[0] ? 'TRUE' : 'FALSE'
      case 2:
      case 10: {
        const value = decodeInteger(node.content)
        // -> Serials and moduli read better in hexadecimal; small numbers in decimal
        return node.content.length > 8
          ? `0x${shortHex(node.content).replace(/ /g, '')}`
          : String(value)
      }
      case 3:
        return node.encapsulated
          ? ''
          : `(${node.content[0] ?? 0} unused) ${shortHex(node.content.subarray(1))}`
      case 4:
        return node.encapsulated ? '' : shortHex(node.content)
      case 5:
        return ''
      case 6: {
        const oid = decodeOid(node.content)
        return OID_NAMES[oid] ? `${oid} (${OID_NAMES[oid]})` : oid
      }
      case 23:
      case 24:
        return decodeTime(node) ?? shortHex(node.content)
      default: {
        const text = decodeString(node)
        return text ?? shortHex(node.content)
      }
    }
  }
  // -> A context-specific primitive is usually an implicitly tagged string: show it as one if it reads as text
  const printable =
    node.content.length > 0 && node.content.every((byte) => byte >= 0x20 && byte < 0x7f)
  return printable ? new TextDecoder('latin1').decode(node.content) : shortHex(node.content)
}

/**
 * The tree, flattened into rows for a table: depth, offset, header and content lengths, the tag, and
 * the value decoded where its type is known. Encapsulated DER is listed under the string holding it.
 *
 * @returns {{ rows: Array<{ depth: number, offset: number, headerLength: number, length: number, tag: string, value: string, encapsulated: boolean }>, truncated: boolean }}
 */
export function flattenTree(root) {
  const rows = []
  let truncated = false
  const visit = (node, depth, encapsulated) => {
    if (rows.length >= TREE_ROW_LIMIT) {
      truncated = true
      return
    }
    rows.push({
      depth,
      offset: node.offset,
      headerLength: node.headerLength,
      length: node.length,
      tag: tagLabel(node),
      value: valueText(node),
      encapsulated
    })
    for (const child of node.children ?? []) {
      visit(child, depth + 1, false)
    }
    for (const child of node.encapsulated ?? []) {
      visit(child, depth + 1, true)
    }
  }
  visit(root, 0, false)
  return { rows, truncated }
}
