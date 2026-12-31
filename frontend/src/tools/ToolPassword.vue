<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.mode"
          push
          no-caps
          toggle-color="primary"
          :options="modeOptions"
          :aria-label="t(`tools.password.mode`)" />

        <!-- PASSWORD -->
        <template v-if="state.mode === `password`">
          <div>
            <div class="text-caption mb-1 opacity-70">{{ t('tools.password.length') }}</div>
            <div class="tool-password-length">
              <w-slider
                v-model="state.length"
                class="flex-1"
                :min="LENGTH_MIN"
                :max="LENGTH_MAX"
                label
                :aria-label="t(`tools.password.length`)" />
              <w-input
                v-model.number="state.length"
                class="tool-password-number"
                type="number"
                dense
                :min="LENGTH_MIN"
                :max="LENGTH_MAX"
                :aria-label="t(`tools.password.length`)" />
            </div>
          </div>
          <!-- -> The last class left on cannot be turned off: a password needs something to be made of -->
          <div class="tool-row">
            <w-toggle
              v-for="cls of CLASS_KEYS"
              :key="cls"
              v-model="state.classes[cls]"
              :disable="onlyClass === cls"
              :label="t(`tools.password.classes.${cls}`)" />
          </div>
          <div class="tool-row">
            <w-toggle
              v-model="state.excludeAmbiguous"
              :label="t(`tools.password.excludeAmbiguous`)" />
            <w-toggle v-model="state.eachClass" :label="t(`tools.password.eachClass`)" />
          </div>
        </template>

        <!-- PASSPHRASE -->
        <template v-else-if="state.mode === `passphrase`">
          <div class="tool-grid">
            <div>
              <div class="text-caption mb-1 opacity-70">{{ t('tools.password.words') }}</div>
              <div class="px-2">
                <w-slider
                  v-model="state.words"
                  :min="WORDS_MIN"
                  :max="WORDS_MAX"
                  label
                  markers
                  :aria-label="t(`tools.password.words`)" />
              </div>
            </div>
            <w-input
              v-model="state.separator"
              :label="t(`tools.password.separator`)"
              :hint="t(`tools.password.separatorHint`)" />
          </div>
          <div class="tool-row">
            <w-toggle v-model="state.capitalize" :label="t(`tools.password.capitalize`)" />
            <w-toggle v-model="state.appendDigit" :label="t(`tools.password.appendDigit`)" />
          </div>
        </template>

        <!-- TOKEN -->
        <template v-else>
          <div class="tool-row">
            <w-input
              v-model.number="state.tokenBytes"
              class="tool-password-number"
              type="number"
              dense
              :min="TOKEN_BYTES_MIN"
              :max="TOKEN_BYTES_MAX"
              :label="t(`tools.password.tokenBytes`)" />
            <w-btn-toggle
              v-model="state.tokenEncoding"
              push
              no-caps
              toggle-color="primary"
              :options="tokenEncodingOptions"
              :aria-label="t(`tools.password.tokenEncoding`)" />
          </div>
          <div class="text-caption opacity-70">{{ t('tools.password.tokenHint') }}</div>
        </template>

        <div class="tool-row">
          <w-input
            v-model.number="state.count"
            class="tool-password-number"
            type="number"
            dense
            :min="1"
            :max="COUNT_MAX"
            :label="t(`tools.password.count`)" />
          <w-space />
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:sync"
            :label="t(`common.actions.generate`)"
            @click="generate" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">
        {{ t('tools.password.entropy', { bits: Math.round(entropyBits) }) }}
      </div>
      <div v-if="state.loadFailed" class="tool-error">{{ t('tools.password.loadFailed') }}</div>
      <div class="tool-stack">
        <div v-for="(result, idx) of state.results" :key="idx">
          <tool-output :value="result.value" />
          <div v-if="result.strength" class="tool-password-strength">
            <div class="tool-password-meter" :data-score="result.strength.score">
              <span v-for="n of 5" :key="n" :class="{ 'is-lit': n - 1 <= result.strength.score }" />
            </div>
            <span class="tool-password-score">
              {{ t(`tools.password.scores.${result.strength.score}`) }}
            </span>
            <span class="tool-password-crack">
              {{ t('tools.password.crackTime', { time: result.strength.crackTime }) }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { encode } from './baseEncoding'

import ToolOutput from './ToolOutput.vue'

/**
 * Password, passphrase and random token generator.
 *
 * Every random choice is `crypto.getRandomValues` with rejection sampling (`randomIndex`), so no
 * character or word is likelier than another -- a plain `% n` would favour the first few of any pool
 * whose size does not divide 2^32. A token is raw random bytes, written in an RFC 4648 encoding --
 * `getRandomValues` needs no secure context, so this works on a plain-http wiki too. Strength is
 * zxcvbn's estimate of a password or passphrase, imported when first needed so that
 * its dictionaries are a chunk of their own; the passphrase list likewise (`passphraseWords.js`).
 */

const LENGTH_MIN = 4
const LENGTH_MAX = 128
const WORDS_MIN = 3
const WORDS_MAX = 12
const COUNT_MAX = 50
const TOKEN_BYTES_MIN = 8
const TOKEN_BYTES_MAX = 256

/**
 * How each token encoding is written: hexadecimal in lowercase, as tokens customarily are; Base64
 * padded, as the standard alphabet is; Base64url and Base32 unpadded, as they are carried in URLs,
 * headers and authenticator apps.
 */
const TOKEN_ENCODINGS = {
  hex: (bytes) => encode(bytes, 'base16').toLowerCase(),
  base64: (bytes) => encode(bytes, 'base64'),
  base64url: (bytes) => encode(bytes, 'base64url', { pad: false }),
  base32: (bytes) => encode(bytes, 'base32', { pad: false })
}

/** The size of the EFF list in `passphraseWords.js`, known before it is loaded. */
const PASSPHRASE_WORDS = 7776

const CLASS_KEYS = ['upper', 'lower', 'digits', 'symbols']

/** No quotes or backslash: a password that has to be escaped wherever it is pasted is a nuisance. */
const CLASS_CHARS = {
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lower: 'abcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  symbols: '!#$%&()*+,-./:;<=>?@[]^_{|}~'
}

/** Characters one is easily misread as another in many typefaces. */
const AMBIGUOUS = new Set('Il1|O0o')

/** zxcvbn's slow-hash attacker: 10k guesses a second, the case a stolen bcrypt table is. */
const CRACK_SCENARIO = 'offline_slow_hashing_1e4_per_second'

const { t, locale } = useI18n()

const state = reactive({
  mode: 'password',
  length: 20,
  classes: { upper: true, lower: true, digits: true, symbols: true },
  excludeAmbiguous: false,
  eachClass: true,
  words: 5,
  separator: '-',
  capitalize: false,
  appendDigit: false,
  tokenBytes: 32,
  /** A key of `TOKEN_ENCODINGS`. */
  tokenEncoding: 'base64url',
  count: 1,
  /** `[{ value, strength }]`, `strength` null until zxcvbn has answered. */
  results: [],
  loadFailed: false
})

let zxcvbn = null
let wordList = null

// COMPUTED

const modeOptions = computed(() => [
  { label: t('tools.password.modes.password'), value: 'password' },
  { label: t('tools.password.modes.passphrase'), value: 'passphrase' },
  { label: t('tools.password.modes.token'), value: 'token' }
])

const tokenEncodingOptions = [
  { label: 'Hex', value: 'hex' },
  { label: 'Base64', value: 'base64' },
  { label: 'Base64url', value: 'base64url' },
  { label: 'Base32', value: 'base32' }
]

const enabledClasses = computed(() => CLASS_KEYS.filter((cls) => state.classes[cls]))

const onlyClass = computed(() =>
  enabledClasses.value.length === 1 ? enabledClasses.value[0] : null
)

/** The characters of each enabled class, less the ambiguous ones where asked. */
const classPools = computed(() =>
  enabledClasses.value.map((cls) =>
    state.excludeAmbiguous
      ? [...CLASS_CHARS[cls]].filter((ch) => !AMBIGUOUS.has(ch)).join('')
      : CLASS_CHARS[cls]
  )
)

const pool = computed(() => classPools.value.join(''))

const length = computed(() => clampInt(state.length, LENGTH_MIN, LENGTH_MAX, 20))
const count = computed(() => clampInt(state.count, 1, COUNT_MAX, 1))
const tokenBytes = computed(() => clampInt(state.tokenBytes, TOKEN_BYTES_MIN, TOKEN_BYTES_MAX, 32))

/**
 * What a guesser who knows the settings has to search, in bits. Forcing one of each class trims the
 * space very slightly, which this leaves out -- it is an upper bound, and labelled as approximate.
 */
const entropyBits = computed(() => {
  if (state.mode === 'password') {
    return length.value * Math.log2(Math.max(pool.value.length, 1))
  }
  if (state.mode === 'token') {
    return tokenBytes.value * 8
  }
  return state.words * Math.log2(PASSPHRASE_WORDS) + (state.appendDigit ? Math.log2(10) : 0)
})

// METHODS

function clampInt(value, min, max, fallback) {
  const n = Math.trunc(Number(value))
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback
}

/** A uniformly random integer in [0, n), by rejecting the values that would make `%` uneven. */
function randomIndex(n) {
  const limit = Math.floor(0x100000000 / n) * n
  const buf = new Uint32Array(1)
  do {
    crypto.getRandomValues(buf)
  } while (buf[0] >= limit)
  return buf[0] % n
}

function pick(str) {
  return str[randomIndex(str.length)]
}

/** Fisher–Yates, with the same unbiased index, so the forced characters land anywhere. */
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function makePassword() {
  const chars = []
  if (state.eachClass && length.value >= classPools.value.length) {
    for (const classPool of classPools.value) {
      chars.push(pick(classPool))
    }
  }
  while (chars.length < length.value) {
    chars.push(pick(pool.value))
  }
  return shuffle(chars).join('')
}

function makePassphrase() {
  const words = Array.from({ length: state.words }, () => {
    const word = wordList[randomIndex(wordList.length)]
    return state.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word
  })
  if (state.appendDigit) {
    words[words.length - 1] += String(randomIndex(10))
  }
  return words.join(state.separator)
}

function makeToken() {
  const bytes = new Uint8Array(tokenBytes.value)
  crypto.getRandomValues(bytes)
  return TOKEN_ENCODINGS[state.tokenEncoding](bytes)
}

async function generate() {
  state.loadFailed = false
  try {
    if (state.mode === 'passphrase' && !wordList) {
      wordList = (await import('./passphraseWords.js')).default
    }
  } catch {
    state.loadFailed = true
    return
  }
  const make = { password: makePassword, passphrase: makePassphrase, token: makeToken }[state.mode]
  state.results = Array.from({ length: count.value }, () => ({ value: make(), strength: null }))
  // -> A token is rated by its entropy alone: zxcvbn's guessing models are for what people type
  if (state.mode !== 'token') {
    rate(state.results)
  }
}

/** zxcvbn after the values are on screen, since loading it the first time takes a moment. */
async function rate(results) {
  try {
    zxcvbn ??= (await import('zxcvbn')).default
  } catch {
    return
  }
  // -> A newer batch may have replaced these while zxcvbn loaded; it rates itself
  if (results !== state.results) {
    return
  }
  for (const result of results) {
    const answer = zxcvbn(result.value)
    result.strength = {
      score: answer.score,
      crackTime: formatDuration(answer.crack_times_seconds[CRACK_SCENARIO])
    }
  }
}

/** In the largest unit that fits, in the reader's language -- zxcvbn's own display is English only. */
function formatDuration(seconds) {
  if (seconds < 1) {
    return t('tools.password.instantly')
  }
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1]
  ]
  if (seconds / 31536000 >= 1000) {
    return t('tools.password.centuries')
  }
  const [unit, size] = units.find(([, s]) => seconds >= s)
  return new Intl.NumberFormat(locale.value, {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    maximumFractionDigits: 0
  }).format(Math.round(seconds / size))
}

