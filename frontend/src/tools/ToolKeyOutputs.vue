<template>
  <div class="tool-stack">
    <div v-if="info.isPrivate" class="tool-card">
      <div class="tool-card-title">{{ t('tools.keys.privateKey') }}</div>
      <div class="tool-stack">
        <div class="tool-keys-private-note">
          <w-icon name="la:user-secret" size="20px" />
          <span>{{ t('tools.keys.privateNote') }}</span>
        </div>
        <tool-output multiline :label="t(`tools.keys.privatePem`)" :value="privatePem(info)" />
        <tool-output
          multiline
          :label="t(`tools.keys.privateJwk`)"
          :value="jwkText(info.jwkPrivate)" />

        <div class="tool-keys-encrypt">
          <div class="tool-grid">
            <w-input
              v-model="state.passphrase"
              type="password"
              :label="t(`tools.keys.passphrase`)"
              :hint="
                t(`tools.keys.encryptHint`, {
                  iterations: DEFAULT_ITERATIONS.toLocaleString(locale)
                })
              " />
            <div>
              <w-btn
                unelevated
                no-caps
                color="primary"
                icon="la:lock"
                :label="t(`tools.keys.encrypt`)"
                :loading="state.encrypting"
                :disable="!state.passphrase"
                @click="encrypt" />
            </div>
          </div>
          <tool-output
            v-if="state.encryptedPem"
            multiline
            class="mt-4"
            :label="t(`tools.keys.encryptedPem`)"
            :value="state.encryptedPem" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.keys.publicKey') }}</div>
      <div class="tool-stack">
        <tool-output multiline :label="t(`tools.keys.publicPem`)" :value="publicPem(info)" />
        <tool-output
          multiline
          :label="t(`tools.keys.publicJwk`)"
          :value="jwkText(info.jwkPublic)" />
        <tool-output
          multiline
          :label="t(`tools.keys.sshLine`)"
          :value="sshPublicLine(info, comment)"
          :placeholder="t(`tools.keys.noSsh`)" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.keys.fingerprints') }}</div>
      <div class="tool-stack">
        <tool-output
          :label="t(`tools.keys.sshSha256`)"
          :value="state.fingerprints.sshSha256"
          :placeholder="t(`tools.keys.noSsh`)" />
        <tool-output
          :label="t(`tools.keys.sshMd5`)"
          :value="state.fingerprints.sshMd5"
          :placeholder="t(`tools.keys.noSsh`)" />
        <tool-output
          :label="t(`tools.keys.spkiSha256Hex`)"
          :value="state.fingerprints.spkiSha256Hex" />
        <tool-output
          :label="t(`tools.keys.spkiSha256Base64`)"
          :value="state.fingerprints.spkiSha256Base64" />
        <tool-output
          :label="t(`tools.keys.jwkThumbprint`)"
          :value="state.fingerprints.jwkThumbprint" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  DEFAULT_ITERATIONS,
  encryptPkcs8,
  jwkText,
  keyFingerprints,
  privatePem,
  publicPem,
  sshPublicLine
} from './keys'

import { notify } from '@/composables/notify'

import ToolOutput from './ToolOutput.vue'

/**
 * Every form of a loaded key and every fingerprint of it, as the key pair generator and the key
 * converter both show them: the private key (when there is one) as PKCS #8 PEM and JWK, with an
 * encrypted PKCS #8 on request; the public key as SPKI PEM, JWK and an OpenSSH line; and OpenSSH's
 * fingerprints, the SPKI's SHA-256 and the JWK thumbprint.
 */

const props = defineProps({
  /** A key from `loadKey` or `generateKey` (`keys.js`). */
  info: {
    type: Object,
    required: true
  },
  /** The comment at the end of the OpenSSH line. */
  comment: {
    type: String,
    default: ''
  }
})

const { t, locale } = useI18n()

const state = reactive({
  fingerprints: {},
  passphrase: '',
  encrypting: false,
  encryptedPem: ''
})

// -> A new key drops what was worked out for the last one, and its fingerprints are computed afresh
watch(
  () => props.info,
  async (info) => {
    state.fingerprints = {}
    state.encryptedPem = ''
    const fingerprints = await keyFingerprints(info)
    if (props.info === info) state.fingerprints = fingerprints
  },
  { immediate: true }
)

async function encrypt() {
  const info = props.info
  state.encrypting = true
  try {
    const pem = await encryptPkcs8(info.pkcs8, state.passphrase)
    if (props.info === info) state.encryptedPem = pem
  } catch {
    notify({ type: 'negative', message: t('tools.keys.encryptFailed') })
  } finally {
    state.encrypting = false
  }
}
</script>

<style lang="scss" scoped>
.tool-keys-private-note {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  font-size: 0.85rem;
  opacity: 0.8;
}

.tool-keys-encrypt {
  padding-top: 1rem;
  border-top: 1px solid rgba(0, 0, 0, 0.08);

  .body--dark & {
    border-top-color: rgba(255, 255, 255, 0.1);
  }
}
</style>
