<template>
  <div>
    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.mode"
          push
          no-caps
          toggle-color="primary"
          :options="modeOptions"
          :aria-label="t(`tools.hash.mode`)" />

        <w-input
          v-if="state.mode === `text`"
          v-model="state.input"
          type="textarea"
          :rows="5"
          :label="t(`tools.hash.input`)"
          :aria-label="t(`tools.hash.input`)" />

        <!-- FILE -->
        <template v-else>
          <!--
            -> A drop target for a pointer, and a real button inside it for everyone else: the button
               is what the keyboard reaches, and opens the browser's own file picker
          -->
          <div
            class="tool-hash-drop"
            :class="{ 'is-dragging': state.dragging }"
            @dragenter.prevent="onDragEnter"
            @dragover.prevent
            @dragleave="onDragLeave"
            @drop.prevent="onDrop">
            <w-icon name="la:file-upload" size="36px" class="tool-hash-drop-icon" />
            <div class="text-body2">{{ t('tools.hash.dropFile') }}</div>
            <w-btn
              unelevated
              no-caps
              color="primary"
              icon="la:folder-open"
              :label="t(`tools.hash.chooseFile`)"
              @click="iptFile.click()" />
            <input ref="iptFile" type="file" class="tool-hash-file-input" @change="onPick" />
            <div class="text-caption opacity-70">{{ t('tools.hash.fileLocal') }}</div>
          </div>
          <div v-if="state.file" class="tool-hash-file">
            <w-icon name="la:file" size="20px" class="shrink-0 opacity-70" />
            <div class="min-w-0 flex-1">
              <div class="tool-hash-file-name">{{ state.file.name }}</div>
              <div class="text-caption opacity-70">
                {{
                  t('tools.hash.fileSize', {
                    size: formatSize(state.file.size, locale),
                    bytes: state.file.size.toLocaleString(locale)
                  })
                }}
              </div>
            </div>
            <w-btn
              v-if="state.hashing"
              flat
              no-caps
              color="negative"
              icon="la:times"
              :label="t(`common.actions.cancel`)"
              @click="cancel" />
          </div>
          <div v-if="state.hashing" class="tool-hash-progress">
            <w-linear-progress :value="state.progress" size="6px" color="primary" />
            <span class="text-caption opacity-70">
              {{ t('tools.hash.progress', { percent: Math.floor(state.progress * 100) }) }}
            </span>
          </div>
          <div v-else-if="state.cancelled" class="text-caption opacity-70">
            {{ t('tools.hash.cancelled') }}
          </div>
        </template>

        <div class="tool-grid">
          <w-input
            v-model="state.hmacKey"
            autocomplete="off"
            :label="t(`tools.hash.hmacKey`)"
            :hint="t(`tools.hash.hmacKeyHint`)" />
          <div>
            <div class="text-caption mb-1">{{ t('tools.hash.encoding') }}</div>
            <w-btn-toggle
              v-model="state.encoding"
              push
              no-caps
              toggle-color="primary"
              :options="encodingOptions"
              :aria-label="t(`tools.hash.encoding`)" />
          </div>
        </div>
      </div>
    </div>

    <!-- VERIFY -->
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.hash.verify') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.expected"
          type="textarea"
          autogrow
          :rows="1"
          class="tool-hash-mono"
          autocomplete="off"
          :label="t(`tools.hash.expected`)"
          :hint="t(`tools.hash.expectedHint`)" />
        <div
          v-if="verdict"
          class="tool-hash-verdict"
          :class="`is-${verdict.kind}`"
          role="status"
          aria-live="polite">
          <w-icon :name="verdictIcon" size="24px" class="shrink-0" />
          <span>{{ verdict.message }}</span>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">
        {{ isHmac ? t('tools.hash.resultsHmac') : t('tools.hash.results') }}
      </div>
      <div class="tool-stack">
        <tool-output
          v-for="algo of ALGORITHMS"
          :key="algo.id"
          :label="algo.label"
          :value="results[algo.id] ?? ``"
          :placeholder="isHmac && !algo.hmac ? t(`tools.hash.hmacNotApplicable`) : `—`" />
      </div>
      <div v-if="state.error" class="tool-error mt-4">{{ state.error }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed, markRaw, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  createBLAKE2b,
  createBLAKE3,
  createCRC32,
  createHMAC,
  createKeccak,
  createMD5,
  createRIPEMD160,
  createSHA1,
  createSHA224,
  createSHA256,
  createSHA3,
  createSHA384,
  createSHA512
} from 'hash-wasm'

import { formatSize, hashBlob, matchingAlgorithms, parseChecksums, pickChecksum } from './fileHash'

import ToolOutput from './ToolOutput.vue'

