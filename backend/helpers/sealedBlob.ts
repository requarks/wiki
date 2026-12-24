import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/**
 * A value encrypted for storage: AES-256-GCM under a 32-byte key, bound to where it is stored.
 *
 *   "WKV1" (4 bytes) | keyVersion (uint32 BE) | nonce (12 random bytes) | ciphertext | tag (16 bytes)
 *
 * `context` is the additional authenticated data, and every caller passes the table, the row and the
 * column the blob goes in. Without it, somebody able to write to the database could move one row's
 * ciphertext into another, where it would decrypt cleanly under the same key. It is not stored: a blob
 * opened with any other context fails, exactly as one opened with the wrong key does.
 */

const MAGIC = Buffer.from('WKV1')
const NONCE_LENGTH = 12
const TAG_LENGTH = 16
const HEADER_LENGTH = MAGIC.length + 4 + NONCE_LENGTH

/** The length of every key a blob is sealed with. */
export const SEALED_KEY_LENGTH = 32

/** What sealing adds to a value's own length. */
export const SEALED_OVERHEAD = HEADER_LENGTH + TAG_LENGTH

function aad(context: string, keyVersion: number): Buffer {
  return Buffer.from(`${context}|${keyVersion}`, 'utf8')
}

/** Encrypt a value. See the note above for `context`. */
export function sealBlob(
  key: Buffer,
  value: Uint8Array | string,
  context: string,
  keyVersion = 1
): Buffer {
  const header = Buffer.alloc(HEADER_LENGTH)
  MAGIC.copy(header)
  header.writeUInt32BE(keyVersion, MAGIC.length)
  const nonce = randomBytes(NONCE_LENGTH)
  nonce.copy(header, MAGIC.length + 4)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LENGTH })
  cipher.setAAD(aad(context, keyVersion))
  const body = Buffer.concat([
    typeof value === 'string' ? cipher.update(value, 'utf8') : cipher.update(value),
    cipher.final()
  ])
  return Buffer.concat([header, body, cipher.getAuthTag()])
}

/**
 * Decrypt a value sealed by {@link sealBlob}.
 *
 * Throws for anything that is not such a blob, and for the wrong key or the wrong context, without
 * saying which: they are the same failure to authenticate.
 */
export function openBlob(key: Buffer, blob: Uint8Array, context: string): Buffer {
  const data = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength)
  if (data.length < SEALED_OVERHEAD || !data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Not a sealed blob.')
  }
  const keyVersion = data.readUInt32BE(MAGIC.length)
  const nonce = data.subarray(MAGIC.length + 4, HEADER_LENGTH)
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LENGTH })
  decipher.setAAD(aad(context, keyVersion))
  decipher.setAuthTag(data.subarray(data.length - TAG_LENGTH))
  return Buffer.concat([
    decipher.update(data.subarray(HEADER_LENGTH, data.length - TAG_LENGTH)),
    decipher.final()
  ])
}
