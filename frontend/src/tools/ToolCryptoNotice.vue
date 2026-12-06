<template>
  <div v-if="!status.available" class="tool-crypto-notice" role="alert">
    <w-icon name="la:exclamation-triangle" size="24px" class="tool-crypto-notice-icon" />
    <div>
      <div class="tool-crypto-notice-title">{{ t('tools.crypto.unavailableTitle') }}</div>
      <div class="tool-crypto-notice-text">
        {{
          status.reason === 'insecure'
            ? t('tools.crypto.insecure', { features })
            : t('tools.crypto.unsupported', { features })
        }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { webCryptoStatus } from './cryptoSupport'

/**
 * The notice a tool shows when the browser's Web Crypto is missing here, and why: a plain-http page
 * (which no browser upgrade fixes) or a browser too old to have it. Renders nothing where Web Crypto
 * is available, so a tool can place it unconditionally at its top.
 *
 * `features` names what is affected, for a tool that works partly without it -- "Signature
 * verification", say -- and defaults to the whole tool.
 */

const props = defineProps({
  features: {
    type: String,
    default: ''
  }
})

const { t } = useI18n()

/** Fixed for the page's life: neither the origin nor the browser changes while it is open. */
const status = webCryptoStatus()

const features = computed(() => props.features || t('tools.crypto.thisTool'))
</script>

<style lang="scss" scoped>
.tool-crypto-notice {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-warning);
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--color-warning) 10%, transparent);
}

.tool-crypto-notice-icon {
  flex-shrink: 0;
  color: var(--color-warning);
}

.tool-crypto-notice-title {
  font-weight: 600;
}

.tool-crypto-notice-text {
  margin-top: 0.25rem;
  font-size: 0.875rem;
}
</style>
