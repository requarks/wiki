/**
 * Public and private keys in every form they are commonly passed around in, for the key pair
 * generator (`ToolKeyPair.vue`), the key converter (`ToolKeyConvert.vue`) and Sign / Verify
 * (`ToolSignature.vue`).
 *
 * Reading a key is two steps. `readKey` looks at what was pasted -- PEM of any of the usual labels,
 * bare DER as base64 or hex, a JWK, an OpenSSH public key -- and works out what it is without touching
 * WebCrypto, so a key that needs a passphrase can say so before anything is attempted. `loadKey` then
 * imports it into WebCrypto and exports it back out in every form: WebCrypto is what parses the key
 * material itself, so a key that loads here is one the browser accepts, and the forms written out are
 * the browser's own encodings.
 *
 * RSA, ECDSA on P-256 / P-384 / P-521, Ed25519 and X25519 -- what WebCrypto implements. A DSA,
 * secp256k1, Ed448 or RSA-PSS-restricted key is recognised and refused by name.
 */

import { md5 } from 'hash-wasm'

import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  decodeInteger,
  decodeOid,
  isContext,
  isUniversal,
  parseDer
} from './asn1'
import { supportsAlgorithm } from './cryptoSupport'
import { bitString, concat, integer, nul, octetString, oid, sequence, toPem } from './der'
import { base64UrlToBytes, bytesToBase64Url, jwkThumbprint } from './jwt'
import { spkiFromCertificate, splitInput } from './x509'

export class KeyError extends Error {
  /**
   * @param {string} code A key under `tools.keys.error`.
   * @param {object} [params] Named values for its message.
   */
  constructor(code, params = {}) {
    super(code)
    this.code = code
    this.params = params
  }
}

// OIDS

const OID = {
  rsa: '1.2.840.113549.1.1.1',
  rsaPss: '1.2.840.113549.1.1.10',
  ec: '1.2.840.10045.2.1',
  ed25519: '1.3.101.112',
  x25519: '1.3.101.110',
  ed448: '1.3.101.113',
  x448: '1.3.101.111',
  dsa: '1.2.840.10040.4.1',
  pbes2: '1.2.840.113549.1.5.13',
  pbkdf2: '1.2.840.113549.1.5.12',
  scrypt: '1.3.6.1.4.1.11591.4.11',
  hmacSha256: '1.2.840.113549.2.9',
  aes256Cbc: '2.16.840.1.101.3.4.1.42'
}

const CURVE_BY_OID = {
  '1.2.840.10045.3.1.7': 'P-256',
  '1.3.132.0.34': 'P-384',
  '1.3.132.0.35': 'P-521'
}

/** The algorithms recognised but not implemented by WebCrypto, by the name the refusal gives. */
const UNSUPPORTED_BY_OID = {
  [OID.rsaPss]: 'RSA-PSS (restricted)',
  [OID.ed448]: 'Ed448',
  [OID.x448]: 'X448',
  [OID.dsa]: 'DSA',
  '1.3.132.0.10': 'secp256k1'
}

/** PBKDF2's pseudorandom functions; HMAC-SHA1 is the default when none is named (RFC 8018 A.2). */
const PRF_BY_OID = {
  '1.2.840.113549.2.7': 'SHA-1',
  '1.2.840.113549.2.8': 'SHA-224',
  '1.2.840.113549.2.9': 'SHA-256',
  '1.2.840.113549.2.10': 'SHA-384',
  '1.2.840.113549.2.11': 'SHA-512'
}

const CIPHER_BY_OID = {
  '2.16.840.1.101.3.4.1.2': { name: 'AES-CBC', length: 128 },
  '2.16.840.1.101.3.4.1.22': { name: 'AES-CBC', length: 192 },
  '2.16.840.1.101.3.4.1.42': { name: 'AES-CBC', length: 256 },
  '2.16.840.1.101.3.4.1.6': { name: 'AES-GCM', length: 128 },
  '2.16.840.1.101.3.4.1.26': { name: 'AES-GCM', length: 192 },
  '2.16.840.1.101.3.4.1.46': { name: 'AES-GCM', length: 256 }
}

/** Key sizes, and the octet length of a coordinate (and of r and s), per curve. */
export const CURVES = {
  'P-256': { bits: 256, bytes: 32, ssh: 'nistp256', oid: '1.2.840.10045.3.1.7' },
  'P-384': { bits: 384, bytes: 48, ssh: 'nistp384', oid: '1.3.132.0.34' },
  'P-521': { bits: 521, bytes: 66, ssh: 'nistp521', oid: '1.3.132.0.35' }
}

