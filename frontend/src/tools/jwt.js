/**
 * JWT / JWS decoding, signature verification and JWK thumbprints for the JWT tool (`ToolJwt.vue`).
 *
 * Verification is WebCrypto's, against a key the reader pastes: nothing here fetches a key from an
 * issuer or anywhere else. It is the one part that needs WebCrypto, and refuses with a code of its
 * own where it is missing (`noWebCrypto`) or lacks the token's algorithm (`algorithmUnsupported`);
 * decoding and thumbprints work on any origin. A JWS in the compact serialization only (RFC 7515 §7.1); a JWE is
 * recognised by its five parts and only its header is read, since everything else is ciphertext.
 */

import { base64ToBytes, bytesToHex } from './asn1'
import { supportsAlgorithm, webCryptoStatus } from './cryptoSupport'
import { shaDigest } from './shaDigest'
import { spkiFromCertificate, splitInput } from './x509'

export class JwtError extends Error {
  /** @param {string} code A key under `tools.jwt.error`. */
  constructor(code) {
    super(code)
    this.code = code
  }
}

/** The registered claims (RFC 7519 §4.1) the tool explains, in the order it lists them. */
export const REGISTERED_CLAIMS = ['iss', 'sub', 'aud', 'exp', 'nbf', 'iat', 'jti']

/** The claims holding a NumericDate. */
export const DATE_CLAIMS = new Set(['exp', 'nbf', 'iat'])

export function base64UrlToBytes(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) {
    return null
  }
  return base64ToBytes(str)
}

export function bytesToBase64Url(bytes) {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeJsonPart(part, code) {
  const bytes = base64UrlToBytes(part)
  if (!bytes) {
    throw new JwtError(code)
  }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('not an object')
    }
    return value
  } catch {
    throw new JwtError(code)
  }
}

/**
 * A token, taken apart.
 *
 * The payload of a JWS need not be JSON (only a JWT's is), so one that is not is kept as text, and
 * one that is not text either as hexadecimal.
 *
 * @returns {{ kind: 'jws', header: object, payload: object | null, payloadText: string, signature: Uint8Array, parts: string[] } | { kind: 'jwe', header: object }}
 */
export function decodeToken(input) {
  const token = input.replace(/\s+/g, '')
  const parts = token.split('.')
  if (parts.length === 5) {
    return { kind: 'jwe', header: decodeJsonPart(parts[0], 'header') }
  }
  if (parts.length !== 3) {
    throw new JwtError('parts')
  }
  const header = decodeJsonPart(parts[0], 'header')
  const signature = base64UrlToBytes(parts[2])
  if (!signature) {
    throw new JwtError('signature')
  }
  // -> RFC 7797: with `b64: false` the payload is sent as it is, not encoded
  if (header.b64 === false) {
    return { kind: 'jws', header, payload: null, payloadText: parts[1], signature, parts }
  }
  const payloadBytes = base64UrlToBytes(parts[1])
  if (!payloadBytes) {
    throw new JwtError('payload')
  }
  let payloadText
  try {
    payloadText = new TextDecoder('utf-8', { fatal: true }).decode(payloadBytes)
  } catch {
    return {
      kind: 'jws',
      header,
      payload: null,
      payloadText: bytesToHex(payloadBytes),
      signature,
      parts
    }
  }
  let payload = null
  try {
    const parsed = JSON.parse(payloadText)
    payload =
      parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    payload = null
  }
  return { kind: 'jws', header, payload, payloadText, signature, parts }
}

/** A NumericDate -- seconds since the epoch, possibly fractional -- as an instant. Null when it is not one. */
export function numericDate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  try {
    return Temporal.Instant.fromEpochMilliseconds(Math.trunc(value * 1000))
  } catch {
    return null
  }
}

// VERIFICATION

const HASHES = { 256: 'SHA-256', 384: 'SHA-384', 512: 'SHA-512' }

const CURVES = { 256: 'P-256', 384: 'P-384', 512: 'P-521' }

/**
 * What WebCrypto calls an algorithm the JWS names, for importing a key and for verifying with it.
 * Null for `none` and anything else it cannot verify.
 */
export function webCryptoAlgorithm(alg) {
  const match = /^(HS|RS|PS|ES)(256|384|512)$/.exec(alg ?? '')
  if (!match) {
    return alg === 'EdDSA' || alg === 'Ed25519'
      ? { kty: ['OKP'], import: { name: 'Ed25519' }, verify: { name: 'Ed25519' } }
      : null
  }
  const hash = HASHES[match[2]]
  switch (match[1]) {
    case 'HS':
      return { kty: ['oct'], import: { name: 'HMAC', hash }, verify: { name: 'HMAC' } }
    case 'RS':
      return {
        kty: ['RSA'],
        import: { name: 'RSASSA-PKCS1-v1_5', hash },
        verify: { name: 'RSASSA-PKCS1-v1_5' }
      }
    case 'PS':
      // -> RFC 7518 §3.5: the salt is as long as the hash
      return {
        kty: ['RSA'],
        import: { name: 'RSA-PSS', hash },
        verify: { name: 'RSA-PSS', saltLength: Number(match[2]) / 8 }
      }
    default:
      return {
        kty: ['EC'],
        import: { name: 'ECDSA', namedCurve: CURVES[match[2]] },
        verify: { name: 'ECDSA', hash }
      }
  }
}

