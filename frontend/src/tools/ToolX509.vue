<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.input"
          type="textarea"
          :rows="8"
          class="tool-x509-mono"
          :label="t(`tools.x509.input`)"
          :hint="t(`tools.x509.inputHint`)"
          autocomplete="off" />
        <div class="text-caption opacity-70">{{ t('tools.x509.local') }}</div>
        <div v-if="state.input.trim() && blocks.length < 1" class="tool-error">
          {{ t('tools.x509.error.nothing') }}
        </div>
      </div>
    </div>

    <div v-for="(block, index) of blocks" :key="index" class="tool-card">
      <div class="tool-card-title">
        {{
          blocks.length > 1
            ? t('tools.x509.blockN', { n: index + 1, label: block.label || t('tools.x509.der') })
            : block.label || t('tools.x509.der')
        }}
      </div>

      <div v-if="block.error" class="tool-error">{{ block.error }}</div>

      <template v-else>
        <div v-if="block.privateKey" class="tool-x509-warning mb-4">
          <w-icon name="la:exclamation-triangle" />
          <span>{{ t('tools.x509.privateKey') }}</span>
        </div>

        <template v-if="block.cert">
          <div class="tool-row mb-4">
            <span class="tool-x509-badge">{{
              t('tools.x509.version', { n: block.cert.version })
            }}</span>
            <span class="tool-x509-badge" :class="`is-${block.validity.tone}`">
              {{ t(`tools.x509.status.${block.validity.key}`) }}
            </span>
            <span v-if="block.cert.basic?.ca" class="tool-x509-badge">{{
              t('tools.x509.ca')
            }}</span>
          </div>
          <div class="tool-grid">
            <tool-output :label="t(`tools.x509.subject`)" :value="block.cert.subject" />
            <tool-output :label="t(`tools.x509.issuer`)" :value="block.cert.issuer" />
            <tool-output :label="t(`tools.x509.notBefore`)" :value="block.notBefore" />
            <tool-output :label="t(`tools.x509.notAfter`)" :value="block.notAfter" />
            <tool-output :label="t(`tools.x509.serial`)" :value="block.cert.serial" />
            <tool-output
              :label="t(`tools.x509.signatureAlgorithm`)"
              :value="block.cert.signatureAlgorithm" />
            <tool-output :label="t(`tools.x509.publicKey`)" :value="block.publicKey" />
            <tool-output
              v-if="block.cert.san"
              multiline
              :label="t(`tools.x509.san`)"
              :value="block.cert.san" />
            <tool-output
              v-if="block.cert.keyUsage"
              :label="t(`tools.x509.keyUsage`)"
              :value="block.cert.keyUsage" />
            <tool-output
              v-if="block.cert.extKeyUsage"
              :label="t(`tools.x509.extKeyUsage`)"
              :value="block.cert.extKeyUsage" />
            <tool-output
              v-if="block.cert.basic"
              :label="t(`tools.x509.basicConstraints`)"
              :value="block.basicConstraints"
              :mono="false" />
            <tool-output
              v-if="block.cert.ski"
              :label="t(`tools.x509.ski`)"
              :value="block.cert.ski" />
            <tool-output
              v-if="block.cert.aki"
              :label="t(`tools.x509.aki`)"
              :value="block.cert.aki" />
            <tool-output
              :label="t(`tools.x509.sha256`)"
              :value="state.fingerprints[index]?.sha256 ?? ``" />
            <tool-output
              :label="t(`tools.x509.sha1`)"
              :value="state.fingerprints[index]?.sha1 ?? ``" />
          </div>
          <div v-if="block.cert.otherExtensions.length > 0" class="mt-4">
            <div class="tool-x509-label">{{ t('tools.x509.otherExtensions') }}</div>
            <ul class="tool-x509-extensions">
              <li v-for="ext of block.cert.otherExtensions" :key="ext.oid">
                <span>{{ ext.name || ext.oid }}</span>
                <code v-if="ext.name">{{ ext.oid }}</code>
                <span v-if="ext.critical" class="tool-x509-badge is-bad">
                  {{ t('tools.x509.critical') }}
                </span>
              </li>
            </ul>
          </div>
        </template>

        <!-- -> Open by default for anything that is not a certificate, since the tree is all there is -->
        <details class="tool-x509-tree" :class="{ 'mt-4': block.cert }" :open="!block.cert">
          <summary>{{ t('tools.x509.structure') }}</summary>
          <div class="tool-x509-tree-wrap">
            <table>
              <thead>
                <tr>
                  <th>{{ t('tools.x509.offset') }}</th>
                  <th>{{ t('tools.x509.length') }}</th>
                  <th>{{ t('tools.x509.tag') }}</th>
                  <th>{{ t('tools.x509.value') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rowIndex) of block.rows" :key="rowIndex">
                  <td>{{ row.offset }}</td>
                  <td>{{ row.headerLength }}+{{ row.length }}</td>
                  <td :style="{ paddingInlineStart: `${0.5 + row.depth * 1}rem` }">
                    <span :class="{ 'opacity-60': row.encapsulated }">{{ row.tag }}</span>
                  </td>
                  <td class="tool-x509-value">{{ row.value }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="block.truncated" class="text-caption opacity-70 mt-2">
            {{ t('tools.x509.truncated', { limit: TREE_ROW_LIMIT }) }}
          </div>
        </details>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { Asn1Error, flattenTree, parseDer, TREE_ROW_LIMIT } from './asn1'
import { decodeCertificate, fingerprints, isPrivateKey, splitInput } from './x509'

import { useUserStore } from '@/stores/user'

import ToolOutput from './ToolOutput.vue'

/**
 * X.509 decoder: certificates, CSRs, keys -- anything DER, pasted as PEM blocks (several at once, a
 * chain say) or as base64 or hexadecimal. A certificate is read field by field; everything gets the
 * ASN.1 tree.
 *
 * Decoded in the browser by a DER reader of its own (`asn1.js`), so a pasted private key goes
 * nowhere -- and is flagged, since pasting one into anything is worth a second thought.
 */

const userStore = useUserStore()

const { t } = useI18n()

const state = reactive({
  input: '',
  /** Per block index, once WebCrypto has answered. */
  fingerprints: {}
})

function formatInstant(iso) {
  if (!iso) {
    return ''
  }
  const instant = Temporal.Instant.from(iso)
  return `${userStore.formatDateTime(t, instant)} (${instant.toString()})`
}

/** What the tool shows of a certificate, beyond what `decodeCertificate` answers. */
function describeCertificate(cert) {
  const byOid = (oid) => cert.extensions.find((ext) => ext.oid === oid)?.decoded ?? null
  const san = byOid('2.5.29.17')
  const basic = byOid('2.5.29.19')
  const spelled = new Set([
    '2.5.29.17',
    '2.5.29.15',
    '2.5.29.37',
    '2.5.29.19',
    '2.5.29.14',
    '2.5.29.35'
  ])
  return {
    ...cert,
    san: san
      ? san.names.map((name) => `${t(`tools.x509.sanType.${name.type}`)}: ${name.value}`).join('\n')
      : '',
    keyUsage: byOid('2.5.29.15')?.usages.join(', ') ?? '',
    extKeyUsage: byOid('2.5.29.37')?.usages.join(', ') ?? '',
    basic,
    ski: byOid('2.5.29.14')?.keyId ?? '',
    aki: byOid('2.5.29.35')?.keyId ?? '',
    otherExtensions: cert.extensions.filter((ext) => !spelled.has(ext.oid) || !ext.decoded)
  }
}

function validity(cert) {
  const now = Temporal.Now.instant()
  if (cert.notAfter && Temporal.Instant.compare(Temporal.Instant.from(cert.notAfter), now) <= 0) {
    return { key: 'expired', tone: 'bad' }
  }
  if (cert.notBefore && Temporal.Instant.compare(Temporal.Instant.from(cert.notBefore), now) > 0) {
    return { key: 'notYetValid', tone: 'bad' }
  }
  return { key: 'valid', tone: 'good' }
}

function publicKeyText(key) {
  if (key.size) {
    return t('tools.x509.keyBits', { algorithm: key.algorithm, bits: key.size })
  }
  if (key.curve) {
    return t('tools.x509.keyCurve', { algorithm: key.algorithm, curve: key.curve })
  }
  return key.algorithm
}

function readBlock({ label, bytes }) {
  if (!bytes) {
    return {
      label,
      bytes,
      error: t(
        label.includes('OPENSSH') ? 'tools.x509.error.openssh' : 'tools.x509.error.notBase64'
      )
    }
  }
  try {
    const root = parseDer(bytes)
    const { rows, truncated } = flattenTree(root)
    const decoded = decodeCertificate(root)
    const cert = decoded ? describeCertificate(decoded) : null
    return {
      label,
      bytes,
      error: '',
      privateKey: isPrivateKey(label, root),
      rows,
      truncated,
      cert,
      validity: cert ? validity(cert) : null,
      notBefore: cert ? formatInstant(cert.notBefore) : '',
      notAfter: cert ? formatInstant(cert.notAfter) : '',
      publicKey: cert ? publicKeyText(cert.publicKey) : '',
      basicConstraints: cert?.basic
        ? [
            cert.basic.ca ? t('tools.x509.caYes') : t('tools.x509.caNo'),
            cert.basic.pathLength === null
              ? ''
              : t('tools.x509.pathLength', { n: cert.basic.pathLength })
          ]
            .filter(Boolean)
            .join(', ')
        : ''
    }
  } catch (err) {
    if (err instanceof Asn1Error) {
      return { label, bytes, error: t(`tools.x509.error.${err.code}`, { offset: err.offset }) }
    }
    throw err
  }
}

const blocks = computed(() => splitInput(state.input).map(readBlock))

// -> Fingerprints are asynchronous; kept only if the input is still the one they were taken of
watch(
  blocks,
  async (list) => {
    const input = state.input
    const found = {}
    // -> A digest that fails leaves its fingerprints blank rather than taking the decoding down with it
    await Promise.all(
      list.map(async (block, index) => {
        if (block.cert) {
          found[index] = await fingerprints(block.bytes).catch(() => null)
        }
      })
    )
    if (state.input === input) {
      state.fingerprints = found
    }
  },
  { immediate: true }
)
</script>

<style lang="scss" scoped>
.tool-x509-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-x509-warning {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 0.9rem;
  border-radius: 4px;
  background-color: color-mix(in srgb, var(--color-warning) 14%, transparent);
  font-size: 0.875rem;
}

.tool-x509-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.06);
  font-size: 0.8rem;
  font-weight: 600;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.1);
  }

  &.is-good {
    background-color: rgba(33, 186, 69, 0.12);
    color: #1b7a34;

    .body--dark & {
      background-color: rgba(33, 186, 69, 0.2);
      color: #7ee29b;
    }
  }

  &.is-bad {
    background-color: rgba(193, 0, 21, 0.1);
    color: var(--color-negative);

    .body--dark & {
      background-color: rgba(255, 82, 82, 0.18);
      color: #ff8a8a;
    }
  }
}

.tool-x509-label {
  margin-bottom: 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}

.tool-x509-extensions {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;

    & + li {
      margin-top: 0.3rem;
    }
  }

  code {
    font-family: var(--font-mono, monospace);
    font-size: 0.8rem;
    opacity: 0.6;
  }
}

.tool-x509-tree {
  summary {
    cursor: pointer;
    font-size: 0.875rem;
    font-weight: 600;
  }
}

.tool-x509-tree-wrap {
  margin-top: 0.75rem;
  overflow-x: auto;

  table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-mono, monospace);
    font-size: 0.8rem;
  }

  th {
    padding: 0.3rem 0.5rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.12);
    font-family: inherit;
    font-weight: 600;
    text-align: start;
    white-space: nowrap;
    opacity: 0.7;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.14);
    }
  }

  td {
    padding: 0.2rem 0.5rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.05);
    vertical-align: top;
    white-space: nowrap;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.06);
    }
  }

  /* -> The one column allowed to wrap, so a long value does not push the table wide */
  td.tool-x509-value {
    min-width: 16rem;
    white-space: normal;
    word-break: break-all;
  }
}
</style>
