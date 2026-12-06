/**
 * Certificates and certificate requests for the certificate generator (`ToolCertificate.vue`): a
 * self-signed X.509 v3 certificate (RFC 5280) or a PKCS#10 request (RFC 2986), signed in the browser
 * with a key generated there or pasted as PKCS#8.
 *
 * In two steps, so the form can say what is wrong before anything is generated: `buildSpec` checks
 * and normalises what was typed, synchronously; `generate` makes or imports the key and signs. All
 * ASN.1 is written with `der.js`.
 */

import { decodeOid, isUniversal, parseDer } from './asn1'
import * as der from './der'
import { parseDotted } from './ipv4'
import { parseIpv6, toGroups } from './ipv6'
import { formatName } from './x509'

// KEYS

/** The keys the tool generates, by option value. */
export const KEY_TYPES = {
  rsa2048: { family: 'rsa', bits: 2048 },
  rsa3072: { family: 'rsa', bits: 3072 },
  rsa4096: { family: 'rsa', bits: 4096 },
  p256: { family: 'ec', curve: 'P-256' },
  p384: { family: 'ec', curve: 'P-384' },
  ed25519: { family: 'ed25519' }
}

export const RSA_HASHES = ['SHA-256', 'SHA-384', 'SHA-512']

/** An EC key signs with the hash its curve is paired with, as TLS and the CA/B Forum pair them. */
const CURVES = {
  'P-256': { oid: '1.2.840.10045.3.1.7', hash: 'SHA-256', signatureOid: '1.2.840.10045.4.3.2' },
  'P-384': { oid: '1.3.132.0.34', hash: 'SHA-384', signatureOid: '1.2.840.10045.4.3.3' }
}

const RSA_SIGNATURE_OIDS = {
  'SHA-256': '1.2.840.113549.1.1.11',
  'SHA-384': '1.2.840.113549.1.1.12',
  'SHA-512': '1.2.840.113549.1.1.13'
}

const OID_RSA = '1.2.840.113549.1.1.1'
const OID_EC = '1.2.840.10045.2.1'
const OID_ED25519 = '1.3.101.112'

/** The WebCrypto algorithm a key of this family is generated or imported with. */
function keyAlgorithm({ family, curve, rsaHash }) {
  switch (family) {
    case 'rsa':
      return { name: 'RSASSA-PKCS1-v1_5', hash: rsaHash }
    case 'ec':
      return { name: 'ECDSA', namedCurve: curve }
    default:
      return { name: 'Ed25519' }
  }
}

/**
 * What a pasted private key is, read from its PKCS#8 AlgorithmIdentifier before WebCrypto sees it --
 * so the form can offer the RSA hash, and refuse a key it cannot sign with by name.
 *
 * @returns {{ family: string, curve?: string, der: Uint8Array } | { error: string }}
 */
export function readPrivateKey(pem) {
  const text = pem.trim()
  if (!text) {
    return { error: 'empty' }
  }
  const block = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(text)
  if (!block) {
    return { error: 'notPem' }
  }
  const [, label, body] = block
  if (label === 'ENCRYPTED PRIVATE KEY') {
    return { error: 'encrypted' }
  }
  if (label === 'RSA PRIVATE KEY' || label === 'EC PRIVATE KEY') {
    return { error: 'legacy' }
  }
  if (label !== 'PRIVATE KEY') {
    return { error: 'notPrivateKey' }
  }
  let bytes
  try {
    bytes = Uint8Array.from(atob(body.replace(/\s+/g, '')), (char) => char.charCodeAt(0))
  } catch {
    return { error: 'notPem' }
  }
  try {
    const [version, algorithm, key] = parseDer(bytes).children ?? []
    if (!isUniversal(version, 2) || !isUniversal(algorithm, 16) || !isUniversal(key, 4)) {
      return { error: 'notPrivateKey' }
    }
    const oid = decodeOid(algorithm.children[0].content)
    if (oid === OID_RSA) {
      return { family: 'rsa', der: bytes }
    }
    if (oid === OID_ED25519) {
      return { family: 'ed25519', der: bytes }
    }
    if (oid === OID_EC) {
      const parameter = algorithm.children[1]
      const curveOid = isUniversal(parameter, 6) ? decodeOid(parameter.content) : ''
      const curve = Object.keys(CURVES).find((name) => CURVES[name].oid === curveOid)
      return curve ? { family: 'ec', curve, der: bytes } : { error: 'curve' }
    }
    return { error: 'algorithm' }
  } catch {
    return { error: 'notPrivateKey' }
  }
}