/**
 * Hash: every digest of a text as it is typed, or of a file, and a published checksum compared
 * against all of them.
 *
 * `hash-wasm` rather than WebCrypto, which has the SHA family alone -- no MD5, SHA-3 or BLAKE, and none
 * at all on a plain-http origin, which an internal wiki often is. Text is hashed as UTF-8; a file a
 * slice at a time (`fileHash.js`), in the browser, so it is never uploaded and never held in memory
 * whole.
 *
 * With an HMAC key, only the algorithms HMAC is defined over are keyed; the others are left blank and
 * say so, since showing their plain digest under an "HMAC" heading would be taken for one.
 */

/** `hmac`: whether the algorithm has the block structure HMAC needs. */
const ALGORITHMS = [
  { id: 'md5', label: 'MD5', create: () => createMD5(), hmac: true },
  { id: 'sha1', label: 'SHA-1', create: () => createSHA1(), hmac: true },
  { id: 'sha224', label: 'SHA-224', create: () => createSHA224(), hmac: true },
  { id: 'sha256', label: 'SHA-256', create: () => createSHA256(), hmac: true },
  { id: 'sha384', label: 'SHA-384', create: () => createSHA384(), hmac: true },
  { id: 'sha512', label: 'SHA-512', create: () => createSHA512(), hmac: true },
  { id: 'sha3-256', label: 'SHA3-256', create: () => createSHA3(256), hmac: true },
  { id: 'sha3-512', label: 'SHA3-512', create: () => createSHA3(512), hmac: true },
  { id: 'keccak-256', label: 'Keccak-256', create: () => createKeccak(256), hmac: true },
  { id: 'blake2b-512', label: 'BLAKE2b-512', create: () => createBLAKE2b(512), hmac: false },
  { id: 'blake3', label: 'BLAKE3', create: () => createBLAKE3(), hmac: false },
  { id: 'ripemd160', label: 'RIPEMD-160', create: () => createRIPEMD160(), hmac: true },
  { id: 'crc32', label: 'CRC32', create: () => createCRC32(), hmac: false }
]

/** Long enough to let a burst of typing through as one run, short enough to read as live. */
const DEBOUNCE_MS = 150

/** Typing an HMAC key over a file restarts the hash, so a pause is waited for first. */
const FILE_DEBOUNCE_MS = 500

const { t, locale } = useI18n()

const iptFile = ref(null)

const state = reactive({
  /** `text` or `file`. */
  mode: 'text',
  input: '',
  /** The `File` picked, held raw: a proxy around it would gain nothing. */
  file: null,
  hmacKey: '',
  encoding: 'hex',
  /** Each algorithm's digest as bytes -- encoded on the way out, so switching encoding rehashes nothing. */
  digests: {},
  hashing: false,
  /** 0 to 1, of the file being hashed. */
  progress: 0,
  cancelled: false,
  dragging: false,
  expected: '',
  error: ''
})

const modeOptions = computed(() => [
  { label: t('tools.hash.modes.text'), value: 'text' },
  { label: t('tools.hash.modes.file'), value: 'file' }
])

const encodingOptions = computed(() => [
  { label: t('tools.hash.hex'), value: 'hex' },
  { label: 'Base64', value: 'base64' }
])

const isHmac = computed(() => state.hmacKey.length > 0)

const results = computed(() =>
  Object.fromEntries(Object.entries(state.digests).map(([id, bytes]) => [id, encode(bytes)]))
)

/**
 * The comparison with the published checksum: a match naming the algorithm, a plain "no match", or
 * why there is nothing to compare yet.
 */
const verdict = computed(() => {
  if (!state.expected.trim()) {
    return null
  }
  if (state.mode === 'file' && !state.file) {
    return { kind: 'pending', message: t('tools.hash.checksum.noFile') }
  }
  const picked = pickChecksum(
    parseChecksums(state.expected),
    state.mode === 'file' ? state.file?.name : null
  )
  if (picked.error) {
    return {
      kind: 'warning',
      message: t(`tools.hash.checksum.${picked.error}`, { name: state.file?.name ?? '' })
    }
  }
  if (state.hashing || Object.keys(state.digests).length === 0) {
    return { kind: 'pending', message: t('tools.hash.checksum.pending') }
  }
  const matched = matchingAlgorithms(picked.entry.digest, state.digests)
  if (matched.length === 0) {
    return {
      kind: 'mismatch',
      message: isHmac.value
        ? t('tools.hash.checksum.mismatchHmac')
        : t('tools.hash.checksum.mismatch')
    }
  }
  const labels = ALGORITHMS.filter((algo) => matched.includes(algo.id)).map((algo) => algo.label)
  return {
    kind: 'match',
    message: t(isHmac.value ? 'tools.hash.checksum.matchHmac' : 'tools.hash.checksum.match', {
      algorithm: labels.join(', ')
    })
  }
})

const verdictIcon = computed(
  () =>
    ({
      match: 'la:check-circle',
      mismatch: 'la:times-circle',
      warning: 'la:exclamation-triangle',
      pending: 'la:hourglass-half'
    })[verdict.value.kind]
)

