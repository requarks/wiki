<template>
  <div class="tool-stack">
    <div class="tool-card">
      <w-input
        v-model="state.input"
        type="textarea"
        autogrow
        :rows="3"
        class="tool-asn-input"
        :label="t(`tools.asn.input`)"
        :hint="t(`tools.asn.inputHint`)"
        autocomplete="off" />
    </div>

    <div v-if="rows.length > 0" class="tool-card">
      <div class="tool-asn-table-wrap">
        <table class="tool-asn-table">
          <thead>
            <tr>
              <th>{{ t('tools.asn.written') }}</th>
              <th>asplain</th>
              <th>asdot</th>
              <th>asdot+</th>
              <th>{{ t('tools.asn.kind') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row of rows" :key="row.line">
              <td class="is-mono">{{ row.text }}</td>
              <template v-if="row.error">
                <td colspan="4" class="tool-error">{{ row.error }}</td>
              </template>
              <template v-else>
                <td class="is-mono">{{ row.forms.asplain }}</td>
                <td class="is-mono">{{ row.forms.asdot }}</td>
                <td class="is-mono">{{ row.forms.asdotPlus }}</td>
                <td>
                  {{ row.kind }}
                  <span class="tool-asn-source">{{ row.detail }}</span>
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output label="asplain" :value="lists.asplain" multiline />
        <tool-output label="asdot+" :value="lists.asdotPlus" multiline />
      </div>
      <div class="tool-stack mt-4">
        <tool-output label="asdot" :value="lists.asdot" multiline />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { asnForms, asnKind, parseAsn } from './asn'

import ToolOutput from './ToolOutput.vue'

/**
 * AS number converter: AS numbers in asplain or asdot, one per line, written out in all three forms
 * of RFC 5396, with what the registry sets each one aside for, if anything.
 *
 * The three lists below the table hold the good lines only, so a converted list can be copied whole.
 */

const { t } = useI18n()

const state = reactive({
  input: '65551\n1.10\nAS64512\n4200000000'
})

const rows = computed(() =>
  state.input
    .split('\n')
    .map((text, index) => ({ text: text.trim(), line: index + 1 }))
    .filter((row) => row.text)
    .map((row) => {
      const parsed = parseAsn(row.text)
      if (parsed.error) {
        return { ...row, error: t(`tools.asn.error.${parsed.error}`) }
      }
      const kind = asnKind(parsed.value)
      return {
        ...row,
        forms: asnForms(parsed.value),
        kind: t(`tools.asn.kinds.${kind.kind}`),
        detail: [kind.source, t(`tools.asn.bits`, { bits: kind.bits })].filter(Boolean).join(', ')
      }
    })
)

const lists = computed(() => {
  const good = rows.value.filter((row) => row.forms)
  const list = (key) => good.map((row) => row.forms[key]).join('\n')
  return { asplain: list('asplain'), asdot: list('asdot'), asdotPlus: list('asdotPlus') }
})
</script>

<style lang="scss" scoped>
.tool-asn-input :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-asn-table-wrap {
  overflow-x: auto;
}

.tool-asn-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;

  th,
  td {
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.08);
    text-align: left;
    white-space: nowrap;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.1);
    }
  }

  th {
    font-size: 0.75rem;
    font-weight: 600;
    opacity: 0.6;
  }

  .is-mono {
    font-family: var(--font-mono, monospace);
  }
}

.tool-asn-source {
  margin-left: 0.25rem;
  font-size: 0.75rem;
  opacity: 0.6;
}
</style>
