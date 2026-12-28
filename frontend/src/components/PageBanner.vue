<template>
  <div
    class="page-banner flex items-start gap-3 rounded-md px-4 py-3"
    :class="bannerColorClass(props.banner.color)"
    role="note">
    <!-- -> As tall as the title's line, which is what centres the two on each other -->
    <w-icon v-if="props.banner.icon" :name="props.banner.icon" size="24px" class="shrink-0" />
    <div class="min-w-0 flex-1">
      <div class="leading-6 font-semibold break-words">{{ props.banner.title }}</div>
      <div v-if="html" class="page-banner-description text-body2" v-html="html" />
    </div>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue'

import { renderBannerMarkdown } from '@/helpers/bannerMarkdown'
import { bannerColorClass } from '@/helpers/pageIconColors'

/**
 * One of the banners an administrator defined for certain tags (Admin → Banners), as a reader sees it.
 * Also the preview in the dialog that defines it.
 */

// PROPS

const props = defineProps({
  /** `{ title, description, icon, color }`, `description` being markdown. */
  banner: {
    type: Object,
    required: true
  }
})

// DATA

const html = ref('')

/** Which render is the current one, so that a slower earlier one cannot land on top of a later. */
let generation = 0

// WATCHERS

watch(() => props.banner.description, render, { immediate: true })

// METHODS

async function render(source) {
  const gen = ++generation
  const rendered = source ? await renderBannerMarkdown(source) : ''
  if (gen === generation) {
    html.value = rendered
  }
}
</script>

<style lang="scss">
/* -> Not scoped: what is styled here is written by `v-html`. Everything is in the banner's color */
.page-banner-description {
  overflow-wrap: anywhere;

  > * {
    margin: 0 0 0.5em;
  }
  > :last-child {
    margin-bottom: 0;
  }

  a {
    color: inherit;
    text-decoration: underline;
  }
  ul,
  ol {
    padding-inline-start: 1.5em;
  }
  ul {
    list-style: disc;
  }
  ol {
    list-style: decimal;
  }
  code {
    padding: 0.1em 0.35em;
    border-radius: 3px;
    background-color: color-mix(in srgb, currentColor 12%, transparent);
  }
}

/* -> A dark theme's text color is pitched for a dark page, and prints as a pale smear */
@media print {
  .body--dark .page-banner {
    color: #000;
  }
}
</style>
