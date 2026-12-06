<template>
  <div class="tool-output">
    <div v-if="label" class="tool-output-label">{{ label }}</div>
    <div class="tool-output-row">
      <div
        class="tool-output-value"
        :class="{ 'is-mono': mono, 'is-multiline': multiline, 'is-empty': !value }">
        {{ value || placeholder }}
      </div>
      <w-btn
        flat
        round
        dense
        icon="la:copy"
        color="primary"
        :disable="!value"
        :aria-label="t(`common.actions.copy`)"
        @click="copy">
        <w-tooltip>{{ t('common.actions.copy') }}</w-tooltip>
      </w-btn>
    </div>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { notify } from '@/composables/notify'
import { copyToClipboard } from '@/helpers/clipboard'

/**
 * One result of a tool: a label, the value read-only, and a button copying it.
 *
 * What every tool in the Tools overlay shows its answers in, so that they all read and copy alike.
 * Selectable as well, for whoever wants only part of a value.
 */

const props = defineProps({
  label: {
    type: String,
    default: ''
  },
  value: {
    type: String,
    default: ''
  },
  /** Shown, dimmed, while there is no value. */
  placeholder: {
    type: String,
    default: '—'
  },
  /** A digest, an identifier, an expression: set in the monospace face. Prose turns it off. */
  mono: {
    type: Boolean,
    default: true
  },
  /** Keep the value's line breaks, and wrap rather than scroll. */
  multiline: {
    type: Boolean,
    default: false
  }
})

const { t } = useI18n()

async function copy() {
  try {
    await copyToClipboard(props.value)
    notify({ type: 'positive', message: t('tools.copied') })
  } catch (err) {
    notify({ type: 'negative', message: t('tools.copyFailed'), caption: err.message })
  }
}
</script>

<style lang="scss">
.tool-output {
  min-width: 0;

  &-label {
    margin-bottom: 4px;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.6;
  }

  &-row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  &-value {
    flex: 1;
    min-width: 0;
    padding: 8px 12px;
    border: 1px solid rgba(0, 0, 0, 0.12);
    border-radius: 4px;
    background-color: #fff;
    overflow-x: auto;
    white-space: nowrap;
    user-select: all;

    @at-root .body--dark & {
      border-color: rgba(255, 255, 255, 0.14);
      background-color: var(--color-dark-4);
    }

    &.is-mono {
      font-family: var(--font-mono, monospace);
      font-size: 0.9em;
    }

    &.is-multiline {
      white-space: pre-wrap;
      word-break: break-all;
    }

    &.is-empty {
      opacity: 0.45;
      user-select: none;
    }
  }
}
</style>