/**
 * The public half of a private key, as SubjectPublicKeyInfo DER: through JWK, the one export every
 * browser gives a PKCS#8-imported private key, keeping only the public members.
 */
async function publicSpki(privateKey, algorithm) {
  const jwk = await crypto.subtle.exportKey('jwk', privateKey)
  const pick = { RSA: ['kty', 'n', 'e'], EC: ['kty', 'crv', 'x', 'y'], OKP: ['kty', 'crv', 'x'] }[
    jwk.kty
  ]
  const publicJwk = Object.fromEntries(pick.map((member) => [member, jwk[member]]))
  const publicKey = await crypto.subtle.importKey('jwk', publicJwk, algorithm, true, ['verify'])
  return new Uint8Array(await crypto.subtle.exportKey('spki', publicKey))
}

// NAMES

/** Subject attributes in the order a DN is written in, with their OIDs and string types. */
const SUBJECT_ATTRIBUTES = [
  { field: 'c', oid: '2.5.4.6', encode: der.printableString },
  { field: 'st', oid: '2.5.4.8', encode: der.utf8String },
  { field: 'l', oid: '2.5.4.7', encode: der.utf8String },
  { field: 'o', oid: '2.5.4.10', encode: der.utf8String },
  { field: 'ou', oid: '2.5.4.11', encode: der.utf8String },
  { field: 'cn', oid: '2.5.4.3', encode: der.utf8String },
  // -> PKCS#9 has emailAddress as an IA5String
  { field: 'email', oid: '1.2.840.113549.1.9.1', encode: der.ia5String }
]

/** A Name: one single-valued RDN per attribute filled in. An empty SEQUENCE when none is. */
function encodeName(subject) {
  return der.sequence(
    ...SUBJECT_ATTRIBUTES.filter(({ field }) => subject[field]).map(({ field, oid, encode }) =>
      der.set(der.sequence(der.oid(oid), encode(subject[field])))
    )
  )
}

// ALTERNATIVE NAMES

const DNS_NAME =
  /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.?$/i

/**
 * One alternative name, its type read from its form: an IPv4 or IPv6 address, an email address (an
 * `@` and no scheme), a URI (a scheme), else a DNS name -- a leading `*.` wildcard allowed. Null when
 * it is none of them.
 *
 * @returns {{ type: 'ip' | 'email' | 'uri' | 'dns', value: string, bytes?: Uint8Array } | null}
 */
export function classifyName(input) {
  const value = input.trim()
  const v4 = parseDotted(value)
  if (v4 !== null) {
    return {
      type: 'ip',
      value,
      bytes: Uint8Array.of(v4 >>> 24, (v4 >>> 16) & 255, (v4 >>> 8) & 255, v4 & 255)
    }
  }
  const v6 = value.includes(':') ? parseIpv6(value) : null
  if (v6 !== null) {
    return {
      type: 'ip',
      value,
      bytes: Uint8Array.from(toGroups(v6).flatMap((group) => [group >> 8, group & 255]))
    }
  }
  if (!/^[\x21-\x7e]+$/.test(value)) {
    // -> IA5String: an internationalized name goes in as its xn-- form (the Punycode tool makes one)
    return null
  }
  if (/^[^@:/]+@[^@:/]+$/.test(value)) {
    return { type: 'email', value }
  }
  if (/^[a-z][a-z0-9+.-]*:\S+$/i.test(value)) {
    return { type: 'uri', value }
  }
  return DNS_NAME.test(value) && value.length <= 253 ? { type: 'dns', value } : null
}

