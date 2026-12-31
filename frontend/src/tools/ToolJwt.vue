<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.token"
          type="textarea"
          :rows="4"
          class="tool-jwt-mono"
          :label="t(`tools.jwt.token`)"
          :hint="t(`tools.jwt.tokenHint`)"
          autocomplete="off" />
        <div class="text-caption opacity-70">{{ t('tools.jwt.local') }}</div>
        <div v-if="error" class="tool-error">{{ error }}</div>
        <div v-else-if="decoded" class="tool-row">
          <span v-if="decoded.header.alg" class="tool-jwt-badge">{{ decoded.header.alg }}</span>
          <span v-if="decoded.header.typ" class="tool-jwt-badge">{{ decoded.header.typ }}</span>
          <span v-if="status" class="tool-jwt-badge" :class="`is-${status.tone}`">
            {{ t(`tools.jwt.status.${status.key}`) }}
          </span>
        </div>
      </div>
    </div>

    <template v-if="decoded">
      <div v-if="decoded.kind === `jwe`" class="tool-card">
        <div class="tool-stack">
          <div class="text-body2">{{ t('tools.jwt.jwe') }}</div>
          <tool-output multiline :label="t(`tools.jwt.header`)" :value="pretty(decoded.header)" />
        </div>
      </div>

      <template v-else>
        <div class="tool-card">
          <div class="tool-grid">
            <tool-output multiline :label="t(`tools.jwt.header`)" :value="pretty(decoded.header)" />
            <div>
              <tool-output
                multiline
                :label="t(`tools.jwt.payload`)"
                :value="decoded.payload ? pretty(decoded.payload) : decoded.payloadText" />
              <div v-if="!decoded.payload" class="text-caption opacity-70 mt-1">
                {{
                  decoded.header.b64 === false
                    ? t('tools.jwt.payloadUnencoded')
                    : t('tools.jwt.payloadNotJson')
                }}
              </div>
            </div>
          </div>
          <div class="mt-4">
            <tool-output multiline :label="t(`tools.jwt.signature`)" :value="signatureHex" />
          </div>
        </div>

        <div v-if="decoded.payload" class="tool-card">
          <div class="tool-card-title">{{ t('tools.jwt.claims') }}</div>
          <div v-if="claims.length < 1" class="text-body2 opacity-70">
            {{ t('tools.jwt.noClaims') }}
          </div>
          <div v-else class="tool-jwt-claims">
            <template v-for="claim of claims" :key="claim.name">
              <div class="tool-jwt-claim-name">
                <code>{{ claim.name }}</code>
                <span>{{ t(`tools.jwt.claim.${claim.name}`) }}</span>
              </div>
              <div class="tool-jwt-claim-value">{{ claim.text }}</div>
            </template>
          </div>
        </div>

        <div class="tool-card">
          <div class="tool-card-title">{{ t('tools.jwt.keyTitle') }}</div>
          <div class="tool-stack">
            <!-- -> Verification alone needs WebCrypto: decoding and the thumbprint work regardless -->
            <tool-crypto-notice :features="t(`tools.jwt.cryptoFeatures`)" />
            <w-input
              v-model="state.key"
              type="textarea"
              :rows="4"
              class="tool-jwt-mono"
              :label="t(`tools.jwt.key`)"
              :hint="t(`tools.jwt.keyHint`)"
              autocomplete="off" />
            <div class="tool-row">
              <w-btn
                unelevated
                no-caps
                color="primary"
                icon="la:check-double"
                :label="t(`tools.jwt.verify`)"
                :loading="state.verifying"
                :disable="!state.key.trim() || Boolean(unavailable)"
                @click="verify" />
              <span
                v-if="state.verdict !== null"
                class="tool-jwt-badge"
                :class="state.verdict ? `is-good` : `is-bad`">
                <w-icon :name="state.verdict ? `la:check-circle` : `la:times-circle`" />
                {{ state.verdict ? t('tools.jwt.verified') : t('tools.jwt.notVerified') }}
              </span>
            </div>
            <div v-if="unavailable === `algorithmUnsupported`" class="tool-error">
              {{ t('tools.crypto.algorithmUnsupported', { algorithms: 'Ed25519' }) }}
            </div>
            <div v-if="state.verifyError" class="tool-error">{{ state.verifyError }}</div>
            <tool-output
              :label="t(`tools.jwt.thumbprint`)"
              :value="state.thumbprint"
              :placeholder="t(`tools.jwt.thumbprintNone`)" />
          </div>
        </div>
      </template>
    </template>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { bytesToHex } from './asn1'
import {
  DATE_CLAIMS,
  decodeToken,
  jwkThumbprint,
  JwtError,
  numericDate,
  parseJwk,
  REGISTERED_CLAIMS,
  verificationUnavailable,
  verifySignature
} from './jwt'

import { useUserStore } from '@/stores/user'

import ToolCryptoNotice from './ToolCryptoNotice.vue'
import ToolOutput from './ToolOutput.vue'

