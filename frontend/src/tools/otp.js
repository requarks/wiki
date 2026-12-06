/**
 * One-time passwords for the TOTP / HOTP tool (`ToolOtp.vue`): HOTP (RFC 4226), TOTP on top of it
 * (RFC 6238), and the `otpauth://` Key URI Format authenticator apps scan.
 *
 * The HMAC is `hash-wasm`'s rather than `crypto.subtle`'s, so codes come out on a wiki served over
 * plain http too, where browsers withhold Web Crypto (see `cryptoSupport.js`).
 */

import { createHMAC, createSHA1, createSHA256, createSHA512 } from 'hash-wasm'

import { decode, encode, parseHex } from './baseEncoding'

/** The three hash functions RFC 6238 names, by the spelling the Key URI Format uses. */
const HASHES = { SHA1: createSHA1, SHA256: createSHA256, SHA512: createSHA512 }

export const OTP_ALGORITHMS = Object.keys(HASHES)

/** How far ahead of the expected counter an HOTP code is still accepted, as RFC 4226 §7.4 suggests. */
export const HOTP_LOOK_AHEAD = 10

// SECRETS

/**
 * The secret's bytes from what was typed: Base32 regardless of case, spaces, hyphens and padding,
 * the way apps print it -- or hexadecimal.
 *
 * @param {string} input
 * @param {'base32' | 'hex'} format
 * @returns {{ bytes: Uint8Array } | { error: 'empty' | 'char' | 'length' | 'odd', char?: string }}
 */
export function parseSecret(input, format) {
  if (format === 'hex') {
    const hex = parseHex(input)
    if (hex.error) {
      return hex
    }
    return hex.bytes.length > 0 ? hex : { error: 'empty' }
  }
  const cleaned = input.replace(/[\s=-]/g, '')
  if (!cleaned) {
    return { error: 'empty' }
  }
  const decoded = decode(cleaned, 'base32')
  if (decoded.error) {
    return decoded.error === 'char' ? { error: 'char', char: decoded.char } : { error: 'length' }
  }
  return decoded.bytes.length > 0 ? { bytes: decoded.bytes } : { error: 'empty' }
}

/** A secret as authenticator apps expect it: uppercase Base32, unpadded. */
export function secretToBase32(bytes) {
  return encode(bytes, 'base32', { pad: false })
}

/** 20 random bytes -- the length of an HMAC-SHA-1 output, which RFC 4226 §4 recommends. */
export function randomSecret() {
  return crypto.getRandomValues(new Uint8Array(20))
}

// CODES

/**
 * The HOTP value for one counter (RFC 4226 §5.3): HMAC over the counter as eight big-endian bytes,
 * dynamically truncated to 31 bits, the last `digits` decimal digits of that.
 *
 * @param {Uint8Array} secret
 * @param {number | bigint} counter
 * @param {{ algorithm: 'SHA1' | 'SHA256' | 'SHA512', digits: number }} options
 */
export async function hotp(secret, counter, { algorithm, digits }) {
  const message = new Uint8Array(8)
  new DataView(message.buffer).setBigUint64(0, BigInt(counter))
  const hmac = await createHMAC(HASHES[algorithm](), secret)
  hmac.init()
  hmac.update(message)
  const mac = hmac.digest('binary')
  const offset = mac[mac.length - 1] & 0x0f
  const binary =
    ((mac[offset] & 0x7f) << 24) |
    (mac[offset + 1] << 16) |
    (mac[offset + 2] << 8) |
    mac[offset + 3]
  return String(binary % 10 ** digits).padStart(digits, '0')
}

/** The TOTP time step a moment falls in (RFC 6238 §4.2, T0 = 0). */
export function timeStep(unixSeconds, period) {
  return Math.floor(unixSeconds / period)
}

/** Seconds left before the code for `unixSeconds` changes. */
export function secondsLeft(unixSeconds, period) {
  return period - (unixSeconds % period)
}