function encodeGeneralName(name) {
  switch (name.type) {
    case 'email':
      return der.implicit(1, der.ia5String(name.value))
    case 'dns':
      return der.implicit(2, der.ia5String(name.value))
    case 'uri':
      return der.implicit(6, der.ia5String(name.value))
    default:
      return der.implicit(7, der.octetString(name.bytes))
  }
}

// USAGE

/** KeyUsage bits, by name (RFC 5280 §4.2.1.3). */
export const KEY_USAGES = {
  digitalSignature: 0,
  contentCommitment: 1,
  keyEncipherment: 2,
  dataEncipherment: 3,
  keyAgreement: 4,
  keyCertSign: 5,
  cRLSign: 6
}

/** Extended key usages, by name (RFC 5280 §4.2.1.12). */
export const EXTENDED_KEY_USAGES = {
  serverAuth: '1.3.6.1.5.5.7.3.1',
  clientAuth: '1.3.6.1.5.5.7.3.2',
  codeSigning: '1.3.6.1.5.5.7.3.3',
  emailProtection: '1.3.6.1.5.5.7.3.4',
  timeStamping: '1.3.6.1.5.5.7.3.8',
  ocspSigning: '1.3.6.1.5.5.7.3.9'
}

export const PROFILES = ['server', 'client', 'serverClient', 'ca', 'custom']

/**
 * What a profile asks for. keyEncipherment is an RSA key's alone: an EC or Ed25519 key cannot
 * encrypt, and RFC 8813 asks that it not be claimed for one.
 */
export function profileUsage(profile, family, custom) {
  const tls = family === 'rsa' ? ['digitalSignature', 'keyEncipherment'] : ['digitalSignature']
  switch (profile) {
    case 'server':
      return { ca: false, keyUsage: tls, extKeyUsage: ['serverAuth'] }
    case 'client':
      return { ca: false, keyUsage: ['digitalSignature'], extKeyUsage: ['clientAuth'] }
    case 'serverClient':
      return { ca: false, keyUsage: tls, extKeyUsage: ['serverAuth', 'clientAuth'] }
    case 'ca':
      return { ca: true, keyUsage: ['keyCertSign', 'cRLSign'], extKeyUsage: [] }
    default:
      return { ca: custom.ca, keyUsage: custom.keyUsage, extKeyUsage: custom.extKeyUsage }
  }
}

function extension(oid, value, critical = false) {
  return der.sequence(
    der.oid(oid),
    ...(critical ? [der.boolean(true)] : []),
    der.octetString(value)
  )
}

/** The extensions both forms carry; the certificate adds its key identifiers to them. */
function requestedExtensions(spec) {
  const out = [
    // -> CA:FALSE is the DEFAULT, which DER leaves out: an end entity's is an empty SEQUENCE
    extension('2.5.29.19', der.sequence(...(spec.usage.ca ? [der.boolean(true)] : [])), true)
  ]
  if (spec.usage.keyUsage.length > 0) {
    out.push(
      extension(
        '2.5.29.15',
        der.namedBits(spec.usage.keyUsage.map((name) => KEY_USAGES[name])),
        true
      )
    )
  }
  if (spec.usage.extKeyUsage.length > 0) {
    out.push(
      extension(
        '2.5.29.37',
        der.sequence(...spec.usage.extKeyUsage.map((name) => der.oid(EXTENDED_KEY_USAGES[name])))
      )
    )
  }
  if (spec.names.length > 0) {
    // -> Critical when the subject is empty, since the names are then all there is (§4.2.1.6)
    out.push(
      extension('2.5.29.17', der.sequence(...spec.names.map(encodeGeneralName)), spec.subjectEmpty)
    )
  }
  return out
}

// SPEC

/**
 * What was typed, checked and normalised -- or the problems with it, each `{ code, value? }`.
 *
 * @param {object} input
 * @param {'certificate' | 'csr'} input.mode
 * @param {Record<string, string>} input.subject `cn`, `o`, `ou`, `l`, `st`, `c`, `email`
 * @param {string} input.names one alternative name per line
 * @param {boolean} input.cnAsName put the common name among the alternative names, where it is one
 * @param {string} input.profile one of `PROFILES`
 * @param {object} input.custom `{ ca, keyUsage, extKeyUsage }` for the custom profile
 * @param {string} input.family the key's family, which decides the profile's key usage
 * @param {number|string} input.days validity, certificate only
 */
