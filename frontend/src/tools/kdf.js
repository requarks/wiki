/**
 * Key derivation for the Key Derivation tool (`ToolKdf.vue`): PBKDF2, HKDF, scrypt and Argon2.
 *
 * All of it is `hash-wasm`'s -- HKDF built here on its HMAC -- rather than `crypto.subtle`'s, so the
 * tool works on a wiki served over plain http too, where browsers withhold Web Crypto (see
 * `cryptoSupport.js`).
 */

import {
  argon2d,
  argon2i,
  argon2id,
  argon2Verify,
  createHMAC,
  createSHA1,
  createSHA256,
  createSHA384,
  createSHA512,
  pbkdf2,
  scrypt
} from 'hash-wasm'

import { parseHex } from './baseEncoding'

/** The HMAC hash functions PBKDF2 and HKDF are offered over, with their output lengths. */
export const HASHES = {
  'SHA-1': { create: createSHA1, length: 20 },
  'SHA-256': { create: createSHA256, length: 32 },
  'SHA-384': { create: createSHA384, length: 48 },
  'SHA-512': { create: createSHA512, length: 64 }
}

const ARGON2 = { argon2id, argon2i, argon2d }

/*
  The largest values accepted, so that a mistyped zero cannot hang the tab: every one of these runs on
  the page's own thread. Each is still well past what anyone would choose for a real deployment.
*/
export const LIMITS = {
  length: { min: 1, max: 1024 },
  pbkdf2Iterations: { min: 1, max: 10_000_000 },
  /** log2 N: N from 2 to 2^20. */
  scryptLogN: { min: 1, max: 20 },
  scryptR: { min: 1, max: 32 },
  scryptP: { min: 1, max: 16 },
  /** In KiB: 1 GiB at most. The floor of 8 per lane is Argon2's own. */
  argon2Memory: { min: 8, max: 1_048_576 },
  argon2Iterations: { min: 1, max: 64 },
  argon2Parallelism: { min: 1, max: 16 }
}

/** scrypt's working memory is 128 · N · r bytes; held to 1 GiB, the same ceiling as Argon2's. */
export const SCRYPT_MAX_BYTES = 1024 ** 3

/**
 * A typed number held to a range. `clamped` says whether it had to be moved, so the tool can say so
 * rather than derive from a value the reader did not type.
 */
export function limit(value, { min, max }) {
  const n = Number.parseInt(value, 10)
  if (Number.isNaN(n)) {
    return { value: min, clamped: true }
  }
  const held = Math.min(max, Math.max(min, n))
  return { value: held, clamped: held !== n }
}

/**
 * Bytes from a field, as UTF-8 text or as hexadecimal.
 *
 * @param {string} input
 * @param {'text' | 'hex'} format
 * @returns {{ bytes: Uint8Array } | { error: 'char' | 'odd', char?: string }}
 */
export function inputBytes(input, format) {
  return format === 'hex' ? parseHex(input) : { bytes: new TextEncoder().encode(input) }
}

/** 16 random bytes, the salt length RFC 9106 and NIST SP 800-132 both recommend. */
export function randomSalt() {
  return crypto.getRandomValues(new Uint8Array(16))
}

async function hmac(hash, key, ...parts) {
  const mac = await createHMAC(HASHES[hash].create(), key)
  mac.init()
  for (const part of parts) {
    mac.update(part)
  }
  return mac.digest('binary')
}

// THE FUNCTIONS

/** PBKDF2 (RFC 8018 §5.2) with HMAC over `hash`. */
export function derivePbkdf2({ password, salt, hash, iterations, length }) {
  return pbkdf2({
    password,
    salt,
    iterations,
    hashLength: length,
    hashFunction: HASHES[hash].create(),
    outputType: 'binary'
  })
}

/** The longest output HKDF-Expand can give: 255 blocks of the hash's length (RFC 5869 §2.3). */
export function hkdfMaxLength(hash) {
  return 255 * HASHES[hash].length
}

