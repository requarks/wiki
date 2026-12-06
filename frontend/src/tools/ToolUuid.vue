<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.uuid.options') }}</div>
      <div class="tool-stack">
        <div class="tool-grid">
          <w-select
            v-model="state.version"
            emit-value
            map-options
            :options="versionOptions"
            :label="t(`tools.uuid.version`)" />
          <w-input
            v-model.number="state.count"
            type="number"
            :min="1"
            :max="COUNT_MAX"
            :disable="isConstant"
            :label="t(`tools.uuid.count`)" />
        </div>
        <!-- -> v3 and v5 are a hash of a name within a namespace, so the same pair always gives the same UUID -->
        <div v-if="isNamed" class="tool-grid">
          <div class="tool-stack">
            <w-select
              v-model="state.namespace"
              emit-value
              map-options
              :options="namespaceOptions"
              :label="t(`tools.uuid.namespace`)" />
            <w-input
              v-if="state.namespace === `custom`"
              v-model="state.customNamespace"
              :label="t(`tools.uuid.customNamespace`)"
              placeholder="00000000-0000-0000-0000-000000000000" />
            <div v-if="namespaceError" class="tool-error">{{ namespaceError }}</div>
          </div>
          <w-input
            v-model="state.name"
            :label="t(`tools.uuid.name`)"
            :hint="t(`tools.uuid.nameHint`)" />
        </div>
        <div class="tool-row">
          <w-toggle v-model="state.uppercase" :label="t(`tools.uuid.uppercase`)" />
          <w-toggle v-model="state.hyphens" :label="t(`tools.uuid.hyphens`)" />
          <w-toggle v-model="state.braces" :label="t(`tools.uuid.braces`)" />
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
      <tool-output
        :label="t(`tools.uuid.result`, formattedCount)"
        :value="formatted"
        :multiline="formattedCount > 1" />
    </div>

    <!-- INSPECT -->
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.uuid.inspect') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.inspect"
          :label="t(`tools.uuid.inspectInput`)"
          :hint="t(`tools.uuid.inspectHint`)" />
        <template v-if="inspected">
          <div v-if="!inspected.valid" class="tool-error">{{ t('tools.uuid.invalid') }}</div>
          <dl v-else class="tool-uuid-facts">
            <dt>{{ t('tools.uuid.normalized') }}</dt>
            <dd class="font-mono">{{ inspected.normalized }}</dd>
            <dt>{{ t('tools.uuid.version') }}</dt>
            <dd>{{ inspected.versionLabel }}</dd>
            <dt>{{ t('tools.uuid.variant') }}</dt>
            <dd>{{ inspected.variant }}</dd>
            <template v-if="inspected.timestamp">
              <dt>{{ t('tools.uuid.timestamp') }}</dt>
              <dd class="font-mono">{{ inspected.timestamp }}</dd>
            </template>
          </dl>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MAX, NIL, v1, v3, v4, v5, v6, v7, validate, version as uuidVersion } from 'uuid'

import ToolOutput from './ToolOutput.vue'

/**
 * UUID generator and inspector, in the browser with the `uuid` package. Generating follows the
 * options as they change, so the result on screen always matches them; Generate is for another batch.
 */

const COUNT_MAX = 100

/** The 100-ns intervals between the Gregorian epoch (1582-10-15) that v1 and v6 count from, and 1970. */
const GREGORIAN_OFFSET = 0x01b21dd213814000n

const NAMESPACES = {
  dns: v5.DNS,
  url: v5.URL,
  oid: '6ba7b812-9dad-11d1-80b4-00c04fd430c8',
  x500: '6ba7b814-9dad-11d1-80b4-00c04fd430c8'
}

const GENERATORS = { v1, v4, v6, v7 }

const { t } = useI18n()

const state = reactive({
  version: 'v4',
  count: 1,
  namespace: 'dns',
  customNamespace: '',
  name: '',
  uppercase: false,
  hyphens: true,
  braces: false,
  /** Generated, in canonical form; the format options apply on the way out. */
  raw: [],
  inspect: ''
})

// COMPUTED

const versionOptions = computed(() => [
  { label: t('tools.uuid.versions.v1'), value: 'v1' },
  { label: t('tools.uuid.versions.v3'), value: 'v3' },
  { label: t('tools.uuid.versions.v4'), value: 'v4' },
  { label: t('tools.uuid.versions.v5'), value: 'v5' },
  { label: t('tools.uuid.versions.v6'), value: 'v6' },
  { label: t('tools.uuid.versions.v7'), value: 'v7' },
  { label: t('tools.uuid.versions.nil'), value: 'nil' },
  { label: t('tools.uuid.versions.max'), value: 'max' }
])