/** Bumped by every run, so that a slower earlier run finishing last cannot overwrite a newer one. */
let runId = 0
let timer = null
/** The file run in progress, to be aborted by a newer run or by Cancel. */
let controller = null
/** `dragenter` and `dragleave` fire for every child crossed; the depth says when the zone is left. */
let dragDepth = 0

/*
  By hand rather than `Uint8Array.prototype.toHex` / `toBase64`, which not every browser the wiki
  supports has yet.
*/
function encode(bytes) {
  if (state.encoding === 'base64') {
    let binary = ''
    for (const byte of bytes) {
      binary += String.fromCharCode(byte)
    }
    return btoa(binary)
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** One initialised hasher per algorithm that applies -- keyed when there is an HMAC key. */
async function makeHashers() {
  const key = state.hmacKey
  return Promise.all(
    ALGORITHMS.filter((algo) => !key || algo.hmac).map(async (algo) => {
      const hasher = key ? await createHMAC(algo.create(), key) : await algo.create()
      hasher.init()
      return { id: algo.id, hasher }
    })
  )
}

async function compute() {
  const id = ++runId
  controller?.abort()
  controller = null
  state.cancelled = false

  if (state.mode === 'file' && !state.file) {
    state.digests = {}
    state.hashing = false
    state.error = ''
    return
  }

  try {
    const hashers = await makeHashers()
    if (id !== runId) {
      return
    }
    let digests
    if (state.mode === 'text') {
      for (const { hasher } of hashers) {
        hasher.update(state.input)
      }
      digests = Object.fromEntries(
        hashers.map(({ id: algo, hasher }) => [algo, hasher.digest('binary')])
      )
    } else {
      const file = state.file
      controller = new AbortController()
      state.hashing = true
      state.progress = 0
      digests = await hashBlob(file, hashers, {
        signal: controller.signal,
        onProgress: (done) => {
          if (id === runId) {
            state.progress = file.size ? done / file.size : 1
          }
        }
      })
    }
    if (id === runId) {
      state.digests = digests
      state.error = ''
      state.hashing = false
      controller = null
    }
  } catch (err) {
    if (id !== runId) {
      return
    }
    state.hashing = false
    state.digests = {}
    controller = null
    if (err.name === 'AbortError') {
      state.cancelled = true
    } else {
      state.error = err.message
    }
  }
}

function schedule() {
  clearTimeout(timer)
  timer = setTimeout(compute, state.mode === 'file' ? FILE_DEBOUNCE_MS : DEBOUNCE_MS)
}

function cancel() {
  controller?.abort()
}

function useFile(file) {
  if (!file) {
    return
  }
  state.file = markRaw(file)
  clearTimeout(timer)
  compute()
}

function onPick(ev) {
  useFile(ev.target.files?.[0])
  // -> Cleared, so that picking the same file again (after it changed on disk) still fires `change`
  ev.target.value = ''
}

function onDragEnter() {
  dragDepth++
  state.dragging = true
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  state.dragging = dragDepth > 0
}

function onDrop(ev) {
  dragDepth = 0
  state.dragging = false
  useFile(ev.dataTransfer?.files?.[0])
}

// -> An empty text has a digest too, so the outputs are filled from the start
watch(() => [state.input, state.hmacKey], schedule, { immediate: true })

// -> A change of mode shows that mode's digests at once, rather than the other's for a moment
watch(
  () => state.mode,
  () => {
    clearTimeout(timer)
    compute()
  }
)

onBeforeUnmount(() => {
  clearTimeout(timer)
  controller?.abort()
})
</script>

<style lang="scss" scoped>
.tool-hash-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  padding: 1.5rem 1rem;
  border: 2px dashed rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  text-align: center;
  transition:
    border-color 0.15s var(--ease-standard),
    background-color 0.15s var(--ease-standard);

  .body--dark & {
    border-color: rgba(255, 255, 255, 0.22);
  }

  &.is-dragging {
    border-color: $primary;
    background-color: rgba(25, 118, 210, 0.06);
  }
}

.tool-hash-drop-icon {
  opacity: 0.55;
}

/* -> Off-screen rather than `display: none`, which some browsers refuse to open a picker for */
.tool-hash-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.tool-hash-file {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.tool-hash-file-name {
  font-weight: 600;
  word-break: break-all;
}

.tool-hash-progress {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.tool-hash-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-hash-verdict {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: 6px;
  font-weight: 600;

  &.is-match {
    background-color: color-mix(in srgb, var(--color-positive) 14%, transparent);
    color: var(--color-positive);
  }

  &.is-mismatch {
    background-color: color-mix(in srgb, var(--color-negative) 14%, transparent);
    color: var(--color-negative);
  }

  &.is-warning {
    background-color: color-mix(in srgb, var(--color-warning) 14%, transparent);
  }

  &.is-pending {
    background-color: rgba(0, 0, 0, 0.05);
    font-weight: 400;

    .body--dark & {
      background-color: rgba(255, 255, 255, 0.06);
    }
  }
}
</style>