/** The PBKDF2 iteration count new encrypted keys get: OWASP's 2023 figure for PBKDF2-HMAC-SHA256. */
export const DEFAULT_ITERATIONS = 600000

/** Refused above this when decrypting: no real key needs it, and it would hang the tab. */
const MAX_ITERATIONS = 10000000

// BYTES

export function hexToBytes(text) {
  const compact = text.replace(/[\s:]+/g, '')
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(compact)) {
    return null
  }
  return Uint8Array.from(compact.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}

/** Bytes written as `base64`, `base64url` or `hex`. */
export function encodeBytes(bytes, encoding) {
  switch (encoding) {
    case 'hex':
      return bytesToHex(bytes)
    case 'base64url':
      return bytesToBase64Url(bytes)
    default:
      return bytesToBase64(bytes)
  }
}

/** Bytes read from `base64`, `base64url` or `hex`; null when the text is not that encoding. */
export function decodeBytes(text, encoding) {
  const trimmed = text.trim()
  switch (encoding) {
    case 'hex':
      return hexToBytes(trimmed)
    case 'base64url':
      return base64UrlToBytes(trimmed.replace(/\s+/g, '').replace(/=+$/, ''))
    default:
      return base64ToBytes(trimmed)
  }
}

function nodeBytes(bytes, node) {
  return bytes.slice(node.offset, node.offset + node.headerLength + node.length)
}

/** Unsigned big-endian bytes without leading zero octets (at least one octet). */
function stripZeros(bytes) {
  let start = 0
  while (start < bytes.length - 1 && bytes[start] === 0) start++
  return bytes.subarray(start)
}

function bitLength(bytes) {
  const trimmed = stripZeros(bytes)
  return trimmed[0] === 0 ? 0 : (trimmed.length - 1) * 8 + (32 - Math.clz32(trimmed[0]))
}

// READING WHAT WAS PASTED

/** The kind and curve an AlgorithmIdentifier names, or a refusal naming the algorithm. */
function algorithmOf(algId) {
  const oidText = decodeOid(algId.children[0].content)
  if (oidText === OID.rsa) return { kind: 'rsa' }
  if (oidText === OID.ed25519) return { kind: 'ed25519' }
  if (oidText === OID.x25519) return { kind: 'x25519' }
  if (oidText === OID.ec) {
    const params = algId.children[1]
    const curveOid = isUniversal(params, 6) ? decodeOid(params.content) : null
    if (curveOid && CURVE_BY_OID[curveOid]) {
      return { kind: 'ec', curve: CURVE_BY_OID[curveOid] }
    }
    throw new KeyError('unsupportedAlgorithm', {
      algorithm: UNSUPPORTED_BY_OID[curveOid] ?? curveOid ?? 'EC'
    })
  }
  throw new KeyError('unsupportedAlgorithm', { algorithm: UNSUPPORTED_BY_OID[oidText] ?? oidText })
}

function readSpki(bytes) {
  const root = parseDer(bytes)
  return { format: 'spki', data: bytes, isPrivate: false, ...algorithmOf(root.children[0]) }
}

function readPkcs8(bytes) {
  const root = parseDer(bytes)
  return { format: 'pkcs8', data: bytes, isPrivate: true, ...algorithmOf(root.children[1]) }
}

/** A PKCS #1 RSAPrivateKey, wrapped as the PKCS #8 WebCrypto imports. */
function pkcs1PrivateToPkcs8(bytes) {
  return sequence(integer(0), sequence(oid(OID.rsa), nul()), octetString(bytes))
}

/** A PKCS #1 RSAPublicKey, wrapped as an SPKI. */
function pkcs1PublicToSpki(bytes) {
  return sequence(sequence(oid(OID.rsa), nul()), bitString(bytes))
}

/**
 * A SEC 1 ECPrivateKey, wrapped as PKCS #8. The curve moves from the key's own `[0]` parameters into
 * the AlgorithmIdentifier, and is dropped from inside, as RFC 5915 §3 has it for PKCS #8.
 */
