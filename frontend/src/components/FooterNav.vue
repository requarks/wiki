<template>
  <div class="site-footer">
    <div class="site-footer-line">
      <i18n-t
        v-if="hasSiteFooter"
        class="mr-1"
        :keypath="isCopyright ? `common.footerCopyright` : `common.footerLicense`"
        tag="span"
        scope="global">
        <template #company>
          <strong>{{ siteStore.company }}</strong>
        </template>
        <template #year>
          <span>{{ currentYear }}</span>
        </template>
        <template #license>
          <span>{{ t(`common.license.` + siteStore.contentLicense) }}</span>
        </template>
      </i18n-t>
      <i18n-t
        :keypath="props.generic ? `common.footerGeneric` : `common.footerPoweredBy`"
        tag="span"
        scope="global">
        <template #link>
          <a href="https://js.wiki" target="_blank" rel="noopener noreferrer"
            ><strong>Wiki.js</strong></a
          >
        </template>
      </i18n-t>
    </div>
    <div v-if="!props.generic && siteStore.footerExtra" class="site-footer-line site-footer-extra">
      <span v-html="footerExtraHtml" />
    </div>
    <!-- -> Only where there is a choice to change: without analytics the banner only informs -->
    <div v-if="canChangeConsent" class="site-footer-line">
      <button type="button" class="site-footer-btn" @click="reopenConsentPrompt">
        {{ t('common.cookieConsent.preferences') }}
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { renderFooter } from '@/renderers/footer'
import { useSiteStore } from '@/stores/site'

/**
 * Footer content.
 *
 * Content only: the enclosing layout supplies the footer element itself (`<w-footer>`, or
 * `<q-footer>` in a layout not yet migrated). Keeping positioning out of here is what lets the
 * three layouts sharing this component migrate one at a time instead of all together.
 */

// PROPS

const props = defineProps({
  generic: {
    type: Boolean,
    default: false
  }
})

// STORES

const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// DATA

const currentYear = new Date().getFullYear()

// COMPUTED

const hasSiteFooter = computed(() => {
  return !props.generic && siteStore.company && siteStore.contentLicense
})
const footerExtraHtml = computed(() => renderFooter(siteStore.footerExtra))
const canChangeConsent = computed(() => {
  return !props.generic && siteStore.cookieConsent.isEnabled && siteStore.hasAnalytics
})
const isCopyright = computed(() => {
  return siteStore.contentLicense === 'alr'
})

// METHODS

/**
 * Imported on click rather than up front, to keep `composables/consent.js` off the main bundle's
 * static import graph (see the banner in `App.vue`). A blocked load leaves the link doing nothing.
 */
async function reopenConsentPrompt() {
  try {
    const { reopenConsentPrompt: reopen } = await import('@/composables/consent')
    reopen()
  } catch (err) {
    console.warn('Cookie preferences could not be loaded:', err)
  }
}
</script>

<style scoped>
/* -> `--q-footer` and `--q-footer-ink` are the site's own, set where it picked one (`App.vue`) */
.site-footer {
  background-color: var(--q-footer, var(--color-grey-3));
  color: var(--q-footer-ink, var(--color-grey-8));
  padding: 4px 12px;
  font-size: 11px;
}

:global(body.body--dark .site-footer) {
  background-color: var(--q-footer, var(--color-dark-4));
  color: var(--q-footer-ink, rgb(255 255 255 / 0.4));
}

.site-footer-line {
  text-align: center;
}

.site-footer-line :deep(a) {
  text-decoration: none;
  color: inherit;
}

.site-footer-btn {
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
}

.site-footer-btn:hover,
.site-footer-btn:focus-visible,
.site-footer-line :deep(a:hover),
.site-footer-line :deep(a:focus),
.site-footer-extra :deep(a) {
  text-decoration: underline;
}
</style>
