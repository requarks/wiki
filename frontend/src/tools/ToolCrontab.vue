<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.expression"
          class="tool-crontab-expr"
          :label="t(`tools.crontab.expression`)"
          :hint="t(`tools.crontab.expressionHint`)"
          autocomplete="off" />
        <div class="tool-row">
          <w-btn
            v-for="preset of PRESETS"
            :key="preset.key"
            outline
            no-caps
            dense
            color="primary"
            padding="2px 10px"
            :label="t(`tools.crontab.presets.${preset.key}`)"
            @click="state.expression = preset.value" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div v-if="error" class="tool-error">{{ error }}</div>
      <div v-else class="tool-stack">
        <tool-output :label="t(`tools.crontab.expression`)" :value="normalized" />
        <tool-output
          :label="t(`tools.crontab.meaning`)"
          :value="description"
          :mono="false"
          multiline />
        <div>
          <div class="tool-crontab-label">
            {{ t('tools.crontab.nextRuns', { zone: zone }) }}
          </div>
          <ol class="tool-crontab-runs">
            <li v-for="run of nextRuns" :key="run">{{ run }}</li>
          </ol>
        </div>
      </div>
    </div>

    <!-- BUILDER -->
    <div class="tool-card">
      <div class="tool-card-title">{{ t('tools.crontab.builder') }}</div>
      <div v-if="!state.representable" class="tool-crontab-note">
        <w-icon name="la:info-circle" class="mr-2" />
        {{ t('tools.crontab.notRepresentable') }}
      </div>
      <div v-else class="tool-stack">
        <div v-for="(field, idx) of FIELDS" :key="field.key" class="tool-crontab-field">
          <div class="tool-crontab-field-hdr">
            <div class="tool-crontab-field-name">{{ t(`tools.crontab.fields.${field.key}`) }}</div>
            <w-btn-toggle
              :model-value="state.builder[idx].mode"
              push
              no-caps
              toggle-color="primary"
              :options="modeOptions"
              :aria-label="t(`tools.crontab.fields.${field.key}`)"
              @update:model-value="setMode(idx, $event)" />
          </div>

          <div v-if="state.builder[idx].mode === `step`" class="tool-grid">
            <w-input
              v-model.number="state.builder[idx].step"
              type="number"
              :min="1"
              :max="field.max - field.min"
              :label="t(`tools.crontab.stepEvery`)" />
            <w-select
              v-model="state.builder[idx].start"
              emit-value
              map-options
              :options="valueOptions[idx]"
              :label="t(`tools.crontab.stepStart`)" />
          </div>

          <div v-else-if="state.builder[idx].mode === `range`" class="tool-grid">
            <w-select
              v-model="state.builder[idx].from"
              emit-value
              map-options
              :options="valueOptions[idx]"
              :label="t(`tools.crontab.rangeFrom`)" />
            <w-select
              v-model="state.builder[idx].to"
              emit-value
              map-options
              :options="valueOptions[idx]"
              :label="t(`tools.crontab.rangeTo`)" />
          </div>

          <div
            v-else-if="state.builder[idx].mode === `specific`"
            class="tool-crontab-values"
            :class="{ 'is-named': field.names }"
            role="group"
            :aria-label="t(`tools.crontab.fields.${field.key}`)">
            <button
              v-for="opt of shortOptions[idx]"
              :key="opt.value"
              type="button"
              class="tool-crontab-value"
              :class="{ 'is-on': state.builder[idx].values.includes(opt.value) }"
              :aria-pressed="state.builder[idx].values.includes(opt.value)"
              @click="toggleValue(idx, opt.value)">
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CronExpressionParser } from 'cron-parser'

import { useUserStore } from '@/stores/user'

import ToolOutput from './ToolOutput.vue'
import { FIELDS, builderFromField, describe, fieldFromBuilder, valueLabel } from './crontab'

/**
 * Crontab expression generator.
 *
 * The expression and the builder are two views of one thing, kept in step both ways: typing parses
 * into the builder, and the builder writes the expression. Where the typed expression has a field the
 * builder has no control for, the builder steps aside and the expression stays as typed. The words
 * are `crontab.js`'s; the next runs are `cron-parser`'s, the library the backend schedules with, so
 * they agree with the wiki's own scheduler.
 */

const DEFAULT_EXPRESSION = '0 9 * * 1-5'

const RUNS_SHOWN = 5

const PRESETS = [
  { key: 'everyMinute', value: '* * * * *' },
  { key: 'hourly', value: '0 * * * *' },
  { key: 'daily', value: '0 0 * * *' },
  { key: 'weekly', value: '0 0 * * 0' },
  { key: 'monthly', value: '0 0 1 * *' },
  { key: 'yearly', value: '0 0 1 1 *' },
  { key: 'weekdays', value: '0 9 * * 1-5' }
]

const userStore = useUserStore()

const { t, locale } = useI18n()

const state = reactive({
  expression: DEFAULT_EXPRESSION,
  builder: builderFor(DEFAULT_EXPRESSION.split(' ')),
  /** Whether the builder can show the expression as typed. */
  representable: true
})

/** Set while the builder is being filled from the expression, so it does not write it straight back. */
let applyingExpression = false

// COMPUTED

const modeOptions = computed(() => [
  { label: t('tools.crontab.modes.every'), value: 'every' },
  { label: t('tools.crontab.modes.step'), value: 'step' },
  { label: t('tools.crontab.modes.specific'), value: 'specific' },
  { label: t('tools.crontab.modes.range'), value: 'range' }
])