function sec1ToPkcs8(bytes) {
  const root = parseDer(bytes)
  const [version, privateKey, ...rest] = root.children
  if (!isUniversal(version, 2) || !isUniversal(privateKey, 4)) {
    throw new KeyError('invalid')
  }
  const params = rest.find((node) => isContext(node, 0))
  const publicKey = rest.find((node) => isContext(node, 1))
  const curveOid = params?.children?.[0] ? decodeOid(params.children[0].content) : null
  if (!curveOid) {
    throw new KeyError('sec1NoCurve')
  }
  if (!CURVE_BY_OID[curveOid]) {
    throw new KeyError('unsupportedAlgorithm', {
      algorithm: UNSUPPORTED_BY_OID[curveOid] ?? curveOid
    })
  }
  const inner = sequence(
    integer(1),
    nodeBytes(bytes, privateKey),
    ...(publicKey ? [nodeBytes(bytes, publicKey)] : [])
  )
  return sequence(integer(0), sequence(oid(OID.ec), oid(curveOid)), octetString(inner))
}

/** The SPKI inside a PKCS #10 certificate request: the third member of CertificationRequestInfo. */
function spkiFromCsr(bytes) {
  const root = parseDer(bytes)
  return nodeBytes(bytes, root.children[0].children[2])
}

/** Bare DER, its kind told by its shape. */
function readDer(bytes) {
  let root
  try {
    root = parseDer(bytes)
  } catch {
    throw new KeyError('unrecognized')
  }
  const kids = root.children ?? []
  const seq = (node) => isUniversal(node, 16)
  // -> Certificate: TBSCertificate, signature algorithm, signature
  if (kids.length === 3 && seq(kids[0]) && seq(kids[1]) && isUniversal(kids[2], 3)) {
    return kids[0].children?.length === 4
      ? readSpki(spkiFromCsr(bytes))
      : readSpki(spkiFromCertificate(bytes))
  }
  if (kids.length === 2 && seq(kids[0]) && isUniversal(kids[1], 3)) {
    return readSpki(bytes)
  }
  if (kids.length === 2 && seq(kids[0]) && isUniversal(kids[1], 4)) {
    return { format: 'encrypted', data: bytes, isPrivate: true }
  }
  if (kids.length >= 3 && isUniversal(kids[0], 2) && seq(kids[1]) && isUniversal(kids[2], 4)) {
    return readPkcs8(bytes)
  }
  if (kids.length >= 9 && kids.every((kid) => isUniversal(kid, 2))) {
    return readPkcs8(pkcs1PrivateToPkcs8(bytes))
  }
  if (kids.length === 2 && kids.every((kid) => isUniversal(kid, 2))) {
    return readSpki(pkcs1PublicToSpki(bytes))
  }
  if (isUniversal(kids[0], 2) && decodeInteger(kids[0].content) === 1n && isUniversal(kids[1], 4)) {
    return readPkcs8(sec1ToPkcs8(bytes))
  }
  throw new KeyError('unrecognized')
}

function readPemBlock(block, fullText) {
  if (!block.bytes) {
    throw new KeyError(block.label === 'OPENSSH PRIVATE KEY' ? 'opensshPrivate' : 'invalid')
  }
  switch (block.label) {
    case 'PUBLIC KEY':
      return readSpki(block.bytes)
    case 'PRIVATE KEY':
      return readPkcs8(block.bytes)
    case 'ENCRYPTED PRIVATE KEY':
      return { format: 'encrypted', data: block.bytes, isPrivate: true }
    case 'RSA PRIVATE KEY':
    case 'EC PRIVATE KEY':
      // -> The legacy OpenSSL encryption, announced by headers inside the block
      if (/Proc-Type:\s*4,ENCRYPTED/.test(fullText)) {
        throw new KeyError('legacyEncrypted')
      }
      return block.label === 'RSA PRIVATE KEY'
        ? readPkcs8(pkcs1PrivateToPkcs8(block.bytes))
        : readPkcs8(sec1ToPkcs8(block.bytes))
    case 'RSA PUBLIC KEY':
      return readSpki(pkcs1PublicToSpki(block.bytes))
    case 'CERTIFICATE':
      return readSpki(spkiFromCertificate(block.bytes))
    case 'CERTIFICATE REQUEST':
    case 'NEW CERTIFICATE REQUEST':
      return readSpki(spkiFromCsr(block.bytes))
    case 'OPENSSH PRIVATE KEY':
      throw new KeyError('opensshPrivate')
    default:
      throw new KeyError('pemLabel', { label: block.label })
  }
}

// -> OpenSSH's wire format (RFC 4251 §5): uint32 lengths before strings and mpints

