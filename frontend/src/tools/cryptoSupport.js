/**
 * What this browser's Web Crypto can do here -- asked by every tool that uses `crypto.subtle`.
 *
 * Two things can take it away, and they need different answers:
 *
 * - **A plain-http page.** Browsers expose `crypto.subtle` only in a secure context: HTTPS, or
 *   `localhost`. A wiki reached over plain http on an internal network is a real case, and there the
 *   whole API is missing regardless of how recent the browser is. Nothing the reader does in the tool
 *   can fix it; the wiki has to be served over HTTPS.
 * - **An older browser.** The API is there but an algorithm is not. Ed25519 and X25519 are the ones
 *   that matter: they arrived in every major browser only recently.
 *
 * `crypto.getRandomValues` is NOT gated on a secure context, so random generation works everywhere,
 * and neither are the `hash-wasm` tools. Only what goes through `crypto.subtle` is asked about here.
 */

/**
 * Whether `crypto.subtle` is usable, and why not.
 *
 * @returns {{ available: boolean, reason: 'insecure' | 'unsupported' | null }}
 */
export function webCryptoStatus() {
  if (globalThis.crypto?.subtle) {
    return { available: true, reason: null }
  }
  return { available: false, reason: globalThis.isSecureContext === false ? 'insecure' : 'unsupported' }
}

/*
  How each optional algorithm is probed: by generating a throwaway key, the one test that answers for
  generation, import and use alike. `crypto.subtle.supports()` is not in every browser yet.
*/
const PROBES = {
  Ed25519: () => crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']),
  X25519: () => crypto.subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])
}

const probed = new Map()

/**
 * Whether this browser's Web Crypto supports an optional algorithm (`Ed25519`, `X25519`). Asked once
 * per page load; false wherever Web Crypto itself is missing.
 *
 * @param {'Ed25519' | 'X25519'} name
 * @returns {Promise<boolean>}
 */
export function supportsAlgorithm(name) {
  if (!probed.has(name)) {
    const probe = PROBES[name]
    probed.set(
      name,
      !probe || !webCryptoStatus().available
        ? Promise.resolve(false)
        : probe().then(
            () => true,
            () => false
          )
    )
  }
  return probed.get(name)
}