export function buildSpec(input) {
  const errors = []
  const subject = Object.fromEntries(
    SUBJECT_ATTRIBUTES.map(({ field }) => [field, (input.subject[field] ?? '').trim()])
  )
  if (subject.c) {
    subject.c = subject.c.toUpperCase()
    if (!/^[A-Z]{2}$/.test(subject.c)) errors.push({ code: 'country' })
  }
  if (subject.email && !/^[\x21-\x7e]+@[\x21-\x7e]+$/.test(subject.email)) {
    errors.push({ code: 'subjectEmail' })
  }
  const subjectEmpty = SUBJECT_ATTRIBUTES.every(({ field }) => !subject[field])

  const names = []
  const seen = new Set()
  const add = (name) => {
    const key = `${name.type}:${name.value.toLowerCase()}`
    if (!seen.has(key)) {
      seen.add(key)
      names.push(name)
    }
  }
  if (input.cnAsName && subject.cn) {
    const name = classifyName(subject.cn)
    if (name && (name.type === 'dns' || name.type === 'ip')) add(name)
  }
  for (const line of input.names.split('\n')) {
    if (!line.trim()) continue
    const name = classifyName(line)
    if (name) {
      add(name)
    } else {
      errors.push({ code: 'name', value: line.trim() })
    }
  }

  // -> A self-signed certificate's issuer is its subject, and RFC 5280 wants an issuer named
  if (input.mode === 'certificate' && subjectEmpty) {
    errors.push({ code: 'subjectRequired' })
  } else if (subjectEmpty && names.length === 0) {
    errors.push({ code: 'nothingNamed' })
  }

  const usage = profileUsage(input.profile, input.family, input.custom)
  if (usage.ca && !usage.keyUsage.includes('keyCertSign')) {
    errors.push({ code: 'caWithoutCertSign' })
  }

  const days = Number.parseInt(input.days, 10)
  if (input.mode === 'certificate' && !(days >= 1 && days <= 36500)) {
    errors.push({ code: 'days' })
  }

  return errors.length > 0
    ? { errors }
    : { errors: [], mode: input.mode, subject, subjectEmpty, names, usage, days }
}

// SIGNING

/** WebCrypto's ECDSA signature is r || s; X.509 carries it as SEQUENCE { r INTEGER, s INTEGER }. */
function ecdsaToDer(raw) {
  const half = raw.length / 2
  return der.sequence(der.integer(raw.subarray(0, half)), der.integer(raw.subarray(half)))
}

/** The signature AlgorithmIdentifier, and how to sign for it. */
function signatureScheme(key) {
  switch (key.family) {
    case 'rsa':
      return {
        identifier: der.sequence(der.oid(RSA_SIGNATURE_OIDS[key.rsaHash]), der.nul()),
        params: { name: 'RSASSA-PKCS1-v1_5' },
        wrap: (raw) => raw
      }
    case 'ec':
      return {
        identifier: der.sequence(der.oid(CURVES[key.curve].signatureOid)),
        params: { name: 'ECDSA', hash: CURVES[key.curve].hash },
        wrap: ecdsaToDer
      }
    default:
      return {
        identifier: der.sequence(der.oid(OID_ED25519)),
        params: { name: 'Ed25519' },
        wrap: (raw) => raw
      }
  }
}

async function sign(key, tbs) {
  const scheme = signatureScheme(key)
  const raw = new Uint8Array(await crypto.subtle.sign(scheme.params, key.privateKey, tbs))
  return der.sequence(tbs, scheme.identifier, der.bitString(scheme.wrap(raw)))
}

/** 16 random bytes, the top bit cleared so the INTEGER is positive, never all zero (§4.1.2.2). */
function randomSerial() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[0] &= 0x7f
  if (bytes.every((byte) => byte === 0)) bytes[15] = 1
  return bytes
}