function sshReader(blob) {
  let pos = 0
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  return {
    string() {
      if (pos + 4 > blob.length) throw new KeyError('invalid')
      const length = view.getUint32(pos)
      pos += 4
      if (pos + length > blob.length) throw new KeyError('invalid')
      const out = blob.subarray(pos, pos + length)
      pos += length
      return out
    },
    done() {
      return pos === blob.length
    }
  }
}

function sshString(bytes) {
  const out = new Uint8Array(4 + bytes.length)
  new DataView(out.buffer).setUint32(0, bytes.length)
  out.set(bytes, 4)
  return out
}

/** An mpint: two's complement, so an unsigned value with its top bit set gets a zero octet first. */
function sshMpint(bytes) {
  const trimmed = stripZeros(bytes)
  return sshString(trimmed[0] & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed)
}

const SSH_TYPES = [
  'ssh-rsa',
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521'
]

/** The public key in an OpenSSH wire blob, as a JWK. */
function jwkFromSshBlob(blob) {
  const reader = sshReader(blob)
  const type = new TextDecoder().decode(reader.string())
  let jwk
  if (type === 'ssh-rsa') {
    const e = reader.string()
    const n = reader.string()
    jwk = { kty: 'RSA', n: bytesToBase64Url(stripZeros(n)), e: bytesToBase64Url(stripZeros(e)) }
  } else if (type === 'ssh-ed25519') {
    const x = reader.string()
    if (x.length !== 32) throw new KeyError('invalid')
    jwk = { kty: 'OKP', crv: 'Ed25519', x: bytesToBase64Url(x) }
  } else if (type.startsWith('ecdsa-sha2-')) {
    const curve = Object.keys(CURVES).find((name) => `ecdsa-sha2-${CURVES[name].ssh}` === type)
    const curveName = new TextDecoder().decode(reader.string())
    const point = reader.string()
    const size = CURVES[curve]?.bytes
    if (
      !curve ||
      curveName !== CURVES[curve].ssh ||
      point[0] !== 4 ||
      point.length !== 1 + 2 * size
    ) {
      throw new KeyError('invalid')
    }
    jwk = {
      kty: 'EC',
      crv: curve,
      x: bytesToBase64Url(point.subarray(1, 1 + size)),
      y: bytesToBase64Url(point.subarray(1 + size))
    }
  } else {
    throw new KeyError('unsupportedAlgorithm', { algorithm: type })
  }
  if (!reader.done()) {
    throw new KeyError('invalid')
  }
  return { jwk, type }
}

const KIND_BY_KTY = { RSA: 'rsa', EC: 'ec' }

function readJwkObject(jwk, extra = {}) {
  let kind = KIND_BY_KTY[jwk.kty]
  if (jwk.kty === 'OKP') {
    kind = { Ed25519: 'ed25519', X25519: 'x25519' }[jwk.crv]
  }
  if (!kind) {
    throw new KeyError('unsupportedAlgorithm', {
      algorithm: jwk.kty === 'oct' ? 'oct (symmetric)' : (jwk.crv ?? jwk.kty ?? '?')
    })
  }
  if (kind === 'ec' && !CURVES[jwk.crv]) {
    throw new KeyError('unsupportedAlgorithm', { algorithm: jwk.crv ?? 'EC' })
  }
  return {
    format: 'jwk',
    data: jwk,
    isPrivate: typeof jwk.d === 'string',
    kind,
    curve: kind === 'ec' ? jwk.crv : undefined,
    ...extra
  }
}

/** The RFC 4716 armour `ssh-keygen -e` writes: headers (perhaps continued with `\`), then base64. */
function readSsh2Armour(text) {
  const match = /---- BEGIN SSH2 PUBLIC KEY ----([\s\S]*?)---- END SSH2 PUBLIC KEY ----/.exec(text)
  if (!match) return null
  const lines = match[1].split(/\r?\n/).map((line) => line.trim())
  let comment = ''
  const body = []
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    if (line.includes(':')) {
      while (line.endsWith('\\') && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i]
      const [name, ...value] = line.split(':')
      if (name.trim().toLowerCase() === 'comment') {
        comment = value
          .join(':')
          .trim()
          .replace(/^"(.*)"$/, '$1')
      }
    } else if (line) {
      body.push(line)
    }
  }
  const blob = base64ToBytes(body.join(''))
  if (!blob) throw new KeyError('invalid')
  const { jwk } = jwkFromSshBlob(blob)
  return readJwkObject(jwk, { source: 'ssh2', comment })
}

