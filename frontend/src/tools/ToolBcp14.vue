<template>
  <div class="tool-stack">
    <div class="tool-card">
      <w-input
        v-model="state.input"
        class="tool-bcp14-input"
        type="textarea"
        :rows="10"
        :label="t(`tools.bcp14.input`)"
        :hint="t(`tools.bcp14.inputHint`)"
        autocomplete="off" />
    </div>

    <div class="tool-card">
      <div class="tool-bcp14-status" :class="`is-${statusTone}`">
        <w-icon :name="statusIcon" size="24px" class="shrink-0" />
        <span>{{ t(`tools.bcp14.status.${status}`) }}</span>
      </div>
      <tool-output
        class="mt-4"
        multiline
        :mono="false"
        :label="t(`tools.bcp14.boilerplate`)"
        :value="BOILERPLATE" />
    </div>

    <div class="tool-grid">
      <div class="tool-card">
        <div class="tool-card-title">{{ t('tools.bcp14.counts') }}</div>
        <table class="tool-bcp14-table">
          <thead>
            <tr>
              <th>{{ t('tools.bcp14.keyword') }}</th>
              <th>{{ t('tools.bcp14.inCapitals') }}</th>
              <th>{{ t('tools.bcp14.lowercase') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="keyword of KEYWORDS" :key="keyword">
              <td>
                <code>{{ keyword }}</code>
              </td>
              <td :class="{ 'opacity-50': !analysis.counts[keyword].keyword }">
                {{ analysis.counts[keyword].keyword }}
              </td>
              <td :class="{ 'opacity-50': !analysis.counts[keyword].plain }">
                {{ analysis.counts[keyword].plain }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="tool-card">
        <div class="tool-card-title">{{ t('tools.bcp14.issues') }}</div>
        <div v-if="attention.length < 1" class="text-body2 opacity-70">
          {{ t('tools.bcp14.noIssues') }}
        </div>
        <ul v-else class="tool-bcp14-issues">
          <li v-for="item of attention" :key="item.start">
            <span class="tool-bcp14-where">
              {{ t('tools.bcp14.lineColumn', { line: item.line, column: item.column }) }}
            </span>
            {{ t(`tools.bcp14.kind.${item.kind}`, { text: flat(item.text) }) }}
          </li>
        </ul>
        <div v-if="plain.length > 0" class="mt-4">
          <w-toggle
            v-model="state.showPlain"
            dense
            :label="t('tools.bcp14.showPlain', { count: plain.length }, plain.length)" />
          <ul v-if="state.showPlain" class="tool-bcp14-issues mt-2">
            <li v-for="item of plain" :key="item.start">
              <span class="tool-bcp14-where">
                {{ t('tools.bcp14.lineColumn', { line: item.line, column: item.column }) }}
              </span>
              <code>{{ flat(item.text) }}</code>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <div v-if="state.input" class="tool-card">
      <div class="tool-card-title">{{ t('tools.bcp14.highlighted') }}</div>
      <div class="tool-row mb-3 text-caption">
        <span class="tool-bcp14-mark is-keyword">{{ t('tools.bcp14.legend.keyword') }}</span>
        <span class="tool-bcp14-mark is-attention">{{ t('tools.bcp14.legend.attention') }}</span>
        <span class="tool-bcp14-mark is-plain">{{ t('tools.bcp14.legend.plain') }}</span>
      </div>
      <!-- -> Spans rather than v-html: the text is the reader's own and never markup -->
      <div class="tool-bcp14-text">
        <template v-for="(segment, index) of segments" :key="index">
          <!-- -> The text hard against the tags: in a `pre` box any space around it would show -->
          <span v-if="segment.kind" class="tool-bcp14-mark" :class="`is-${markOf(segment.kind)}`">{{
            segment.text
          }}</span>
          <template v-else>{{ segment.text }}</template>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { analyse, BOILERPLATE, boilerplateStatus, KEYWORDS, segmentsOf } from './bcp14'

import ToolOutput from './ToolOutput.vue'

/**
 * BCP 14 keywords: every MUST, SHOULD and MAY in a draft's text, whether its boilerplate is RFC
 * 8174's, and the forms worth a second look -- mixed case, and capitals that are not a keyword
 * ("NOT REQUIRED", "MAY NOT").
 *
 * Lowercase uses are counted and can be listed but are not flagged: under RFC 8174 they are plain
 * English. Whether each keyword states a real requirement is for the authors to judge.
 */

const { t } = useI18n()

const state = reactive({
  input: '',
  showPlain: false
})

const analysis = computed(() => analyse(state.input))

const keywordCount = computed(
  () => analysis.value.occurrences.filter((item) => item.kind === 'keyword').length
)

const status = computed(() => boilerplateStatus(analysis.value.boilerplate, keywordCount.value))

const statusTone = computed(() => {
  switch (status.value) {
    case 'ok':
      return 'positive'
    case 'none':
      return 'neutral'
    case 'missing':
      return 'negative'
    default:
      return 'warning'
  }
})

const statusIcon = computed(() => {
  switch (statusTone.value) {
    case 'positive':
      return 'la:check-circle'
    case 'negative':
      return 'la:times-circle'
    case 'warning':
      return 'la:exclamation-triangle'
    default:
      return 'la:info-circle'
  }
})

const attention = computed(() =>
  analysis.value.occurrences.filter((item) => item.kind === 'mixed' || item.kind === 'nonstandard')
)

const plain = computed(() => analysis.value.occurrences.filter((item) => item.kind === 'plain'))

const segments = computed(() => segmentsOf(state.input, analysis.value.occurrences))

/** A keyword split across lines, as "MUST\n   NOT" is, put back on one for the lists. */
function flat(text) {
  return text.replace(/\s+/g, ' ')
}

function markOf(kind) {
  return kind === 'mixed' || kind === 'nonstandard' ? 'attention' : kind
}
</script>

<style lang="scss" scoped>
.tool-bcp14-input :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-bcp14-status {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  font-weight: 500;

  &.is-positive {
    color: $positive;
  }

  &.is-negative {
    color: $negative;
  }

  &.is-warning {
    color: $warning;
  }
}

.tool-bcp14-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;

  th {
    padding: 0 0.5rem 0.5rem 0;
    font-size: 0.75rem;
    font-weight: 600;
    text-align: left;
    opacity: 0.7;
  }

  td {
    padding: 0.3rem 0.5rem 0.3rem 0;
    border-top: 1px solid rgba(0, 0, 0, 0.08);

    .body--dark & {
      border-top-color: rgba(255, 255, 255, 0.1);
    }
  }

  th:not(:first-child),
  td:not(:first-child) {
    text-align: right;
  }
}

.tool-bcp14-issues {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;

  li + li {
    margin-top: 0.4rem;
  }
}

.tool-bcp14-where {
  margin-right: 0.5rem;
  font-size: 0.75rem;
  opacity: 0.6;
  white-space: nowrap;
}

.tool-bcp14-text {
  max-height: 28rem;
  overflow: auto;
  padding: 0.75rem;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.03);
  font-family: var(--font-mono, monospace);
  font-size: 0.8rem;
  white-space: pre;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.04);
  }
}

.tool-bcp14-mark {
  border-radius: 2px;

  &.is-keyword {
    background-color: rgba(25, 118, 210, 0.16);
    color: $primary;
    font-weight: 600;

    .body--dark & {
      background-color: rgba(100, 181, 246, 0.2);
      color: var(--color-primary-light);
    }
  }

  &.is-attention {
    background-color: rgba(249, 157, 77, 0.3);

    .body--dark & {
      background-color: rgba(249, 157, 77, 0.28);
    }
  }

  &.is-plain {
    text-decoration: underline dotted;
    text-underline-offset: 3px;
  }
}
</style>
