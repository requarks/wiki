/**
 * A SHA digest that works on every origin: WebCrypto where it is available, and `hash-wasm` where it
 * is not -- a plain-http wiki, where browsers withhold `crypto.subtle` entirely (`cryptoSupport.js`).
 *
 * For the tools that only ever need a digest (certificate fingerprints, DS records, JWK thumbprints),
 * which then keep working on plain http rather than going dark. `hash-wasm` is imported only on that
 * path, so a page served over HTTPS never downloads it for them.
 */

import { webCryptoStatus } from './cryptoSupport'

/** The `hash-wasm` hasher for each WebCrypto digest name. */
const FALLBACKS = {
  'SHA-1': (lib) => lib.createSHA1(),
  'SHA-256': (lib) => lib.createSHA256(),
  'SHA-384': (lib) => lib.createSHA384(),
  'SHA-512': (lib) => lib.createSHA512()
}

/**
 * @param {'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512'} algorithm As WebCrypto names it.
 * @param {Uint8Array} data
 * @returns {Promise<Uint8Array>}
 */
export async function shaDigest(algorithm, data) {
  if (webCryptoStatus().available) {
    return new Uint8Array(await crypto.subtle.digest(algorithm, data))
  }
  const hasher = await FALLBACKS[algorithm](await import('hash-wasm'))
  hasher.init()
  hasher.update(data)
  return hasher.digest('binary')
}
