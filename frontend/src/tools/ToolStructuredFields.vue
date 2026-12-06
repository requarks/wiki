<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <div class="tool-row">
          <span class="text-body2">{{ t('tools.structuredFields.topLevel') }}</span>
          <w-btn-toggle
            v-model="state.type"
            push
            no-caps
            toggle-color="primary"
            :options="typeOptions"
            :aria-label="t(`tools.structuredFields.topLevel`)" />
        </div>
        <w-input
          v-model="state.input"
          class="tool-sf-mono"
          :label="t(`tools.structuredFields.input`)"
          :hint="t(`tools.structuredFields.inputHint`)"
          autocomplete="off" />
        <div v-if="result.error" class="tool-stack">
          <div class="tool-error">
            {{
              t('tools.structuredFields.errorAt', {
                position: result.error.position + 1,
                reason: t(`tools.structuredFields.error.${result.error.code}`)
              })
            }}
          </div>
          <!-- -> The value, and a caret under the character the parser stopped at -->
          <div class="tool-sf-caret-wrap">
            <pre class="tool-sf-caret"
              >{{ state.input }}
{{ ' '.repeat(result.error.position) }}^</pre>
          </div>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-stack">
        <tool-output
          :label="t(`tools.structuredFields.canonical`)"
          :value="result.canonical"
          :placeholder="
            result.parsed && !result.canonical ? t(`tools.structuredFields.empty`) : `—`
          " />
        <div v-if="rows.length > 0" class="tool-sf-table-wrap">
          <table class="tool-sf-table">
            <thead>
              <tr>
                <th>{{ t('tools.structuredFields.member') }}</th>
                <th>{{ t('tools.structuredFields.typeLabel') }}</th>
                <th>{{ t('tools.structuredFields.value') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(row, index) of rows"
                :key="index"
                :class="{ 'is-param': row.kind === `param` }">
                <td :style="{ paddingInlineStart: `${0.5 + row.depth * 1.25}rem` }">
                  <code>{{ row.label || '—' }}</code>
                </td>
                <td>{{ row.typeText }}</td>
                <td class="tool-sf-value">{{ row.valueText }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { bytesToHex } from './asn1'
import {
  flattenField,
  parseField,
  serializeBareItem,
  serializeField,
  SfvError
} from './structuredFields'

import ToolOutput from './ToolOutput.vue'

/**
 * Structured Field Values (RFC 9651): an HTTP field value parsed as a List, a Dictionary or an Item,
 * shown as a tree of its members, their types and parameters, and written back in canonical form.
 *
 * Parsing is the RFC's own algorithm (`structuredFields.js`), so a value it refuses is one a
 * conforming implementation refuses too, and the error says where.
 */

/** One of each bare item type, so the tree has something of every kind to show. */
const EXAMPLE =
  'a=1, b=4.5, c="text", d=token, e=:AQID:, f=?0, g=@1659578233, h=%"f%c3%bcr", i=(1 2);q=0.5, j'

const { t } = useI18n()

const state = reactive({
  type: 'dictionary',
  input: EXAMPLE
})

const typeOptions = computed(() => [
  { label: t('tools.structuredFields.list'), value: 'list' },
  { label: t('tools.structuredFields.dictionary'), value: 'dictionary' },
  { label: t('tools.structuredFields.item'), value: 'item' }
])

const result = computed(() => {
  try {
    const parsed = parseField(state.input, state.type)
    return { parsed, canonical: serializeField(parsed, state.type), error: null }
  } catch (err) {
    if (err instanceof SfvError) {
      return { parsed: null, canonical: '', error: err }
    }
    throw err
  }
})

/** What a bare item holds, for reading: decoded, where the field form is an encoding of it. */
function valueText(bare) {
  switch (bare.type) {
    case 'string':
    case 'displayString':
      return bare.value
    case 'binary':
      return `${bytesToHex(bare.value, ' ')} (${t('tools.structuredFields.bytes', { count: bare.value.length }, bare.value.length)})`
    case 'date':
      try {
        return Temporal.Instant.fromEpochMilliseconds(bare.value * 1000).toString()
      } catch {
        return String(bare.value)
      }
    default:
      return serializeBareItem(bare)
  }
}

const rows = computed(() => {
  if (!result.value.parsed) {
    return []
  }
  return flattenField(result.value.parsed, state.type).map((row) => ({
    ...row,
    typeText:
      row.kind === 'innerList'
        ? t('tools.structuredFields.type.innerList')
        : t(`tools.structuredFields.type.${row.type}`),
    valueText: row.bare ? valueText(row.bare) : ''
  }))
})
</script>

<style lang="scss" scoped>
.tool-sf-mono :deep(input) {
  font-family: var(--font-mono, monospace);
}

.tool-sf-caret-wrap,
.tool-sf-table-wrap {
  overflow-x: auto;
}

.tool-sf-caret {
  margin: 0;
  font-family: var(--font-mono, monospace);
  font-size: 0.85rem;
  line-height: 1.4;
}

.tool-sf-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;

  th {
    padding: 0.4rem 0.5rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12);
    font-weight: 600;
    text-align: start;
    white-space: nowrap;
    opacity: 0.7;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.14);
    }
  }

  td {
    padding: 0.3rem 0.5rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.05);
    vertical-align: top;
    white-space: nowrap;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.06);
    }
  }

  code {
    font-family: var(--font-mono, monospace);
  }

  .is-param td {
    opacity: 0.75;
  }

  /* -> The one column allowed to wrap: a long string or byte sequence would push the table wide */
  td.tool-sf-value {
    font-family: var(--font-mono, monospace);
    white-space: pre-wrap;
    word-break: break-all;
  }
}
</style>
