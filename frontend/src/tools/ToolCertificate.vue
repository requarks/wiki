<template>
  <div class="tool-stack">
    <tool-crypto-notice />

    <div class="tool-card">
      <div class="tool-stack">
        <div class="tool-row">
          <w-btn-toggle
            v-model="state.mode"
            push
            no-caps
            toggle-color="primary"
            :options="modeOptions"
            :aria-label="t(`tools.certificate.mode`)" />
          <w-btn-toggle
            v-model="state.keySource"
            push
            no-caps
            toggle-color="primary"
            :options="keySourceOptions"
            :aria-label="t(`tools.certificate.keySource`)" />
        </div>
        <div class="text-caption opacity-70">
          {{
            state.mode === 'csr'
              ? t('tools.certificate.csrHint')
              : t('tools.certificate.certificateHint')
          }}
        </div>

        <div v-if="state.keySource === `generate`" class="tool-grid">
          <w-select
            v-model="state.keyType"
            emit-value
            map-options
            :options="keyTypeOptions"
            :label="t(`tools.certificate.keyType`)"
            :hint="keyTypeHint" />
          <w-select
            v-if="family === `rsa`"
            v-model="state.rsaHash"
            :options="RSA_HASHES"
            :label="t(`tools.certificate.rsaHash`)" />
        </div>

        <template v-else>
          <w-input
            v-model="state.privateKey"
            type="textarea"
            :rows="6"
            class="tool-cert-mono"
            :label="t(`tools.certificate.privateKey`)"
            :hint="t(`tools.certificate.privateKeyHint`)"
            autocomplete="off" />
          <div v-if="pastedError" class="tool-error">{{ pastedError }}</div>
          <div v-if="family === `rsa` && !pastedError" class="tool-grid">
            <w-select
              v-model="state.rsaHash"
              :options="RSA_HASHES"
              :label="t(`tools.certificate.rsaHash`)" />
          </div>
        </template>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.certificate.subject') }}</div>
      <div class="tool-grid">
        <w-input
          v-model="state.subject.cn"
          :label="t(`tools.certificate.cn`)"
          :hint="t(`tools.certificate.cnHint`)"
          autocomplete="off" />
        <w-input v-model="state.subject.o" :label="t(`tools.certificate.o`)" autocomplete="off" />
        <w-input v-model="state.subject.ou" :label="t(`tools.certificate.ou`)" autocomplete="off" />
        <w-input v-model="state.subject.l" :label="t(`tools.certificate.l`)" autocomplete="off" />
        <w-input v-model="state.subject.st" :label="t(`tools.certificate.st`)" autocomplete="off" />
        <w-input
          v-model="state.subject.c"
          :label="t(`tools.certificate.c`)"
          :hint="t(`tools.certificate.cHint`)"
          maxlength="2"
          autocomplete="off" />
        <w-input
          v-model="state.subject.email"
          :label="t(`tools.certificate.email`)"
          autocomplete="off" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.certificate.names') }}</div>
      <div class="tool-stack">
        <w-input
          v-model="state.names"
          type="textarea"
          :rows="4"
          class="tool-cert-mono"
          :label="t(`tools.certificate.namesLabel`)"
          :hint="t(`tools.certificate.namesHint`)"
          :placeholder="NAMES_PLACEHOLDER"
          autocomplete="off" />
        <w-toggle v-model="state.cnAsName" dense :label="t(`tools.certificate.cnAsName`)" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.certificate.usage') }}</div>
      <div class="tool-stack">
        <div class="tool-grid">
          <w-select
            v-model="state.profile"
            emit-value
            map-options
            :options="profileOptions"
            :label="t(`tools.certificate.profile`)" />
          <w-input
            v-if="state.mode === `certificate`"
            v-model.number="state.days"
            type="number"
            :min="1"
            :max="36500"
            :label="t(`tools.certificate.days`)"
            :hint="t(`tools.certificate.daysHint`)" />
        </div>

        <template v-if="state.profile === `custom`">
          <w-toggle v-model="state.custom.ca" dense :label="t(`tools.certificate.isCa`)" />
          <div>
            <div class="tool-cert-group">{{ t('tools.certificate.keyUsage') }}</div>
            <div class="tool-cert-checks">
              <w-checkbox
                v-for="name of KEY_USAGE_NAMES"
                :key="name"
                v-model="state.custom.keyUsage"
                :val="name"
                dense
                :label="t(`tools.certificate.keyUsages.${name}`)" />
            </div>
          </div>
          <div>
            <div class="tool-cert-group">{{ t('tools.certificate.extKeyUsage') }}</div>
            <div class="tool-cert-checks">
              <w-checkbox
                v-for="name of EKU_NAMES"
                :key="name"
                v-model="state.custom.extKeyUsage"
                :val="name"
                dense
                :label="t(`tools.certificate.extKeyUsages.${name}`)" />
            </div>
          </div>
        </template>
        <div v-else class="text-caption opacity-70">{{ profileSummary }}</div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-stack">
        <ul v-if="visibleErrors.length > 0" class="tool-error tool-cert-errors">
          <li v-for="(message, index) of visibleErrors" :key="index">{{ message }}</li>
        </ul>
        <div class="tool-row">
          <w-btn
            unelevated
            no-caps
            color="primary"
            icon="la:magic"
            :label="
              state.mode === 'csr'
                ? t('tools.certificate.generateCsr')
                : t('tools.certificate.generateCertificate')
            "
            :loading="state.working"
            :disable="!webCrypto.available"
            @click="run" />
          <span class="text-caption opacity-70">{{ t('tools.certificate.local') }}</span>
        </div>
        <div v-if="state.failure" class="tool-error">{{ state.failure }}</div>
      </div>
    </div>

    <div v-if="result" class="tool-card">
      <div class="tool-stack">
        <tool-output
          multiline
          :label="
            result.mode === 'csr'
              ? t('tools.certificate.csrPem')
              : t('tools.certificate.certificatePem')
          "
          :value="result.pem" />
        <div class="tool-row">
          <w-btn
            flat
            no-caps
            color="primary"
            icon="la:download"
            :label="t(`tools.certificate.download`)"
            @click="
              download(result.pem, result.mode === 'csr' ? 'request.csr' : 'certificate.pem')
            " />
        </div>

        <template v-if="result.keyPem">
          <tool-output multiline :label="t(`tools.certificate.keyPem`)" :value="result.keyPem" />
          <div class="text-caption opacity-70">{{ t('tools.certificate.keyWarning') }}</div>
          <div class="tool-row">
            <w-btn
              flat
              no-caps
              color="primary"
              icon="la:download"
              :label="t(`tools.certificate.downloadKey`)"
              @click="download(result.keyPem, 'private.key')" />
          </div>
        </template>

        <div class="tool-card-title mt-2">{{ t('tools.certificate.summary') }}</div>
        <div class="tool-grid">
          <tool-output
            :label="t(`tools.certificate.subject`)"
            :value="result.subject"
            :placeholder="t(`tools.certificate.emptySubject`)" />
          <tool-output :label="t(`tools.certificate.publicKey`)" :value="result.publicKey" />
          <tool-output :label="t(`tools.certificate.signature`)" :value="result.signature" />
          <tool-output
            v-if="result.serial"
            :label="t(`tools.certificate.serial`)"
            :value="result.serial" />
          <tool-output
            v-if="result.notBefore"
            :label="t(`tools.certificate.notBefore`)"
            :value="result.notBefore" />
          <tool-output
            v-if="result.notAfter"
            :label="t(`tools.certificate.notAfter`)"
            :value="result.notAfter" />
          <tool-output multiline :label="t(`tools.certificate.names`)" :value="result.names" />
          <tool-output
            v-if="result.sha256"
            :label="t(`tools.certificate.sha256`)"
            :value="result.sha256" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { parseDer } from './asn1'
