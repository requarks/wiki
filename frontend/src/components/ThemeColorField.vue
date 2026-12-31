<template>
  <div class="flex flex-nowrap items-center justify-end gap-2">
    <span v-if="props.caption" class="text-caption text-grey-6">{{ props.caption }}</span>
    <!-- -> One swatch, and two buttons side by side in it: a button inside a button is neither -->
    <div class="theme-color-field" :style="{ '--swatch': shown, '--swatch-ink': ink }">
      <button
        type="button"
        class="w-unstyled theme-color-field-value"
        :aria-label="`${props.label}: ${valueLabel}`">
        <w-icon name="la:eye-dropper" size="14px" />
        <span class="theme-color-field-text" :class="{ 'is-auto': !props.modelValue }">{{
          valueLabel
        }}</span>
        <w-menu
          ><w-color-picker
            :model-value="shown"
            @update:model-value="emit(`update:modelValue`, $event)"
        /></w-menu>
      </button>
      <button
        v-if="props.auto && props.modelValue"
        type="button"
        class="w-unstyled theme-color-field-reset"
        :aria-label="`${props.label}: ${t('admin.theme.useAutoColor')}`"
        @click="emit(`update:modelValue`, null)">
        <w-icon name="la:undo" size="14px" />
        <w-tooltip>{{ t('admin.theme.useAutoColor') }}</w-tooltip>
      </button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { readableInk } from '@/helpers/themeColors'

/**
 * One color of the site's theme, on Admin → Theme: a swatch of the color itself, flat and with its
 * value written on it, which opens the picker -- and holds the way back to automatic, for a color that
 * has one.
 */
const props = defineProps({
  /** The color picked, or null for automatic. */
  modelValue: {
    type: String,
    default: null
  },
  /** What automatic comes to, for a color that may be left to it. The swatch is of it until one is picked. */
  auto: {
    type: String,
    default: null
  },
  /** What the color is of, for the accessible name of the two buttons. */
  label: {
    type: String,
    required: true
  },
  /** Which of a pair this is, where the color has one value per theme. */
  caption: {
    type: String,
    default: null
  }
})

const emit = defineEmits(['update:modelValue'])

// I18N

const { t } = useI18n()

// COMPUTED

const shown = computed(() => props.modelValue ?? props.auto)
const ink = computed(() => readableInk(shown.value))
const valueLabel = computed(() => props.modelValue?.toUpperCase() ?? t('admin.theme.autoColor'))
</script>

<style scoped>
/* -> One width for all of them, so that they line up regardless of what each one holds */
.theme-color-field {
  display: flex;
  width: 8.25rem;
  height: 2rem;
  overflow: hidden;
  border-radius: 8px;
  background-color: var(--swatch);
  color: var(--swatch-ink);
  /* -> An edge in the ink, faint: what shows a white swatch on a white card, or a black one on a dark */
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--swatch-ink) 20%, transparent);
}

.theme-color-field-value,
.theme-color-field-reset {
  display: flex;
  align-items: center;
  cursor: pointer;
  transition: background-color 0.15s var(--ease-standard);

  /* -> Inside the button and in the ink, so that it shows on any color and is not clipped */
  &:focus-visible {
    outline: 2px solid var(--swatch-ink);
    outline-offset: -4px;
    border-radius: 8px;
  }
}

.theme-color-field-value {
  flex: 1;
  min-width: 0;
  gap: 8px;
  padding: 0 10px;
}

.theme-color-field-reset {
  flex: none;
  justify-content: center;
  width: 2rem;
  border-inline-start: 1px solid color-mix(in srgb, var(--swatch-ink) 20%, transparent);
}

@media (hover: hover) {
  .theme-color-field-value:hover,
  .theme-color-field-reset:hover {
    background-color: color-mix(in srgb, var(--swatch-ink) 12%, transparent);
  }
}

.theme-color-field-text {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  font-weight: 500;

  /* -> A word and not a value */
  &.is-auto {
    font-family: inherit;
  }
}
</style>
