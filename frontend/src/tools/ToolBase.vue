<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          :label="t(`tools.base.input`)"
          :hint="t(`tools.base.inputHint`)"
          autocomplete="off" />
        <div class="tool-row">
          <span class="text-body2">{{ t('tools.base.fromBase') }}</span>
          <w-btn-toggle
            v-model="state.fromPreset"
            push
            no-caps
            toggle-color="primary"
            :options="fromOptions"
            :aria-label="t(`tools.base.fromBase`)" />
          <div v-if="state.fromPreset === `custom`" class="tool-base-number">
            <w-input
              v-model="state.fromCustom"
              type="number"
              dense
              :min="2"
              :max="36"
              :aria-label="t(`tools.base.customBase`)" />
          </div>
        </div>
        <div v-if="error" class="tool-error">{{ error }}</div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-row mb-4">
        <w-toggle v-model="state.upper" dense :label="t(`tools.base.uppercase`)" />
        <w-toggle v-model="state.group" dense :label="t(`tools.base.group`)" />
      </div>
      <div class="tool-stack">
        <tool-output :label="t(`tools.base.binary`)" :value="out.binary" />
        <tool-output :label="t(`tools.base.octal`)" :value="out.octal" />
        <tool-output :label="t(`tools.base.decimal`)" :value="out.decimal" />
        <tool-output :label="t(`tools.base.hexadecimal`)" :value="out.hex" />
        <tool-output :label="t(`tools.base.base36`)" :value="out.base36" />
        <div>
          <div class="tool-row mb-1">
            <span class="tool-base-custom-label">
              {{ t('tools.base.customOutput', { base: toBase }) }}
            </span>
            <div class="tool-base-number">
              <w-input
                v-model="state.toCustom"
                type="number"
                dense
                :min="2"
                :max="36"
                :aria-label="t(`tools.base.customBase`)" />
            </div>
          </div>
          <tool-output :value="out.custom" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatInteger, parseInteger } from './base'

import ToolOutput from './ToolOutput.vue'

/**
 * Integer base converter: a whole number in one base, written out in the common ones and one of the
 * reader's choosing. BigInt, so its size is unbounded and it may be negative.
 */

const { t } = useI18n()

const state = reactive({
  input: '255',
  /** 2, 8, 10, 16 or `custom`. */
  fromPreset: 10,
  /** The WInput hands back what was typed, so these two are strings. */
  fromCustom: '36',
  toCustom: '32',
  upper: false,
  group: false
})

const fromOptions = computed(() => [
  { label: '2', value: 2 },
  { label: '8', value: 8 },
  { label: '10', value: 10 },
  { label: '16', value: 16 },
  { label: t('tools.base.custom'), value: 'custom' }
])

/** A typed base, held to 2–36: the digits `0-9a-z` are all there are. Null when it is not a number. */
function baseFrom(typed) {
  const base = Number.parseInt(typed, 10)
  return Number.isNaN(base) ? null : Math.min(36, Math.max(2, base))
}

const fromBase = computed(() =>
  state.fromPreset === 'custom' ? baseFrom(state.fromCustom) : state.fromPreset
)
const toBase = computed(() => baseFrom(state.toCustom) ?? 32)

const parsed = computed(() =>
  fromBase.value === null ? { error: 'base' } : parseInteger(state.input, fromBase.value)
)

const error = computed(() => {
  switch (parsed.value.error) {
    case 'digit':
      return t('tools.base.invalidDigit', { char: parsed.value.char, base: fromBase.value })
    case 'base':
      return t('tools.base.invalidBase')
    default:
      // -> An empty field is not a mistake, only nothing to convert yet
      return ''
  }
})

const out = computed(() => {
  const value = parsed.value.value
  if (value === undefined) {
    return { binary: '', octal: '', decimal: '', hex: '', base36: '', custom: '' }
  }
  const upper = state.upper
  return {
    binary: formatInteger(value, 2, { group: state.group ? 4 : 0 }),
    octal: formatInteger(value, 8),
    // -> Grouped in thousands where grouping is asked for, the way a decimal number is read
    decimal: formatInteger(value, 10, { group: state.group ? 3 : 0, pad: false }),
    hex: formatInteger(value, 16, { upper, group: state.group ? 2 : 0 }),
    base36: formatInteger(value, 36, { upper }),
    custom: formatInteger(value, toBase.value, { upper })
  }
})
</script>

<style lang="scss" scoped>
.tool-base-number {
  width: 96px;
}

.tool-base-custom-label {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}
</style>