/**
 * Where a typed code matches. For TOTP the step before and after the current one are tried too, the
 * usual allowance for a clock a little off; for HOTP the next `HOTP_LOOK_AHEAD` counters.
 *
 * @returns {Promise<{ offset: number } | { counter: number } | null>} The step offset (-1, 0, 1)
 *   for TOTP, the counter matched for HOTP, null for no match.
 */
export async function matchCode(code, secret, { type, step, counter, algorithm, digits }) {
  const typed = code.replace(/\s/g, '')
  if (typed.length !== digits || !/^\d+$/.test(typed)) {
    return null
  }
  const options = { algorithm, digits }
  if (type === 'totp') {
    for (const offset of [0, -1, 1]) {
      if ((await hotp(secret, step + offset, options)) === typed) {
        return { offset }
      }
    }
    return null
  }
  for (let candidate = counter; candidate <= counter + HOTP_LOOK_AHEAD; candidate++) {
    if ((await hotp(secret, candidate, options)) === typed) {
      return { counter: candidate }
    }
  }
  return null
}

// KEY URI FORMAT

/**
 * The `otpauth://` URI an authenticator app scans: `otpauth://TYPE/LABEL?PARAMETERS`, the label
 * `Issuer:account` with each half percent-encoded and the colon left bare, the issuer repeated as a
 * parameter as the format recommends.
 */
export function buildUri({ type, secret, issuer, account, algorithm, digits, period, counter }) {
  const label = issuer
    ? `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
    : encodeURIComponent(account)
  const params = [`secret=${secretToBase32(secret)}`]
  if (issuer) {
    params.push(`issuer=${encodeURIComponent(issuer)}`)
  }
  params.push(`algorithm=${algorithm}`, `digits=${digits}`)
  params.push(type === 'totp' ? `period=${period}` : `counter=${counter}`)
  return `otpauth://${type}/${label}?${params.join('&')}`
}

/**
 * The fields of a pasted `otpauth://` URI. Missing parameters take the format's defaults (SHA1, 6
 * digits, 30 seconds); an issuer parameter wins over the label's prefix, as the format says.
 *
 * @returns {{ type, secret, issuer, account, algorithm, digits, period, counter }
 *   | { error: 'scheme' | 'type' | 'secret' | 'algorithm' | 'digits' | 'period' | 'counter' }}
 */
export function parseUri(input) {
  let url
  try {
    url = new URL(input.trim())
  } catch {
    return { error: 'scheme' }
  }
  if (url.protocol !== 'otpauth:') {
    return { error: 'scheme' }
  }
  const type = url.hostname.toLowerCase()
  if (type !== 'totp' && type !== 'hotp') {
    return { error: 'type' }
  }

  let label = ''
  try {
    label = decodeURIComponent(url.pathname.replace(/^\//, ''))
  } catch {
    label = url.pathname.replace(/^\//, '')
  }
  const colon = label.indexOf(':')
  const labelIssuer = colon >= 0 ? label.slice(0, colon).trim() : ''
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim()

  const params = url.searchParams
  const secret = parseSecret(params.get('secret') ?? '', 'base32')
  if (secret.error) {
    return { error: 'secret' }
  }
  const algorithm = (params.get('algorithm') ?? 'SHA1').toUpperCase().replace('-', '')
  if (!OTP_ALGORITHMS.includes(algorithm)) {
    return { error: 'algorithm' }
  }
  const digits = Number(params.get('digits') ?? 6)
  if (digits !== 6 && digits !== 8) {
    return { error: 'digits' }
  }
  const period = Number(params.get('period') ?? 30)
  if (!Number.isInteger(period) || period < 1) {
    return { error: 'period' }
  }
  const counter = Number(params.get('counter') ?? 0)
  if (!Number.isSafeInteger(counter) || counter < 0) {
    return { error: 'counter' }
  }
  return {
    type,
    secret: secret.bytes,
    issuer: params.get('issuer') ?? labelIssuer,
    account,
    algorithm,
    digits,
    period,
    counter
  }
}