/**
 * HKDF (RFC 5869): Extract, then Expand. An empty salt is a string of zeros as long as the hash, as
 * §2.2 says. Returns the pseudorandom key too, since it is half of what the RFC's examples show.
 *
 * @returns {Promise<{ prk: Uint8Array, okm: Uint8Array }>}
 */
export async function deriveHkdf({ ikm, salt, info, hash, length }) {
  if (length > hkdfMaxLength(hash)) {
    throw new RangeError('HKDF output too long')
  }
  const prk = await hmac(hash, salt.length > 0 ? salt : new Uint8Array(HASHES[hash].length), ikm)
  const okm = new Uint8Array(length)
  let previous = new Uint8Array(0)
  for (let block = 1, filled = 0; filled < length; block++) {
    previous = await hmac(hash, prk, previous, info, Uint8Array.of(block))
    okm.set(previous.subarray(0, Math.min(previous.length, length - filled)), filled)
    filled += previous.length
  }
  return { prk, okm }
}

/** scrypt (RFC 7914). `logN` rather than N, so that N is a power of two by construction. */
export function deriveScrypt({ password, salt, logN, r, p, length }) {
  return scrypt({
    password,
    salt,
    costFactor: 2 ** logN,
    blockSize: r,
    parallelism: p,
    hashLength: length,
    outputType: 'binary'
  })
}

/**
 * Argon2 (RFC 9106), version 0x13: the raw output and the PHC string that stores it with its
 * parameters. hash-wasm refuses a salt under eight bytes, as the RFC's minimum is.
 *
 * @returns {Promise<{ raw: Uint8Array, encoded: string }>}
 */
export async function deriveArgon2({
  variant,
  password,
  salt,
  memory,
  iterations,
  parallelism,
  length
}) {
  const options = {
    password,
    salt,
    memorySize: memory,
    iterations,
    parallelism,
    hashLength: length
  }
  const fn = ARGON2[variant]
  const raw = await fn({ ...options, outputType: 'binary' })
  const encoded = await fn({ ...options, outputType: 'encoded' })
  return { raw, encoded }
}

/**
 * The parameters of an Argon2 PHC string, `$argon2id$v=19$m=…,t=…,p=…$salt$hash`, or null when it
 * is not one.
 */
export function parsePhc(str) {
  const match =
    /^\$(argon2(?:id|i|d))\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(
      str.trim()
    )
  if (!match) {
    return null
  }
  const [, variant, version, memory, iterations, parallelism, salt, hash] = match
  return {
    variant,
    version: Number(version),
    memory: Number(memory),
    iterations: Number(iterations),
    parallelism: Number(parallelism),
    // -> PHC's base64 is unpadded: six bits a character
    saltBytes: Math.floor((salt.length * 6) / 8),
    hashBytes: Math.floor((hash.length * 6) / 8)
  }
}

/**
 * Whether a password matches an Argon2 PHC string. Its parameters are held to the same limits as
 * deriving, since a pasted string can ask for any amount of memory.
 *
 * @returns {Promise<{ valid: boolean } | { error: 'format' | 'tooLarge' }>}
 */
export async function verifyArgon2(password, phc) {
  const params = parsePhc(phc)
  if (!params) {
    return { error: 'format' }
  }
  if (
    params.memory > LIMITS.argon2Memory.max ||
    params.iterations > LIMITS.argon2Iterations.max ||
    params.parallelism > LIMITS.argon2Parallelism.max
  ) {
    return { error: 'tooLarge' }
  }
  try {
    return { valid: await argon2Verify({ password, hash: phc.trim() }) }
  } catch {
    return { error: 'format' }
  }
}

// OUTPUT

export function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/*
  By hand rather than `Uint8Array.prototype.toBase64`, which not every browser the wiki supports has
  yet.
*/
export function toBase64(bytes) {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary)
}