import {
  buildSpec,
  EXTENDED_KEY_USAGES,
  generate,
  KEY_TYPES,
  KEY_USAGES,
  obtainKey,
  profileUsage,
  PROFILES,
  readPrivateKey,
  RSA_HASHES,
  rsaBits,
  signatureName,
  subjectText
} from './certgen'
import { supportsAlgorithm, webCryptoStatus } from './cryptoSupport'
import { toPem } from './der'
import { decodeCertificate, fingerprints } from './x509'

import { useUserStore } from '@/stores/user'

import ToolCryptoNotice from './ToolCryptoNotice.vue'
import ToolOutput from './ToolOutput.vue'

/**
 * Certificate generator: a self-signed X.509 v3 certificate, or a PKCS#10 request to send to a CA,
 * with a key generated in the browser or pasted as PKCS#8.
 *
 * Built and signed here (`certgen.js`, on the DER writer in `der.js`), so neither the key nor the
 * names leave the page. Anything changed after generating clears the result rather than leaving one
 * that no longer matches the form -- and generating again makes a new key, unless one is pasted.
 */

const KEY_USAGE_NAMES = Object.keys(KEY_USAGES)
const EKU_NAMES = Object.keys(EXTENDED_KEY_USAGES)

/** In code rather than in a locale string, where the `@` of the email example would be syntax. */
const NAMES_PLACEHOLDER =
  'www.example.com\n*.apps.example.com\n192.0.2.10\n2001:db8::10\nops@example.com'

