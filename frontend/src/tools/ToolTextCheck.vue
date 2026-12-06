<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          class="tool-text-input"
          type="textarea"
          :rows="12"
          :label="t(`tools.textCheck.input`)"
          :hint="t(`tools.textCheck.inputHint`)"
          autocomplete="off" />
        <div class="tool-row">
          <div class="tool-text-number">
            <w-input
              v-model.number="state.width"
              type="number"
              dense
              :min="20"
              :max="200"
              :label="t(`tools.textCheck.maxWidth`)" />
          </div>
        </div>
      </div>
    </div>

    <div v-if="state.input" class="tool-card">
      <div class="tool-card-title">{{ t('tools.textCheck.summary') }}</div>
      <div v-if="clean" class="tool-text-clean">
        <w-icon name="la:check-circle" size="24px" />
        <span>{{ t('tools.textCheck.clean') }}</span>
      </div>
      <div class="tool-text-counts">
        <div
          v-for="item of countItems"
          :key="item.key"
          class="tool-text-count"
          :class="{ 'is-zero': item.count === 0 }">
          <span class="tool-text-swatch" :class="`is-${item.key}`" />
          <span class="flex-1">{{ item.label }}</span>
          <strong>{{ item.count.toLocaleString(locale) }}</strong>
        </div>
      </div>
      <div v-if="result.crlf" class="text-caption opacity-70 mt-3">
        {{ t('tools.textCheck.crlf') }}
      </div>
    </div>

    <div v-if="result.characters.length > 0" class="tool-card">
      <div class="tool-card-title">{{ t('tools.textCheck.characters') }}</div>
      <table class="tool-text-table">
        <thead>
          <tr>
            <th>{{ t('tools.textCheck.character') }}</th>
            <th>{{ t('tools.textCheck.codePoint') }}</th>
            <th>{{ t('tools.textCheck.occurrences') }}</th>
            <th>{{ t('tools.textCheck.firstAt') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item of result.characters" :key="item.codePoint">
            <td class="tool-text-char">{{ item.char }}</td>
            <td><code>{{ item.codePoint }}</code></td>
            <td>{{ item.count.toLocaleString(locale) }}</td>
            <td>{{ t('tools.textCheck.lineColumn', { line: item.line, column: item.column }) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="result.lines.length > 0" class="tool-card">
      <div class="tool-card-title">{{ t('tools.textCheck.lines') }}</div>
      <!--
        -> Each problem line drawn as it is, its problem characters marked: tabs and controls made
           visible, invisible characters shown by code point, what runs past the limit shaded.
      -->
      <div class="tool-text-lines">
        <div v-for="line of result.lines" :key="line.number" class="tool-text-line">
          <span class="tool-text-number-cell">{{ line.number }}</span>
          <!-- -> The text hard against the tags: in a `pre` line any space around it would show -->
          <code class="tool-text-code"
            ><span
              v-for="(segment, index) of line.segments"
              :key="index"
              :class="segment.kind ? `tool-text-mark is-${segment.kind}` : null"
              :title="segment.title"
              >{{ segment.text }}</span
            ></code
          >
        </div>
      </div>
      <div v-if="result.moreLines > 0" class="text-caption opacity-70 mt-3">
        {{ t('tools.textCheck.moreLines', { count: result.moreLines }, result.moreLines) }}
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.textCheck.reflow') }}</div>
      <div class="tool-stack">
        <div class="text-caption opacity-70">
          {{ t('tools.textCheck.reflowHint', { width: width }) }}
        </div>
        <w-toggle v-model="state.ascii" dense :label="t(`tools.textCheck.ascii`)" />
        <tool-output class="tool-text-output" multiline :value="reflowed" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { checkText, reflow } from './textcheck'

import ToolOutput from './ToolOutput.vue'

/**
 * Draft text check: the line length, tabs, non-ASCII characters, trailing whitespace and control
 * characters of plain text, the way an Internet-Draft's text is held to them -- and the text
 * reflowed to fit the limit.
 *
 * Deliberately not idnits, and says so: it reads characters and lines, and knows nothing of a draft's
 * sections, boilerplate or references.
 */

const { t, locale } = useI18n()

const state = reactive({
  input: '',
  /** The WInput hands back a number while it holds one, and an empty string while it is cleared. */
  width: 72,
  ascii: true
})

/** The limit typed, held to 20–200; 72 while the field holds nothing usable. */
const width = computed(() => {
  const value = Number.parseInt(state.width, 10)
  return Number.isNaN(value) ? 72 : Math.min(200, Math.max(20, value))
})

const result = computed(() => checkText(state.input, { maxWidth: width.value }))

const countItems = computed(() => [
  {
    key: 'long',
    label: t('tools.textCheck.count.long', { width: width.value }),
    count: result.value.counts.long
  },
  { key: 'tab', label: t('tools.textCheck.count.tab'), count: result.value.counts.tab },
  {
    key: 'nonAscii',
    label: t('tools.textCheck.count.nonAscii'),
    count: result.value.counts.nonAscii
  },
  {
    key: 'trailing',
    label: t('tools.textCheck.count.trailing'),
    count: result.value.counts.trailing
  },
  { key: 'control', label: t('tools.textCheck.count.control'), count: result.value.counts.control }
])

const clean = computed(() => countItems.value.every((item) => item.count === 0))

const reflowed = computed(() => reflow(state.input, { width: width.value, ascii: state.ascii }))
</script>

<style lang="scss" scoped>
.tool-text-input :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-text-number {
  width: 180px;
}

.tool-text-clean {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
  color: $positive;
  font-weight: 500;
}

.tool-text-counts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 0.5rem 1.5rem;
}

.tool-text-count {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;

  &.is-zero {
    opacity: 0.5;
  }
}

.tool-text-swatch {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  border-radius: 2px;
}

.tool-text-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;

  th {
    padding: 0 0.75rem 0.5rem 0;
    font-size: 0.75rem;
    font-weight: 600;
    text-align: left;
    opacity: 0.7;
  }

  td {
    padding: 0.3rem 0.75rem 0.3rem 0;
    border-top: 1px solid rgba(0, 0, 0, 0.08);

    .body--dark & {
      border-top-color: rgba(255, 255, 255, 0.1);
    }
  }
}

.tool-text-char {
  font-size: 1.1rem;
}

.tool-text-lines {
  max-height: 28rem;
  overflow: auto;
  padding: 0.5rem 0;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.03);
  font-family: var(--font-mono, monospace);
  font-size: 0.8rem;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.04);
  }
}

.tool-text-line {
  display: flex;
  min-width: max-content;
}

.tool-text-number-cell {
  flex-shrink: 0;
  width: 4rem;
  padding-right: 0.75rem;
  text-align: right;
  opacity: 0.45;
  user-select: none;
}

.tool-text-code {
  font-family: inherit;
  white-space: pre;
}

/* -> One hue per kind of problem, shared by the swatches in the summary and the marks in the lines */
.tool-text-swatch,
.tool-text-mark {
  &.is-long {
    background-color: rgba(240, 58, 71, 0.16);
  }

  &.is-tab,
  &.is-control {
    background-color: rgba(240, 58, 71, 0.4);
  }

  &.is-nonAscii {
    background-color: rgba(249, 157, 77, 0.4);
  }

  &.is-trailing {
    background-color: rgba(62, 105, 144, 0.35);
  }
}

.tool-text-output :deep(.tool-output-value) {
  max-height: 28rem;
  overflow: auto;
  white-space: pre;
  word-break: normal;
}
</style>
