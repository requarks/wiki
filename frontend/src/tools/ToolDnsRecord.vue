<template>
  <div class="tool-stack">
    <w-btn-toggle
      v-model="state.mode"
      push
      no-caps
      toggle-color="primary"
      :options="modeOptions"
      :aria-label="t(`tools.dnsRecord.mode`)" />

    <!-- TXT -->
    <template v-if="state.mode === `txt`">
      <div class="tool-card">
        <div class="tool-card-title">{{ t('tools.dnsRecord.txtSplit') }}</div>
        <div class="tool-stack">
          <w-input
            v-model="state.txtValue"
            type="textarea"
            autogrow
            :rows="3"
            class="tool-dns-mono"
            :label="t(`tools.dnsRecord.txtValue`)"
            :hint="t(`tools.dnsRecord.txtValueHint`)"
            autocomplete="off" />
          <div class="text-caption opacity-70">
            {{
              t(
                'tools.dnsRecord.txtSummary',
                {
                  bytes: split.bytes.toLocaleString(locale),
                  count: split.strings.length,
                  sizes: split.strings.map((s) => s.bytes).join(' + ')
                },
                split.strings.length
              )
            }}
          </div>
          <tool-output
            :label="t(`tools.dnsRecord.txtPresentation`)"
            :value="state.txtValue ? split.presentation : ``"
            multiline />
        </div>
      </div>
      <div class="tool-card">
        <div class="tool-card-title">{{ t('tools.dnsRecord.txtJoin') }}</div>
        <div class="tool-stack">
          <w-input
            v-model="state.txtRecord"
            type="textarea"
            autogrow
            :rows="3"
            class="tool-dns-mono"
            :label="t(`tools.dnsRecord.txtRecord`)"
            :hint="t(`tools.dnsRecord.txtRecordHint`)"
            autocomplete="off" />
          <div v-if="joinError" class="tool-error">{{ joinError }}</div>
          <tool-output
            :label="t(`tools.dnsRecord.txtJoined`)"
            :value="joined.value ?? ``"
            multiline />
        </div>
      </div>
    </template>

    <!-- SPF / DMARC -->
    <template v-else-if="state.mode === `policy`">
      <div class="tool-card">
        <div class="tool-stack">
          <w-input
            v-model="state.policy"
            type="textarea"
            autogrow
            :rows="2"
            class="tool-dns-mono"
            :label="t(`tools.dnsRecord.policyRecord`)"
            :hint="t(`tools.dnsRecord.policyRecordHint`)"
            autocomplete="off" />
          <div v-if="policy.kind === `spf`" class="text-body2">
            {{
              t('tools.dnsRecord.spfLookups', {
                lookups: policy.result.lookups,
                limit: SPF_LOOKUP_LIMIT
              })
            }}
          </div>
          <ul v-if="policy.result.issues.length > 0" class="tool-dns-issues">
            <li v-for="(issue, i) of policy.result.issues" :key="i" :class="`is-${issue.level}`">
              <w-icon :name="ISSUE_ICONS[issue.level]" class="shrink-0" />
              <span>{{ issueText(issue) }}</span>
            </li>
          </ul>
          <div v-else-if="policy.kind && state.policy.trim()" class="tool-dns-ok text-body2">
            <w-icon name="la:check-circle" class="mr-1" />
            {{ t('tools.dnsRecord.noIssues') }}
          </div>
        </div>
      </div>

      <div v-if="policy.kind === `spf` && policy.result.terms.length > 0" class="tool-card">
        <div class="tool-dns-table-wrap">
          <table class="tool-dns-table">
            <thead>
              <tr>
                <th>{{ t('tools.dnsRecord.term') }}</th>
                <th>{{ t('tools.dnsRecord.result') }}</th>
                <th>{{ t('tools.dnsRecord.value') }}</th>
                <th>{{ t('tools.dnsRecord.lookup') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(term, i) of policy.result.terms" :key="i">
                <td class="is-mono">{{ term.name ?? term.text }}</td>
                <td>
                  {{
                    term.qualifier
                      ? t(`tools.dnsRecord.qualifier.${term.qualifier}`)
                      : t(`tools.dnsRecord.termType.${term.type}`)
                  }}
                </td>
                <td class="is-mono">{{ term.value }}</td>
                <td>
                  <w-icon v-if="term.lookup" name="la:check" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-if="policy.kind === `dmarc` && policy.result.tags.length > 0" class="tool-card">
        <div class="tool-dns-table-wrap">
          <table class="tool-dns-table">
            <thead>
              <tr>
                <th>{{ t('tools.dnsRecord.tag') }}</th>
                <th>{{ t('tools.dnsRecord.value') }}</th>
                <th>{{ t('tools.dnsRecord.meaning') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(tag, i) of policy.result.tags" :key="i">
                <td class="is-mono">{{ tag.name }}</td>
                <td class="is-mono">{{ tag.value }}</td>
                <td>
                  {{
                    tag.known
                      ? t(`tools.dnsRecord.dmarcTag.${tag.name}`)
                      : t('tools.dnsRecord.dmarcTag.unknown')
                  }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="tool-card">
        <div class="tool-card-title">{{ t('tools.dnsRecord.dmarcBuilder') }}</div>
        <div class="tool-grid">
          <w-input
            v-model="state.dmarc.domain"
            :label="t(`tools.dnsRecord.domain`)"
            placeholder="example.com"
            autocomplete="off" />
          <w-select
            v-model="state.dmarc.p"
            emit-value
            map-options
            :options="policyOptions"
            :label="t(`tools.dnsRecord.dmarcTag.p`)" />
          <w-select
            v-model="state.dmarc.sp"
            emit-value
            map-options
            :options="subdomainOptions"
            :label="t(`tools.dnsRecord.dmarcTag.sp`)" />
          <w-input
            v-model="state.dmarc.pct"
            type="number"
            :min="0"
            :max="100"
            :label="t(`tools.dnsRecord.dmarcTag.pct`)" />
          <w-input
            v-model="state.dmarc.rua"
            :label="t(`tools.dnsRecord.dmarcTag.rua`)"
            :hint="t(`tools.dnsRecord.addressesHint`)"
            autocomplete="off" />
          <w-input
            v-model="state.dmarc.ruf"
            :label="t(`tools.dnsRecord.dmarcTag.ruf`)"
            :hint="t(`tools.dnsRecord.addressesHint`)"
            autocomplete="off" />
          <w-select
            v-model="state.dmarc.adkim"
            emit-value
            map-options
            :options="alignmentOptions"
            :label="t(`tools.dnsRecord.dmarcTag.adkim`)" />
          <w-select
            v-model="state.dmarc.aspf"
            emit-value
            map-options
            :options="alignmentOptions"
            :label="t(`tools.dnsRecord.dmarcTag.aspf`)" />
          <w-select
            v-model="state.dmarc.fo"
            multiple
            use-chips
            emit-value
            map-options
            :options="failureOptions"
            :label="t(`tools.dnsRecord.dmarcTag.fo`)" />
          <w-input
            v-model="state.dmarc.ri"
            type="number"
            :min="0"
            :label="t(`tools.dnsRecord.dmarcTag.ri`)" />
        </div>
        <div class="tool-stack mt-4">
          <tool-output :label="t(`tools.dnsRecord.dmarcOwner`)" :value="dmarcOwner" />
          <tool-output :label="t(`tools.dnsRecord.dmarcRecord`)" :value="dmarcRecord" multiline />
        </div>
      </div>
    </template>

    <!-- DS -->
    <template v-else>
      <div class="tool-card">
        <div class="tool-stack">
          <w-input
            v-model="state.owner"
            :label="t(`tools.dnsRecord.owner`)"
            :hint="t(`tools.dnsRecord.ownerHint`)"
            placeholder="example.com."
            autocomplete="off" />
          <w-input
            v-model="state.dnskey"
            type="textarea"
            autogrow
            :rows="3"
            class="tool-dns-mono"
            :label="t(`tools.dnsRecord.dnskey`)"
            :hint="t(`tools.dnsRecord.dnskeyHint`)"
            autocomplete="off" />
          <div v-if="dsError" class="tool-error">{{ dsError }}</div>
          <ul v-if="dsNotes.length > 0" class="tool-dns-issues">
            <li v-for="note of dsNotes" :key="note.code" :class="`is-${note.level}`">
              <w-icon :name="ISSUE_ICONS[note.level]" class="shrink-0" />
              <span>{{ t(`tools.dnsRecord.issue.${note.code}`) }}</span>
            </li>
          </ul>
        </div>
      </div>
      <div class="tool-card">
        <div class="tool-grid">
          <tool-output :label="t(`tools.dnsRecord.keyTag`)" :value="dsInfo.keyTag" />
          <tool-output :label="t(`tools.dnsRecord.algorithm`)" :value="dsInfo.algorithm" />
          <tool-output :label="t(`tools.dnsRecord.flags`)" :value="dsInfo.flags" :mono="false" />
          <tool-output :label="t(`tools.dnsRecord.ownerUsed`)" :value="dsInfo.owner" />
        </div>
        <div class="tool-stack mt-4">
          <tool-output
            v-for="ds of state.ds"
            :key="ds.type"
            :label="t(`tools.dnsRecord.dsRecord`, { type: ds.type, name: ds.name })"
            :value="ds.record"
            multiline />
          <div class="text-caption opacity-70">{{ t('tools.dnsRecord.dsDigestNote') }}</div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  DNSSEC_ALGORITHMS,
  SPF_LOOKUP_LIMIT,
  buildDmarc,
  dsRecords,
  joinTxt,
  keyTag,
  nameToWire,
  parseDmarc,
  parseDnskey,
  parseSpf,
  splitTxt
} from './dns'

import ToolOutput from './ToolOutput.vue'

/**
 * DNS record helper, three tools in one, all worked out from what is pasted and nothing looked up:
 *
 * - TXT: a long value cut into the 255-byte character-strings a TXT record is made of, and a record's
 *   strings joined back into its value
 * - SPF and DMARC: a record checked term by term, and a DMARC record built from a form
 * - DS: the key tag and DS records of a DNSKEY, for handing to the parent zone
 */

const ISSUE_ICONS = {
  error: 'la:times-circle',
  warning: 'la:exclamation-triangle',
  info: 'la:info-circle'
}

const { t, locale } = useI18n()

const state = reactive({
  mode: 'txt',
  txtValue: `v=DKIM1; k=rsa; p=${'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA'.repeat(8)}`,
  txtRecord: 'example.com. 300 IN TXT "v=spf1 include:_spf.example.net" " -all"',
  policy: 'v=spf1 ip4:192.0.2.0/24 ip6:2001:db8::/32 mx include:_spf.example.net ~all',
  dmarc: {
    domain: '',
    p: 'quarantine',
    sp: '',
    pct: '100',
    rua: '',
    ruf: '',
    adkim: 'r',
    aspf: 'r',
    fo: ['0'],
    ri: '86400'
  },
  owner: '',
  dnskey: '',
  /** The DS records of the key pasted, worked out asynchronously by WebCrypto. */
  ds: []
})

const modeOptions = computed(() => [
  { label: t('tools.dnsRecord.modes.txt'), value: 'txt' },
  { label: t('tools.dnsRecord.modes.policy'), value: 'policy' },
  { label: t('tools.dnsRecord.modes.ds'), value: 'ds' }
])

const policyOptions = computed(() =>
  ['none', 'quarantine', 'reject'].map((value) => ({
    label: t(`tools.dnsRecord.policies.${value}`),
    value
  }))
)

const subdomainOptions = computed(() => [
  { label: t('tools.dnsRecord.policies.same'), value: '' },
  ...policyOptions.value
])

const alignmentOptions = computed(() => [
  { label: t('tools.dnsRecord.alignment.r'), value: 'r' },
  { label: t('tools.dnsRecord.alignment.s'), value: 's' }
])

const failureOptions = computed(() =>
  ['0', '1', 'd', 's'].map((value) => ({ label: t(`tools.dnsRecord.fo.${value}`), value }))
)

// TXT

const split = computed(() => splitTxt(state.txtValue))

const joined = computed(() => (state.txtRecord.trim() ? joinTxt(state.txtRecord) : {}))

const joinError = computed(() =>
  joined.value.error ? t(`tools.dnsRecord.issue.${joined.value.error}`) : ''
)

// SPF / DMARC

/** The record pasted, read as whichever of the two its version tag says it is. */
const policy = computed(() => {
  const text = state.policy.trim()
  if (/^v=dmarc1\b/i.test(text)) {
    return { kind: 'dmarc', result: parseDmarc(text) }
  }
  if (/^v=spf1\b/i.test(text)) {
    return { kind: 'spf', result: parseSpf(text) }
  }
  return {
    kind: null,
    result: { issues: text ? [{ level: 'error', code: 'unknownRecord' }] : [] }
  }
})

function issueText(issue) {
  return t(`tools.dnsRecord.issue.${issue.code}`, {
    term: issue.term ?? '',
    limit: SPF_LOOKUP_LIMIT
  })
}

const dmarcRecord = computed(() => buildDmarc(state.dmarc))

const dmarcOwner = computed(() => {
  const domain = state.dmarc.domain.trim().replace(/\.$/, '')
  return domain ? `_dmarc.${domain}.` : ''
})

// DS

const dnskey = computed(() => (state.dnskey.trim() ? parseDnskey(state.dnskey) : null))

/** The name the DS is for: the one typed, else the owner of a whole record pasted. */
const dsOwner = computed(() => state.owner.trim() || dnskey.value?.owner || '')

const dsError = computed(() => {
  if (dnskey.value?.error) {
    return t(`tools.dnsRecord.issue.${dnskey.value.error}`)
  }
  if (dnskey.value && !dsOwner.value) {
    return t('tools.dnsRecord.issue.noOwner')
  }
  if (dsOwner.value && !nameToWire(dsOwner.value)) {
    return t('tools.dnsRecord.issue.badOwner')
  }
  return ''
})

/** A usable key and owner, or null. */
const dsInput = computed(() =>
  dnskey.value && !dnskey.value.error && !dsError.value ? dnskey.value : null
)

const dsNotes = computed(() => {
  const key = dsInput.value
  if (!key) {
    return []
  }
  const notes = []
  if (key.protocol !== 3) {
    notes.push({ level: 'error', code: 'protocol' })
  }
  // -> Bit 7 is the zone key flag, without which no DS may point at the key; bit 15 is SEP
  if (!(key.flags & 0x0100)) {
    notes.push({ level: 'error', code: 'notZoneKey' })
  } else if (!(key.flags & 0x0001)) {
    notes.push({ level: 'info', code: 'notSep' })
  }
  if (!DNSSEC_ALGORITHMS[key.algorithm]) {
    notes.push({ level: 'warning', code: 'unknownAlgorithm' })
  }
  return notes
})

const dsInfo = computed(() => {
  const key = dsInput.value
  if (!key) {
    return {}
  }
  const flags = [key.flags & 0x0100 ? t('tools.dnsRecord.zoneKey') : null]
  if (key.flags & 0x0001) {
    flags.push(t('tools.dnsRecord.sep'))
  }
  return {
    keyTag: String(keyTag(key)),
    algorithm: `${key.algorithm} (${DNSSEC_ALGORITHMS[key.algorithm] ?? '?'})`,
    flags: `${key.flags}${flags.some(Boolean) ? ` — ${flags.filter(Boolean).join(', ')}` : ''}`,
    owner: dsOwner.value
  }
})

/*
  WebCrypto's digests are asynchronous, so the DS records are a watch rather than a computed -- and
  `run` keeps a slow answer for an older key from landing over a newer one.
*/
let run = 0
watch(
  [dsInput, dsOwner],
  async ([key, owner]) => {
    const mine = ++run
    if (!key) {
      state.ds = []
      return
    }
    // -> A digest that fails leaves the DS records empty rather than as an unhandled rejection
    const records = await dsRecords(owner, key).catch(() => [])
    if (mine === run) {
      state.ds = records
    }
  },
  { immediate: true }
)
</script>

<style lang="scss" scoped>
.tool-dns-mono :deep(textarea) {
  font-family: var(--font-mono, monospace);
}

.tool-dns-issues {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.875rem;

  li {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;

    & + li {
      margin-top: 0.35rem;
    }

    .w-icon {
      margin-top: 0.15rem;
    }
  }

  .is-error {
    color: var(--color-negative);
  }

  .is-warning > .w-icon {
    color: $warning;
  }

  .is-info > .w-icon {
    opacity: 0.6;
  }
}

.tool-dns-ok {
  display: flex;
  align-items: center;
  color: var(--color-positive);
}

.tool-dns-table-wrap {
  overflow-x: auto;
}

.tool-dns-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;

  th,
  td {
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid rgba(0, 0, 0, 0.08);
    text-align: left;
    vertical-align: top;

    .body--dark & {
      border-bottom-color: rgba(255, 255, 255, 0.1);
    }
  }

  th {
    font-size: 0.75rem;
    font-weight: 600;
    opacity: 0.6;
    white-space: nowrap;
  }

  .is-mono {
    font-family: var(--font-mono, monospace);
    word-break: break-all;
  }
}
</style>
