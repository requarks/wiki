/**
 * X.509 decoding for the X.509 decoder (`ToolX509.vue`): what was pasted split into DER blocks, a
 * certificate read field by field, and the SubjectPublicKeyInfo the JWT tool verifies with.
 *
 * Built on `asn1.js`. A certificate that does not have the shape RFC 5280 gives it is not an error
 * here: `decodeCertificate` answers null, and the tool shows the ASN.1 tree alone.
 */

import {
  base64ToBytes,
  bytesToHex,
  decodeInteger,
  decodeOid,
  decodeString,
  decodeTime,
  isContext,
  isUniversal,
  OID_NAMES,
  parseDer
} from './asn1'
import { shaDigest } from './shaDigest'

// INPUT

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/g

/**
 * What was pasted, as DER blocks: every PEM block in it, or else the whole of it as hexadecimal or
 * base64. A block whose body is not base64 -- an OpenSSH private key, say -- is kept with no bytes,
 * so the tool can say so.
 *
 * @returns {Array<{ label: string, bytes: Uint8Array | null }>}
 */
export function splitInput(input) {
  const blocks = []
  for (const match of input.matchAll(PEM_BLOCK)) {
    // -> Legacy encrypted PEM carries `Proc-Type:` and `DEK-Info:` headers before the base64
    const body = match[2]
      .split('\n')
      .filter((line) => !line.includes(':'))
      .join('')
    blocks.push({ label: match[1], bytes: base64ToBytes(body) })
  }
  if (blocks.length > 0) {
    return blocks
  }
  const compact = input.replace(/[\s:]+/g, '')
  if (!compact) {
    return []
  }
  if (/^(?:[0-9a-fA-F]{2})+$/.test(compact)) {
    return [
      {
        label: '',
        bytes: Uint8Array.from(compact.match(/../g), (pair) => Number.parseInt(pair, 16))
      }
    ]
  }
  return [{ label: '', bytes: base64ToBytes(input) }]
}

/**
 * Whether a block holds a private key: by its PEM label, or for bare DER by its shape -- PKCS #8, and
 * the PKCS #1 and SEC 1 forms that open with a version and carry the key in what follows.
 */
export function isPrivateKey(label, root) {
  if (label.includes('PRIVATE KEY')) {
    return true
  }
  if (label || !isUniversal(root, 16) || !root.children) {
    return false
  }
  const [first, second, third] = root.children
  if (!isUniversal(first, 2)) {
    return false
  }
  const version = decodeInteger(first.content)
  // -> PKCS #8: version, AlgorithmIdentifier, OCTET STRING
  if (version <= 1n && isUniversal(second, 16) && isUniversal(third, 4)) {
    return true
  }
  // -> PKCS #1 RSAPrivateKey: nine INTEGERs, the first a version of zero
  if (
    version === 0n &&
    root.children.length >= 9 &&
    root.children.every((child) => isUniversal(child, 2))
  ) {
    return true
  }
  // -> SEC 1 ECPrivateKey: version one, the key as an OCTET STRING
  return version === 1n && isUniversal(second, 4)
}

// NAMES

