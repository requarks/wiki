<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.kind"
          push
          no-caps
          toggle-color="primary"
          :options="kindOptions"
          :aria-label="t(`tools.qrCode.kind`)" />

        <w-input
          v-if="state.kind === `text`"
          v-model="state.text"
          type="textarea"
          autogrow
          :rows="3"
          :label="t(`tools.qrCode.text`)"
          :hint="t(`tools.qrCode.textHint`)"
          autocomplete="off" />

        <template v-else-if="state.kind === `wifi`">
          <div class="tool-grid">
            <w-input v-model="state.wifi.ssid" :label="t(`tools.qrCode.ssid`)" autocomplete="off" />
            <w-select
              v-model="state.wifi.security"
              emit-value
              map-options
              :options="securityOptions"
              :label="t(`tools.qrCode.security`)" />
            <w-input
              v-if="state.wifi.security !== `nopass`"
              v-model="state.wifi.password"
              :label="t(`tools.qrCode.password`)"
              autocomplete="off" />
            <w-toggle v-model="state.wifi.hidden" dense :label="t(`tools.qrCode.hidden`)" />
          </div>
          <div class="text-caption opacity-70">{{ t('tools.qrCode.wifiHint') }}</div>
        </template>

        <div v-else class="tool-grid">
          <w-input
            v-model="state.contact.firstName"
            :label="t(`tools.qrCode.firstName`)"
            autocomplete="off" />
          <w-input
            v-model="state.contact.lastName"
            :label="t(`tools.qrCode.lastName`)"
            autocomplete="off" />
          <w-input v-model="state.contact.org" :label="t(`tools.qrCode.org`)" autocomplete="off" />
          <w-input
            v-model="state.contact.phone"
            :label="t(`tools.qrCode.phone`)"
            autocomplete="off" />
          <w-input
            v-model="state.contact.email"
            :label="t(`tools.qrCode.email`)"
            autocomplete="off" />
          <w-input v-model="state.contact.url" :label="t(`tools.qrCode.url`)" autocomplete="off" />
        </div>

        <!-- -> What the camera will read, for the two kinds whose text the reader did not type -->
        <tool-output
          v-if="state.kind !== `text`"
          multiline
          :label="t(`tools.qrCode.payload`)"
          :value="payload" />
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-qr">
        <div class="tool-qr-preview">
          <svg
            v-if="qr"
            class="tool-qr-svg"
            :viewBox="`0 0 ${qr.size} ${qr.size}`"
            shape-rendering="crispEdges"
            role="img"
            :aria-label="t(`tools.qrCode.preview`)">
            <rect :width="qr.size" :height="qr.size" :fill="light" />
            <path :d="path" :fill="dark" />
          </svg>
          <div v-else class="tool-qr-empty">
            <w-icon name="la:qrcode" size="64px" />
          </div>
        </div>

        <div class="tool-stack">
          <w-select
            v-model="state.ecc"
            emit-value
            map-options
            :options="eccOptions"
            :label="t(`tools.qrCode.ecc`)" />
          <div class="tool-grid">
            <w-input
              v-model.number="state.border"
              type="number"
              :min="0"
              :max="16"
              :label="t(`tools.qrCode.border`)"
              :hint="t(`tools.qrCode.borderHint`)" />
            <w-input
              v-model.number="state.pixels"
              type="number"
              :min="64"
              :max="4096"
              :label="t(`tools.qrCode.pixels`)"
              :hint="pixelsHint" />
          </div>
          <div class="tool-row">
            <w-btn no-caps unelevated class="tool-qr-swatch" :style="{ backgroundColor: dark }">
              <span :style="{ color: light }">{{ t('tools.qrCode.dark') }}</span>
              <w-menu><w-color-picker v-model="state.dark" /></w-menu>
            </w-btn>
            <w-btn no-caps unelevated class="tool-qr-swatch" :style="{ backgroundColor: light }">
              <span :style="{ color: dark }">{{ t('tools.qrCode.light') }}</span>
              <w-menu><w-color-picker v-model="state.light" /></w-menu>
            </w-btn>
          </div>
          <div v-if="colorWarning" class="tool-error">{{ colorWarning }}</div>

          <div v-if="error" class="tool-error">{{ error }}</div>
          <div v-else-if="qr" class="text-caption opacity-70">
            {{
              t('tools.qrCode.info', { version: qr.version, modules: qr.size - 2 * border, bytes })
            }}
          </div>

          <div class="tool-row">
            <w-btn
              unelevated
              no-caps
              color="primary"
              icon="la:download"
              :disable="!qr"
              :label="t(`tools.qrCode.downloadPng`)"
              @click="downloadPng" />
            <w-btn
              flat
              no-caps
              color="primary"
              icon="la:download"
              :disable="!qr"
              :label="t(`tools.qrCode.downloadSvg`)"
              @click="downloadSvg" />
            <w-btn
              flat
              no-caps
              color="primary"
              icon="la:image"
              :disable="!qr"
              :label="t(`tools.qrCode.copyImage`)"
              @click="copyImage" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { encode } from 'uqr'

import { notify } from '@/composables/notify'

import {
  contactPayload,
  contrastRatio,
  isInverted,
  modulePath,
  pngBlob,
  pngPixels,
  safeColor,
  svgMarkup,
  wifiPayload
} from './qrcode'