/**
 * JWT decoder: a JSON Web Token, or any JWS in the compact serialization, taken apart -- header,
 * payload, the registered claims with their dates read, and the signature -- and verified against a
 * key the reader pastes, with the RFC 7638 thumbprint of that key when it is a JWK.
 *
 * Everything happens in the browser; no key is ever fetched from an issuer. Verification is
 * WebCrypto's, so on a plain-http wiki -- or for an EdDSA token in a browser without Ed25519 -- it is
 * switched off and says why, while decoding and the thumbprint carry on.
 */

/** RFC 7515 Appendix A.1: an HS256 JWS whose key is printed beside it in the RFC. */
const EXAMPLE_TOKEN =
  'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'

const userStore = useUserStore()

const { t } = useI18n()

const state = reactive({
  token: EXAMPLE_TOKEN,
  key: '',
  verifying: false,
  /** True or false once a check has run, null before. */
  verdict: null,
  verifyError: '',
  thumbprint: ''
})

const parsed = computed(() => {
  if (!state.token.trim()) {
    return { decoded: null, error: '' }
  }
  try {
    return { decoded: decodeToken(state.token), error: '' }
  } catch (err) {
    return { decoded: null, error: err instanceof JwtError ? err.code : 'parts' }
  }
})

const decoded = computed(() => parsed.value.decoded)

const error = computed(() => (parsed.value.error ? t(`tools.jwt.error.${parsed.value.error}`) : ''))

const signatureHex = computed(() => bytesToHex(decoded.value?.signature ?? []))

/** Expired, not yet valid, or within its window -- only where the token has a window at all. */
const status = computed(() => {
  const payload = decoded.value?.payload
  if (!payload) {
    return null
  }
  const now = Temporal.Now.instant()
  const exp = numericDate(payload.exp)
  const nbf = numericDate(payload.nbf)
  if (exp && Temporal.Instant.compare(exp, now) <= 0) {
    return { key: 'expired', tone: 'bad' }
  }
  if (nbf && Temporal.Instant.compare(nbf, now) > 0) {
    return { key: 'notYetValid', tone: 'bad' }
  }
  return exp || nbf ? { key: 'valid', tone: 'good' } : null
})

const claims = computed(() =>
  REGISTERED_CLAIMS.filter((name) => Object.hasOwn(decoded.value.payload, name)).map((name) => {
    const value = decoded.value.payload[name]
    const instant = DATE_CLAIMS.has(name) ? numericDate(value) : null
    let text
    if (instant) {
      text = `${userStore.formatDateTime(t, instant)} (${instant.toString()})`
    } else if (Array.isArray(value)) {
      text = value.join(', ')
    } else {
      text = typeof value === 'string' ? value : JSON.stringify(value)
    }
    return { name, text }
  })
)

/**
 * Why the token in front of the reader cannot be verified in this browser here, or null: no
 * WebCrypto at all, or none of its algorithm. Asked again whenever the algorithm changes, since the
 * Ed25519 probe is asynchronous.
 */
const unavailable = ref(null)
watch(
  () => decoded.value?.header?.alg,
  async (alg) => {
    const reason = alg ? await verificationUnavailable(alg) : null
    if (decoded.value?.header?.alg === alg) {
      unavailable.value = reason
    }
  },
  { immediate: true }
)

function pretty(value) {
  return JSON.stringify(value, null, 2)
}

// -> A verdict is about one token and one key; either changing makes it stale
watch(
  () => [state.token, state.key],
  () => {
    state.verdict = null
    state.verifyError = ''
  }
)

watch(
  () => state.key,
  async (key) => {
    const jwk = parseJwk(key)
    const thumbprint = jwk ? await jwkThumbprint(jwk) : null
    // -> Only if the key is still the one this was worked out for
    if (state.key === key) {
      state.thumbprint = thumbprint ?? ''
    }
  }
)

async function verify() {
  state.verifying = true
  state.verifyError = ''
  state.verdict = null
  try {
    state.verdict = await verifySignature(decoded.value, state.key)
  } catch (err) {
    const code = err instanceof JwtError ? err.code : 'key'
    state.verifyError =
      code === 'algorithmUnsupported'
        ? t('tools.crypto.algorithmUnsupported', { algorithms: 'Ed25519' })
        : t(`tools.jwt.error.${code}`, { alg: String(decoded.value.header.alg ?? '') })
  } finally {
    state.verifying = false
  }
}
</script>

<style lang="scss" scoped>
.tool-jwt-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
  word-break: break-all;
}

.tool-jwt-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.06);
  font-size: 0.8rem;
  font-weight: 600;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.1);
  }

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

.tool-jwt-claims {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 0.5rem 1.5rem;
  align-items: baseline;
}

.tool-jwt-claim-name {
  display: flex;
  gap: 0.5rem;
  align-items: baseline;
  font-size: 0.85rem;

  code {
    font-family: var(--font-mono, monospace);
    font-weight: 600;
  }

  span {
    opacity: 0.7;
  }
}

.tool-jwt-claim-value {
  font-size: 0.9rem;
  word-break: break-word;
}
</style>