/** RFC 4514 escaping of an attribute value. */
function escapeDnValue(value) {
  return value
    .replace(/[\\,+"<>;=]/g, (char) => `\\${char}`)
    .replace(/^[ #]/, (char) => `\\${char}`)
    .replace(/ $/, '\\ ')
}

function attributeValue(node) {
  return decodeString(node) ?? `#${bytesToHex(node.content)}`
}

/**
 * A Name as a string, in RFC 4514 order -- the last RDN first, so `CN=…, O=…, C=…` -- with the
 * attribute types named where known.
 */
export function formatName(node) {
  const rdns = (node.children ?? []).map((set) =>
    (set.children ?? [])
      .map((attribute) => {
        const [type, value] = attribute.children ?? []
        const oid = decodeOid(type.content)
        return `${OID_NAMES[oid] ?? oid}=${escapeDnValue(attributeValue(value))}`
      })
      .join('+')
  )
  return rdns.reverse().join(', ')
}

// CERTIFICATES

const KEY_USAGES = [
  'digitalSignature',
  'nonRepudiation',
  'keyEncipherment',
  'dataEncipherment',
  'keyAgreement',
  'keyCertSign',
  'cRLSign',
  'encipherOnly',
  'decipherOnly'
]

function algorithmName(node) {
  const oid = decodeOid(node.children[0].content)
  return OID_NAMES[oid] ?? oid
}

function formatIp(bytes) {
  if (bytes.length === 4) {
    return bytes.join('.')
  }
  if (bytes.length === 16) {
    const groups = []
    for (let i = 0; i < 16; i += 2) {
      groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16))
    }
    // -> RFC 5952: the longest run of two or more zero groups becomes `::`
    let best = { start: -1, length: 0 }
    for (let i = 0; i < 8;) {
      let j = i
      while (j < 8 && groups[j] === '0') j++
      if (j - i > best.length && j - i > 1) best = { start: i, length: j - i }
      i = j === i ? i + 1 : j
    }
    if (best.start < 0) {
      return groups.join(':')
    }
    const head = groups.slice(0, best.start).join(':')
    const tail = groups.slice(best.start + best.length).join(':')
    return `${head}::${tail}`
  }
  return bytesToHex(bytes, ':')
}

/** One GeneralName, as `{ type, value }`. */
function generalName(node) {
  const text = () => new TextDecoder('latin1').decode(node.content)
  switch (node.tagClass === 2 ? node.tagNumber : -1) {
    case 1:
      return { type: 'email', value: text() }
    case 2:
      return { type: 'dns', value: text() }
    case 4:
      return { type: 'dirName', value: node.children?.[0] ? formatName(node.children[0]) : '' }
    case 6:
      return { type: 'uri', value: text() }
    case 7:
      return { type: 'ip', value: formatIp(node.content) }
    case 8:
      return { type: 'registeredId', value: decodeOid(node.content) }
    default:
      return { type: 'other', value: bytesToHex(node.content) }
  }
}

/** The value of one extension, in the few forms the tool spells out. Null for the rest. */
function decodeExtension(oid, value) {
  const inner = value.encapsulated?.[0] ?? (value.content.length ? parseDer(value.content) : null)
  switch (oid) {
    case '2.5.29.17':
    case '2.5.29.18':
      return { names: (inner.children ?? []).map(generalName) }
    case '2.5.29.15': {
      const bits = inner.content
      const usages = KEY_USAGES.filter((_, bit) => {
        const byte = bits[1 + (bit >> 3)]
        return byte !== undefined && (byte & (0x80 >> (bit & 7))) !== 0
      })
      return { usages }
    }
    case '2.5.29.37':
      return {
        usages: (inner.children ?? []).map((child) => {
          const usage = decodeOid(child.content)
          return OID_NAMES[usage] ?? usage
        })
      }
    case '2.5.29.19': {
      const [first, second] = inner.children ?? []
      const ca = isUniversal(first, 1) && first.content[0] !== 0
      const lengthNode = isUniversal(first, 2) ? first : isUniversal(second, 2) ? second : null
      return { ca, pathLength: lengthNode ? Number(decodeInteger(lengthNode.content)) : null }
    }
    case '2.5.29.14':
      return { keyId: bytesToHex(inner.content, ':') }
    case '2.5.29.35': {
      const keyId = (inner.children ?? []).find((child) => isContext(child, 0))
      return { keyId: keyId ? bytesToHex(keyId.content, ':') : '' }
    }
    default:
      return null
  }
}

function publicKeyInfo(spki) {
  const [algorithm, key] = spki.children
  const oid = decodeOid(algorithm.children[0].content)
  const name = OID_NAMES[oid] ?? oid
  const parameter = algorithm.children[1]
  if (oid === '1.2.840.113549.1.1.1') {
    // -> RSAPublicKey inside the BIT STRING: the modulus's bits, less its sign byte
    const modulus = key.encapsulated?.[0]?.children?.[0]
    const bytes = modulus ? modulus.content : new Uint8Array()
    let start = 0
    while (start < bytes.length && bytes[start] === 0) start++
    const bits =
      bytes.length > start ? (bytes.length - start - 1) * 8 + (32 - Math.clz32(bytes[start])) : 0
    return { algorithm: name, size: bits }
  }
  if (oid === '1.2.840.10045.2.1' && isUniversal(parameter, 6)) {
    const curve = decodeOid(parameter.content)
    return { algorithm: name, curve: OID_NAMES[curve] ?? curve }
  }
  return { algorithm: name }
}

/**
 * A certificate, field by field. Null when the structure is not a certificate's.
 *
 * Dates are ISO strings; the tool turns them into `Temporal.Instant`s and decides what has expired.
 */
export function decodeCertificate(root) {
  try {
    const [tbs, signatureAlgorithm, signature] = root.children ?? []
    if (
      !isUniversal(tbs, 16) ||
      !isUniversal(signatureAlgorithm, 16) ||
      !isUniversal(signature, 3)
    ) {
      return null
    }
    const fields = [...tbs.children]
    let version = 1
    if (isContext(fields[0], 0)) {
      version = Number(decodeInteger(fields.shift().children[0].content)) + 1
    }
    const [serial, , issuer, validity, subject, spki, ...rest] = fields
    if (!isUniversal(serial, 2) || !isUniversal(validity, 16) || !isUniversal(spki, 16)) {
      return null
    }
    const extensionsNode = rest.find((node) => isContext(node, 3))
    const extensions = (extensionsNode?.children?.[0]?.children ?? []).map((extension) => {
      const [idNode, ...more] = extension.children
      const oid = decodeOid(idNode.content)
      const critical = isUniversal(more[0], 1) && more[0].content[0] !== 0
      const value = more.at(-1)
      let decoded = null
      try {
        decoded = decodeExtension(oid, value)
      } catch {
        decoded = null
      }
      return { oid, name: OID_NAMES[oid] ?? '', critical, decoded }
    })
    return {
      version,
      serial: bytesToHex(serial.content, ':'),
      signatureAlgorithm: algorithmName(signatureAlgorithm),
      issuer: formatName(issuer),
      subject: formatName(subject),
      notBefore: decodeTime(validity.children[0]),
      notAfter: decodeTime(validity.children[1]),
      publicKey: publicKeyInfo(spki),
      extensions
    }
  } catch {
    return null
  }
}

/** The DER of a certificate's SubjectPublicKeyInfo, which WebCrypto imports as `spki`. */
export function spkiFromCertificate(bytes) {
  const root = parseDer(bytes)
  const fields = [...root.children[0].children]
  if (isContext(fields[0], 0)) {
    fields.shift()
  }
  const spki = fields[5]
  return bytes.slice(spki.offset, spki.offset + spki.headerLength + spki.length)
}

/**
 * SHA-1 and SHA-256 of the DER, as colon-separated uppercase hex -- the way OpenSSL prints them.
 * `shaDigest`, so they are there on a plain-http wiki as well, where WebCrypto is not.
 */
export async function fingerprints(bytes) {
  const digest = async (algorithm) =>
    bytesToHex(await shaDigest(algorithm, bytes), ':').toUpperCase()
  return { sha1: await digest('SHA-1'), sha256: await digest('SHA-256') }
}