const userStore = useUserStore()

const { t } = useI18n()

const webCrypto = webCryptoStatus()

const state = reactive({
  /** `certificate` (self-signed) or `csr`. */
  mode: 'certificate',
  /** `generate` or `paste`. */
  keySource: 'generate',
  keyType: 'p256',
  rsaHash: 'SHA-256',
  privateKey: '',
  subject: { cn: '', o: '', ou: '', l: '', st: '', c: '', email: '' },
  names: '',
  cnAsName: true,
  profile: 'server',
  custom: { ca: false, keyUsage: ['digitalSignature'], extKeyUsage: [] },
  days: 365,
  ed25519: false,
  /** Set by the first press of the button: the "name something" errors wait for it. */
  attempted: false,
  working: false,
  failure: ''
})

const result = shallowRef(null)

const modeOptions = computed(() => [
  { label: t('tools.certificate.modes.certificate'), value: 'certificate' },
  { label: t('tools.certificate.modes.csr'), value: 'csr' }
])

const keySourceOptions = computed(() => [
  { label: t('tools.certificate.keySources.generate'), value: 'generate' },
  { label: t('tools.certificate.keySources.paste'), value: 'paste' }
])

const KEY_TYPE_LABELS = {
  rsa2048: 'RSA 2048',
  rsa3072: 'RSA 3072',
  rsa4096: 'RSA 4096',
  p256: 'ECDSA P-256',
  p384: 'ECDSA P-384',
  ed25519: 'Ed25519'
}

/** Ed25519 only where this browser has it: older ones lack it in Web Crypto. */
const keyTypeOptions = computed(() =>
  Object.keys(KEY_TYPES)
    .filter((type) => type !== 'ed25519' || state.ed25519)
    .map((type) => ({ label: KEY_TYPE_LABELS[type], value: type }))
)

const keyTypeHint = computed(() => {
  if (webCrypto.available && !state.ed25519) {
    return t('tools.crypto.algorithmUnsupported', { algorithms: 'Ed25519' })
  }
  return state.keyType === 'rsa4096' ? t('tools.certificate.slowHint') : ''
})

const profileOptions = computed(() =>
  PROFILES.map((profile) => ({ label: t(`tools.certificate.profiles.${profile}`), value: profile }))
)

/** What was pasted, read before Web Crypto sees it. */
const pasted = computed(() =>
  state.keySource === 'paste' ? readPrivateKey(state.privateKey) : null
)

const pastedError = computed(() => {
  const error = pasted.value?.error
  if (!error || error === 'empty') {
    return ''
  }
  return t(`tools.certificate.keyError.${error}`)
})

const family = computed(() =>
  state.keySource === 'paste' ? (pasted.value?.family ?? 'rsa') : KEY_TYPES[state.keyType].family
)

const spec = computed(() =>
  buildSpec({
    mode: state.mode,
    subject: state.subject,
    names: state.names,
    cnAsName: state.cnAsName,
    profile: state.profile,
    custom: state.custom,
    family: family.value,
    days: state.days
  })
)

/** The checks that only make sense once the reader has tried, so an empty form is not all red. */
const WAIT_FOR_ATTEMPT = new Set(['subjectRequired', 'nothingNamed'])

