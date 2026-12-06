<template>
  <div class="tool-stack">
    <tool-crypto-notice />

    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="input.text"
          type="textarea"
          :rows="5"
          class="tool-keys-mono"
          :label="t(`tools.keyConvert.input`)"
          :hint="t(`tools.keyConvert.inputHint`)"
          :disable="!available"
          autocomplete="off" />
        <div class="text-caption opacity-70">{{ t('tools.keys.local') }}</div>

        <!-- -> An encrypted key waits here for its passphrase rather than deriving on every keystroke -->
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
        <div v-else-if="input.info" class="tool-row">
          <span class="tool-keys-badge">{{ keyLabel(input.info, t) }}</span>
          <span class="tool-keys-badge" :class="{ 'is-private': input.info.isPrivate }">
            {{ input.info.isPrivate ? t('tools.keys.privateKey') : t('tools.keys.publicKey') }}
          </span>
          <span v-if="input.info.source" class="tool-keys-badge">
            {{ t(`tools.keys.source.${input.info.source}`) }}
          </span>
          <span v-if="input.info.comment" class="text-body2 opacity-70">
            {{ input.info.comment }}
          </span>
        </div>
      </div>
    </div>

    <tool-key-outputs v-if="input.info" :info="input.info" :comment="input.info.comment" />
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { webCryptoStatus } from './cryptoSupport'
import { keyLabel, useKeyInput } from './keyInput'

import ToolCryptoNotice from './ToolCryptoNotice.vue'
import ToolKeyOutputs from './ToolKeyOutputs.vue'

/**
 * Key converter: a public or private key pasted in any common form -- SPKI, PKCS #8 (encrypted or
 * not), PKCS #1, SEC 1, a JWK, an OpenSSH public key, or a certificate or CSR for its public key --
 * told apart, and written out in every other form with all of its fingerprints. Doubles as an SSH
 * public key inspector.
 *
 * WebCrypto does the parsing, in the browser; a pasted private key goes nowhere.
 */

const { t } = useI18n()

const available = webCryptoStatus().available

const { state: input, decrypt } = useKeyInput(t)
</script>

<style lang="scss" scoped>
.tool-keys-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
  word-break: break-all;
}

.tool-keys-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.06);
  font-size: 0.8rem;
  font-weight: 600;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.1);
  }

  &.is-private {
    background-color: rgba(242, 192, 55, 0.2);
    color: #8a5a00;

    .body--dark & {
      background-color: rgba(242, 192, 55, 0.18);
      color: #f2c037;
    }
  }
}
</style>
