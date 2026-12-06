<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-btn-toggle
          v-model="state.mode"
          push
          no-caps
          toggle-color="primary"
          :options="modeOptions"
          :aria-label="t(`tools.jsonPatch.mode`)" />
        <div class="text-caption opacity-70">{{ t(`tools.jsonPatch.modeHint.${state.mode}`) }}</div>
        <div class="tool-grid">
          <w-input
            v-model="state.document"
            type="textarea"
            :rows="10"
            class="tool-json-mono"
            :label="
              state.mode === `diff` ? t(`tools.jsonPatch.original`) : t(`tools.jsonPatch.document`)
            "
            autocomplete="off" />
          <w-input
            v-if="state.mode === `pointer`"
            v-model="state.pointer"
            class="tool-json-mono"
            :label="t(`tools.jsonPatch.pointer`)"
            :hint="t(`tools.jsonPatch.pointerHint`)"
            autocomplete="off" />
          <w-input
            v-else
            v-model="second"
            type="textarea"
            :rows="10"
            class="tool-json-mono"
            :label="t(`tools.jsonPatch.second.${state.mode}`)"
            autocomplete="off" />
        </div>
        <div v-if="outcome.error" class="tool-error">{{ outcome.error }}</div>
      </div>
    </div>

    <div class="tool-card">
      <tool-output
        multiline
        :label="t(`tools.jsonPatch.output.${state.mode}`)"
        :value="outcome.value" />
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  applyMergePatch,
  applyPatch,
  diffToPatch,
  parsePointer,
  PatchError,
  resolvePointer
} from './jsonPatch'

import ToolOutput from './ToolOutput.vue'

/**
 * JSON Pointer, JSON Patch and JSON Merge Patch: a pointer resolved against a document (RFC 6901), a
 * patch applied to it (RFC 6902, all or nothing), a merge patch applied to it (RFC 7396) -- and a
 * JSON Patch worked out from two documents, the other way round.
 *
 * Each mode keeps its own second field, so going from one to another and back loses nothing.
 */

const pretty = (value) => JSON.stringify(value, null, 2)

/** The examples each field starts with, after the RFCs' own. */
const EXAMPLE_DOCUMENT = pretty({ foo: ['bar', 'baz'], qux: { corge: 'grault' } })

const { t } = useI18n()

const state = reactive({
  mode: 'patch',
  document: EXAMPLE_DOCUMENT,
  pointer: '/foo/1',
  patch: pretty([
    { op: 'add', path: '/foo/1', value: 'qux' },
    { op: 'test', path: '/qux/corge', value: 'grault' },
    { op: 'move', from: '/qux/corge', path: '/thud' }
  ]),
  merge: pretty({ qux: { corge: null, garply: 'waldo' }, title: 'Hello' }),
  target: pretty({ foo: ['bar'], qux: { corge: 'fred' }, thud: true })
})

const modeOptions = computed(() =>
  ['pointer', 'patch', 'merge', 'diff'].map((mode) => ({
    label: t(`tools.jsonPatch.modes.${mode}`),
    value: mode
  }))
)

/** The second field, which is the patch, the merge patch or the target, by mode. */
const second = computed({
  get: () => state[secondKey()],
  set: (value) => {
    state[secondKey()] = value
  }
})

function secondKey() {
  return { patch: 'patch', merge: 'merge', diff: 'target' }[state.mode]
}

/** Parsed JSON, or a thrown message naming the field it came from. */
function parseJson(text, field) {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(t('tools.jsonPatch.invalidJson', { field, detail: err.message }))
  }
}

function patchMessage(err) {
  const reason = t(`tools.jsonPatch.error.${err.code}`, err.params)
  return err.params.index === undefined
    ? reason
    : t('tools.jsonPatch.atOperation', { index: err.params.index, reason })
}

const outcome = computed(() => {
  try {
    const doc = parseJson(
      state.document,
      state.mode === 'diff' ? t('tools.jsonPatch.original') : t('tools.jsonPatch.document')
    )
    switch (state.mode) {
      case 'pointer':
        return { value: pretty(resolvePointer(doc, parsePointer(state.pointer))), error: '' }
      case 'patch':
        return {
          value: pretty(applyPatch(doc, parseJson(state.patch, t('tools.jsonPatch.second.patch')))),
          error: ''
        }
      case 'merge':
        return {
          value: pretty(
            applyMergePatch(doc, parseJson(state.merge, t('tools.jsonPatch.second.merge')))
          ),
          error: ''
        }
      default:
        return {
          value: pretty(
            diffToPatch(doc, parseJson(state.target, t('tools.jsonPatch.second.diff')))
          ),
          error: ''
        }
    }
  } catch (err) {
    return { value: '', error: err instanceof PatchError ? patchMessage(err) : err.message }
  }
})
</script>

<style lang="scss" scoped>
.tool-json-mono :deep(textarea),
.tool-json-mono :deep(input) {
  font-family: var(--font-mono, monospace);
}
</style>
