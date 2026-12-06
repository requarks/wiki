<template>
  <div class="tool-stack">
    <div class="tool-card">
      <w-input
        v-model="state.input"
        :label="t(`tools.ipv6.address`)"
        :hint="t(`tools.ipv6.addressHint`)"
        autocomplete="off" />
      <div v-if="error" class="tool-error mt-3">{{ error }}</div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.ipv6.addressSection') }}</div>
      <div class="tool-grid">
        <tool-output :label="t(`tools.ipv6.canonical`)" :value="out.canonical" />
        <tool-output :label="t(`tools.ipv6.expanded`)" :value="out.expanded" />
        <tool-output :label="t(`tools.ipv6.kind`)" :value="out.kind" :mono="false" />
        <tool-output :label="t(`tools.ipv6.embedded`)" :value="out.embedded" :mono="false" />
      </div>
      <div class="tool-stack mt-4">
        <tool-output :label="t(`tools.ipv6.reverse`)" :value="out.reverse" />
        <tool-output :label="t(`tools.ipv6.binary`)" :value="out.binary" multiline />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.ipv6.prefixSection') }}</div>
      <div class="tool-grid">
        <tool-output :label="t(`tools.ipv6.cidr`)" :value="out.cidr" />
        <tool-output :label="t(`tools.ipv6.range`)" :value="out.range" />
        <tool-output :label="t(`tools.ipv6.network`)" :value="out.network" />
        <tool-output :label="t(`tools.ipv6.last`)" :value="out.last" />
        <tool-output :label="t(`tools.ipv6.count`)" :value="out.count" />
        <tool-output :label="t(`tools.ipv6.slash64s`)" :value="out.slash64s" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.ipv6.eui64Section') }}</div>
      <div class="tool-grid">
        <div class="tool-stack">
          <w-input
            v-model="state.mac"
            :label="t(`tools.ipv6.mac`)"
            :hint="t(`tools.ipv6.macHint`)"
            autocomplete="off" />
          <div v-if="state.mac.trim() && !eui.fromMac" class="tool-error">
            {{ t('tools.ipv6.invalidMac') }}
          </div>
          <tool-output :label="t(`tools.ipv6.interfaceId`)" :value="eui.fromMac?.iid" />
          <tool-output :label="t(`tools.ipv6.linkLocal`)" :value="eui.fromMac?.linkLocal" />
        </div>
        <div class="tool-stack">
          <w-input
            v-model="state.iid"
            :label="t(`tools.ipv6.interfaceIdInput`)"
            :hint="t(`tools.ipv6.interfaceIdHint`)"
            autocomplete="off" />
          <div v-if="eui.toMacError" class="tool-error">{{ eui.toMacError }}</div>
          <tool-output :label="t(`tools.ipv6.macOut`)" :value="eui.toMac" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  addressKind,
  formatInterfaceId,
  formatMac,
  interfaceIdToMac,
  linkLocalFor,
  macToInterfaceId,
  parseInterfaceId,
  parseIpv6,
  parseMac,
  parsePrefix,
  subnetOf,
  toBinary,
  toCanonical,
  toExpanded,
  toReverse
} from './ipv6'

import ToolOutput from './ToolOutput.vue'

/**
 * IPv6 address tool: an address, and its RFC 5952 and expanded forms, what kind of address it is and
 * any IPv4 address it carries, its reverse name; the block it sits in at its prefix; and modified
 * EUI-64 both ways, between a MAC address and an interface identifier.
 *
 * The prefix is written after the address, and is /64 -- one LAN -- when it is not.
 */

const DEFAULT_PREFIX = 64

const { t, locale } = useI18n()

const state = reactive({
  input: '2001:db8:abcd:12::1/48',
  mac: '00:11:22:33:44:55',
  iid: 'fe80::211:22ff:fe33:4455'
})

const parsed = computed(() => {
  // -> A zone index (`%eth0`) names an interface on this host, and is no part of the address
  const [text, suffix] = state.input
    .trim()
    .replace(/%[^/]*/, '')
    .split('/')
  return {
    address: parseIpv6(text ?? ''),
    prefix: suffix === undefined ? DEFAULT_PREFIX : parsePrefix(suffix)
  }
})

const error = computed(() => {
  if (!state.input.trim()) {
    return ''
  }
  if (parsed.value.address === null) {
    return t('tools.ipv6.invalidAddress')
  }
  return parsed.value.prefix === null ? t('tools.ipv6.invalidPrefix') : ''
})

/** What an address carries, in words: an embedded IPv4 address, a Teredo pair, a multicast scope. */
function carried(kind) {
  if (kind.teredoServer) {
    return t('tools.ipv6.teredo', { server: kind.teredoServer, client: kind.teredoClient })
  }
  if (kind.ipv4) {
    return kind.ipv4
  }
  if (kind.scope) {
    return t('tools.ipv6.scope', { scope: t(`tools.ipv6.scopes.${kind.scope}`) })
  }
  return ''
}

const out = computed(() => {
  const { address, prefix } = parsed.value
  if (address === null) {
    return {}
  }
  const kind = addressKind(address)
  const result = {
    canonical: toCanonical(address),
    expanded: toExpanded(address),
    kind: t(`tools.ipv6.kinds.${kind.kind}`),
    embedded: carried(kind),
    reverse: toReverse(address),
    binary: toBinary(address)
  }
  if (prefix === null) {
    return result
  }
  const block = subnetOf(address, prefix)
  return {
    ...result,
    cidr: `${toCanonical(block.network)}/${prefix}`,
    range: `${toCanonical(block.network)} – ${toCanonical(block.last)}`,
    network: toCanonical(block.network),
    last: toCanonical(block.last),
    count: t('tools.ipv6.countValue', {
      count: block.size.toLocaleString(locale.value),
      power: 128 - prefix
    }),
    slash64s: block.slash64s === null ? '' : block.slash64s.toLocaleString(locale.value)
  }
})

const eui = computed(() => {
  const mac = parseMac(state.mac)
  const result = {
    fromMac: mac
      ? {
          iid: formatInterfaceId(macToInterfaceId(mac)),
          linkLocal: toCanonical(linkLocalFor(macToInterfaceId(mac)))
        }
      : null,
    toMac: '',
    toMacError: ''
  }
  if (state.iid.trim()) {
    const iid = parseInterfaceId(state.iid)
    const back = iid === null ? null : interfaceIdToMac(iid)
    if (iid === null) {
      result.toMacError = t('tools.ipv6.invalidInterfaceId')
    } else if (!back) {
      result.toMacError = t('tools.ipv6.notEui64')
    } else {
      result.toMac = formatMac(back)
    }
  }
  return result
})
</script>
