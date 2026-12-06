<template>
  <div>
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          :label="t(`tools.slugify.input`)"
          :aria-label="t(`tools.slugify.input`)" />
        <div class="tool-grid">
          <div>
            <div class="text-caption mb-1">{{ t('tools.slugify.separator') }}</div>
            <w-btn-toggle
              v-model="state.separator"
              push
              no-caps
              toggle-color="primary"
              :options="separatorOptions"
              :aria-label="t(`tools.slugify.separator`)" />
          </div>
          <w-input
            v-model="state.maxLength"
            type="number"
            min="1"
            :label="t(`tools.slugify.maxLength`)"
            :hint="t(`tools.slugify.maxLengthHint`)" />
        </div>
        <div class="tool-row">
          <w-toggle v-model="state.lowercase" :label="t(`tools.slugify.lowercase`)" />
          <w-toggle v-model="state.transliterate" :label="t(`tools.slugify.transliterate`)" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-stack">
        <tool-output :label="t(`tools.slugify.slug`)" :value="slug" />
        <div>
          <tool-output :label="t(`tools.slugify.pagePath`)" :value="pagePath" />
          <div class="text-caption opacity-70 mt-1">{{ t('tools.slugify.pagePathHint') }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { deburr, escapeRegExp } from 'es-toolkit/string'

import { pathSegmentFromTitle } from '@/helpers/pagePaths'

import ToolOutput from './ToolOutput.vue'

/**
 * Slugify: a text as a URL slug, with the options a slug for somewhere else might need.
 *
 * Letters and digits of any script are kept, as a wiki path keeps them; "strip accents" is es-toolkit's
 * `deburr`, which folds Latin diacritics and ligatures (`é` → `e`, `ß` → `ss`) and leaves other scripts
 * alone. The second output is the wiki's own rule rather than this tool's options: the path a page
 * with that title would be given, segment by segment, exactly as the page dialogs suggest it.
 */

const { t } = useI18n()

const state = reactive({
  input: '',
  separator: '-',
  lowercase: true,
  transliterate: true,
  /** A string, as WInput hands a number field back. Empty for no limit. */
  maxLength: ''
})

const separatorOptions = [
  { label: '-', value: '-' },
  { label: '_', value: '_' },
  { label: '.', value: '.' }
]

const slug = computed(() => {
  const sep = state.separator
  const edges = new RegExp(`^${escapeRegExp(sep)}+|${escapeRegExp(sep)}+$`, 'g')
  let str = state.input.normalize('NFC')
  if (state.transliterate) {
    // -> Decomposed first, so that a combining accent typed separately is dropped along with the rest
    str = deburr(str)
      .normalize('NFD')
      .replaceAll(/\p{M}+/gu, '')
  }
  if (state.lowercase) {
    str = str.toLowerCase()
  }
  str = str.replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, sep).replace(edges, '')

  const max = Number.parseInt(state.maxLength, 10)
  const chars = Array.from(str)
  if (max > 0 && chars.length > max) {
    // -> Counted and cut in whole characters, then a separator the cut left dangling dropped
    str = chars.slice(0, max).join('').replace(edges, '')
  }
  return str
})

const pagePath = computed(() =>
  state.input
    .split('/')
    .map((segment) => pathSegmentFromTitle(segment))
    .filter(Boolean)
    .join('/')
)
</script>
