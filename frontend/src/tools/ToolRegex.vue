<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          v-model="state.source"
          monospaced
          prefix="/"
          :suffix="`/${flags}`"
          :label="t(`tools.regex.pattern`)"
          autocomplete="off" />
        <div class="tool-row">
          <w-checkbox
            v-for="flag of availableFlags"
            :key="flag"
            v-model="state.flags"
            :val="flag"
            :label="t(`tools.regex.flags.${flag}`)" />
        </div>
        <div v-if="compiled.error" class="tool-error">{{ compiled.error }}</div>
        <w-input
          v-model="state.text"
          type="textarea"
          :rows="8"
          autogrow
          monospaced
          :label="t(`tools.regex.text`)"
          autocomplete="off" />
        <div>
          <w-toggle v-model="state.replace" dense :label="t(`tools.regex.replace`)" />
          <w-input
            v-if="state.replace"
            v-model="state.replacement"
            class="mt-2"
            monospaced
            :label="t(`tools.regex.replacement`)"
            :hint="t(`tools.regex.replacementHint`)"
            autocomplete="off" />
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-stack">
        <tool-output :label="t(`tools.regex.literal`)" :value="compiled.literal" />
        <div v-if="result.error" class="tool-error">{{ result.error }}</div>
        <template v-else-if="compiled.re && state.text">
          <div class="text-body2" :class="{ 'opacity-60': state.stale }">
            {{ summary }}
          </div>
          <!-- -> Spans rather than v-html: the text is the reader's own and never markup -->
          <div v-if="result.matches.length > 0" class="tool-regex-text">
            <template v-for="(segment, index) of segments" :key="index">
              <!-- -> The text hard against the tags: in a `pre` box any space around it would show -->
              <span v-if="segment.match !== null" class="tool-regex-mark" :class="segment.cls">{{
                segment.text
              }}</span>
              <template v-else>{{ segment.text }}</template>
            </template>
          </div>
        </template>
      </div>
    </div>

    <div v-if="!result.error && result.matches.length > 0" class="tool-card">
      <div class="tool-card-title">{{ t('tools.regex.matches') }}</div>
      <div class="tool-regex-scroll">
        <table class="tool-regex-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{{ t('tools.regex.position') }}</th>
              <th>{{ t('tools.regex.match') }}</th>
              <th>{{ t('tools.regex.groups') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(match, index) of listed" :key="match.index + ':' + index">
              <td class="opacity-60">{{ index + 1 }}</td>
              <td class="opacity-60">{{ match.index }}</td>
              <td>
                <code v-if="match.text" class="tool-regex-value">{{ match.text }}</code>
                <span v-else class="opacity-60">{{ t('tools.regex.empty') }}</span>
              </td>
              <td>
                <div v-for="group of groupsOf(match)" :key="group.key" class="tool-regex-group">
                  <span class="opacity-60">{{ group.key }}</span>
                  <code v-if="group.value !== undefined" class="tool-regex-value">{{
                    group.value
                  }}</code>
                  <span v-else class="opacity-60">{{ t('tools.regex.unmatched') }}</span>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="result.matches.length > listed.length" class="text-caption opacity-70 mt-2">
        {{ t('tools.regex.listed', { count: fmt(listed.length) }) }}
      </div>
    </div>

    <div v-if="state.replace && !result.error && result.replaced !== null" class="tool-card">
      <tool-output multiline :label="t(`tools.regex.result`)" :value="result.replaced" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { debounce } from 'es-toolkit/function'

import RegexWorker from './regex.worker.js?worker'

import ToolOutput from './ToolOutput.vue'

/**
 * Regex Tester: a JavaScript regular expression against a text -- the matches highlighted and listed
 * with their groups, the pattern as a literal to paste into code, and optionally the text with every
 * match replaced.
 *
 * The pattern is compiled here, as typed, which is where a syntax error is reported; running it is
 * `regex.worker.js`'s, so that a pattern that backtracks without end costs a worker and a message
 * rather than the tab. A run still going after `TIMEOUT_MS` is abandoned and the worker terminated;
 * so is one overtaken by a newer edit, since the worker cannot take the next message until it is done.
 */

/** How long a run may take before it is given up on. */
const TIMEOUT_MS = 2000

/** Matches listed in the table; the highlight shows all the worker collected. */
const LIST_LIMIT = 100

/** The flags offered, in the order RegExp writes them. `d` is left out: no index here needs it. */
const FLAGS = ['g', 'i', 'm', 's', 'u', 'v', 'y']

const { t, locale } = useI18n()

const state = reactive({
  source: String.raw`(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})`,
  flags: ['g'],
  text: 'Released 2024-03-15, patched 2024-04-02 and retired 2025-12-31.',
  replace: false,
  replacement: '$<day>/$<month>/$<year>',
  /** Whether the result shown is for an edit older than the one in front of the reader. */
  stale: false
})

const result = reactive({
  /** The text the matches are positions in, which the field may have moved on from. */
  text: '',
  matches: [],
  truncated: false,
  replaced: null,
  error: ''
})

/** `v` (unicodeSets) is newer than the rest, so it is offered only where it compiles. */
const availableFlags = FLAGS.filter((flag) => {
  try {
    new RegExp('', flag)
    return true
  } catch {
    return false
  }
})

const flags = computed(() => FLAGS.filter((flag) => state.flags.includes(flag)).join(''))

const compiled = computed(() => {
  try {
    const re = new RegExp(state.source, flags.value)
    // -> `source` escapes what a literal needs escaped -- a slash, a line break -- so this pastes as is
    return { re, literal: `/${re.source}/${re.flags}`, error: '' }
  } catch (err) {
    return { re: null, literal: '', error: err.message }
  }
})

/** The text cut at the matches, each match tagged with its place in the list. */
const segments = computed(() => {
  const text = result.text
  const out = []
  let pos = 0
  result.matches.forEach((match, index) => {
    if (match.index > pos) {
      out.push({ text: text.slice(pos, match.index), match: null })
    }
    out.push({
      text: match.text,
      match: index,
      cls: match.text ? (index % 2 ? 'is-odd' : 'is-even') : 'is-empty'
    })
    pos = match.index + match.text.length
  })
  if (pos < text.length) {
    out.push({ text: text.slice(pos), match: null })
  }
  return out
})

const listed = computed(() => result.matches.slice(0, LIST_LIMIT))

const summary = computed(() => {
  const count = result.matches.length
  if (count < 1) {
    return t('tools.regex.noMatch')
  }
  return result.truncated
    ? t('tools.regex.truncated', { count: fmt(count) })
    : t('tools.regex.matchCount', { count: fmt(count) }, count)
})

function fmt(n) {
  return new Intl.NumberFormat(locale.value).format(n)
}

/** Numbered groups, then named ones, as `$1` / `$<name>` -- what a replacement would write. */
function groupsOf(match) {
  const numbered = match.groups.map((value, index) => ({ key: `$${index + 1}`, value }))
  const named = Object.entries(match.named ?? {}).map(([name, value]) => ({
    key: `$<${name}>`,
    value
  }))
  return [...numbered, ...named]
}

// RUNNING

let worker = null
let timer = null
let lastId = 0
/** What the worker was last sent, until it answers. */
let pending = null

function stopWorker() {
  clearTimeout(timer)
  worker?.terminate()
  worker = null
  pending = null
}

function show(data, text = '') {
  result.text = text
  result.matches = data.matches ?? []
  result.truncated = data.truncated ?? false
  result.replaced = data.replaced ?? null
  result.error = data.error ?? ''
  state.stale = false
}

function onMessage(ev) {
  if (ev.data.id !== pending?.id) {
    return
  }
  clearTimeout(timer)
  const { text } = pending
  pending = null
  show(ev.data, text)
}

function run() {
  const re = compiled.value.re
  if (!re || !state.text) {
    stopWorker()
    show({})
    return
  }
  // -> A run still going would hold up this one behind it; nothing it finds is wanted any more
  if (pending) {
    stopWorker()
  }
  if (!worker) {
    worker = new RegexWorker()
    worker.onmessage = onMessage
  }
  pending = { id: ++lastId, text: state.text }
  worker.postMessage({
    id: pending.id,
    source: re.source,
    flags: re.flags,
    text: pending.text,
    replacement: state.replace ? state.replacement : null
  })
  timer = setTimeout(() => {
    stopWorker()
    show({ error: t('tools.regex.timeout', { seconds: TIMEOUT_MS / 1000 }) })
  }, TIMEOUT_MS)
}

const scheduleRun = debounce(run, 150)

watch(
  () => [compiled.value, state.text, state.replace, state.replacement],
  () => {
    state.stale = true
    scheduleRun()
  }
)

run()

onBeforeUnmount(() => {
  scheduleRun.cancel()
  stopWorker()
})
</script>

<style lang="scss" scoped>
.tool-regex-text {
  max-height: 28rem;
  overflow: auto;
  padding: 0.75rem;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.03);
  font-family: var(--font-mono, monospace);
  font-size: 0.8rem;
  white-space: pre-wrap;
  word-break: break-all;

  .body--dark & {
    background-color: rgba(255, 255, 255, 0.05);
  }
}

/* -> Two alternating tints, so that two matches side by side still read as two */
.tool-regex-mark {
  border-radius: 2px;

  &.is-even {
    background-color: rgba(25, 118, 210, 0.18);
    box-shadow: inset 0 -2px 0 rgba(25, 118, 210, 0.6);
  }

  &.is-odd {
    background-color: rgba(46, 125, 50, 0.18);
    box-shadow: inset 0 -2px 0 rgba(46, 125, 50, 0.6);
  }

  /* -> An empty match has no text to tint: a caret where it is */
  &.is-empty {
    margin: 0 -1px;
    border-left: 2px solid $warning;
  }

  .body--dark &.is-even {
    background-color: rgba(100, 181, 246, 0.25);
  }

  .body--dark &.is-odd {
    background-color: rgba(129, 199, 132, 0.25);
  }
}

.tool-regex-scroll {
  overflow-x: auto;
}

.tool-regex-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;

  th {
    padding: 0 0.75rem 0.5rem 0;
    font-size: 0.75rem;
    font-weight: 600;
    text-align: left;
    opacity: 0.7;
    white-space: nowrap;
  }

  td {
    padding: 0.4rem 0.75rem 0.4rem 0;
    border-top: 1px solid rgba(0, 0, 0, 0.08);
    vertical-align: top;

    .body--dark & {
      border-top-color: rgba(255, 255, 255, 0.1);
    }
  }
}

.tool-regex-value {
  white-space: pre-wrap;
  word-break: break-all;
}

.tool-regex-group {
  display: flex;
  gap: 0.5rem;
  font-family: var(--font-mono, monospace);
  font-size: 0.8rem;
}
</style>
