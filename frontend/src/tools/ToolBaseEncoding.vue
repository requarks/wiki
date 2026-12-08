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
            :aria-label="t(`tools.baseEncoding.mode`)" />
          <template v-if="state.mode === `encode`">
            <w-btn-toggle
              v-model="state.inputType"
              push
              no-caps
              toggle-color="primary"
              :options="inputTypeOptions"
              :aria-label="t(`tools.baseEncoding.inputType`)" />
            <w-toggle v-model="state.pad" dense :label="t(`tools.baseEncoding.padding`)" />
          </template>
          <w-btn-toggle
            v-else
            v-model="state.scheme"
            push
            no-caps
            toggle-color="primary"
            :options="schemeOptions"
            :aria-label="t(`tools.baseEncoding.scheme`)" />
        </div>
        <w-input
          v-if="state.mode === `encode`"
          v-model="state.encodeInput"
          type="textarea"
          autogrow
          :rows="4"
          class="tool-base-enc-input"
          :class="{ 'is-mono': state.inputType === `hex` }"
          :label="
            state.inputType === `hex`
              ? t(`tools.baseEncoding.hexInput`)
              : t(`tools.baseEncoding.textInput`)
          "
          :hint="
            state.inputType === `hex`
              ? t(`tools.baseEncoding.hexInputHint`)
              : t(`tools.baseEncoding.textInputHint`)
          "
          autocomplete="off" />
        <w-input
          v-else
          v-model="state.decodeInput"
          type="textarea"
          autogrow
          :rows="4"
          class="tool-base-enc-input is-mono"
          :label="t(`tools.baseEncoding.encodedInput`)"
          :hint="t(`tools.baseEncoding.encodedInputHint`)"
          autocomplete="off" />
        <div v-if="error" class="tool-error">{{ error }}</div>
      </div>
    </div>

    <div v-if="state.mode === `encode`" class="tool-card">
      <div class="tool-card-title">
        {{ t('tools.baseEncoding.byteCount', { count: byteCount }, byteCount) }}
      </div>
      <div class="tool-stack">
        <tool-output
          v-for="scheme of SCHEME_IDS"
          :key="scheme"
          multiline
          :label="SCHEME_LABELS[scheme]"
          :value="encoded[scheme] ?? ``" />
      </div>
    </div>

    <div v-else class="tool-card">
      <div class="tool-card-title">
        {{ t('tools.baseEncoding.byteCount', { count: byteCount }, byteCount) }}
      </div>
      <div class="tool-stack">
        <tool-output
          multiline
          :mono="false"
          :label="t(`tools.baseEncoding.decodedText`)"
          :value="decoded.text ?? ``"
          :placeholder="
            decoded.bytes && decoded.text === null ? t(`tools.baseEncoding.notUtf8`) : `—`
          " />
        <tool-output
          multiline
          :label="t(`tools.baseEncoding.decodedHex`)"
          :value="decoded.hex ?? ``" />
        <div v-if="decoded.bytes && !decoded.canonical" class="text-caption opacity-70">
          {{ t('tools.baseEncoding.nonCanonical') }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { SCHEME_IDS, decode, encode, parseHex, toHex, utf8Text } from './baseEncoding'

import ToolOutput from './ToolOutput.vue'

/**
 * Base encoding: the five encodings of RFC 4648. Encoding shows all five at once, of text (as UTF-8)
 * or of bytes written in hexadecimal; decoding reads one, chosen, and shows the bytes as text where
 * they are valid UTF-8 and as hexadecimal always.
 *
 * Decoding reports the first thing wrong precisely -- the character and where it is, or what is
 * wrong with the length or the padding -- rather than the "invalid input" a decoder usually gives.
 */

/** The names are the RFC's own, the same in every language. */
const SCHEME_LABELS = {
  base16: 'Base16',
  base32: 'Base32',
  base32hex: 'Base32hex',
  base64: 'Base64',
  base64url: 'Base64url'
}

const { t } = useI18n()

const state = reactive({
  mode: 'encode',
  /** `text` (encoded as UTF-8) or `hex`. */
  inputType: 'text',
  pad: true,
  scheme: 'base64',
  encodeInput: 'Hello, world!',
  decodeInput: 'SGVsbG8sIHdvcmxkIQ=='
})

const modeOptions = computed(() => [
  { label: t('tools.baseEncoding.encode'), value: 'encode' },
  { label: t('tools.baseEncoding.decode'), value: 'decode' }
])

const inputTypeOptions = computed(() => [
  { label: t('tools.baseEncoding.text'), value: 'text' },
  { label: t('tools.baseEncoding.hex'), value: 'hex' }
])

const schemeOptions = SCHEME_IDS.map((scheme) => ({ label: SCHEME_LABELS[scheme], value: scheme }))

/** The bytes to encode, or the reason the hexadecimal typed is not bytes. */
const source = computed(() =>
  state.inputType === 'hex'
    ? parseHex(state.encodeInput)
    : { bytes: new TextEncoder().encode(state.encodeInput) }
)

const encoded = computed(() => {
  const bytes = source.value.bytes
  if (!bytes) {
    return {}
  }
  return Object.fromEntries(
    SCHEME_IDS.map((scheme) => [scheme, encode(bytes, scheme, { pad: state.pad })])
  )
})

const decoded = computed(() => {
  const result = decode(state.decodeInput, state.scheme)
  if (result.error) {
    return result
  }
  return { ...result, text: utf8Text(result.bytes), hex: toHex(result.bytes) }
})

const byteCount = computed(() =>
  state.mode === 'encode' ? (source.value.bytes?.length ?? 0) : (decoded.value.bytes?.length ?? 0)
)

const error = computed(() => {
  const result = state.mode === 'encode' ? source.value : decoded.value
  const scheme = SCHEME_LABELS[state.scheme]
  switch (result.error) {
    case 'char':
      return state.mode === 'encode'
        ? t('tools.baseEncoding.error.hexChar', { char: result.char, position: result.position })
        : t('tools.baseEncoding.error.char', {
            char: result.char,
            position: result.position,
            scheme
          })
    case 'odd':
      return t('tools.baseEncoding.error.hexOdd')
    case 'afterPadding':
      return t('tools.baseEncoding.error.afterPadding', { position: result.position })
    case 'length':
      return t('tools.baseEncoding.error.length', { scheme })
    case 'padding':
      return t('tools.baseEncoding.error.padding')
    default:
      return ''
  }
})
</script>

<style lang="scss" scoped>
.tool-base-enc-input.is-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}
</style>
