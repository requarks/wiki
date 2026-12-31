<template>
  <div class="tool-stack">
    <tool-crypto-notice />

    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.mode"
          push
          no-caps
          toggle-color="primary"
          :options="modeOptions"
          :aria-label="t(`tools.signature.mode`)" />
        <w-input
          v-model="input.text"
          type="textarea"
          :rows="4"
          class="tool-sig-mono"
          :label="
            state.mode === `sign` ? t(`tools.signature.privateKey`) : t(`tools.signature.publicKey`)
          "
          :hint="
            state.mode === `sign`
              ? t(`tools.signature.privateKeyHint`)
              : t(`tools.signature.publicKeyHint`)
          "
          :disable="!available"
          autocomplete="off" />
        <div class="text-caption opacity-70">{{ t('tools.keys.local') }}</div>

        <div v-if="input.encrypted" class="tool-grid">
          <w-input
            v-model="input.passphrase"
            type="password"
            :label="t(`tools.keys.passphrase`)"
            :hint="t(`tools.keys.passphraseNeeded`)"
            @keydown.enter.prevent="decrypt" />
          <div>
            <w-btn
              unelevated
              no-caps
              color="primary"
              icon="la:unlock"
              :label="t(`tools.keys.decrypt`)"
              :loading="input.busy"
              :disable="!input.passphrase"
              @click="decrypt" />
          </div>
        </div>
        <div v-if="input.error" class="tool-error">{{ input.error }}</div>
        <div v-else-if="keyProblem" class="tool-error">{{ keyProblem }}</div>
        <div v-else-if="input.info" class="text-body2 opacity-70">
          {{ keyLabel(input.info, t) }} ·
          {{ input.info.isPrivate ? t('tools.keys.privateKey') : t('tools.keys.publicKey') }}
        </div>

        <!-- -> The choices a key leaves open: the padding for RSA, the hash for RSA and ECDSA -->
        <div v-if="input.info && !keyProblem && input.info.kind !== `ed25519`" class="tool-row">
          <w-btn-toggle
            v-if="input.info.kind === `rsa`"
            v-model="state.scheme"
            push
            no-caps
            toggle-color="primary"
            :options="schemeOptions"
            :aria-label="t(`tools.signature.scheme`)" />
          <w-btn-toggle
            v-model="state.hash"
            push
            no-caps
            toggle-color="primary"
            :options="hashOptions"
            :aria-label="t(`tools.signature.hash`)" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.message"
          type="textarea"
          autogrow
          :rows="3"
          :class="{ 'tool-sig-mono': state.messageFormat === `hex` }"
          :label="t(`tools.signature.message`)"
          autocomplete="off" />
        <div class="tool-row">
          <w-btn-toggle
            v-model="state.messageFormat"
            push
            no-caps
            toggle-color="primary"
            :options="messageFormatOptions"
            :aria-label="t(`tools.signature.messageFormat`)" />
          <w-btn-toggle
            v-model="state.encoding"
            push
            no-caps
            toggle-color="primary"
            :options="encodingOptions"
            :aria-label="t(`tools.signature.encoding`)" />
        </div>
        <div v-if="messageBytes === null" class="tool-error">{{ t('tools.signature.badHex') }}</div>

        <template v-if="state.mode === `sign`">
          <div>
            <w-btn
              unelevated
              no-caps
              color="primary"
              icon="la:signature"
              :label="t(`tools.signature.sign`)"
              :loading="state.busy"
              :disable="!canAct"
              @click="sign" />
          </div>
          <template v-if="state.signature">
            <tool-output
              multiline
              :label="
                input.info?.kind === `ec`
                  ? t(`tools.signature.rawSignature`)
                  : t(`tools.signature.signature`)
              "
              :value="encodeBytes(state.signature, state.encoding)" />
            <tool-output
              v-if="input.info?.kind === `ec`"
              multiline
              :label="t(`tools.signature.derSignature`)"
              :value="encodeBytes(ecdsaRawToDer(state.signature), state.encoding)" />
          </template>
        </template>

        <template v-else>
          <w-input
            v-model="state.signatureIn"
            type="textarea"
            :rows="3"
            class="tool-sig-mono"
            :label="t(`tools.signature.signature`)"
            :hint="input.info?.kind === `ec` ? t(`tools.signature.ecdsaFormats`) : ``"
            autocomplete="off" />
          <div class="tool-row">
            <w-btn
              unelevated
              no-caps
              color="primary"
              icon="la:check-double"
              :label="t(`tools.signature.verify`)"
              :loading="state.busy"
              :disable="!canAct || !state.signatureIn.trim()"
              @click="verify" />
            <span
              v-if="state.verdict !== null"
              class="tool-sig-badge"
              :class="state.verdict ? `is-good` : `is-bad`">
              <w-icon :name="state.verdict ? `la:check-circle` : `la:times-circle`" />
              {{ state.verdict ? t('tools.signature.valid') : t('tools.signature.invalid') }}
            </span>
          </div>
        </template>
        <div v-if="state.error" class="tool-error">{{ state.error }}</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { webCryptoStatus } from './cryptoSupport'
