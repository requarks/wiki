<template>
  <div v-if="state.error" class="page-placeholder">{{ state.error }}</div>
  <div v-else ref="host" class="data-room-text"></div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

import * as monaco from 'monaco-editor'

import { useDark } from '@/composables/dark'
import { apiErrorMessage } from '@/helpers/apiError'
import { extensionOf } from '@/helpers/dataRoomFiles'

import { useDataRoomStore } from '@/stores/dataRoom'

/** A text file of a data room, highlighted and read-only: source code, a log, a patch. */

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

const dataRoomStore = useDataRoomStore()

const dark = useDark()

const state = reactive({
  error: ''
})

const host = ref(null)

let editor = null
let model = null

/** A patch, which Monaco has no language for: a line is what its first character says it is. */
function registerPatches() {
  if (monaco.languages.getLanguages().some((language) => language.id === 'patch')) {
    return
  }
  monaco.languages.register({ id: 'patch', extensions: ['.patch', '.diff'] })
  monaco.languages.setMonarchTokensProvider('patch', {
    tokenizer: {
      root: [
        [
          /^(diff |index |--- |\+\+\+ |new file |deleted file |rename |similarity ).*$/,
          'patch.file'
        ],
        [/^@@.*$/, 'patch.hunk'],
        [/^\+.*$/, 'patch.added'],
        [/^-.*$/, 'patch.removed'],
        [/^.*$/, '']
      ]
    }
  })
}

/** Monaco's own two themes, with colours for a patch. */
function defineThemes() {
  monaco.editor.defineTheme('data-room-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'patch.file', foreground: '546e7a', fontStyle: 'bold' },
      { token: 'patch.hunk', foreground: '6a1b9a' },
      { token: 'patch.added', foreground: '1b5e20' },
      { token: 'patch.removed', foreground: 'b71c1c' }
    ],
    colors: {}
  })
  monaco.editor.defineTheme('data-room-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'patch.file', foreground: '90a4ae', fontStyle: 'bold' },
      { token: 'patch.hunk', foreground: 'ce93d8' },
      { token: 'patch.added', foreground: '81c784' },
      { token: 'patch.removed', foreground: 'e57373' }
    ],
    colors: { 'editor.background': '#070a0d' }
  })
}

function themeName() {
  return dark.isActive ? 'data-room-dark' : 'data-room-light'
}

/** The language Monaco has for the extension, which is what a file's name says about it. */
function languageOf(name) {
  const extension = `.${extensionOf(name)}`
  return monaco.languages.getLanguages().find((entry) => entry.extensions?.includes(extension))?.id
}

onMounted(async () => {
  let text
  try {
    text = await API_CLIENT.get(dataRoomStore.apiPath(`/files/${props.file.id}/content`), {
      timeout: false
    }).text()
  } catch (err) {
    state.error = apiErrorMessage(err)
    return
  }
  // -> Another file was picked meanwhile
  if (!host.value) {
    return
  }
  registerPatches()
  defineThemes()
  model = monaco.editor.createModel(text, languageOf(props.file.name))
  editor = monaco.editor.create(host.value, {
    automaticLayout: true,
    fontSize: 13,
    minimap: { enabled: false },
    model,
    padding: { top: 10, bottom: 10 },
    readOnly: true,
    // -> It is for reading: what a language service makes of a file on its own is noise
    renderValidationDecorations: 'off',
    scrollBeyondLastLine: false,
    theme: themeName()
  })
})

watch(
  () => dark.isActive,
  () => {
    if (editor) {
      monaco.editor.setTheme(themeName())
    }
  }
)

onBeforeUnmount(() => {
  editor?.dispose()
  model?.dispose()
})
</script>

<style scoped>
.data-room-text {
  flex: 1 1 0;
  min-height: 0;
}
</style>
