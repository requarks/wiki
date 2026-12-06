<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          class="tool-packet-input"
          type="textarea"
          :rows="10"
          :label="t(`tools.packetDiagram.fields`)"
          :hint="t(`tools.packetDiagram.fieldsHint`)"
          autocomplete="off" />
        <div class="tool-row">
          <span class="text-body2">{{ t('tools.packetDiagram.width') }}</span>
          <w-btn-toggle
            v-model="state.width"
            push
            no-caps
            toggle-color="primary"
            :options="WIDTH_OPTIONS"
            :aria-label="t(`tools.packetDiagram.width`)" />
          <w-toggle v-model="state.ruler" dense :label="t(`tools.packetDiagram.ruler`)" />
          <w-toggle v-model="state.indent" dense :label="t(`tools.packetDiagram.indent`)" />
        </div>
        <ul v-if="errors.length > 0" class="tool-error tool-packet-list">
          <li v-for="err of errors" :key="err.key">{{ err.message }}</li>
        </ul>
      </div>
    </div>

    <div class="tool-card">
      <tool-output
        class="tool-packet-output"
        multiline
        :label="t(`tools.packetDiagram.diagram`)"
        :value="diagram.text" />
      <div v-if="diagram.truncated.length > 0" class="tool-error mt-3">
        {{ t('tools.packetDiagram.truncated', { names: diagram.truncated.join(', ') }) }}
      </div>
      <div v-if="fields.length > 0" class="text-caption opacity-70 mt-3">
        {{ totalText }}
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { MAX_FIELD_BITS, MAX_ROWS, parseFields, renderDiagram, totalsOf } from './packet'

import ToolOutput from './ToolOutput.vue'

/**
 * Packet diagram: the boxed, bit-ruled header figure of an RFC, drawn from a list of fields.
 *
 * Fields are written `Name: bits`, or `Name: var` for one of variable length. Names too long for
 * their field wrap onto more lines, the row growing to hold them, and are cut short only past that;
 * whichever were cut are named under the diagram.
 */

const WIDTH_OPTIONS = [
  { label: '8', value: 8 },
  { label: '16', value: 16 },
  { label: '32', value: 32 },
  { label: '64', value: 64 }
]

const { t, locale } = useI18n()

const state = reactive({
  // -> The IPv4 header (RFC 791), which exercises most of what the layout does
  input: [
    'Version: 4',
    'IHL: 4',
    'DSCP: 6',
    'ECN: 2',
    'Total Length: 16',
    'Identification: 16',
    'Flags: 3',
    'Fragment Offset: 13',
    'Time to Live: 8',
    'Protocol: 8',
    'Header Checksum: 16',
    'Source Address: 32',
    'Destination Address: 32',
    'Options: var'
  ].join('\n'),
  width: 32,
  ruler: true,
  indent: false
})

const parsed = computed(() => parseFields(state.input))

const fields = computed(() => parsed.value.fields)

const rendered = computed(() =>
  renderDiagram(fields.value, {
    width: state.width,
    ruler: state.ruler,
    indent: state.indent ? 3 : 0
  })
)

const diagram = computed(() =>
  rendered.value.error ? { text: '', truncated: [] } : rendered.value
)

const errors = computed(() => {
  const list = parsed.value.errors.map((err) => ({
    key: `line-${err.line}`,
    message: t(`tools.packetDiagram.error.${err.error}`, {
      line: err.line,
      text: err.text,
      max: MAX_FIELD_BITS.toLocaleString(locale.value)
    })
  }))
  if (rendered.value.error) {
    list.push({
      key: 'tooLarge',
      message: t('tools.packetDiagram.error.tooLarge', {
        max: MAX_ROWS.toLocaleString(locale.value)
      })
    })
  }
  return list
})

const totalText = computed(() => {
  const { bits, variable } = totalsOf(fields.value)
  const count = bits.toLocaleString(locale.value)
  const text =
    bits % 8 === 0
      ? t('tools.packetDiagram.totalBytes', {
          bits: count,
          bytes: (bits / 8).toLocaleString(locale.value)
        })
      : t('tools.packetDiagram.totalBits', { bits: count })
  return variable ? `${text} ${t('tools.packetDiagram.totalVariable')}` : text
})
</script>

<style lang="scss" scoped>
.tool-packet-input :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

/* -> A diagram is drawn by column: it scrolls sideways rather than wrapping on a narrow panel */
.tool-packet-output :deep(.tool-output-value) {
  white-space: pre;
  word-break: normal;
  overflow-x: auto;
}

.tool-packet-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