/**
 * What a pasted key is, worked out without WebCrypto.
 *
 * @returns {{ format: 'spki' | 'pkcs8' | 'jwk' | 'encrypted', data: Uint8Array | object, isPrivate: boolean, kind?: string, curve?: string, source?: string, comment?: string }}
 * @throws {KeyError}
 */
export function readKey(text) {
  const trimmed = text.trim()
  if (!trimmed) {
    throw new KeyError('empty')
  }

  if (trimmed.startsWith('{')) {
    let jwk
    try {
      jwk = JSON.parse(trimmed)
    } catch {
      throw new KeyError('json')
    }
    if (!jwk || typeof jwk.kty !== 'string') {
      throw new KeyError('json')
    }
    return readJwkObject(jwk, { source: 'jwk' })
  }

  const sshLine = /^(\S+)\s+([A-Za-z0-9+/]+={0,2})(?:\s+(.*))?$/.exec(trimmed)
  if (sshLine && SSH_TYPES.includes(sshLine[1])) {
    const blob = base64ToBytes(sshLine[2])
    if (!blob) throw new KeyError('invalid')
    const { jwk, type } = jwkFromSshBlob(blob)
    if (type !== sshLine[1]) throw new KeyError('invalid')
    return readJwkObject(jwk, { source: 'openssh', comment: sshLine[3]?.trim() ?? '' })
  }

  const ssh2 = readSsh2Armour(trimmed)
  if (ssh2) return ssh2

  // -> `openssl ecparam -genkey` puts an EC PARAMETERS block before the key: it is skipped
  const blocks = splitInput(trimmed).filter((block) => block.label !== 'EC PARAMETERS')
  if (blocks.length === 0) {
    throw new KeyError('unrecognized')
  }
  try {
    const [block] = blocks
    const read = block.label
      ? readPemBlock(block, trimmed)
      : block.bytes
        ? readDer(block.bytes)
        : null
    if (!read) throw new KeyError('unrecognized')
    return { ...read, source: block.label ? 'pem' : 'der' }
  } catch (err) {
    if (err instanceof KeyError) throw err
    // -> A malformed structure surfaces from `parseDer` or a missing child: one answer for both
    throw new KeyError('invalid')
  }
}

/** A PKCS #8 that came out of `decryptPkcs8`, read for `loadKey`. */
export function readDecrypted(pkcs8) {
  return { ...readPkcs8(pkcs8), source: 'encrypted' }
}

// ENCRYPTED PKCS #8 (RFC 8018 PBES2)

async function pbkdf2Key(passphrase, salt, iterations, hash, cipher, usage) {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash }, base, cipher, false, [
    usage
  ])
}

/**
 * The PKCS #8 inside an EncryptedPrivateKeyInfo. PBES2 with PBKDF2 and AES (CBC or GCM) -- what
 * OpenSSL writes by default -- is what WebCrypto can undo; PBES1, scrypt and DES are refused by name.
 *
 * @throws {KeyError} `encryptionUnsupported`, or `passphrase` when it does not decrypt.
 */
export async function decryptPkcs8(der, passphrase) {
  let salt, iterations, hash, cipher, iv, tagLength, ciphertext
  try {
    const root = parseDer(der)
    const [algId, encrypted] = root.children
    if (decodeOid(algId.children[0].content) !== OID.pbes2) {
      throw new KeyError('encryptionUnsupported', { scheme: 'PBES1' })
    }
    const [kdf, enc] = algId.children[1].children
    const kdfOid = decodeOid(kdf.children[0].content)
    if (kdfOid !== OID.pbkdf2) {
      throw new KeyError('encryptionUnsupported', {
        scheme: kdfOid === OID.scrypt ? 'scrypt' : kdfOid
      })
    }
    const kdfParams = kdf.children[1].children
    salt = kdfParams[0].content
    iterations = Number(decodeInteger(kdfParams[1].content))
    const prf = kdfParams.slice(2).find((node) => isUniversal(node, 16))
    hash = prf ? PRF_BY_OID[decodeOid(prf.children[0].content)] : 'SHA-1'
    const encOid = decodeOid(enc.children[0].content)
    cipher = CIPHER_BY_OID[encOid]
    if (!cipher || !hash) {
      throw new KeyError('encryptionUnsupported', { scheme: cipher ? 'PRF' : encOid })
    }
    if (cipher.name === 'AES-CBC') {
      iv = enc.children[1].content
    } else {
      const [nonce, icvLen] = enc.children[1].children
      iv = nonce.content
      tagLength = (icvLen ? Number(decodeInteger(icvLen.content)) : 12) * 8
    }
    ciphertext = encrypted.content
  } catch (err) {
    throw err instanceof KeyError ? err : new KeyError('invalid')
  }
  if (iterations > MAX_ITERATIONS) {
    throw new KeyError('iterations', { iterations: iterations.toLocaleString() })
  }
  let plain
  try {
    const key = await pbkdf2Key(passphrase, salt, iterations, hash, cipher, 'decrypt')
    const params =
      cipher.name === 'AES-CBC' ? { name: 'AES-CBC', iv } : { name: 'AES-GCM', iv, tagLength }
    plain = new Uint8Array(await crypto.subtle.decrypt(params, key, ciphertext))
    // -> A wrong passphrase can still unpad cleanly about one time in 256: the result must parse too
    readPkcs8(plain)
  } catch (err) {
    if (err instanceof KeyError && err.code === 'unsupportedAlgorithm') throw err
    throw new KeyError('passphrase')
  }
  return plain
}

