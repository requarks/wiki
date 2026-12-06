<template>
  <div class="tool-stack">
    <tool-crypto-notice />

    <div class="tool-card">
      <div class="tool-stack">
        <div class="tool-grid">
          <w-select
            v-model="state.type"
            emit-value
            map-options
            :options="typeOptions"
            :label="t(`tools.keyPair.type`)" />
          <w-input
            v-model="state.comment"
            :label="t(`tools.keyPair.comment`)"
            :hint="t(`tools.keyPair.commentHint`)"
            autocomplete="off" />
        </div>
        <!-- -> Only where Web Crypto works at all: on plain http the notice above is the whole story -->
        <div v-if="available && !state.modernSupported" class="text-caption opacity-70">
          {{ t('tools.crypto.algorithmUnsupported', { algorithms: 'Ed25519 and X25519' }) }}
        </div>
        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:key"
            :label="t(`tools.keyPair.generate`)"
            :loading="state.generating"
            :disable="!available"
            @click="generate" />
          <span v-if="state.generating" class="text-caption opacity-70">
            {{ t('tools.keyPair.generating') }}
          </span>
        </div>
        <div v-if="state.error" class="tool-error">{{ state.error }}</div>
      </div>
    </div>

    <tool-key-outputs v-if="state.info" :info="state.info" :comment="state.comment" />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { supportsAlgorithm, webCryptoStatus } from './cryptoSupport'
import { keyErrorMessage } from './keyInput'
import { generateKey } from './keys'

import ToolCryptoNotice from './ToolCryptoNotice.vue'
import ToolKeyOutputs from './ToolKeyOutputs.vue'

/**
 * Key pair generator: a new RSA, ECDSA, Ed25519 or X25519 key pair from the browser's WebCrypto,
 * written out as PEM, JWK and an OpenSSH line, with its fingerprints.
 *
 * The key is made in the browser and exists only in this page: nothing is sent anywhere, and closing
 * the overlay loses it unless it was copied.
 */

const { t } = useI18n()

const available = webCryptoStatus().available

const state = reactive({
  type: 'ed25519',
  comment: '',
  generating: false,
  info: null,
  error: '',
  /** Whether Ed25519 and X25519 are offered: they need a recent browser. Probed on mount. */
  modernSupported: true
})

const TYPES = {
  'rsa-2048': { kind: 'rsa', bits: 2048 },
  'rsa-3072': { kind: 'rsa', bits: 3072 },
  'rsa-4096': { kind: 'rsa', bits: 4096 },
  'ec-256': { kind: 'ec', curve: 'P-256' },
  'ec-384': { kind: 'ec', curve: 'P-384' },
  'ec-521': { kind: 'ec', curve: 'P-521' },
  ed25519: { kind: 'ed25519' },
  x25519: { kind: 'x25519' }
}

const typeOptions = computed(() =>
  [
    { label: t('tools.keyPair.types.ed25519'), value: 'ed25519', modern: true },
    { label: t('tools.keyPair.types.x25519'), value: 'x25519', modern: true },
    { label: t('tools.keyPair.types.ec', { curve: 'P-256' }), value: 'ec-256' },
    { label: t('tools.keyPair.types.ec', { curve: 'P-384' }), value: 'ec-384' },
    { label: t('tools.keyPair.types.ec', { curve: 'P-521' }), value: 'ec-521' },
    { label: t('tools.keyPair.types.rsa', { bits: 2048 }), value: 'rsa-2048' },
    { label: t('tools.keyPair.types.rsa', { bits: 3072 }), value: 'rsa-3072' },
    { label: t('tools.keyPair.types.rsa', { bits: 4096 }), value: 'rsa-4096' }
  ].filter((option) => state.modernSupported || !option.modern)
)

async function generate() {
  state.generating = true
  state.error = ''
  try {
    state.info = await generateKey(TYPES[state.type])
  } catch (err) {
    state.error = keyErrorMessage(err, t)
  } finally {
    state.generating = false
  }
}

onMounted(async () => {
  // -> Both arrived together in every engine; one probe answers for the pair, and the other is asked anyway
  const [ed, x] = await Promise.all([supportsAlgorithm('Ed25519'), supportsAlgorithm('X25519')])
  state.modernSupported = ed && x
  if (!state.modernSupported) {
    state.type = 'ec-256'
  }
})
</script>
