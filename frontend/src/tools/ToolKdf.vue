<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.algorithm"
          push
          no-caps
          toggle-color="primary"
          :options="algorithmOptions"
          :aria-label="t(`tools.kdf.algorithm`)" />
        <div class="text-caption opacity-70">{{ t(`tools.kdf.about.${state.algorithm}`) }}</div>

        <div class="tool-kdf-field">
          <w-input
            v-model="state.password"
            :label="state.algorithm === `hkdf` ? t(`tools.kdf.ikm`) : t(`tools.kdf.password`)"
            autocomplete="off" />
          <div class="tool-row">
            <w-btn-toggle
              v-model="state.passwordFormat"
              push
              no-caps
              toggle-color="primary"
              :options="formatOptions"
              :aria-label="t(`tools.kdf.format`)" />
          </div>
        </div>

        <div class="tool-kdf-field">
          <w-input
            v-model="state.salt"
            :label="t(`tools.kdf.salt`)"
            :hint="saltHint"
            autocomplete="off" />
          <div class="tool-row">
            <w-btn-toggle
              v-model="state.saltFormat"
              push
              no-caps
              toggle-color="primary"
              :options="formatOptions"
              :aria-label="t(`tools.kdf.format`)" />
            <w-btn
              flat
              no-caps
              color="primary"
              icon="la:dice"
              :label="t(`tools.kdf.randomSalt`)"
              @click="randomizeSalt" />
          </div>
        </div>

        <div v-if="state.algorithm === `hkdf`" class="tool-kdf-field">
          <w-input
            v-model="state.info"
            :label="t(`tools.kdf.info`)"
            :hint="t(`tools.kdf.infoHint`)"
            autocomplete="off" />
          <div class="tool-row">
            <w-btn-toggle
              v-model="state.infoFormat"
              push
              no-caps
              toggle-color="primary"
              :options="formatOptions"
              :aria-label="t(`tools.kdf.format`)" />
          </div>
        </div>

        <div class="tool-grid">
          <w-select
            v-if="state.algorithm === `pbkdf2` || state.algorithm === `hkdf`"
            v-model="state.hash"
            emit-value
            map-options
            :options="hashOptions"
            :label="t(`tools.kdf.hash`)" />
          <w-input
            v-if="state.algorithm === `pbkdf2`"
            v-model="state.iterations"
            type="number"
            :min="LIMITS.pbkdf2Iterations.min"
            :max="LIMITS.pbkdf2Iterations.max"
            :label="t(`tools.kdf.iterations`)"
            :hint="rangeHint(LIMITS.pbkdf2Iterations)" />

          <template v-if="state.algorithm === `scrypt`">
            <w-select
              v-model="state.logN"
              emit-value
              map-options
              :options="logNOptions"
              :label="t(`tools.kdf.scryptN`)" />
            <w-input
              v-model="state.r"
              type="number"
              :min="LIMITS.scryptR.min"
              :max="LIMITS.scryptR.max"
              :label="t(`tools.kdf.scryptR`)"
              :hint="rangeHint(LIMITS.scryptR)" />
            <w-input
              v-model="state.p"
              type="number"
              :min="LIMITS.scryptP.min"
              :max="LIMITS.scryptP.max"
              :label="t(`tools.kdf.scryptP`)"
              :hint="rangeHint(LIMITS.scryptP)" />
          </template>

          <template v-if="state.algorithm === `argon2`">
            <w-select
              v-model="state.variant"
              emit-value
              map-options
              :options="variantOptions"
              :label="t(`tools.kdf.variant`)" />
            <w-input
              v-model="state.memory"
              type="number"
              :min="LIMITS.argon2Memory.min"
              :max="LIMITS.argon2Memory.max"
              :label="t(`tools.kdf.memory`)"
              :hint="memoryHint" />
            <w-input
              v-model="state.argonIterations"
              type="number"
              :min="LIMITS.argon2Iterations.min"
              :max="LIMITS.argon2Iterations.max"
              :label="t(`tools.kdf.iterations`)"
              :hint="rangeHint(LIMITS.argon2Iterations)" />
            <w-input
              v-model="state.parallelism"
              type="number"
              :min="LIMITS.argon2Parallelism.min"
              :max="LIMITS.argon2Parallelism.max"
              :label="t(`tools.kdf.parallelism`)"
              :hint="rangeHint(LIMITS.argon2Parallelism)" />
          </template>

          <w-input
            v-model="state.length"
            type="number"
            :min="LIMITS.length.min"
            :max="lengthMax"
            :label="t(`tools.kdf.length`)"
            :hint="rangeHint({ min: LIMITS.length.min, max: lengthMax })" />
        </div>

        <div v-if="clampedNote" class="tool-kdf-note">{{ clampedNote }}</div>
        <div v-if="problem" class="tool-error">{{ problem }}</div>

        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:cogs"
            :label="state.running ? t(`tools.kdf.deriving`) : t(`tools.kdf.derive`)"
            :loading="state.running"
            :disable="Boolean(problem)"
            @click="derive" />
          <span v-if="state.elapsed !== null" class="text-caption opacity-70">
            {{ t('tools.kdf.elapsed', { ms: state.elapsed.toLocaleString(locale) }) }}
          </span>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.kdf.result') }}</div>
      <div class="tool-stack">
        <tool-output :label="t(`tools.kdf.hex`)" :value="state.result.hex" />
        <tool-output label="Base64" :value="state.result.base64" />
        <tool-output
          v-if="state.algorithm === `hkdf`"
          :label="t(`tools.kdf.prk`)"
          :value="state.result.prk" />
        <tool-output
          v-if="state.algorithm === `argon2`"
          :label="t(`tools.kdf.phc`)"
          :value="state.result.phc" />
        <div v-if="state.error" class="tool-error">{{ state.error }}</div>
      </div>
    </div>

    <div v-if="state.algorithm === `argon2`" class="tool-card">
      <div class="tool-card-title">{{ t('tools.kdf.verifyTitle') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.verifyPassword"
          :label="t(`tools.kdf.password`)"
          autocomplete="off" />
        <w-input
          v-model="state.verifyPhc"
          class="tool-kdf-mono"
          :label="t(`tools.kdf.phc`)"
          :placeholder="PHC_PLACEHOLDER"
          :hint="phcHint"
          autocomplete="off" />
        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:check-double"
            :label="t(`tools.kdf.verify`)"
            :loading="state.verifying"
            :disable="!state.verifyPhc.trim()"
            @click="verify" />
          <span v-if="verifyMessage" :class="verifyMessage.ok ? `tool-kdf-match` : `tool-error`">
            {{ verifyMessage.text }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  deriveArgon2,
  deriveHkdf,
  derivePbkdf2,
  deriveScrypt,
  HASHES,
  hkdfMaxLength,
  inputBytes,
  limit,
  LIMITS,
  parsePhc,
  randomSalt,
  SCRYPT_MAX_BYTES,
  toBase64,
  toHex,
  verifyArgon2
} from './kdf'

import ToolOutput from './ToolOutput.vue'

/**
 * Key derivation: PBKDF2, HKDF, scrypt and Argon2, with the parameters each takes, and a check of a
 * password against an Argon2 PHC string.
 *
 * Run on demand rather than as the reader types: the expensive settings are expensive on purpose,
 * and `hash-wasm` computes on the page's own thread, so a derivation at every keystroke would freeze
 * the tab. Every parameter is held to a ceiling (`LIMITS` in `kdf.js`) for the same reason, and the
 * tool says when one was. `hash-wasm` rather than Web Crypto, so it works on a plain-http wiki too.
 */

/** Set in code rather than in the strings, where `$` and `,` would be taken for message syntax. */
const PHC_PLACEHOLDER = '$argon2id$v=19$m=19456,t=2,p=1$…$…'

const { t, locale } = useI18n()

const state = reactive({
  /** `pbkdf2`, `hkdf`, `scrypt` or `argon2`. */
  algorithm: 'argon2',
  password: '',
  passwordFormat: 'text',
  salt: toHex(randomSalt()),
  saltFormat: 'hex',
  info: '',
  infoFormat: 'text',
  hash: 'SHA-256',
  /** OWASP's 2023 figure for PBKDF2-HMAC-SHA-256. */
  iterations: '600000',
  /** N = 2^15 with r = 8: 32 MiB, scrypt's own interactive recommendation. */
  logN: 15,
  r: '8',
  p: '1',
  variant: 'argon2id',
  /** RFC 9106's second recommended option and OWASP's: 19 MiB, two passes, one lane. */
  memory: '19456',
  argonIterations: '2',
  parallelism: '1',
  length: '32',
  running: false,
  elapsed: null,
  result: { hex: '', base64: '', prk: '', phc: '' },
  error: '',
  verifyPassword: '',
  verifyPhc: '',
  verifying: false,
  /** `{ valid }`, `{ error }`, or null before a check. */
  verifyResult: null
})

const algorithmOptions = [
  { label: 'PBKDF2', value: 'pbkdf2' },
  { label: 'HKDF', value: 'hkdf' },
  { label: 'scrypt', value: 'scrypt' },
  { label: 'Argon2', value: 'argon2' }
]

const formatOptions = computed(() => [
  { label: t('tools.kdf.text'), value: 'text' },
  { label: t('tools.kdf.hex'), value: 'hex' }
])

const hashOptions = Object.keys(HASHES).map((hash) => ({ label: `HMAC-${hash}`, value: hash }))

const variantOptions = [
  { label: 'Argon2id', value: 'argon2id' },
  { label: 'Argon2i', value: 'argon2i' },
  { label: 'Argon2d', value: 'argon2d' }
]

const logNOptions = computed(() =>
  Array.from({ length: LIMITS.scryptLogN.max - LIMITS.scryptLogN.min + 1 }, (_, index) => {
    const logN = LIMITS.scryptLogN.min + index
    return { label: `2^${logN} = ${(2 ** logN).toLocaleString(locale.value)}`, value: logN }
  })
)

// PARAMETERS

function rangeHint({ min, max }) {
  return t('tools.kdf.range', {
    min: min.toLocaleString(locale.value),
    max: max.toLocaleString(locale.value)
  })
}

/** HKDF can give at most 255 blocks of its hash; the others are held to `LIMITS.length`. */
const lengthMax = computed(() =>
  state.algorithm === 'hkdf'
    ? Math.min(LIMITS.length.max, hkdfMaxLength(state.hash))
    : LIMITS.length.max
)

/** Every number as it will be used, and which of them had to be moved into range. */
const params = computed(() => {
  const held = {
    length: limit(state.length, { min: LIMITS.length.min, max: lengthMax.value }),
    iterations: limit(state.iterations, LIMITS.pbkdf2Iterations),
    r: limit(state.r, LIMITS.scryptR),
    p: limit(state.p, LIMITS.scryptP),
    memory: limit(state.memory, LIMITS.argon2Memory),
    argonIterations: limit(state.argonIterations, LIMITS.argon2Iterations),
    parallelism: limit(state.parallelism, LIMITS.argon2Parallelism)
  }
  const relevant = {
    pbkdf2: ['length', 'iterations'],
    hkdf: ['length'],
    scrypt: ['length', 'r', 'p'],
    argon2: ['length', 'memory', 'argonIterations', 'parallelism']
  }[state.algorithm]
  return {
    values: Object.fromEntries(Object.entries(held).map(([key, entry]) => [key, entry.value])),
    clamped: relevant.filter((key) => held[key].clamped)
  }
})

const CLAMP_LABELS = {
  length: 'tools.kdf.length',
  iterations: 'tools.kdf.iterations',
  r: 'tools.kdf.scryptR',
  p: 'tools.kdf.scryptP',
  memory: 'tools.kdf.memory',
  argonIterations: 'tools.kdf.iterations',
  parallelism: 'tools.kdf.parallelism'
}

const clampedNote = computed(() =>
  params.value.clamped.length > 0
    ? t('tools.kdf.clamped', {
        fields: params.value.clamped.map((key) => t(CLAMP_LABELS[key])).join(', ')
      })
    : ''
)

const password = computed(() => inputBytes(state.password, state.passwordFormat))
const salt = computed(() => inputBytes(state.salt, state.saltFormat))
const info = computed(() => inputBytes(state.info, state.infoFormat))

const saltBytes = computed(() => salt.value.bytes?.length ?? 0)

const saltHint = computed(() =>
  t('tools.kdf.saltHint', { bytes: saltBytes.value.toLocaleString(locale.value) })
)

const memoryHint = computed(() => {
  const kib = params.value.values.memory
  return t('tools.kdf.memoryHint', {
    mib: (kib / 1024).toLocaleString(locale.value, { maximumFractionDigits: 1 }),
    max: LIMITS.argon2Memory.max.toLocaleString(locale.value)
  })
})

/** What stops a derivation before it starts, in the reader's words. */
const problem = computed(() => {
  for (const [field, parsed] of [
    ['password', password.value],
    ['salt', salt.value],
    ['info', state.algorithm === 'hkdf' ? info.value : { bytes: true }]
  ]) {
    if (parsed.error) {
      const name = t(
        `tools.kdf.${field === 'password' && state.algorithm === 'hkdf' ? 'ikm' : field}`
      )
      return parsed.error === 'char'
        ? t('tools.kdf.badHexChar', { field: name, char: parsed.char })
        : t('tools.kdf.badHexLength', { field: name })
    }
  }
  const { r, memory, parallelism } = params.value.values
  if (state.algorithm === 'scrypt' && 128 * 2 ** state.logN * r > SCRYPT_MAX_BYTES) {
    return t('tools.kdf.scryptTooLarge', {
      mib: ((128 * 2 ** state.logN * r) / 1024 ** 2).toLocaleString(locale.value)
    })
  }
  if (state.algorithm === 'argon2') {
    // -> hash-wasm's Argon2 refuses an empty password, which PBKDF2 and scrypt accept
    if (password.value.bytes.length === 0) {
      return t('tools.kdf.argon2Password')
    }
    if (saltBytes.value < 8) {
      return t('tools.kdf.argon2Salt')
    }
    if (memory < 8 * parallelism) {
      return t('tools.kdf.argon2Memory', { min: 8 * parallelism })
    }
  }
  return ''
})

// RUNS

/** Bumped by every run, so that a slower earlier run finishing last cannot overwrite a newer one. */
let deriveRun = 0
let verifyRun = 0

const EMPTY = { hex: '', base64: '', prk: '', phc: '' }

/*
  The result answers the inputs it was derived from: once any of them changes it is cleared, rather
  than left on screen beside parameters that would give something else.
*/
watch(
  () => [
    state.algorithm,
    state.password,
    state.passwordFormat,
    state.salt,
    state.saltFormat,
    state.info,
    state.infoFormat,
    state.hash,
    state.iterations,
    state.logN,
    state.r,
    state.p,
    state.variant,
    state.memory,
    state.argonIterations,
    state.parallelism,
    state.length
  ],
  () => {
    deriveRun++
    state.result = EMPTY
    state.error = ''
    state.elapsed = null
    state.running = false
  }
)

watch(
  () => [state.verifyPassword, state.verifyPhc],
  () => {
    verifyRun++
    state.verifyResult = null
    state.verifying = false
  }
)

/** Two frames, so that the loading state is painted before the work takes the thread. */
async function letPaint() {
  await nextTick()
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
}

async function derive() {
  if (problem.value) {
    return
  }
  const id = ++deriveRun
  state.running = true
  state.error = ''
  await letPaint()
  if (id !== deriveRun) {
    return
  }
  const started = performance.now()
  const { values } = params.value
  try {
    let result
    switch (state.algorithm) {
      case 'pbkdf2': {
        const raw = await derivePbkdf2({
          password: password.value.bytes,
          salt: salt.value.bytes,
          hash: state.hash,
          iterations: values.iterations,
          length: values.length
        })
        result = { ...EMPTY, hex: toHex(raw), base64: toBase64(raw) }
        break
      }
      case 'hkdf': {
        const { prk, okm } = await deriveHkdf({
          ikm: password.value.bytes,
          salt: salt.value.bytes,
          info: info.value.bytes,
          hash: state.hash,
          length: values.length
        })
        result = { ...EMPTY, hex: toHex(okm), base64: toBase64(okm), prk: toHex(prk) }
        break
      }
      case 'scrypt': {
        const raw = await deriveScrypt({
          password: password.value.bytes,
          salt: salt.value.bytes,
          logN: state.logN,
          r: values.r,
          p: values.p,
          length: values.length
        })
        result = { ...EMPTY, hex: toHex(raw), base64: toBase64(raw) }
        break
      }
      default: {
        const { raw, encoded } = await deriveArgon2({
          variant: state.variant,
          password: password.value.bytes,
          salt: salt.value.bytes,
          memory: values.memory,
          iterations: values.argonIterations,
          parallelism: values.parallelism,
          length: values.length
        })
        result = { ...EMPTY, hex: toHex(raw), base64: toBase64(raw), phc: encoded }
      }
    }
    if (id === deriveRun) {
      state.result = result
      state.elapsed = Math.round(performance.now() - started)
    }
  } catch (err) {
    if (id === deriveRun) {
      state.result = EMPTY
      state.error = t('tools.kdf.failed', { message: err.message })
    }
  } finally {
    if (id === deriveRun) {
      state.running = false
    }
  }
}

function randomizeSalt() {
  state.salt = toHex(randomSalt())
  state.saltFormat = 'hex'
}

// VERIFY

const phcParams = computed(() => parsePhc(state.verifyPhc))

const phcHint = computed(() => {
  const parsed = phcParams.value
  if (!parsed) {
    return t('tools.kdf.phcHint')
  }
  return t('tools.kdf.phcParams', {
    variant: parsed.variant,
    memory: parsed.memory.toLocaleString(locale.value),
    iterations: parsed.iterations,
    parallelism: parsed.parallelism,
    salt: parsed.saltBytes,
    hash: parsed.hashBytes
  })
})

const verifyMessage = computed(() => {
  const result = state.verifyResult
  if (!result) {
    return null
  }
  if (result.error) {
    return { ok: false, text: t(`tools.kdf.verifyError.${result.error}`) }
  }
  return result.valid
    ? { ok: true, text: t('tools.kdf.verifyMatch') }
    : { ok: false, text: t('tools.kdf.verifyNoMatch') }
})

async function verify() {
  const id = ++verifyRun
  state.verifying = true
  await letPaint()
  if (id !== verifyRun) {
    return
  }
  const result = await verifyArgon2(new TextEncoder().encode(state.verifyPassword), state.verifyPhc)
  if (id === verifyRun) {
    state.verifyResult = result
    state.verifying = false
  }
}
</script>

<style lang="scss" scoped>
/* -> A field with its format switch, and any button for it, in a row under it */
.tool-kdf-field {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.tool-kdf-mono :deep(input) {
  font-family: var(--font-mono, monospace);
}

.tool-kdf-note {
  font-size: 0.85rem;
  color: $warning;
}

.tool-kdf-match {
  font-size: 0.85rem;
  color: var(--color-positive);
}
</style>
