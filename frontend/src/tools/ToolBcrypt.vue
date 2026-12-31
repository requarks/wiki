<template>
  <div>
    <!-- HASH -->
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.bcrypt.hashTitle') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.plain"
          type="password"
          autocomplete="off"
          :label="t(`tools.bcrypt.text`)"
          :hint="hashTooLong ? t(`tools.bcrypt.truncated`) : ``" />
        <div>
          <div class="text-caption mb-1">
            {{ t('tools.bcrypt.rounds', { rounds: state.rounds }) }}
          </div>
          <w-slider
            v-model="state.rounds"
            :min="4"
            :max="15"
            :step="1"
            label
            markers
            :aria-label="t(`tools.bcrypt.roundsLabel`)" />
          <div class="text-caption opacity-70">{{ t('tools.bcrypt.roundsHint') }}</div>
        </div>
        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:lock"
            :label="t(`tools.bcrypt.hashAction`)"
            :loading="state.hashing"
            :disable="!state.plain"
            @click="runHash" />
        </div>
        <tool-output :label="t(`tools.bcrypt.result`)" :value="state.hash" />
      </div>
    </div>

    <!-- VERIFY -->
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.bcrypt.verifyTitle') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.verifyPlain"
          type="password"
          autocomplete="off"
          :label="t(`tools.bcrypt.text`)" />
        <w-input
          v-model="state.verifyHash"
          autocomplete="off"
          :label="t(`tools.bcrypt.hash`)"
          :placeholder="`$2b$12$…`" />
        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:check-double"
            :label="t(`tools.bcrypt.verifyAction`)"
            :loading="state.verifying"
            :disable="!state.verifyPlain || !state.verifyHash"
            @click="runVerify" />
          <div
            v-if="state.match !== null"
            class="tool-bcrypt-verdict"
            :class="state.match ? `is-match` : `is-mismatch`"
            role="status">
            <w-icon :name="state.match ? `la:check-circle` : `la:times-circle`" size="20px" />
            {{ state.match ? t('tools.bcrypt.match') : t('tools.bcrypt.noMatch') }}
          </div>
        </div>
        <div v-if="state.verifyError" class="tool-error">{{ state.verifyError }}</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bcrypt from 'bcryptjs'

import ToolOutput from './ToolOutput.vue'

/**
 * Bcrypt: hash a password with a chosen cost, or check one against a hash.
 *
 * `bcryptjs`, the same implementation the server hashes passwords with, so what this produces is a
 * `$2b$` hash the wiki itself would accept. Always the async calls: a cost of 15 takes seconds, and the
 * sync ones would freeze the tab for all of them.
 */

/** Bcrypt reads at most this many bytes of a password and ignores the rest. */
const MAX_BYTES = 72

/** A modular-crypt bcrypt hash: version, two-digit cost, 22 salt and 31 hash characters. */
const HASH_PATTERN = /^\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}$/

const { t } = useI18n()

const state = reactive({
  plain: '',
  rounds: 12,
  hash: '',
  hashing: false,
  verifyPlain: '',
  verifyHash: '',
  verifying: false,
  /** True or false once checked, null while there is nothing to report. */
  match: null,
  verifyError: ''
})

const utf8 = new TextEncoder()

const hashTooLong = computed(() => utf8.encode(state.plain).length > MAX_BYTES)

// -> A verdict belongs to the pair it was given for; editing either one takes it away
watch(
  () => [state.verifyPlain, state.verifyHash],
  () => {
    state.match = null
    state.verifyError = ''
  }
)

async function runHash() {
  state.hashing = true
  try {
    state.hash = await bcrypt.hash(state.plain, state.rounds)
  } finally {
    state.hashing = false
  }
}

async function runVerify() {
  state.match = null
  state.verifyError = ''
  const hash = state.verifyHash.trim()
  if (!HASH_PATTERN.test(hash)) {
    state.verifyError = t('tools.bcrypt.invalidHash')
    return
  }
  state.verifying = true
  try {
    state.match = await bcrypt.compare(state.verifyPlain, hash)
  } catch {
    state.verifyError = t('tools.bcrypt.invalidHash')
  } finally {
    state.verifying = false
  }
}
</script>

<style lang="scss">
/* -> Unscoped with its own prefix, as the overlay's styles are, so the dark variant can key off `body` */
.tool-bcrypt-verdict {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 4px;
  font-weight: 600;

  &.is-match {
    background-color: rgba(33, 186, 69, 0.12);
    color: #1b7a34;

    @at-root .body--dark & {
      background-color: rgba(33, 186, 69, 0.2);
      color: #7ee29b;
    }
  }

  &.is-mismatch {
    background-color: rgba(193, 0, 21, 0.1);
    color: var(--color-negative);

    @at-root .body--dark & {
      background-color: rgba(255, 82, 82, 0.18);
      color: #ff8a8a;
    }
  }
}
</style>