const namespaceOptions = computed(() => [
  { label: 'DNS', value: 'dns' },
  { label: 'URL', value: 'url' },
  { label: 'OID', value: 'oid' },
  { label: 'X.500', value: 'x500' },
  { label: t('tools.uuid.custom'), value: 'custom' }
])

const isNamed = computed(() => state.version === 'v3' || state.version === 'v5')
const isConstant = computed(() => state.version === 'nil' || state.version === 'max')

const count = computed(() => {
  const n = Math.trunc(Number(state.count))
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), COUNT_MAX) : 1
})

const namespace = computed(() =>
  state.namespace === 'custom'
    ? state.customNamespace.trim().toLowerCase()
    : NAMESPACES[state.namespace]
)

const namespaceError = computed(() =>
  isNamed.value && state.namespace === 'custom' && !validate(namespace.value)
    ? t('tools.uuid.invalidNamespace')
    : ''
)

const formatted = computed(() => state.raw.map(format).join('\n'))
const formattedCount = computed(() => state.raw.length)

const inspected = computed(() => {
  const input = state.inspect.trim()
  return input ? inspect(input) : null
})

// METHODS

function format(id) {
  let out = state.hyphens ? id : id.replaceAll('-', '')
  out = state.uppercase ? out.toUpperCase() : out
  return state.braces ? `{${out}}` : out
}

function generate() {
  if (isConstant.value) {
    state.raw = [state.version === 'nil' ? NIL : MAX]
    return
  }
  if (isNamed.value) {
    // -> A name hashes to one UUID however many are asked for, so there is only ever one
    state.raw = namespaceError.value
      ? []
      : [(state.version === 'v3' ? v3 : v5)(state.name, namespace.value)]
    return
  }
  const gen = GENERATORS[state.version]
  state.raw = Array.from({ length: count.value }, () => gen())
}

/** Braces, a `urn:uuid:` prefix, upper case and missing hyphens are all accepted, as people paste them. */
function inspect(input) {
  const hex = input
    .replace(/^urn:uuid:/i, '')
    .replace(/^\{|\}$/g, '')
    .replaceAll('-', '')
    .toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    return { valid: false }
  }
  const normalized = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  if (!validate(normalized)) {
    return { valid: false }
  }
  const version = uuidVersion(normalized)
  const special = normalized === NIL ? 'nil' : normalized === MAX ? 'max' : null
  return {
    valid: true,
    normalized,
    versionLabel: special
      ? t(`tools.uuid.versions.${special}`)
      : t('tools.uuid.versionN', { n: version }),
    variant: variantOf(hex),
    timestamp: special ? null : timestampOf(hex, version)
  }
}

function variantOf(hex) {
  const nibble = Number.parseInt(hex[16], 16)
  if (nibble < 8) {
    return t('tools.uuid.variants.ncs')
  }
  if (nibble < 12) {
    return t('tools.uuid.variants.rfc')
  }
  if (nibble < 14) {
    return t('tools.uuid.variants.microsoft')
  }
  return t('tools.uuid.variants.future')
}

/** The moment v1, v6 and v7 carry inside them; the others carry none. */
function timestampOf(hex, version) {
  let ms
  if (version === 7) {
    ms = BigInt(`0x${hex.slice(0, 12)}`)
  } else if (version === 1 || version === 6) {
    // -> v1 stores the 60-bit count low part first; v6 is the same count reordered high part first
    const ticks =
      version === 1
        ? (BigInt(`0x${hex.slice(13, 16)}`) << 48n) |
          (BigInt(`0x${hex.slice(8, 12)}`) << 32n) |
          BigInt(`0x${hex.slice(0, 8)}`)
        : (BigInt(`0x${hex.slice(0, 12)}`) << 12n) | BigInt(`0x${hex.slice(13, 16)}`)
    ms = (ticks - GREGORIAN_OFFSET) / 10000n
  } else {
    return null
  }
  try {
    return Temporal.Instant.fromEpochMilliseconds(Number(ms)).toString({
      smallestUnit: 'millisecond'
    })
  } catch {
    // -> Outside what Temporal can represent: not a timestamp anybody wrote
    return null
  }
}

// WATCHERS

watch(() => [state.version, count.value, state.namespace, namespace.value, state.name], generate, {
  immediate: true
})
</script>

<style lang="scss" scoped>
.tool-uuid-facts {
  display: grid;
  grid-template-columns: fit-content(10rem) 1fr;
  align-items: baseline;
  gap: 0.5rem 1rem;
  margin: 0;

  dt {
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    opacity: 0.6;
  }

  dd {
    margin: 0;
    min-width: 0;
    word-break: break-all;
  }
}
</style>
