/**
 * A pasted key, read and loaded as it is typed: shared by the key converter (`ToolKeyConvert.vue`)
 * and Sign / Verify (`ToolSignature.vue`), which both start from "paste a key in any form".
 *
 * An encrypted key stops at `needsPassphrase` and waits for `decrypt()`, rather than deriving on every
 * keystroke of the passphrase: 600,000 rounds of PBKDF2 is most of a second.
 */

import { reactive, watch } from 'vue'

import { webCryptoStatus } from './cryptoSupport'
import { decryptPkcs8, KeyError, loadKey, readDecrypted, readKey } from './keys'

/** A `KeyError` as a sentence, through the tools' strings. */
export function keyErrorMessage(err, t) {
  if (!(err instanceof KeyError)) {
    return t('tools.keys.error.rejected')
  }
  if (err.code === 'browserUnsupported') {
    return t('tools.crypto.algorithmUnsupported', { algorithms: err.params.algorithm })
  }
  return t(`tools.keys.error.${err.code}`, err.params)
}

/** What a loaded key is, in a few words: `RSA 2048-bit`, `ECDSA P-256`, `Ed25519`. */
export function keyLabel(info, t) {
  switch (info.kind) {
    case 'rsa':
      return t('tools.keys.kind.rsa', { bits: info.bits })
    case 'ec':
      return t('tools.keys.kind.ec', { curve: info.curve })
    case 'ed25519':
      return 'Ed25519'
    default:
      return 'X25519'
  }
}

/**
 * @param {Function} t The component's `t`.
 */
export function useKeyInput(t) {
  const state = reactive({
    text: '',
    passphrase: '',
    /** The encrypted key waiting for its passphrase. */
    encrypted: null,
    info: null,
    error: '',
    busy: false
  })

  // -> Each read is numbered, so an answer that arrives after a newer paste is dropped
  let run = 0

  async function load(read, mine) {
    state.busy = true
    try {
      const info = await loadKey(read)
      if (mine === run) state.info = info
    } catch (err) {
      if (mine === run) state.error = keyErrorMessage(err, t)
    } finally {
      if (mine === run) state.busy = false
    }
  }

  watch(
    () => state.text,
    (text) => {
      const mine = ++run
      state.info = null
      state.error = ''
      state.encrypted = null
      state.busy = false
      if (!text.trim() || !webCryptoStatus().available) {
        return
      }
      let read
      try {
        read = readKey(text)
      } catch (err) {
        state.error = keyErrorMessage(err, t)
        return
      }
      if (read.format === 'encrypted') {
        state.encrypted = read
        return
      }
      load(read, mine)
    }
  )

  async function decrypt() {
    if (!state.encrypted || !state.passphrase) {
      return
    }
    const mine = ++run
    state.error = ''
    state.busy = true
    try {
      const pkcs8 = await decryptPkcs8(state.encrypted.data, state.passphrase)
      if (mine !== run) return
      await load(readDecrypted(pkcs8), mine)
      if (mine === run && state.info) state.encrypted = null
    } catch (err) {
      if (mine === run) {
        state.error = keyErrorMessage(err, t)
        state.busy = false
      }
    }
  }

  return { state, decrypt }
}
