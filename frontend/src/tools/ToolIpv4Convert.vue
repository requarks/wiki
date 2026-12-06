<template>
  <div class="tool-stack">
    <div class="tool-card">
      <w-input
        v-model="state.input"
        :label="t(`tools.ipv4Convert.input`)"
        :hint="t(`tools.ipv4Convert.inputHint`)"
        autocomplete="off" />
      <div v-if="error" class="tool-error mt-3">{{ error }}</div>
      <div v-else-if="parsed.format" class="text-caption opacity-70 mt-3">
        {{
          t('tools.ipv4Convert.readAs', { format: t(`tools.ipv4Convert.format.${parsed.format}`) })
        }}
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output
          v-for="key of NOTATIONS"
          :key="key"
          :label="t(`tools.ipv4Convert.format.${key}`)"
          :value="out[key]" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { notationsOf, parseAnyAddress } from './ipv4'

import ToolOutput from './ToolOutput.vue'

/**
 * IPv4 address converter: an address in any common notation -- dotted, a 32-bit integer,
 * hexadecimal, binary, IPv4-mapped IPv6, a reverse lookup name -- written out in all of them.
 *
 * The notation typed is recognised rather than chosen, and said back under the field.
 */

/** In the order they are shown. `integer` and `dotted` first: what most people came for. */
const NOTATIONS = [
  'dotted',
  'integer',
  'hex',
  'hexDotted',
  'binaryDotted',
  'octalDotted',
  'mapped',
  'mappedHex',
  'reverse'
]

const { t } = useI18n()

const state = reactive({
  input: '192.168.1.10'
})

const parsed = computed(() => parseAnyAddress(state.input))

const error = computed(() =>
  parsed.value.error === 'invalid' ? t('tools.ipv4Convert.invalid') : ''
)

const out = computed(() =>
  parsed.value.value === undefined ? {} : notationsOf(parsed.value.value)
)
</script>