/**
 * A PKCS #8 encrypted with a passphrase: PBES2, PBKDF2-HMAC-SHA256 over a random 16-byte salt, and
 * AES-256-CBC under a random IV -- the scheme `openssl pkcs8 -topk8` uses, which it reads back.
 */
export async function encryptPkcs8(pkcs8, passphrase, iterations = DEFAULT_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(16))
  const key = await pbkdf2Key(
    passphrase,
    salt,
    iterations,
    'SHA-256',
    { name: 'AES-CBC', length: 256 },
    'encrypt'
  )
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, pkcs8)
  )
  const algorithm = sequence(
    oid(OID.pbes2),
    sequence(
      sequence(
        oid(OID.pbkdf2),
        sequence(octetString(salt), integer(iterations), sequence(oid(OID.hmacSha256), nul()))
      ),
      sequence(oid(OID.aes256Cbc), octetString(iv))
    )
  )
  return toPem('ENCRYPTED PRIVATE KEY', sequence(algorithm, octetString(ciphertext)))
}

// LOADING

/** How a key of each kind is imported: the algorithm is only a label until it is used. */
export function importAlgorithm(kind, curve) {
  switch (kind) {
    case 'rsa':
      return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
    case 'ec':
      return { name: 'ECDSA', namedCurve: curve }
    case 'ed25519':
      return { name: 'Ed25519' }
    default:
      return { name: 'X25519' }
  }
}

function keyUsages(kind, isPrivate) {
  if (kind === 'x25519') {
    return isPrivate ? ['deriveBits'] : []
  }
  return isPrivate ? ['sign'] : ['verify']
}

/** Each kind's JWK members, in the order the specifications list them. */
const JWK_MEMBERS = {
  rsa: ['kty', 'n', 'e', 'd', 'p', 'q', 'dp', 'dq', 'qi'],
  ec: ['kty', 'crv', 'x', 'y', 'd'],
  ed25519: ['kty', 'crv', 'x', 'd'],
  x25519: ['kty', 'crv', 'x', 'd']
}

const PRIVATE_MEMBERS = new Set(['d', 'p', 'q', 'dp', 'dq', 'qi'])

/** A JWK with only the key's own members -- no `alg`, `ext` or `key_ops` WebCrypto adds -- in order. */
function tidyJwk(jwk, kind, isPrivate) {
  const out = {}
  for (const member of JWK_MEMBERS[kind]) {
    if (jwk[member] !== undefined && (isPrivate || !PRIVATE_MEMBERS.has(member))) {
      out[member] = jwk[member]
    }
  }
  return out
}

/**
 * A read key, imported into WebCrypto and exported back out in every form.
 *
 * @returns {Promise<{ kind: string, curve?: string, bits: number, isPrivate: boolean, spki: Uint8Array, pkcs8: Uint8Array | null, jwkPublic: object, jwkPrivate: object | null, comment: string, source: string }>}
 * @throws {KeyError}
 */
