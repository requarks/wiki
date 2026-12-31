<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          type="textarea"
          autogrow
          :rows="3"
          :label="t(`tools.unicode.input`)"
          autocomplete="off" />
        <div class="tool-row text-body2">
          <span v-for="count of counts" :key="count.key" class="tool-uni-count">
            <strong>{{ count.value }}</strong> {{ count.label }}
          </span>
        </div>
        <ul v-if="warnings.length > 0" class="tool-uni-warnings">
          <li v-for="warning of warnings" :key="warning.flag">
            <w-icon name="la:exclamation-triangle" class="shrink-0" />
            {{ warning.text }}
          </li>
        </ul>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.unicode.normalization') }}</div>
      <div class="tool-grid">
        <tool-output
          v-for="form of forms"
          :key="form.form"
          multiline
          :mono="false"
          :label="form.label"
          :value="form.value" />
      </div>
      <tool-output class="mt-4" multiline :label="t(`tools.unicode.notation`)" :value="notation" />
    </div>

    <div v-if="info.rows.length > 0" class="tool-card">
      <div class="tool-card-title">{{ t('tools.unicode.codePoints') }}</div>
      <div class="tool-uni-table-wrap">
        <table class="tool-uni-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{{ t('tools.unicode.col.char') }}</th>
              <th>{{ t('tools.unicode.col.codePoint') }}</th>
              <th>{{ t('tools.unicode.col.category') }}</th>
              <th>{{ t('tools.unicode.col.script') }}</th>
              <th>UTF-8</th>
              <th>UTF-16</th>
              <th>{{ t('tools.unicode.col.notes') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row of info.rows" :key="row.index">
              <td class="opacity-50">{{ row.index }}</td>
              <td class="tool-uni-char">{{ row.display }}</td>
              <td class="is-mono">{{ row.label }}</td>
              <td>
                <span class="is-mono">{{ row.category }}</span>
                <span class="tool-uni-sub">{{ t(`tools.unicode.category.${row.category}`) }}</span>
              </td>
              <td>{{ row.script }}</td>
              <td class="is-mono nowrap">{{ row.utf8 }}</td>
              <td class="is-mono nowrap">{{ row.utf16 }}</td>
              <td>
                <div class="tool-uni-flags">
                  <span
                    v-for="flag of row.flags"
                    :key="flag"
                    class="tool-uni-flag"
                    :class="{ 'is-alarm': ALARMING.has(flag) }">
                    {{ t(`tools.unicode.flag.${flag}`) }}
                  </span>
                </div>
                <div v-if="row.name" class="tool-uni-sub">{{ row.name }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="info.truncated" class="text-caption opacity-70 mt-3">
        {{ t('tools.unicode.truncated', { limit: ROW_LIMIT.toLocaleString(locale) }) }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { NORMALIZATION_FORMS, ROW_LIMIT, inspect, toCodePointNotation } from './unicode'

import ToolOutput from './ToolOutput.vue'

/**
 * Unicode inspector: a text taken apart code point by code point -- category, script, its UTF-8 and
 * UTF-16 encodings -- with the characters a reader cannot see pointed out: invisible and format
 * characters, the bidirectional controls that can make text read differently from how it is stored,
 * stray controls, unusual spaces, lone surrogates.
 *
 * Also its four normalization forms, and its length counted the four ways that disagree.
 */

/** The flags that are a reason for suspicion rather than a description, drawn in the error colour. */
const ALARMING = new Set(['bidi', 'control', 'surrogate', 'unassigned'])

/** The flags summed up above the table, in this order. */
const WARNED = ['bidi', 'invisible', 'control', 'space', 'surrogate', 'unassigned', 'privateUse']

const { t, locale } = useI18n()

const state = reactive({
  // -> A no-break space and a zero width space in it, so the flags show from the start
  input: 'Caf\u00e9\u00a0IETF\u200b \u2014 \u03a9mega'
})

const info = computed(() => inspect(state.input))

const counts = computed(() => {
  const i = info.value
  const list = [
    { key: 'codePoints', n: i.codePoints },
    { key: 'graphemes', n: i.graphemes },
    { key: 'utf16Units', n: i.utf16Units },
    { key: 'utf8Bytes', n: i.utf8Bytes }
  ]
  return list
    .filter((count) => count.n !== null)
    .map((count) => ({
      key: count.key,
      value: count.n.toLocaleString(locale.value),
      label: t(`tools.unicode.count.${count.key}`, count.n)
    }))
})

const warnings = computed(() =>
  WARNED.filter((flag) => info.value.flagCounts[flag]).map((flag) => {
    const n = info.value.flagCounts[flag]
    return { flag, text: t(`tools.unicode.warning.${flag}`, { count: n }, n) }
  })
)

const forms = computed(() =>
  NORMALIZATION_FORMS.map((form) => {
    const value = state.input.normalize(form)
    return {
      form,
      value,
      label:
        value === state.input
          ? t('tools.unicode.formSame', { form })
          : t('tools.unicode.formDiffers', { form })
    }
  })
)

const notation = computed(() => toCodePointNotation(state.input))
</script>

<style lang="scss" scoped>
.tool-uni-count {
  white-space: nowrap;

  strong {
    font-weight: 600;
  }
}

.tool-uni-warnings {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.85rem;
  color: var(--color-negative);

  li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
}

.tool-uni-table-wrap {
  max-height: 32rem;
  overflow: auto;
}

.tool-uni-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;

  th {
    position: sticky;
    top: 0;
    padding: 0.35rem 0.6rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12);
    background-color: #fff;
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }

  td {
    padding: 0.35rem 0.6rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.06);
    vertical-align: top;
  }

  .is-mono {
    font-family: var(--font-mono, monospace);
  }

  .nowrap {
    white-space: nowrap;
  }

  .body--dark & {
    th {
      border-bottom-color: rgba(255, 255, 255, 0.14);
      background-color: var(--color-dark-4);
    }

    td {
      border-bottom-color: rgba(255, 255, 255, 0.08);
    }
  }
}

.tool-uni-char {
  font-size: 1.15rem;
  line-height: 1.2;
  white-space: nowrap;
}

.tool-uni-sub {
  display: block;
  font-size: 0.75rem;
  opacity: 0.6;
}

.tool-uni-flags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.tool-uni-flag {
  padding: 0 0.4rem;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.07);
  font-size: 0.75rem;
  white-space: nowrap;

  &.is-alarm {
    background-color: rgba(193, 0, 21, 0.12);
    color: var(--color-negative);
  }

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.1);

    &.is-alarm {
      background-color: rgba(255, 82, 82, 0.18);
    }
  }
}
</style>