const visibleErrors = computed(() => {
  const errors = spec.value.errors.filter(
    (error) => state.attempted || !WAIT_FOR_ATTEMPT.has(error.code)
  )
  const messages = errors.map((error) =>
    t(`tools.certificate.error.${error.code}`, { value: error.value ?? '' })
  )
  if (state.attempted && state.keySource === 'paste' && pasted.value?.error === 'empty') {
    messages.push(t('tools.certificate.keyError.empty'))
  }
  if (webCrypto.available && pasted.value?.family === 'ed25519' && !state.ed25519) {
    messages.push(t('tools.crypto.algorithmUnsupported', { algorithms: 'Ed25519' }))
  }
  return messages
})

const profileSummary = computed(() => {
  const usage = profileUsage(state.profile, family.value, state.custom)
  return [
    usage.ca ? t('tools.certificate.caYes') : t('tools.certificate.caNo'),
    usage.keyUsage.map((name) => t(`tools.certificate.keyUsages.${name}`)).join(', '),
    usage.extKeyUsage.map((name) => t(`tools.certificate.extKeyUsages.${name}`)).join(', ')
  ]
    .filter(Boolean)
    .join(' · ')
})

function formatInstant(iso) {
  const instant = Temporal.Instant.from(iso)
  return `${userStore.formatDateTime(t, instant)} (${instant.toString()})`
}

function keyText(key) {
  switch (key.family) {
    case 'rsa':
      return t('tools.certificate.keyRsa', { bits: rsaBits(key.spki) })
    case 'ec':
      return t('tools.certificate.keyEc', { curve: key.curve })
    default:
      return 'Ed25519'
  }
}

function namesText(names) {
  return names
    .map((name) => `${t(`tools.certificate.nameType.${name.type}`)}: ${name.value}`)
    .join('\n')
}

async function run() {
  state.attempted = true
  state.failure = ''
  const current = spec.value
  const keyUnusable = state.keySource === 'paste' && Boolean(pasted.value?.error)
  if (
    current.errors.length > 0 ||
    visibleErrors.value.length > 0 ||
    keyUnusable ||
    !webCrypto.available
  ) {
    return
  }
  state.working = true
  try {
    const key = await obtainKey(
      state.keySource === 'paste'
        ? { pasted: pasted.value, rsaHash: state.rsaHash }
        : { type: state.keyType, rsaHash: state.rsaHash }
    )
    const derBytes = await generate(current, key)
    const common = {
      mode: current.mode,
      keyPem: key.pkcs8 ? toPem('PRIVATE KEY', key.pkcs8) : '',
      signature: signatureName(key)
    }
    if (current.mode === 'csr') {
      result.value = {
        ...common,
        pem: toPem('CERTIFICATE REQUEST', derBytes),
        subject: current.subjectEmpty ? '' : subjectText(current.subject),
        publicKey: keyText(key),
        names: namesText(current.names)
      }
    } else {
      const cert = decodeCertificate(parseDer(derBytes))
      const san = cert.extensions.find((ext) => ext.oid === '2.5.29.17')?.decoded?.names ?? []
      result.value = {
        ...common,
        pem: toPem('CERTIFICATE', derBytes),
        subject: cert.subject,
        publicKey: keyText(key),
        serial: cert.serial,
        notBefore: formatInstant(cert.notBefore),
        notAfter: formatInstant(cert.notAfter),
        names: namesText(san),
        sha256: (await fingerprints(derBytes)).sha256
      }
    }
  } catch {
    state.failure = t('tools.certificate.failed')
  } finally {
    state.working = false
  }
}

function download(text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-pem-file' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

// -> A result that no longer matches the form would be copied as if it did
watch(
  () => [
    state.mode,
    state.keySource,
    state.keyType,
    state.rsaHash,
    state.privateKey,
    state.names,
    state.cnAsName,
    state.profile,
    state.days,
    JSON.stringify(state.subject),
    JSON.stringify(state.custom)
  ],
  () => {
    result.value = null
    state.failure = ''
  }
)

onMounted(async () => {
  state.ed25519 = await supportsAlgorithm('Ed25519')
})
</script>

<style lang="scss" scoped>
.tool-cert-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-cert-group {
  margin-bottom: 0.25rem;
  font-size: 0.8rem;
  font-weight: 600;
  opacity: 0.7;
}

.tool-cert-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.25rem;
}

.tool-cert-errors {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