const valueOptions = computed(() => FIELDS.map((field) => optionsFor(field, 'long')))
const shortOptions = computed(() => FIELDS.map((field) => optionsFor(field, 'short')))

const fieldTexts = computed(() => state.expression.trim().split(/\s+/))

/** The user's zone, or the browser's where they never chose one or it no longer exists. */
const zone = computed(() => {
  if (userStore.timezone) {
    try {
      Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(userStore.timezone)
      return userStore.timezone
    } catch {
      // -> Falls through to the browser's
    }
  }
  return Temporal.Now.timeZoneId()
})

/** The parser's complaint, if it has one. Five fields only: the builder has no seconds. */
const error = computed(() => {
  if (fieldTexts.value.length !== 5) {
    return t('tools.crontab.fieldCount', { count: fieldTexts.value.length })
  }
  try {
    CronExpressionParser.parse(normalized.value, { tz: zone.value })
    return ''
  } catch (err) {
    return t('tools.crontab.invalid', { message: err.message })
  }
})

const normalized = computed(() => fieldTexts.value.join(' '))

const description = computed(() =>
  error.value ? '' : describe(fieldTexts.value, { t, locale: locale.value })
)

/** Parsed afresh each time: iterating an expression moves it along, so a parsed one is not reusable. */
const nextRuns = computed(() => {
  if (error.value) {
    return []
  }
  const fmt = new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: zone.value
  })
  try {
    return CronExpressionParser.parse(normalized.value, { tz: zone.value, currentDate: new Date() })
      .take(RUNS_SHOWN)
      .map((run) => fmt.format(run.getTime()))
  } catch {
    // -> An expression that can never run (31 February) gives up iterating; there is nothing to list
    return []
  }
})

// METHODS

function builderFor(texts) {
  return FIELDS.map((field, idx) => builderFromField(texts[idx], field))
}

function optionsFor(field, style) {
  const options = []
  for (let n = field.min; n <= field.max; n++) {
    options.push({ label: valueLabel(field, n, locale.value, style), value: n })
  }
  return options
}

/** A field switched to specific values starts on its first one, rather than meaning "every" with none. */
function setMode(idx, mode) {
  const model = state.builder[idx]
  if (mode === 'specific' && model.values.length < 1) {
    model.values = [FIELDS[idx].min]
  }
  model.mode = mode
}

function toggleValue(idx, value) {
  const model = state.builder[idx]
  model.values = model.values.includes(value)
    ? model.values.filter((v) => v !== value)
    : [...model.values, value].sort((a, b) => a - b)
}

// WATCHERS

watch(
  () => state.builder,
  (models) => {
    if (applyingExpression) {
      applyingExpression = false
      return
    }
    const expression = models.map((model, idx) => fieldFromBuilder(model, FIELDS[idx])).join(' ')
    if (expression !== normalized.value) {
      state.expression = expression
    }
  },
  { deep: true }
)

watch(fieldTexts, (texts) => {
  if (texts.length !== 5) {
    return
  }
  const models = builderFor(texts)
  state.representable = models.every(Boolean)
  if (!state.representable) {
    return
  }
  // -> Only where the builder would write something else, so typing is never rewritten under the cursor
  const current = state.builder.map((model, idx) => fieldFromBuilder(model, FIELDS[idx])).join(' ')
  const wanted = models.map((model, idx) => fieldFromBuilder(model, FIELDS[idx])).join(' ')
  if (current !== wanted) {
    applyingExpression = true
    state.builder = models
  }
})
</script>

<style lang="scss" scoped>
.tool-crontab-expr :deep(input) {
  font-family: var(--font-mono, monospace);
  font-size: 1.1rem;
  letter-spacing: 0.04em;
}

.tool-crontab-label {
  margin-bottom: 4px;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}

.tool-crontab-runs {
  margin: 0;
  padding-left: 1.5rem;
  list-style: decimal;

  li + li {
    margin-top: 2px;
  }
}

.tool-crontab-note {
  display: flex;
  align-items: center;
  font-size: 0.9rem;
  opacity: 0.75;
}

.tool-crontab-field {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;

  & + & {
    padding-top: 1rem;
    border-top: 1px solid rgba(0, 0, 0, 0.08);

    .body--dark & {
      border-top-color: rgba(255, 255, 255, 0.1);
    }
  }
}

.tool-crontab-field-hdr {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
}

.tool-crontab-field-name {
  min-width: 8rem;
  font-weight: 600;
}

.tool-crontab-values {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(2.5rem, 1fr));
  gap: 4px;

  &.is-named {
    grid-template-columns: repeat(auto-fill, minmax(4rem, 1fr));
  }
}

.tool-crontab-value {
  padding: 4px 0;
  border: 1px solid rgba(0, 0, 0, 0.15);
  border-radius: 4px;
  background-color: transparent;
  color: inherit;
  font: inherit;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  &:hover {
    background-color: rgba(0, 0, 0, 0.05);
  }

  &.is-on {
    border-color: $primary;
    background-color: $primary;
    color: #fff;
  }

  .body--dark & {
    border-color: rgba(255, 255, 255, 0.18);

    &:hover {
      background-color: rgba(255, 255, 255, 0.08);
    }

    &.is-on {
      border-color: $primary;
      background-color: $primary;
    }
  }
}
</style>
