<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.uri.percentTitle') }}</div>
      <div class="tool-stack">
        <div class="tool-row">
          <w-btn-toggle
            v-model="state.mode"
            push
            no-caps
            toggle-color="primary"
            :options="modeOptions"
            :aria-label="t(`tools.uri.mode`)" />
          <w-toggle
            v-if="state.mode === `decode` || state.style !== `uri`"
            v-model="state.plus"
            dense
            :label="t(`tools.uri.plus`)" />
        </div>
        <w-select
          v-if="state.mode === `encode`"
          v-model="state.style"
          emit-value
          map-options
          :options="styleOptions"
          :label="t(`tools.uri.style`)"
          :hint="t(`tools.uri.styleHint.${state.style}`)" />
        <w-input
          v-model="state.text"
          type="textarea"
          autogrow
          :rows="3"
          class="tool-uri-mono"
          :label="
            state.mode === `encode` ? t(`tools.uri.textToEncode`) : t(`tools.uri.textToDecode`)
          "
          autocomplete="off" />
        <div v-if="percentError" class="tool-error">{{ percentError }}</div>
        <tool-output multiline :label="t(`tools.uri.result`)" :value="percentResult" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.uri.parseTitle') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.uri"
          class="tool-uri-mono"
          :label="t(`tools.uri.uri`)"
          :hint="t(`tools.uri.uriHint`)"
          autocomplete="off" />
        <div v-if="state.uri.trim() && !parsed" class="tool-error">
          {{ t('tools.uri.invalid') }}
        </div>
        <div class="tool-grid">
          <tool-output :label="t(`tools.uri.scheme`)" :value="parsed?.scheme ?? ``" />
          <tool-output :label="t(`tools.uri.userinfo`)" :value="userinfo" />
          <tool-output :label="t(`tools.uri.host`)" :value="parsed?.host ?? ``" />
          <tool-output
            :label="t(`tools.uri.port`)"
            :value="parsed?.port ?? ``"
            :placeholder="
              parsed?.defaultPort ? t(`tools.uri.defaultPort`, { port: parsed.defaultPort }) : `—`
            " />
          <tool-output
            v-if="parsed?.unicodeHost"
            :label="t(`tools.uri.unicodeHost`)"
            :value="parsed.unicodeHost" />
          <tool-output :label="t(`tools.uri.origin`)" :value="parsed?.origin ?? ``" />
          <tool-output :label="t(`tools.uri.path`)" :value="parsed?.path ?? ``" />
          <tool-output :label="t(`tools.uri.decodedPath`)" :value="parsed?.decodedPath ?? ``" />
          <tool-output :label="t(`tools.uri.query`)" :value="parsed?.query ?? ``" />
          <tool-output :label="t(`tools.uri.fragment`)" :value="parsed?.fragment ?? ``" />
        </div>
        <tool-output :label="t(`tools.uri.normalized`)" :value="parsed?.href ?? ``" />

        <div v-if="parsed?.params.length" class="tool-uri-params">
          <div class="tool-uri-params-title">{{ t('tools.uri.params') }}</div>
          <div class="tool-uri-table-wrap">
            <table class="tool-uri-table">
              <thead>
                <tr>
                  <th>{{ t('tools.uri.paramName') }}</th>
                  <th>{{ t('tools.uri.paramValue') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(param, index) of parsed.params" :key="index">
                  <td>
                    <code>{{ param[0] }}</code>
                  </td>
                  <td>
                    <code>{{ param[1] }}</code>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { parseUri, percentDecode, percentEncode } from './uri'

import ToolOutput from './ToolOutput.vue'

/**
 * URI: percent-encoding in its three flavours, both ways, and a URI taken apart into its components
 * with the query's parameters decoded one by one.
 *
 * The parser is the browser's `URL` (the WHATWG URL Standard), so the normalised form is what a
 * reader's browser will actually request -- which is not always what RFC 3986 alone would make of it.
 */

const { t } = useI18n()

const state = reactive({
  mode: 'encode',
  /** `component`, `uri` or `strict`; see `percentEncode`. */
  style: 'component',
  plus: false,
  text: 'café & crème/brûlée?',
  uri: 'https://www.example.com:8443/docs/caf%C3%A9?lang=en&q=a%20b#section-2'
})

const modeOptions = computed(() => [
  { label: t('tools.uri.encode'), value: 'encode' },
  { label: t('tools.uri.decode'), value: 'decode' }
])

const styleOptions = computed(() =>
  ['component', 'uri', 'strict'].map((style) => ({
    label: t(`tools.uri.styles.${style}`),
    value: style
  }))
)

const percent = computed(() =>
  state.mode === 'encode'
    ? percentEncode(state.text, state.style, { plus: state.plus })
    : percentDecode(state.text, { plus: state.plus })
)

const percentResult = computed(() => percent.value.value ?? '')

const percentError = computed(() => {
  switch (percent.value.error) {
    case 'surrogate':
      return t('tools.uri.error.surrogate')
    case 'escape':
      return t('tools.uri.error.escape', {
        position: percent.value.position,
        text: percent.value.text
      })
    case 'utf8':
      return t('tools.uri.error.utf8')
    default:
      return ''
  }
})

const parsed = computed(() => parseUri(state.uri))

/** `user:password`, as it was written: the parser keeps it percent-encoded. */
const userinfo = computed(() => {
  const p = parsed.value
  if (!p?.username && !p?.password) {
    return ''
  }
  return p.password ? `${p.username}:${p.password}` : p.username
})
</script>

<style lang="scss" scoped>
.tool-uri-mono :deep(input),
.tool-uri-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-uri-params-title {
  margin-bottom: 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}

.tool-uri-table-wrap {
  overflow-x: auto;
}

.tool-uri-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;

  th {
    padding: 0.35rem 0.75rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12);
    font-weight: 600;
    text-align: left;
    opacity: 0.7;
  }

  td {
    padding: 0.35rem 0.75rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.06);
    vertical-align: top;
    word-break: break-all;
  }

  code {
    font-family: var(--font-mono, monospace);
  }

  .body--dark & {
    th {
      border-bottom-color: rgba(255, 255, 255, 0.14);
    }

    td {
      border-bottom-color: rgba(255, 255, 255, 0.08);
    }
  }
}
</style>
