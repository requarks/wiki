<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.punycode.domainTitle') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.domain"
          :label="t(`tools.punycode.domain`)"
          :hint="t(`tools.punycode.domainHint`)"
          autocomplete="off" />
        <div v-if="domainError" class="tool-error">{{ domainError }}</div>
        <ul v-if="problems.length > 0" class="tool-error tool-puny-list">
          <li v-for="(problem, index) of problems" :key="index">{{ problem }}</li>
        </ul>
        <div class="tool-grid">
          <tool-output :label="t(`tools.punycode.ascii`)" :value="ascii" />
          <tool-output :label="t(`tools.punycode.unicode`)" :value="unicode" :mono="false" />
        </div>

        <div v-if="labels.length > 1 || labels.some((label) => label.ace)" class="tool-puny-labels">
          <div class="tool-puny-labels-title">{{ t('tools.punycode.labels') }}</div>
          <ul class="tool-puny-list">
            <li v-for="(label, index) of labels" :key="index" class="tool-puny-label">
              <code>{{ label.label }}</code>
              <template v-if="label.ace">
                <w-icon name="la:arrow-right" class="opacity-50 shrink-0" />
                <span v-if="label.error" class="tool-error">{{ labelError(label.error) }}</span>
                <span v-else>{{ label.unicode }}</span>
              </template>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.punycode.rawTitle') }}</div>
      <div class="tool-stack">
        <div class="text-caption opacity-70">{{ t('tools.punycode.rawHint') }}</div>
        <div class="tool-row">
          <w-btn-toggle
            v-model="state.rawMode"
            push
            no-caps
            toggle-color="primary"
            :options="rawModeOptions"
            :aria-label="t(`tools.punycode.rawMode`)" />
        </div>
        <w-input
          v-model="state.raw"
          :label="
            state.rawMode === `encode`
              ? t(`tools.punycode.rawUnicode`)
              : t(`tools.punycode.rawPunycode`)
          "
          autocomplete="off" />
        <div v-if="rawError" class="tool-error">{{ rawError }}</div>
        <tool-output
          :label="
            state.rawMode === `encode`
              ? t(`tools.punycode.rawPunycode`)
              : t(`tools.punycode.rawUnicode`)
          "
          :value="raw.value ?? ``"
          :mono="state.rawMode === `encode`" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  ACE_PREFIX,
  decodeLabels,
  dnsLengthProblems,
  domainToAscii,
  domainToUnicode,
  punycodeDecode,
  punycodeEncode
} from './punycode'

import ToolOutput from './ToolOutput.vue'

/**
 * Punycode: a domain name between its Unicode and ASCII (`xn--`) forms, as IDNA writes it, and the
 * raw RFC 3492 transformation of a single string.
 *
 * The ASCII form is the browser's own, so it applies the same mapping and refuses the same names a
 * reader's browser would. DNS's length limits, which the browser does not check, are checked here.
 */

const { t } = useI18n()

const state = reactive({
  domain: 'bücher.example',
  rawMode: 'encode',
  raw: 'bücher'
})

const rawModeOptions = computed(() => [
  { label: t('tools.punycode.encode'), value: 'encode' },
  { label: t('tools.punycode.decode'), value: 'decode' }
])

const asciiResult = computed(() => domainToAscii(state.domain))

const ascii = computed(() => asciiResult.value.value ?? '')

/**
 * The ASCII form's labels where there is one, else the labels as typed -- so that a bad `xn--` label
 * the browser refused is still named, with what is wrong with it.
 */
const labels = computed(() =>
  decodeLabels(ascii.value || (asciiResult.value.error === 'empty' ? '' : state.domain.trim()))
)

const unicode = computed(() => (ascii.value ? (domainToUnicode(ascii.value) ?? '') : ''))

const domainError = computed(() => {
  switch (asciiResult.value.error) {
    case 'forbidden':
      return t('tools.punycode.error.forbidden')
    case 'invalid':
      return t('tools.punycode.error.invalid')
    default:
      return ''
  }
})

const problems = computed(() =>
  ascii.value
    ? dnsLengthProblems(ascii.value).map((problem) =>
        problem.problem === 'labelTooLong'
          ? t('tools.punycode.problem.labelTooLong', { length: problem.label.length })
          : t(`tools.punycode.problem.${problem.problem}`)
      )
    : []
)

function labelError(error) {
  return error.error === 'digit'
    ? t('tools.punycode.error.digit', { char: error.char })
    : t(`tools.punycode.error.${error.error}`)
}

/** Decoding takes the label with or without its `xn--`, since both get pasted. */
const raw = computed(() => {
  if (state.rawMode === 'encode') {
    return punycodeEncode(state.raw)
  }
  const input = state.raw.trim()
  return punycodeDecode(input.toLowerCase().startsWith(ACE_PREFIX) ? input.slice(4) : input)
})

const rawError = computed(() => (raw.value.error ? labelError(raw.value) : ''))
</script>

<style lang="scss" scoped>
.tool-puny-labels-title {
  margin-bottom: 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}

.tool-puny-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.tool-puny-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  word-break: break-all;

  & + & {
    margin-top: 0.3rem;
  }

  code {
    font-family: var(--font-mono, monospace);
    font-size: 0.85rem;
  }
}
</style>
