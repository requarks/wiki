<template>
  <div>
    <div class="tool-card">
      <w-input
        v-model="state.input"
        type="textarea"
        :rows="3"
        autogrow
        :label="t(`tools.case.input`)"
        :aria-label="t(`tools.case.input`)" />
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output
          v-for="variant of variants"
          :key="variant.id"
          :label="variant.label"
          :value="variant.value" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  camelCase,
  constantCase,
  kebabCase,
  pascalCase,
  sentenceCase,
  snakeCase,
  startCase,
  words
} from 'es-toolkit/string'

import ToolOutput from './ToolOutput.vue'

/**
 * Case converter: one text in every common case at once.
 *
 * Words are split the way es-toolkit splits them -- on spaces, punctuation and case changes, so
 * `XMLHttpRequest` is three words. Lower and upper case are the exception and keep the text as it was
 * typed, spacing and punctuation included, since that is what anybody asking for them wants.
 */

const { t } = useI18n()

const state = reactive({
  input: ''
})

/** Words joined lowercase by a separator, for the two cases es-toolkit has no function for. */
function joinedLower(str, separator) {
  return words(str)
    .map((word) => word.toLowerCase())
    .join(separator)
}

const variants = computed(() => {
  const str = state.input
  return [
    { id: 'camel', label: t('tools.case.camel'), value: camelCase(str) },
    { id: 'pascal', label: t('tools.case.pascal'), value: pascalCase(str) },
    { id: 'snake', label: t('tools.case.snake'), value: snakeCase(str) },
    { id: 'kebab', label: t('tools.case.kebab'), value: kebabCase(str) },
    { id: 'constant', label: t('tools.case.constant'), value: constantCase(str) },
    { id: 'title', label: t('tools.case.titleCase'), value: startCase(str) },
    { id: 'sentence', label: t('tools.case.sentence'), value: sentenceCase(str) },
    { id: 'lower', label: t('tools.case.lower'), value: str.toLowerCase() },
    { id: 'upper', label: t('tools.case.upper'), value: str.toUpperCase() },
    { id: 'dot', label: t('tools.case.dot'), value: joinedLower(str, '.') },
    { id: 'path', label: t('tools.case.path'), value: joinedLower(str, '/') }
  ]
})
</script>