export async function loadKey(read) {
  const { kind, curve, isPrivate } = read
  if (
    (kind === 'ed25519' || kind === 'x25519') &&
    !(await supportsAlgorithm(kind === 'ed25519' ? 'Ed25519' : 'X25519'))
  ) {
    throw new KeyError('browserUnsupported', {
      algorithm: kind === 'ed25519' ? 'Ed25519' : 'X25519'
    })
  }
  const algorithm = importAlgorithm(kind, curve)
  let jwkPublic, jwkPrivate, pkcs8, spki
  try {
    if (isPrivate) {
      const key =
        read.format === 'jwk'
          ? await crypto.subtle.importKey(
              'jwk',
              tidyJwk(read.data, kind, true),
              algorithm,
              true,
              keyUsages(kind, true)
            )
          : await crypto.subtle.importKey(
              'pkcs8',
              read.data,
              algorithm,
              true,
              keyUsages(kind, true)
            )
      jwkPrivate = tidyJwk(await crypto.subtle.exportKey('jwk', key), kind, true)
      pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key))
      jwkPublic = tidyJwk(jwkPrivate, kind, false)
      const publicKey = await crypto.subtle.importKey(
        'jwk',
        jwkPublic,
        algorithm,
        true,
        keyUsages(kind, false)
      )
      spki = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey))
    } else {
      const key =
        read.format === 'jwk'
          ? await crypto.subtle.importKey(
              'jwk',
              tidyJwk(read.data, kind, false),
              algorithm,
              true,
              keyUsages(kind, false)
            )
          : await crypto.subtle.importKey(
              'spki',
              read.data,
              algorithm,
              true,
              keyUsages(kind, false)
            )
      jwkPublic = tidyJwk(await crypto.subtle.exportKey('jwk', key), kind, false)
      spki = new Uint8Array(await crypto.subtle.exportKey('spki', key))
    }
  } catch {
    throw new KeyError('rejected')
  }
  let bits = 256
  if (kind === 'rsa') bits = bitLength(base64UrlToBytes(jwkPublic.n))
  if (kind === 'ec') bits = CURVES[curve].bits
  return {
    kind,
    curve,
    bits,
    isPrivate,
    spki,
    pkcs8: pkcs8 ?? null,
    jwkPublic,
    jwkPrivate: jwkPrivate ?? null,
    comment: read.comment ?? '',
    source: read.source ?? ''
  }
}

/**
 * A new key pair: RSA with a modulus of `bits` and exponent 65537, ECDSA on `curve`, Ed25519 or
 * X25519, loaded as a pasted private key would be.
 */
export async function generateKey({ kind, bits, curve }) {
  let algorithm
  if (kind === 'rsa') {
    algorithm = {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: bits,
      publicExponent: Uint8Array.of(1, 0, 1),
      hash: 'SHA-256'
    }
  } else {
    algorithm = importAlgorithm(kind, curve)
  }
  if (
    (kind === 'ed25519' || kind === 'x25519') &&
    !(await supportsAlgorithm(kind === 'ed25519' ? 'Ed25519' : 'X25519'))
  ) {
    throw new KeyError('browserUnsupported', {
      algorithm: kind === 'ed25519' ? 'Ed25519' : 'X25519'
    })
  }
  const pair = await crypto.subtle.generateKey(
    algorithm,
    true,
    keyUsages(kind, true).concat(keyUsages(kind, false))
  )
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  return loadKey({
    format: 'pkcs8',
    data: pkcs8,
    isPrivate: true,
    kind,
    curve,
    source: 'generated'
  })
}

// WRITING

export function publicPem(info) {
  return toPem('PUBLIC KEY', info.spki)
}

export function privatePem(info) {
  return info.pkcs8 ? toPem('PRIVATE KEY', info.pkcs8) : ''
}

export function jwkText(jwk) {
  return jwk ? JSON.stringify(jwk, null, 2) : ''
}

/** The OpenSSH wire blob of a public key; null for X25519, which SSH has no key type for. */
export function sshBlob(info) {
  const jwk = info.jwkPublic
  const text = (str) => sshString(new TextEncoder().encode(str))
  switch (info.kind) {
    case 'rsa':
      return concat(
        text('ssh-rsa'),
        sshMpint(base64UrlToBytes(jwk.e)),
        sshMpint(base64UrlToBytes(jwk.n))
      )
    case 'ed25519':
      return concat(text('ssh-ed25519'), sshString(base64UrlToBytes(jwk.x)))
    case 'ec': {
      const name = CURVES[info.curve].ssh
      const point = concat(Uint8Array.of(4), base64UrlToBytes(jwk.x), base64UrlToBytes(jwk.y))
      return concat(text(`ecdsa-sha2-${name}`), text(name), sshString(point))
    }
    default:
      return null
  }
}

/** The `authorized_keys` line: type, base64 blob and, where there is one, the comment. */
export function sshPublicLine(info, comment = info.comment) {
  const blob = sshBlob(info)
  if (!blob) return ''
  const type = new TextDecoder().decode(
    blob.subarray(4, 4 + new DataView(blob.buffer).getUint32(0))
  )
  return [type, bytesToBase64(blob), comment?.trim()].filter(Boolean).join(' ')
}

