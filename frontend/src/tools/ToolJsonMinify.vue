<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <div class="tool-row">
          <w-btn-toggle
            v-model="state.mode"
            push
            no-caps
            toggle-color="primary"
            :options="modeOptions"
            :aria-label="t(`tools.jsonMinify.mode`)" />
          <w-btn-toggle
            v-if="state.mode === `pretty`"
            v-model="state.indent"
            push
            no-caps
            toggle-color="primary"
            :options="indentOptions"
            :aria-label="t(`tools.jsonMinify.indent`)" />
        </div>
        <w-input
          v-model="state.input"
          type="textarea"
          :rows="12"
          monospaced
          :label="t(`tools.jsonMinify.input`)"
          autocomplete="off" />
        <div v-if="outcome.error" class="tool-error">
          {{ t('tools.jsonMinify.invalid', { detail: outcome.error }) }}
        </div>
      </div>
    </div>

    <div class="tool-card">
      <tool-output multiline :label="t(`tools.jsonMinify.output`)" :value="outcome.value" />
      <div v-if="outcome.value" class="text-caption opacity-70 mt-2">
        {{ sizes }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { byteLength, minify, prettify } from './jsonMinify'

import ToolOutput from './ToolOutput.vue'

/**
 * JSON Minifier: a JSON document with every insignificant space taken out -- or put back, laid out
 * one member per line.
 *
 * `JSON.parse` is the validation and nothing more: the output is made from the text's own tokens
 * (`jsonMinify.js` says why), so numbers, strings and duplicate keys come out exactly as they went in.
 */

const INDENTS = { 2: '  ', 4: '    ', tab: '\t' }

const { t, locale } = useI18n()

const state = reactive({
  mode: 'minify',
  indent: '2',
  input: ''
})

const modeOptions = computed(() =>
  ['minify', 'pretty'].map((mode) => ({ label: t(`tools.jsonMinify.modes.${mode}`), value: mode }))
)

const indentOptions = computed(() => [
  { label: t('tools.jsonMinify.spaces', { count: 2 }), value: '2' },
  { label: t('tools.jsonMinify.spaces', { count: 4 }), value: '4' },
  { label: t('tools.jsonMinify.tab'), value: 'tab' }
])

const outcome = computed(() => {
  // -> A byte order mark is no part of the document, and JSON.parse refuses one
  const text = state.input.replace(/^\uFEFF/, '')
  if (!text.trim()) {
    return { value: '', error: '' }
  }
  try {
    JSON.parse(text)
  } catch (err) {
    return { value: '', error: err.message }
  }
  return {
    value: state.mode === 'minify' ? minify(text) : prettify(text, INDENTS[state.indent]),
    error: ''
  }
})

const sizes = computed(() => {
  const fmt = new Intl.NumberFormat(locale.value)
  const before = byteLength(state.input)
  const after = byteLength(outcome.value.value)
  const change = before > 0 ? Math.round(((after - before) / before) * 100) : 0
  return t('tools.jsonMinify.sizes', {
    before: fmt.format(before),
    after: fmt.format(after),
    change: `${change > 0 ? '+' : ''}${fmt.format(change)}%`
  })
})
</script>