/** The members of a JWK that make it a private key, dropped so it imports as the public half. */
const PRIVATE_MEMBERS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth']

/** A pasted JWK, or null when what was pasted is not JSON with a `kty`. */
export function parseJwk(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) {
    return null
  }
  try {
    const jwk = JSON.parse(trimmed)
    return jwk && typeof jwk.kty === 'string' ? jwk : null
  } catch {
    return null
  }
}

async function importKey(keyText, algorithm) {
  const jwk = parseJwk(keyText)
  if (jwk) {
    if (!algorithm.kty.includes(jwk.kty)) {
      throw new JwtError('keyType')
    }
    const usable = { ...jwk }
    // -> `key_ops` and `use` may say "sign", and `alg` may disagree with the header: neither should stop a check
    delete usable.key_ops
    delete usable.use
    delete usable.alg
    if (jwk.kty !== 'oct') {
      for (const member of PRIVATE_MEMBERS) {
        delete usable[member]
      }
    }
    return crypto.subtle.importKey('jwk', usable, algorithm.import, false, ['verify'])
  }
  if (algorithm.import.name === 'HMAC') {
    return crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(keyText),
      algorithm.import,
      false,
      ['verify']
    )
  }
  const [block] = splitInput(keyText)
  if (!block?.bytes) {
    throw new JwtError('key')
  }
  if (block.label === 'CERTIFICATE') {
    return crypto.subtle.importKey(
      'spki',
      spkiFromCertificate(block.bytes),
      algorithm.import,
      false,
      ['verify']
    )
  }
  if (block.label && block.label !== 'PUBLIC KEY') {
    throw new JwtError('keyFormat')
  }
  return crypto.subtle.importKey('spki', block.bytes, algorithm.import, false, ['verify'])
}

/**
 * Whether this browser can verify a token signed with `alg` here: WebCrypto present, and -- for
 * EdDSA -- with Ed25519 in it. The reason when it cannot, else null.
 *
 * @returns {Promise<'noWebCrypto' | 'algorithmUnsupported' | null>}
 */
export async function verificationUnavailable(alg) {
  if (!webCryptoStatus().available) {
    return 'noWebCrypto'
  }
  const algorithm = webCryptoAlgorithm(alg)
  if (algorithm?.import.name === 'Ed25519' && !(await supportsAlgorithm('Ed25519'))) {
    return 'algorithmUnsupported'
  }
  return null
}

/**
 * Whether the signature of a decoded JWS verifies with the pasted key: a shared secret (as text or
 * an `oct` JWK) for HMAC, else a public key as a JWK, an SPKI PEM or a certificate.
 *
 * @throws {JwtError} When the algorithm cannot be verified, or the key cannot be read for it --
 *   `noWebCrypto` and `algorithmUnsupported` when the browser cannot verify here at all.
 */
export async function verifySignature(decoded, keyText) {
  const algorithm = webCryptoAlgorithm(decoded.header.alg)
  if (!algorithm) {
    throw new JwtError(decoded.header.alg === 'none' ? 'algNone' : 'alg')
  }
  const unavailable = await verificationUnavailable(decoded.header.alg)
  if (unavailable) {
    throw new JwtError(unavailable)
  }
  let key
  try {
    key = await importKey(keyText, algorithm)
  } catch (err) {
    throw err instanceof JwtError ? err : new JwtError('key')
  }
  const signingInput = new TextEncoder().encode(`${decoded.parts[0]}.${decoded.parts[1]}`)
  return crypto.subtle.verify(algorithm.verify, key, decoded.signature, signingInput)
}

// THUMBPRINTS

/** The members a thumbprint is made of, per key type (RFC 7638 §3.2, RFC 8037 §2 for OKP). */
const THUMBPRINT_MEMBERS = {
  EC: ['crv', 'kty', 'x', 'y'],
  OKP: ['crv', 'kty', 'x'],
  RSA: ['e', 'kty', 'n'],
  oct: ['k', 'kty']
}

/**
 * The RFC 7638 SHA-256 thumbprint of a JWK, base64url. Null for a key type it is not defined for, or
 * a key missing one of the members it is made of.
 */
export async function jwkThumbprint(jwk) {
  const members = THUMBPRINT_MEMBERS[jwk.kty]
  if (!members || members.some((member) => typeof jwk[member] !== 'string')) {
    return null
  }
  // -> The required members only, in lexicographic order, with no whitespace
  const canonical = `{${members.map((member) => `${JSON.stringify(member)}:${JSON.stringify(jwk[member])}`).join(',')}}`
  // -> `shaDigest`, so a thumbprint is there on a plain-http wiki too
  return bytesToBase64Url(await shaDigest('SHA-256', new TextEncoder().encode(canonical)))
}