/**
 * Every fingerprint of a key: OpenSSH's `SHA256:` and legacy `MD5:` (as `ssh-keygen -l` prints them),
 * the SHA-256 of the SPKI -- as hex, the form a DANE TLSA record holds, and as base64, an HTTP
 * public key pin's form -- and the RFC 7638 JWK thumbprint.
 */
export async function keyFingerprints(info) {
  const blob = sshBlob(info)
  const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const spkiDigest = await sha256(info.spki)
  return {
    sshSha256: blob ? `SHA256:${bytesToBase64(await sha256(blob)).replace(/=+$/, '')}` : '',
    sshMd5: blob ? `MD5:${(await md5(blob)).match(/../g).join(':')}` : '',
    spkiSha256Hex: bytesToHex(spkiDigest),
    spkiSha256Base64: bytesToBase64(spkiDigest),
    jwkThumbprint: (await jwkThumbprint(info.jwkPublic)) ?? ''
  }
}

// SIGNING

export const HASHES = ['SHA-256', 'SHA-384', 'SHA-512']

const HASH_BYTES = { 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 }

/**
 * The WebCrypto algorithm for importing and for signing, per key kind and the choices made:
 * `scheme` (`pkcs1` or `pss`) for RSA, `hash` for RSA and ECDSA. RSA-PSS uses a salt as long as the
 * hash, as JWS (RFC 7518 §3.5) and `openssl -sigopt rsa_pss_saltlen:digest` do.
 */
function signingAlgorithm(info, { scheme, hash }) {
  switch (info.kind) {
    case 'rsa':
      return scheme === 'pss'
        ? {
            import: { name: 'RSA-PSS', hash },
            sign: { name: 'RSA-PSS', saltLength: HASH_BYTES[hash] }
          }
        : { import: { name: 'RSASSA-PKCS1-v1_5', hash }, sign: { name: 'RSASSA-PKCS1-v1_5' } }
    case 'ec':
      return { import: { name: 'ECDSA', namedCurve: info.curve }, sign: { name: 'ECDSA', hash } }
    case 'ed25519':
      return { import: { name: 'Ed25519' }, sign: { name: 'Ed25519' } }
    default:
      throw new KeyError('cannotSign')
  }
}

/**
 * The signature of `message` with a loaded private key. For ECDSA this is WebCrypto's raw `r || s`;
 * `ecdsaRawToDer` gives the DER form OpenSSL writes.
 */
export async function signMessage(info, options, message) {
  if (!info.pkcs8) {
    throw new KeyError('needPrivate')
  }
  const algorithm = signingAlgorithm(info, options)
  const key = await crypto.subtle.importKey('pkcs8', info.pkcs8, algorithm.import, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign(algorithm.sign, key, message))
}

/**
 * Whether `signature` is a valid signature of `message` under the key's public half. An ECDSA
 * signature is accepted raw (`r || s`) or as DER.
 */
export async function verifyMessage(info, options, message, signature) {
  const algorithm = signingAlgorithm(info, options)
  let sig = signature
  if (info.kind === 'ec') {
    const size = CURVES[info.curve].bytes
    if (signature.length !== 2 * size) {
      sig = ecdsaDerToRaw(signature, size)
      if (!sig) throw new KeyError('signatureFormat')
    }
  }
  const key = await crypto.subtle.importKey('spki', info.spki, algorithm.import, false, ['verify'])
  return crypto.subtle.verify(algorithm.sign, key, sig, message)
}

/** An ECDSA signature from WebCrypto's `r || s` to DER's `SEQUENCE { r INTEGER, s INTEGER }`. */
export function ecdsaRawToDer(raw) {
  const half = raw.length / 2
  return sequence(integer(raw.subarray(0, half)), integer(raw.subarray(half)))
}

/** An ECDSA DER signature as `r || s`, each `size` octets; null when it is not one. */
export function ecdsaDerToRaw(der, size) {
  try {
    const root = parseDer(der)
    if (!isUniversal(root, 16) || root.children.length !== 2) return null
    const out = new Uint8Array(2 * size)
    for (const [i, node] of root.children.entries()) {
      if (!isUniversal(node, 2) || node.content[0] & 0x80) return null
      const value = stripZeros(node.content)
      if (value.length > size) return null
      out.set(value, (i + 1) * size - value.length)
    }
    return out
  } catch {
    return null
  }
}