// WATCHERS

watch(
  () => [
    state.mode,
    length.value,
    enabledClasses.value.join(),
    state.excludeAmbiguous,
    state.eachClass,
    state.words,
    state.separator,
    state.capitalize,
    state.appendDigit,
    tokenBytes.value,
    state.tokenEncoding,
    count.value
  ],
  generate
)

onMounted(generate)
</script>

<style lang="scss" scoped>
.tool-password-length {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding-left: 0.5rem;
}

.tool-password-number {
  width: 6.5rem;
  flex: 0 0 auto;
}

.tool-password-strength {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.75rem;
  margin-top: 6px;
  font-size: 0.8rem;
}

.tool-password-meter {
  display: flex;
  gap: 3px;

  > span {
    width: 22px;
    height: 6px;
    border-radius: 3px;
    background-color: rgba(0, 0, 0, 0.1);

    .body--dark & {
      background-color: rgba(255, 255, 255, 0.12);
    }
  }

  /* -> The same colour lit at each score in light and dark mode alike: all three read on both grounds */
  &[data-score='0'] > .is-lit,
  &[data-score='1'] > .is-lit {
    background-color: var(--color-negative);
  }

  &[data-score='2'] > .is-lit {
    background-color: $warning;
  }

  &[data-score='3'] > .is-lit,
  &[data-score='4'] > .is-lit {
    background-color: var(--color-positive);
  }
}

.tool-password-score {
  font-weight: 600;
}

.tool-password-crack {
  opacity: 0.65;
}
</style>
