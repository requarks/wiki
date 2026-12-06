<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          type="textarea"
          autogrow
          :rows="4"
          class="tool-range-input"
          :label="t(`tools.ipv4Range.input`)"
          :hint="t(`tools.ipv4Range.inputHint`)"
          autocomplete="off" />
        <div class="tool-row">
          <w-toggle v-model="state.hostsOnly" dense :label="t(`tools.ipv4Range.hostsOnly`)" />
          <w-toggle v-model="state.sort" dense :label="t(`tools.ipv4Range.sort`)" />
        </div>
        <ul v-if="errors.length > 0" class="tool-error tool-range-errors">
          <li v-for="err of errors" :key="err.line">{{ err.message }}</li>
        </ul>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">
        {{ t('tools.ipv4Range.count', { count: total.toLocaleString(locale) }, total) }}
      </div>
      <div class="tool-stack">
        <tool-output
          class="tool-range-list"
          multiline
          :label="t(`tools.ipv4Range.addresses`)"
          :value="addressList"
          :placeholder="
            total > LIST_LIMIT
              ? t('tools.ipv4Range.tooMany', { limit: LIST_LIMIT.toLocaleString(locale) })
              : `—`
          " />
        <tool-output
          class="tool-range-list"
          multiline
          :label="t(`tools.ipv4Range.cidrs`)"
          :value="cidrList" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { mergeIntervals, parseRangeLine, rangeToCidrs, toDotted } from './ipv4'

import ToolOutput from './ToolOutput.vue'

/**
 * IPv4 range expander: CIDR blocks, address ranges and per-octet patterns, one per line, written out
 * address by address -- and reduced the other way, to the fewest CIDR blocks covering the same
 * addresses.
 *
 * Counted before anything is listed, so `10.0.0.0/8` costs a number rather than sixteen million
 * lines: past `LIST_LIMIT` addresses only the count and the blocks are shown.
 */

/** A /16's worth: as long a list as is any use to read or paste. */
const LIST_LIMIT = 65536

const { t, locale } = useI18n()

const state = reactive({
  input: '192.168.1.0/29\n10.0.0.250 - 10.0.1.3\n172.16.1-2.1,5',
  /** Leave out the network and broadcast addresses of a CIDR block. */
  hostsOnly: false,
  /** Ascending, each address once -- else in the order written, repeats and all. */
  sort: true
})

/** Every non-blank line, read, with its number for the error that names it. */
const lines = computed(() =>
  state.input
    .split('\n')
    .map((text, index) => ({ text, number: index + 1 }))
    .filter((line) => line.text.trim())
    .map((line) => ({ ...line, ...parseRangeLine(line.text, { hostsOnly: state.hostsOnly }) }))
)

const errors = computed(() =>
  lines.value
    .filter((line) => line.error)
    .map((line) => ({
      line: line.number,
      message: t(`tools.ipv4Range.error.${line.error}`, {
        line: line.number,
        text: line.text.trim()
      })
    }))
)

const written = computed(() => lines.value.flatMap((line) => line.intervals ?? []))

const merged = computed(() => mergeIntervals(written.value))

/** What is listed: the merged intervals, or every one as written. */
const listed = computed(() => (state.sort ? merged.value : written.value))

const total = computed(() => listed.value.reduce((sum, [start, end]) => sum + end - start + 1, 0))

const addressList = computed(() => {
  if (total.value > LIST_LIMIT) {
    return ''
  }
  const out = []
  for (const [start, end] of listed.value) {
    for (let n = start; n <= end; n++) {
      out.push(toDotted(n))
    }
  }
  return out.join('\n')
})

/** Always from the merged intervals: a block is a set of addresses, which has no repeats or order. */
const cidrList = computed(() =>
  merged.value
    .flatMap(([start, end]) => rangeToCidrs(start, end))
    .map(([network, prefix]) => `${toDotted(network)}/${prefix}`)
    .join('\n')
)
</script>

<style lang="scss" scoped>
.tool-range-input :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

/* -> A list can run to thousands of lines; it scrolls inside its box rather than down the panel */
.tool-range-list :deep(.tool-output-value) {
  max-height: 20rem;
  overflow-y: auto;
}

.tool-range-errors {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