/**
 * A key to sign with: generated (`{ type, rsaHash }`) or imported from `readPrivateKey`'s answer
 * (`{ pasted, rsaHash }`). Both come back with the SubjectPublicKeyInfo and, when generated, the
 * private key as PKCS#8 for the reader to keep.
 */
export async function obtainKey({ type, pasted, rsaHash }) {
  if (pasted) {
    const key = { family: pasted.family, curve: pasted.curve, rsaHash }
    const algorithm = keyAlgorithm(key)
    const privateKey = await crypto.subtle.importKey('pkcs8', pasted.der, algorithm, true, ['sign'])
    return { ...key, privateKey, spki: await publicSpki(privateKey, algorithm), pkcs8: null }
  }
  const { family, bits, curve } = KEY_TYPES[type]
  const key = { family, curve, rsaHash }
  const algorithm =
    family === 'rsa'
      ? { ...keyAlgorithm(key), modulusLength: bits, publicExponent: Uint8Array.of(1, 0, 1) }
      : keyAlgorithm(key)
  const pair = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify'])
  return {
    ...key,
    privateKey: pair.privateKey,
    spki: new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)),
    pkcs8: new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  }
}

/** The key identifier of RFC 5280 §4.2.1.2 method 1: SHA-1 of the subjectPublicKey's bits. */
async function keyIdentifier(spki) {
  const bits = parseDer(spki).children[1].content.subarray(1)
  return new Uint8Array(await crypto.subtle.digest('SHA-1', bits))
}

/**
 * The self-signed certificate or the request, as DER.
 *
 * `now` is the moment it is made; a certificate is dated from five minutes before it, so a relying
 * party whose clock runs a little behind does not see it as not yet valid.
 */
export async function generate(spec, key, now = Temporal.Now.instant()) {
  const name = encodeName(spec.subject)
  const extensions = requestedExtensions(spec)

  if (spec.mode === 'csr') {
    const attributes = extensions.length
      ? [der.sequence(der.oid('1.2.840.113549.1.9.14'), der.set(der.sequence(...extensions)))]
      : []
    const info = der.sequence(
      der.integer(0),
      name,
      key.spki,
      der.implicit(0, der.set(...attributes))
    )
    return sign(key, info)
  }

  const keyId = await keyIdentifier(key.spki)
  extensions.push(
    extension('2.5.29.14', der.octetString(keyId)),
    extension('2.5.29.35', der.sequence(der.implicit(0, der.octetString(keyId))))
  )
  const notBefore = Temporal.Instant.fromEpochMilliseconds(
    Math.floor(now.epochMilliseconds / 1000) * 1000
  ).subtract({ minutes: 5 })
  const notAfter = notBefore.add({ hours: 24 * spec.days })
  const tbs = der.sequence(
    der.explicit(0, der.integer(2)),
    der.integer(randomSerial()),
    signatureScheme(key).identifier,
    name,
    der.sequence(der.time(notBefore), der.time(notAfter)),
    name,
    key.spki,
    der.explicit(3, der.sequence(...extensions))
  )
  return sign(key, tbs)
}

/** An RSA key's modulus length in bits, read from its SubjectPublicKeyInfo -- a pasted key's too. */
export function rsaBits(spki) {
  const rsaPublicKey = parseDer(parseDer(spki).children[1].content.subarray(1))
  const modulus = rsaPublicKey.children[0].content
  let start = 0
  while (start < modulus.length - 1 && modulus[start] === 0) start++
  return (modulus.length - start - 1) * 8 + (32 - Math.clz32(modulus[start]))
}

/** The signature algorithm's name, as OpenSSL and the X.509 decoder print it. */
export function signatureName(key) {
  switch (key.family) {
    case 'rsa':
      return `${key.rsaHash.replace('-', '').toLowerCase()}WithRSAEncryption`
    case 'ec':
      return `ecdsa-with-${CURVES[key.curve].hash.replace('-', '')}`
    default:
      return 'Ed25519'
  }
}

/** The subject as a DN string, the way the X.509 decoder writes one. */
export function subjectText(subject) {
  return formatName(parseDer(encodeName(subject)))
}