import ToolOutput from './ToolOutput.vue'

/**
 * QR code generator: text or a link, a Wi-Fi network, or a contact card, drawn as a QR code to
 * download as PNG or SVG, or copy as an image.
 *
 * Encoded by `uqr`, the library the QR code block uses, entirely in the browser. The preview is drawn
 * from the module grid as plain SVG markup (`qrcode.js`), never from an HTML string.
 */

const { t } = useI18n()

const state = reactive({
  /** `text`, `wifi` or `contact`. */
  kind: 'text',
  text: 'https://example.com/',
  wifi: { ssid: '', password: '', security: 'WPA', hidden: false },
  contact: { firstName: '', lastName: '', org: '', phone: '', email: '', url: '' },
  /** M by default: a quarter of the size of H for the same text, and still survives a smudge. */
  ecc: 'M',
  /** The quiet zone, in modules. The standard asks for four. */
  border: 4,
  pixels: 512,
  dark: '#000000',
  light: '#ffffff'
})

const kindOptions = computed(() => [
  { label: t('tools.qrCode.kinds.text'), value: 'text' },
  { label: t('tools.qrCode.kinds.wifi'), value: 'wifi' },
  { label: t('tools.qrCode.kinds.contact'), value: 'contact' }
])

const securityOptions = computed(() => [
  { label: 'WPA / WPA2 / WPA3', value: 'WPA' },
  { label: 'WEP', value: 'WEP' },
  { label: t('tools.qrCode.open'), value: 'nopass' }
])

const eccOptions = computed(() =>
  ['L', 'M', 'Q', 'H'].map((level) => ({
    label: t(`tools.qrCode.eccLevels.${level}`),
    value: level
  }))
)

const dark = computed(() => safeColor(state.dark, '#000000'))
const light = computed(() => safeColor(state.light, '#ffffff'))

/** Held to 0–16 modules: a typed number may be anything, or empty. */
const border = computed(() => Math.min(16, Math.max(0, Number.parseInt(state.border, 10) || 0)))

const payload = computed(() => {
  switch (state.kind) {
    case 'wifi':
      return wifiPayload(state.wifi)
    case 'contact':
      return contactPayload(state.contact)
    default:
      return state.text
  }
})

const bytes = computed(() => new TextEncoder().encode(payload.value).length)

/** The code, or null with nothing to encode or too much for the largest QR code at this level. */
const encoded = computed(() => {
  if (!payload.value) {
    return { qr: null }
  }
  try {
    return { qr: encode(payload.value, { ecc: state.ecc, border: border.value }) }
  } catch {
    return { qr: null, tooLong: true }
  }
})

const qr = computed(() => encoded.value.qr)

const path = computed(() => (qr.value ? modulePath(qr.value.data) : ''))

const error = computed(() =>
  encoded.value.tooLong ? t('tools.qrCode.tooLong', { bytes: bytes.value }) : ''
)

const colorWarning = computed(() => {
  if (isInverted(dark.value, light.value)) {
    return t('tools.qrCode.inverted')
  }
  return contrastRatio(dark.value, light.value) < 4 ? t('tools.qrCode.lowContrast') : ''
})

const pixels = computed(() =>
  Math.min(4096, Math.max(64, Number.parseInt(state.pixels, 10) || 512))
)

/** The PNG's real size: whole pixels per module, so it may come out a little under what was asked. */
const pixelsHint = computed(() =>
  qr.value
    ? t('tools.qrCode.pixelsHint', { pixels: pngPixels(qr.value, pixels.value) })
    : t('tools.qrCode.pixelsHintEmpty')
)

const drawing = computed(() => ({ dark: dark.value, light: light.value, pixels: pixels.value }))

function save(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

async function downloadPng() {
  try {
    save(await pngBlob(qr.value, drawing.value), 'qrcode.png')
  } catch {
    notify({ type: 'negative', message: t('tools.qrCode.imageFailed') })
  }
}

function downloadSvg() {
  save(new Blob([svgMarkup(qr.value, drawing.value)], { type: 'image/svg+xml' }), 'qrcode.svg')
}

async function copyImage() {
  try {
    // -> The promise itself goes in the item, so Safari still counts the copy as part of the click
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': pngBlob(qr.value, drawing.value) })
    ])
    notify({ type: 'positive', message: t('tools.copied') })
  } catch {
    // -> No async clipboard on a plain-http origin, nor image support in every browser
    notify({ type: 'negative', message: t('tools.qrCode.copyImageFailed') })
  }
}
</script>

<style lang="scss" scoped>
.tool-qr {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.5rem;
  align-items: start;

  @container (min-width: 640px) {
    grid-template-columns: 260px minmax(0, 1fr);
  }
}

.tool-qr-preview {
  display: flex;
  justify-content: center;
}

.tool-qr-svg {
  width: 100%;
  max-width: 260px;
  height: auto;
  border-radius: 4px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.12);
}

.tool-qr-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-width: 260px;
  aspect-ratio: 1;
  border: 1px dashed rgba(0, 0, 0, 0.2);
  border-radius: 4px;
  opacity: 0.4;

  .body--dark & {
    border-color: rgba(255, 255, 255, 0.25);
  }
}

.tool-qr-swatch {
  min-width: 120px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.2);

  /* -> A black swatch on the dark card has no edge without a light ring */
  .body--dark & {
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3);
  }
}
</style>
