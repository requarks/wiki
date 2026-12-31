<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.uri"
          class="tool-otp-mono"
          :label="t(`tools.otp.uri`)"
          :hint="t(`tools.otp.uriHint`)"
          :placeholder="URI_PLACEHOLDER"
          autocomplete="off" />
        <div v-if="uriError" class="tool-error">{{ uriError }}</div>

        <w-btn-toggle
          v-model="state.type"
          push
          no-caps
          toggle-color="primary"
          :options="typeOptions"
          :aria-label="t(`tools.otp.type`)" />

        <div class="tool-stack">
          <w-input
            v-model="state.secretInput"
            class="tool-otp-mono"
            :label="t(`tools.otp.secret`)"
            :hint="t(`tools.otp.secretHint`)"
            autocomplete="off" />
          <div class="tool-row">
            <w-btn-toggle
              v-model="state.secretFormat"
              push
              no-caps
              toggle-color="primary"
              :options="formatOptions"
              :aria-label="t(`tools.otp.secretFormat`)" />
            <w-btn
              flat
              no-caps
              color="primary"
              icon="la:dice"
              :label="t(`tools.otp.generate`)"
              @click="generateSecret" />
          </div>
          <div v-if="secretError" class="tool-error">{{ secretError }}</div>
        </div>

        <div class="tool-grid">
          <w-select
            v-model="state.algorithm"
            emit-value
            map-options
            :options="algorithmOptions"
            :label="t(`tools.otp.algorithm`)" />
          <w-select
            v-model="state.digits"
            emit-value
            map-options
            :options="digitOptions"
            :label="t(`tools.otp.digits`)" />
          <w-input
            v-if="state.type === `totp`"
            v-model="state.period"
            type="number"
            :min="1"
            :max="PERIOD_MAX"
            :label="t(`tools.otp.period`)"
            :hint="t(`tools.otp.periodHint`)" />
          <w-input
            v-else
            v-model="state.counter"
            type="number"
            :min="0"
            :label="t(`tools.otp.counter`)" />
          <w-input
            v-model="state.issuer"
            :label="t(`tools.otp.issuer`)"
            :placeholder="ISSUER_PLACEHOLDER"
            autocomplete="off" />
          <w-input
            v-model="state.account"
            :label="t(`tools.otp.account`)"
            :placeholder="ACCOUNT_PLACEHOLDER"
            autocomplete="off" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.otp.codes') }}</div>
      <div class="tool-stack">
        <template v-if="state.type === `totp`">
          <div class="tool-otp-timer" :aria-label="t(`tools.otp.secondsLeft`, { seconds: left })">
            <div class="tool-otp-timer-bar" :style="{ width: `${progress}%` }" />
          </div>
          <div class="text-caption opacity-70">
            {{ t('tools.otp.secondsLeft', { seconds: left }) }}
          </div>
        </template>
        <div class="tool-grid">
          <tool-output
            class="tool-otp-code"
            :label="
              state.type === `totp`
                ? t(`tools.otp.current`)
                : t(`tools.otp.forCounter`, { counter })
            "
            :value="state.codes.current" />
          <tool-output
            class="tool-otp-code"
            :label="
              state.type === `totp`
                ? t(`tools.otp.next`)
                : t(`tools.otp.forCounter`, { counter: counter + 1 })
            "
            :value="state.codes.next" />
        </div>
        <div v-if="state.type === `hotp`">
          <w-btn
            flat
            no-caps
            color="primary"
            icon="la:step-forward"
            :label="t(`tools.otp.advance`)"
            @click="advanceCounter" />
        </div>

        <w-input
          v-model="state.check"
          class="tool-otp-check"
          :label="t(`tools.otp.check`)"
          :hint="t(`tools.otp.checkHint`)"
          autocomplete="off" />
        <div v-if="checkMessage" :class="checkMessage.ok ? `tool-otp-match` : `tool-error`">
          {{ checkMessage.text }}
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.otp.setup') }}</div>
      <div class="tool-otp-setup">
        <div class="tool-otp-qr">
          <svg
            v-if="qr"
            class="tool-otp-qr-svg"
            :viewBox="`0 0 ${qr.size} ${qr.size}`"
            shape-rendering="crispEdges"
            role="img"
            :aria-label="t(`tools.otp.qrLabel`)">
            <rect :width="qr.size" :height="qr.size" fill="#ffffff" />
            <path :d="qrPath" fill="#000000" />
          </svg>
          <div v-else class="tool-otp-qr-empty">
            <w-icon name="la:qrcode" size="48px" />
          </div>
        </div>
        <div class="tool-stack">
          <tool-output :label="t(`tools.otp.generatedUri`)" :value="generatedUri" multiline />
          <tool-output :label="t(`tools.otp.secretBase32`)" :value="secretBase32" />
          <div class="text-caption opacity-70">{{ t('tools.otp.privacy') }}</div>
          <div class="text-caption tool-otp-caution">{{ t('tools.otp.caution') }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  reactive,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { encode as encodeQr } from 'uqr'

import {
  buildUri,
  HOTP_LOOK_AHEAD,
  hotp,
  matchCode,
  OTP_ALGORITHMS,
  parseSecret,
  parseUri,
  randomSecret,
  secretToBase32,
  timeStep
} from './otp'
import { modulePath } from './qrcode'

import ToolOutput from './ToolOutput.vue'

/**
 * TOTP / HOTP generator: the codes an authenticator app shows for a secret, a check of a typed code,
 * and the `otpauth://` URI and QR code an app is set up from -- or the fields read back out of a
 * pasted URI.
 *
 * `hash-wasm`'s HMAC rather than Web Crypto (`otp.js`), so it works on a plain-http wiki too. The
 * clock ticks only while the tool is on screen: the overlay keeps tools alive when another is
 * opened, and a hidden countdown has nothing to show.
 */

/** Set in code rather than in the strings, where `@` and `:` would be taken for message syntax. */
const URI_PLACEHOLDER = 'otpauth://totp/Example:alice@example.com?secret=…'
const ISSUER_PLACEHOLDER = 'Example'
const ACCOUNT_PLACEHOLDER = 'alice@example.com'

const PERIOD_MAX = 3600

/** Often enough that the bar moves smoothly and a new code shows within a quarter second. */
const TICK_MS = 250

const { t } = useI18n()

const state = reactive({
  uri: '',
  /** `totp` or `hotp`. */
  type: 'totp',
  secretInput: secretToBase32(randomSecret()),
  /** `base32` or `hex`. */
  secretFormat: 'base32',
  algorithm: 'SHA1',
  digits: 6,
  /** Typed, so strings; read through `period` and `counter`. */
  period: '30',
  counter: '0',
  issuer: 'Example',
  account: 'alice@example.com',
  check: '',
  now: Date.now(),
  codes: { current: '', next: '' },
  /** `{ offset }`, `{ counter }`, `false` for no match, or null before anything is checked. */
  checkResult: null
})

const typeOptions = [
  { label: 'TOTP', value: 'totp' },
  { label: 'HOTP', value: 'hotp' }
]

const formatOptions = computed(() => [
  { label: 'Base32', value: 'base32' },
  { label: t('tools.otp.hex'), value: 'hex' }
])

const algorithmOptions = OTP_ALGORITHMS.map((algorithm) => ({
  label: algorithm.replace('SHA', 'SHA-'),
  value: algorithm
}))

const digitOptions = [
  { label: '6', value: 6 },
  { label: '8', value: 8 }
]

// COMPUTED

const secret = computed(() => parseSecret(state.secretInput, state.secretFormat))

const secretError = computed(() => {
  switch (secret.value.error) {
    case 'empty':
      return t('tools.otp.secretEmpty')
    case 'char':
      return state.secretFormat === 'hex'
        ? t('tools.otp.secretBadHex', { char: secret.value.char })
        : t('tools.otp.secretBadBase32', { char: secret.value.char })
    case 'length':
    case 'odd':
      return t('tools.otp.secretBadLength')
    default:
      return ''
  }
})

const period = computed(() =>
  Math.min(PERIOD_MAX, Math.max(1, Number.parseInt(state.period, 10) || 30))
)

const counter = computed(() => {
  const n = Number.parseInt(state.counter, 10)
  return Number.isSafeInteger(n) && n >= 0 ? n : 0
})

const step = computed(() => timeStep(Math.floor(state.now / 1000), period.value))

/** Milliseconds until the code changes, for the bar; whole seconds for the text. */
const msLeft = computed(() => period.value * 1000 - (state.now % (period.value * 1000)))
const left = computed(() => Math.ceil(msLeft.value / 1000))
const progress = computed(() => (msLeft.value / (period.value * 1000)) * 100)

const secretBase32 = computed(() => (secret.value.bytes ? secretToBase32(secret.value.bytes) : ''))

const generatedUri = computed(() =>
  secret.value.bytes
    ? buildUri({
        type: state.type,
        secret: secret.value.bytes,
        issuer: state.issuer.trim(),
        account: state.account.trim(),
        algorithm: state.algorithm,
        digits: state.digits,
        period: period.value,
        counter: counter.value
      })
    : ''
)

const qr = computed(() => {
  if (!generatedUri.value) {
    return null
  }
  try {
    return encodeQr(generatedUri.value, { ecc: 'M', border: 4 })
  } catch {
    return null
  }
})

const qrPath = computed(() => (qr.value ? modulePath(qr.value.data) : ''))

const uriError = computed(() => {
  if (!state.uri.trim()) {
    return ''
  }
  const parsed = parseUri(state.uri)
  return parsed.error ? t(`tools.otp.uriError.${parsed.error}`) : ''
})

const checkMessage = computed(() => {
  const typed = state.check.replace(/\s/g, '')
  if (!typed) {
    return null
  }
  if (typed.length !== state.digits || !/^\d+$/.test(typed)) {
    return { ok: false, text: t('tools.otp.checkFormat', { digits: state.digits }) }
  }
  const result = state.checkResult
  if (result === null) {
    return null
  }
  if (result === false) {
    return {
      ok: false,
      text:
        state.type === 'totp'
          ? t('tools.otp.noMatchTotp')
          : t('tools.otp.noMatchHotp', { count: HOTP_LOOK_AHEAD + 1 })
    }
  }
  if (state.type === 'hotp') {
    return {
      ok: true,
      text: t('tools.otp.matchCounter', { counter: result.counter, next: result.counter + 1 })
    }
  }
  const key = { '-1': 'matchPrevious', 0: 'matchCurrent', 1: 'matchNext' }[result.offset]
  return { ok: true, text: t(`tools.otp.${key}`, { seconds: period.value }) }
})

// CODES

/** What the codes depend on, so that a tick within the same step computes nothing. */
const codeInputs = computed(() => [
  secretBase32.value,
  state.type,
  state.algorithm,
  state.digits,
  state.type === 'totp' ? step.value : counter.value
])

/** Bumped by every run, so that a slower earlier run finishing last cannot overwrite a newer one. */
let codeRun = 0
let checkRun = 0

async function computeCodes() {
  const id = ++codeRun
  if (!secret.value.bytes) {
    state.codes = { current: '', next: '' }
    return
  }
  const base = state.type === 'totp' ? step.value : counter.value
  const options = { algorithm: state.algorithm, digits: state.digits }
  const [current, next] = await Promise.all([
    hotp(secret.value.bytes, base, options),
    hotp(secret.value.bytes, base + 1, options)
  ])
  if (id === codeRun) {
    state.codes = { current, next }
  }
}

async function computeCheck() {
  const id = ++checkRun
  const typed = state.check.replace(/\s/g, '')
  if (!secret.value.bytes || typed.length !== state.digits || !/^\d+$/.test(typed)) {
    state.checkResult = null
    return
  }
  const result = await matchCode(typed, secret.value.bytes, {
    type: state.type,
    step: step.value,
    counter: counter.value,
    algorithm: state.algorithm,
    digits: state.digits
  })
  if (id === checkRun) {
    state.checkResult = result ?? false
  }
}

watch(codeInputs, computeCodes, { immediate: true })
watch([codeInputs, () => state.check], computeCheck, { immediate: true })

// -> A pasted URI fills the fields; one that does not parse only says why, and changes nothing
watch(
  () => state.uri,
  (uri) => {
    if (!uri.trim()) {
      return
    }
    const parsed = parseUri(uri)
    if (parsed.error) {
      return
    }
    Object.assign(state, {
      type: parsed.type,
      secretInput: secretToBase32(parsed.secret),
      secretFormat: 'base32',
      algorithm: parsed.algorithm,
      digits: parsed.digits,
      period: String(parsed.period),
      counter: String(parsed.counter),
      issuer: parsed.issuer,
      account: parsed.account
    })
  }
)

// METHODS

function generateSecret() {
  state.secretInput = secretToBase32(randomSecret())
  state.secretFormat = 'base32'
}

function advanceCounter() {
  state.counter = String(counter.value + 1)
}

// CLOCK

let ticker = null

function startClock() {
  if (ticker === null) {
    state.now = Date.now()
    ticker = setInterval(() => {
      state.now = Date.now()
    }, TICK_MS)
  }
}

function stopClock() {
  clearInterval(ticker)
  ticker = null
}

// -> Both, since `activated` also fires on the first mount inside `keep-alive` -- starting twice is a no-op
onMounted(startClock)
onActivated(startClock)
onDeactivated(stopClock)
onBeforeUnmount(stopClock)
</script>

<style lang="scss" scoped>
.tool-otp-mono :deep(input) {
  font-family: var(--font-mono, monospace);
}

.tool-otp-code :deep(.tool-output-value) {
  font-size: 1.5rem;
  letter-spacing: 0.15em;
}

.tool-otp-check {
  max-width: 320px;
}

.tool-otp-timer {
  height: 6px;
  border-radius: 3px;
  background-color: rgba(0, 0, 0, 0.08);
  overflow: hidden;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.12);
  }
}

.tool-otp-timer-bar {
  height: 100%;
  background-color: $primary;
  transition: width 0.25s linear;

  .body--dark & {
    background-color: var(--color-primary-light);
  }
}

.tool-otp-match {
  font-size: 0.85rem;
  color: var(--color-positive);
}

.tool-otp-caution {
  color: $warning;
}

.tool-otp-setup {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.5rem;
  align-items: start;

  @container (min-width: 640px) {
    grid-template-columns: 220px minmax(0, 1fr);
  }
}

.tool-otp-qr {
  display: flex;
  justify-content: center;
}

.tool-otp-qr-svg {
  width: 100%;
  max-width: 220px;
  height: auto;
  border-radius: 4px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.12);
}

.tool-otp-qr-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-width: 220px;
  aspect-ratio: 1;
  border: 1px dashed rgba(0, 0, 0, 0.2);
  border-radius: 4px;
  opacity: 0.4;

  .body--dark & {
    border-color: rgba(255, 255, 255, 0.25);
  }
}
</style>
