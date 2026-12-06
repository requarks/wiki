<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-grid">
        <w-input
          v-model="state.input"
          :label="t(`tools.ipv4Subnet.address`)"
          :hint="t(`tools.ipv4Subnet.addressHint`)"
          autocomplete="off" />
        <!--
          -> One prefix either way: the one written after the address when there is one, else this.
             Picking here rewrites what was written, so the two never disagree.
        -->
        <w-select
          :model-value="prefix"
          emit-value
          map-options
          :options="prefixOptions"
          :label="t(`tools.ipv4Subnet.netmask`)"
          @update:model-value="setPrefix" />
      </div>
      <div v-if="error" class="tool-error mt-3">{{ error }}</div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output :label="t(`tools.ipv4Subnet.cidr`)" :value="out.cidr" />
        <tool-output :label="t(`tools.ipv4Subnet.hostRange`)" :value="out.hostRange" />
        <tool-output :label="t(`tools.ipv4Subnet.network`)" :value="out.network" />
        <tool-output
          :label="t(`tools.ipv4Subnet.broadcast`)"
          :value="out.broadcast"
          :placeholder="subnet ? t(`tools.ipv4Subnet.noBroadcast`) : `—`" />
        <tool-output :label="t(`tools.ipv4Subnet.firstHost`)" :value="out.first" />
        <tool-output :label="t(`tools.ipv4Subnet.lastHost`)" :value="out.last" />
        <tool-output :label="t(`tools.ipv4Subnet.netmask`)" :value="out.mask" />
        <tool-output :label="t(`tools.ipv4Subnet.wildcard`)" :value="out.wildcard" />
        <tool-output :label="t(`tools.ipv4Subnet.hosts`)" :value="out.hosts" />
        <tool-output :label="t(`tools.ipv4Subnet.total`)" :value="out.total" />
        <tool-output :label="t(`tools.ipv4Subnet.kind`)" :value="out.kind" :mono="false" />
        <tool-output :label="t(`tools.ipv4Subnet.class`)" :value="out.class" :mono="false" />
      </div>
    </div>

    <div v-if="subnet" class="tool-card">
      <div class="tool-card-title">{{ t('tools.ipv4Subnet.binary') }}</div>
      <!-- -> The network's bits in the accent colour, the host's dimmed, so the boundary shows -->
      <div class="tool-subnet-bits">
        <template v-for="row of bitRows" :key="row.key">
          <div class="tool-subnet-bits-label">{{ row.label }}</div>
          <code class="tool-subnet-bits-value">
            <span class="tool-subnet-bits-net">{{ row.net }}</span>
            <span class="tool-subnet-bits-host">{{ row.host }}</span>
          </code>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  addressClass,
  addressKind,
  parseDotted,
  parsePrefix,
  prefixToMask,
  subnetOf,
  toBinary,
  toDotted
} from './ipv4'

import ToolOutput from './ToolOutput.vue'

/**
 * IPv4 subnet calculator: an address and a prefix, and everything about the subnet they make -- its
 * network and broadcast addresses, the hosts in it, its masks, and what kind of address it is.
 *
 * The prefix may be written after the address, as a length or a netmask, or picked from the list.
 */

const { t, locale } = useI18n()

const state = reactive({
  input: '192.168.1.10/24',
  /** The prefix used while the address is written without one. */
  prefix: 24
})

const prefixOptions = Array.from({ length: 33 }, (_, prefix) => ({
  label: `/${prefix} (${toDotted(prefixToMask(prefix))})`,
  value: prefix
}))

/**
 * The address, and the prefix written after it by a slash or a space. A slash with nothing after it
 * yet is no prefix, so that typing one does not flag the address as wrong on the way.
 */
const parsed = computed(() => {
  const match = /^\s*([^/\s]+)\s*(?:\/\s*(\S*)|\s(\S+))\s*$/.exec(state.input)
  const suffix = match ? (match[2] ?? match[3]) : ''
  return {
    address: parseDotted(match ? match[1] : state.input),
    hasSuffix: suffix !== '',
    written: suffix ? parsePrefix(suffix) : null
  }
})

const prefix = computed(() => (parsed.value.hasSuffix ? parsed.value.written : state.prefix))

const error = computed(() => {
  if (!state.input.trim()) {
    return ''
  }
  if (parsed.value.address === null) {
    return t('tools.ipv4Subnet.invalidAddress')
  }
  return prefix.value === null ? t('tools.ipv4Subnet.invalidPrefix') : ''
})

const subnet = computed(() =>
  parsed.value.address === null || prefix.value === null
    ? null
    : subnetOf(parsed.value.address, prefix.value)
)

const out = computed(() => {
  const s = subnet.value
  if (!s) {
    return {}
  }
  const count = (n) => n.toLocaleString(locale.value)
  return {
    cidr: `${toDotted(s.network)}/${s.prefix}`,
    hostRange: `${toDotted(s.first)} – ${toDotted(s.last)}`,
    network: toDotted(s.network),
    broadcast: s.broadcast === null ? '' : toDotted(s.broadcast),
    first: toDotted(s.first),
    last: toDotted(s.last),
    mask: toDotted(s.mask),
    wildcard: toDotted(s.wildcard),
    hosts: count(s.hosts),
    total: count(s.size),
    kind: t(`tools.ipv4.kind.${addressKind(parsed.value.address)}`),
    class: t('tools.ipv4Subnet.classValue', { name: addressClass(parsed.value.address) })
  }
})

/** Each value's bits, split where the prefix ends -- after the dot, where it falls on an octet. */
const bitRows = computed(() => {
  const s = subnet.value
  const at = s.prefix + Math.floor(s.prefix / 8)
  return [
    { key: 'address', label: t('tools.ipv4Subnet.address'), value: parsed.value.address },
    { key: 'mask', label: t('tools.ipv4Subnet.netmask'), value: s.mask },
    { key: 'network', label: t('tools.ipv4Subnet.network'), value: s.network }
  ].map((row) => {
    const bits = toBinary(row.value)
    return { key: row.key, label: row.label, net: bits.slice(0, at), host: bits.slice(at) }
  })
})

function setPrefix(value) {
  if (parsed.value.hasSuffix) {
    state.input = `${state.input.replace(/\s*(?:\/\s*\S*|\s\S+)\s*$/, '')}/${value}`
  } else {
    state.prefix = value
  }
}
</script>

<style lang="scss" scoped>
.tool-subnet-bits {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 0.5rem 1rem;
  align-items: baseline;
}

.tool-subnet-bits-label {
  font-size: 0.8rem;
  opacity: 0.7;
}

.tool-subnet-bits-value {
  font-family: var(--font-mono, monospace);
  font-size: 0.9rem;
  word-break: break-all;
}

.tool-subnet-bits-net {
  color: $primary;

  .body--dark & {
    color: var(--color-primary-light);
  }
}

.tool-subnet-bits-host {
  opacity: 0.55;
}
</style>