import { keyErrorMessage, keyLabel, useKeyInput } from './keyInput'
import {
  decodeBytes,
  ecdsaRawToDer,
  encodeBytes,
  HASHES,
  hexToBytes,
  signMessage,
  verifyMessage
} from './keys'

import ToolCryptoNotice from './ToolCryptoNotice.vue'
import ToolOutput from './ToolOutput.vue'

/**
 * Sign / Verify: a message signed with a pasted private key, or a signature checked against a pasted
 * public key or certificate. RSA (PKCS #1 v1.5 or PSS), ECDSA and Ed25519, through WebCrypto.
 *
 * An ECDSA signature is written both ways it is met -- WebCrypto's and JWS's raw `r || s`, and the
 * DER OpenSSL writes -- and either is accepted for checking.
 */

const { t } = useI18n()

const available = webCryptoStatus().available

const { state: input, decrypt } = useKeyInput(t)

const state = reactive({
  mode: 'sign',
  scheme: 'pkcs1',
  hash: 'SHA-256',
  message: '',
  /** `text` (signed as UTF-8) or `hex`. */
  messageFormat: 'text',
  encoding: 'base64',
  signatureIn: '',
  /** The last signature made, as bytes, so a change of encoding rewrites it rather than re-signing. */
  signature: null,
  verdict: null,
  busy: false,
  error: ''
})

const modeOptions = computed(() => [
  { label: t('tools.signature.sign'), value: 'sign' },
  { label: t('tools.signature.verify'), value: 'verify' }
])

const schemeOptions = [
  { label: 'PKCS #1 v1.5', value: 'pkcs1' },
  { label: 'PSS', value: 'pss' }
]

const hashOptions = HASHES.map((hash) => ({ label: hash, value: hash }))

const messageFormatOptions = computed(() => [
  { label: t('tools.signature.formats.text'), value: 'text' },
  { label: t('tools.signature.formats.hex'), value: 'hex' }
])

const encodingOptions = [
  { label: 'Base64', value: 'base64' },
  { label: 'Base64url', value: 'base64url' },
  { label: 'Hex', value: 'hex' }
]

/** Null when the hexadecimal does not read. */
const messageBytes = computed(() =>
  state.messageFormat === 'hex'
    ? hexToBytes(state.message)
    : new TextEncoder().encode(state.message)
)

/** A loaded key this mode cannot use: X25519 signs nothing, and signing needs the private half. */
const keyProblem = computed(() => {
  const info = input.info
  if (!info) return ''
  if (info.kind === 'x25519') return t('tools.keys.error.cannotSign')
  if (state.mode === 'sign' && !info.isPrivate) return t('tools.keys.error.needPrivate')
  return ''
})

const canAct = computed(
  () => available && Boolean(input.info) && !keyProblem.value && messageBytes.value !== null
)

const options = computed(() => ({ scheme: state.scheme, hash: state.hash }))

// -> A curve's own hash by default, as ES256 / ES384 / ES512 pair them
watch(
  () => input.info,
  (info) => {
    if (info?.kind === 'ec') {
      state.hash = { 'P-256': 'SHA-256', 'P-384': 'SHA-384', 'P-521': 'SHA-512' }[info.curve]
    }
  }
)

// -> Anything that changes what would be signed or checked clears the last answer
watch(
  () => [
    input.info,
    state.mode,
    state.scheme,
    state.hash,
    state.message,
    state.messageFormat,
    state.signatureIn
  ],
  () => {
    state.signature = null
    state.verdict = null
    state.error = ''
  }
)

async function sign() {
  state.busy = true
  state.error = ''
  try {
    state.signature = await signMessage(input.info, options.value, messageBytes.value)
  } catch (err) {
    state.error = keyErrorMessage(err, t)
  } finally {
    state.busy = false
  }
}

async function verify() {
  state.busy = true
  state.error = ''
  state.verdict = null
  try {
    const signature = decodeBytes(state.signatureIn, state.encoding)
    if (!signature) {
      state.error = t('tools.signature.badSignature', { encoding: state.encoding })
      return
    }
    state.verdict = await verifyMessage(input.info, options.value, messageBytes.value, signature)
  } catch (err) {
    state.error = keyErrorMessage(err, t)
  } finally {
    state.busy = false
  }
}
</script>

<style lang="scss" scoped>
.tool-sig-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
  word-break: break-all;
}

.tool-sig-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 4px;
  font-size: 0.85rem;
  font-weight: 600;

  &.is-good {
    background-color: rgba(33, 186, 69, 0.12);
    color: #1b7a34;

    .body--dark & {
      background-color: rgba(33, 186, 69, 0.2);
      color: #7ee29b;
    }
  }

  &.is-bad {
    background-color: rgba(193, 0, 21, 0.1);
    color: var(--color-negative);

    .body--dark & {
      background-color: rgba(255, 82, 82, 0.18);
      color: #ff8a8a;
    }
  }
}
</style>
