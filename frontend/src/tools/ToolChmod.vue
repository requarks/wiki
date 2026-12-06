<template>
  <div class="tool-stack">
    <div class="tool-card">
      <div class="tool-stack">
        <w-input
          :model-value="state.text"
          monospaced
          :label="t(`tools.chmod.input`)"
          :hint="t(`tools.chmod.inputHint`)"
          autocomplete="off"
          @update:model-value="onText" />
        <div v-if="invalid" class="tool-error">{{ t('tools.chmod.invalid') }}</div>

        <div class="tool-chmod-scroll">
          <table class="tool-chmod-table">
            <thead>
              <tr>
                <th />
                <th v-for="perm of PERMISSIONS" :key="perm.id">
                  {{ t(`tools.chmod.permission.${perm.id}`) }}
                </th>
                <th>{{ t('tools.chmod.digit') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="cls of CLASSES" :key="cls.id">
                <th scope="row">{{ t(`tools.chmod.class.${cls.id}`) }}</th>
                <td v-for="perm of PERMISSIONS" :key="perm.id">
                  <w-checkbox
                    :model-value="has(perm.bit << cls.shift)"
                    :aria-label="
                      t(`tools.chmod.cell`, {
                        who: t(`tools.chmod.class.${cls.id}`),
                        what: t(`tools.chmod.permission.${perm.id}`)
                      })
                    "
                    @update:model-value="setBit(perm.bit << cls.shift, $event)" />
                </td>
                <td class="tool-chmod-digit">{{ (state.mode >> cls.shift) & 7 }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <div class="tool-card-title mb-2">{{ t('tools.chmod.special') }}</div>
          <div class="flex flex-col gap-2">
            <div v-for="special of SPECIALS" :key="special.id">
              <w-checkbox
                :model-value="has(special.bit)"
                :label="t(`tools.chmod.specials.${special.id}`)"
                @update:model-value="setBit(special.bit, $event)" />
              <div class="text-caption opacity-70 ml-7">
                {{ t(`tools.chmod.specialsHint.${special.id}`) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="tool-card">
      <div class="tool-grid">
        <tool-output :label="t(`tools.chmod.octal`)" :value="octal" />
        <tool-output :label="t(`tools.chmod.symbolic`)" :value="symbolic" />
        <tool-output :label="t(`tools.chmod.command`)" :value="`chmod ${octal} ${FILE}`" />
        <tool-output
          :label="t(`tools.chmod.commandSymbolic`)"
          :value="`chmod ${chmodSymbolic} ${FILE}`" />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  CLASSES,
  parseMode,
  PERMISSIONS,
  SPECIALS,
  toChmodSymbolic,
  toOctal,
  toSymbolic
} from './chmod'

import ToolOutput from './ToolOutput.vue'

/**
 * Chmod Calculator: a Unix file mode as boxes to tick, as octal and as `ls -l` prints it, and the
 * chmod commands that set it.
 *
 * The field and the boxes drive each other. Typing a mode, octal or symbolic, ticks the boxes; ticking
 * a box rewrites the field in octal. While the field holds something that is not a mode, the boxes
 * keep the last mode it did hold, so a half-typed value never clears them.
 */

/** The file named in the commands, a placeholder to replace. */
const FILE = 'file'

const { t } = useI18n()

const state = reactive({
  mode: 0o755,
  text: '755'
})

const invalid = computed(() => parseMode(state.text) === null)
const octal = computed(() => toOctal(state.mode))
const symbolic = computed(() => toSymbolic(state.mode))
const chmodSymbolic = computed(() => toChmodSymbolic(state.mode))

function onText(value) {
  state.text = value
  const mode = parseMode(value)
  if (mode !== null) {
    state.mode = mode
  }
}

function has(bit) {
  return (state.mode & bit) !== 0
}

function setBit(bit, on) {
  state.mode = on ? state.mode | bit : state.mode & ~bit
  state.text = toOctal(state.mode)
}
</script>

<style lang="scss" scoped>
.tool-chmod-scroll {
  overflow-x: auto;
}

.tool-chmod-table {
  border-collapse: collapse;
  font-size: 0.875rem;

  th {
    padding: 0 1rem 0.5rem 0;
    font-size: 0.75rem;
    font-weight: 600;
    text-align: center;
    opacity: 0.7;
  }

  th[scope='row'] {
    padding: 0.4rem 1.5rem 0.4rem 0;
    font-size: 0.875rem;
    font-weight: 500;
    text-align: left;
    opacity: 1;
  }

  td {
    padding: 0.4rem 1rem 0.4rem 0;
    text-align: center;
  }

  th,
  td {
    border-top: 1px solid rgba(0, 0, 0, 0.08);

    .body--dark & {
      border-top-color: rgba(255, 255, 255, 0.1);
    }
  }

  thead th {
    border-top: none;
  }
}

.tool-chmod-digit {
  font-family: var(--font-mono, monospace);
  font-weight: 600;
}
</style>
