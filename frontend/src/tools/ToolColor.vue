<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-color-input">
        <div class="tool-color-swatch" :aria-hidden="true">
          <div class="tool-color-swatch-fill" :style="{ backgroundColor: swatchColor }" />
          <!-- -> The browser's own picker, laid over the swatch so that clicking the swatch opens it -->
          <input
            type="color"
            class="tool-color-picker"
            :value="pickerValue"
            :aria-label="t(`tools.color.picker`)"
            :title="t(`tools.color.picker`)"
            @input="onPick" />
        </div>
        <div class="min-w-0 flex-1">
          <w-input
            v-model="state.input"
            :label="t(`tools.color.input`)"
            :hint="t(`tools.color.inputHint`)"
            autocomplete="off" />
        </div>
      </div>
      <div v-if="state.input.trim() && !color" class="tool-error mt-2">
        {{ t('tools.color.invalid') }}
      </div>
      <div v-else-if="color && color.inGamut === false" class="tool-color-warning mt-2">
        <w-icon name="la:exclamation-triangle" size="xs" class="mr-1" />
        {{ t('tools.color.outOfGamut') }}
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output label="HEX" :value="out.hex" />
        <tool-output
          v-if="color && color.a < 1"
          :label="t(`tools.color.hexAlpha`)"
          :value="out.hexAlpha" />
        <tool-output label="RGB" :value="out.rgb" />
        <tool-output label="HSL" :value="out.hsl" />
        <tool-output label="HWB" :value="out.hwb" />
        <tool-output label="CMYK" :value="out.cmyk" />
        <tool-output label="OKLCH" :value="out.oklch" />
        <tool-output v-if="out.names" :label="t(`tools.color.named`)" :value="out.names" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  formatCmyk,
  formatHex,
  formatHexAlpha,
  formatHsl,
  formatHwb,
  formatOklch,
  formatRgb,
  namesFor,
  parseColor
} from './color'

import ToolOutput from './ToolOutput.vue'

/**
 * Colour converter: one colour, typed in any CSS form or picked, written out in every other.
 *
 * The formats the outputs use are parsed by `color.js`; anything else CSS knows (`lab()`, `color()`
 * and the like) is handed to the browser through a canvas, which writes it back as hex or `rgba()`.
 */

const { t } = useI18n()

const state = reactive({
  input: '#1976d2'
})

/** One context, made on first use, for asking the browser what a colour is. */
let canvasCtx = null

/**
 * The browser's reading of a colour, or null where it has none. Read twice from two different
 * starting fills: an invalid value is ignored and leaves the previous fill in place, so only a value
 * the browser understood reads back the same both times.
 */
function browserColor(input) {
  try {
    canvasCtx ??= document.createElement('canvas').getContext('2d')
    canvasCtx.fillStyle = '#000000'
    canvasCtx.fillStyle = input
    const first = canvasCtx.fillStyle
    canvasCtx.fillStyle = '#ffffff'
    canvasCtx.fillStyle = input
    return first === canvasCtx.fillStyle ? parseColor(first) : null
  } catch {
    return null
  }
}

const color = computed(() => {
  const input = state.input.trim()
  if (!input) {
    return null
  }
  return parseColor(input) ?? browserColor(input)
})

const out = computed(() => {
  const c = color.value
  if (!c) {
    return { hex: '', hexAlpha: '', rgb: '', hsl: '', hwb: '', cmyk: '', oklch: '', names: '' }
  }
  return {
    hex: formatHex(c),
    hexAlpha: formatHexAlpha(c),
    rgb: formatRgb(c),
    hsl: formatHsl(c),
    hwb: formatHwb(c),
    cmyk: formatCmyk(c),
    oklch: formatOklch(c),
    names: namesFor(c).join(', ')
  }
})

const swatchColor = computed(() => (color.value ? formatRgb(color.value) : 'transparent'))

/** The native picker only takes opaque `#rrggbb`. */
const pickerValue = computed(() => (color.value ? formatHex(color.value) : '#000000'))

function onPick(ev) {
  state.input = ev.target.value
}
</script>

<style lang="scss" scoped>
.tool-color-input {
  display: flex;
  align-items: flex-start;
  gap: 1rem;
}

.tool-color-swatch {
  position: relative;
  flex-shrink: 0;
  width: 72px;
  height: 72px;
  border: 1px solid rgba(0, 0, 0, 0.18);
  border-radius: 8px;
  overflow: hidden;
  /* -> A checkerboard behind the colour, so that a translucent one reads as translucent */
  background-color: #fff;
  background-image:
    linear-gradient(45deg, #ccc 25%, transparent 25%),
    linear-gradient(-45deg, #ccc 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #ccc 75%),
    linear-gradient(-45deg, transparent 75%, #ccc 75%);
  background-size: 16px 16px;
  background-position:
    0 0,
    0 8px,
    8px -8px,
    -8px 0;

  @at-root .body--dark & {
    border-color: rgba(255, 255, 255, 0.2);
  }
}

.tool-color-swatch-fill {
  position: absolute;
  inset: 0;
}

.tool-color-picker {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.tool-color-warning {
  display: flex;
  align-items: center;
  font-size: 0.85rem;
  color: $orange-9;

  @at-root .body--dark & {
    color: $orange-3;
  }
}
</style>
