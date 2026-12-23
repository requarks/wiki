<template>
  <div class="block-content-custom">
    <div ref="mountEl" class="block-content-custom-mount" />
    <!--
      Covers the mount point until the block's editor has said it is there, and stays covering it if
      it never does: the editor is somebody else's code, loaded on demand, and "nothing appeared"
      explains nothing to the author looking at it.
    -->
    <div v-if="!state.ready" class="block-content-custom-veil">
      <template v-if="state.error">
        <w-icon name="la:plug" size="42px" />
        <div class="mt-3 text-body1">{{ t('editor.blockContent.customFailed') }}</div>
        <div class="text-caption mt-1 opacity-70">{{ state.error }}</div>
      </template>
      <w-spinner v-else size="42px" color="primary" />
    </div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, reactive, ref, toRaw } from 'vue'
import { cloneDeep } from 'es-toolkit/object'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { useCommonStore } from '@/stores/common'

/**
 * A body editor the block brings itself, for a key the wiki has no editor of its own for.
 *
 * The block's component class is asked for it: `static createEditor(container, options)` on the
 * custom element the block defines. That is the same `/_blocks/block-<key>.js` the page and the
 * preview already load, so a block shipped as a package needs nothing beside what it already ships —
 * its editor is a dynamic `import()` inside that hook, which the build puts in the block's own
 * folder and which nothing fetches until the overlay opens. The contract is framework-free and is
 * specified in `dev/specs/wkblock.md` (§ Content editors): this component is the one implementation of
 * the wiki's side of it.
 *
 * It is a component of the same shape as the built-in editors (see `BlockContentEditorOverlay`), so
 * the overlay mounts it as it mounts any other, plus `flush()`: the hook may hand back a `getValue()`
 * for an editor that serializes on request rather than on every change, and Apply asks it first.
 */

// PROPS

const props = defineProps({
  modelValue: {
    type: String,
    default: ''
  },
  params: {
    type: Object,
    default: () => ({})
  },
  block: {
    type: Object,
    default: () => ({})
  },
  lang: {
    type: String,
    default: ''
  },
  /** The key the block named, handed on so one hook can tell which of its editors is asked for. */
  editor: {
    type: String,
    default: ''
  }
})

// EMITS

const emit = defineEmits(['update:modelValue', 'save', 'unavailable'])

// STORES

const commonStore = useCommonStore()

// DARK MODE

const dark = useDark()

// I18N

const { t } = useI18n()

// DATA

const mountEl = ref(null)

const state = reactive({
  ready: false,
  error: ''
})

/** What the block's hook handed back: `destroy()`, and `getValue()` when it has one. */
let handle = null
/** Set once this component is on its way out, so a hook that resolves late is torn down at once. */
let unmounted = false

// METHODS

function errorText(err) {
  return err?.message ?? String(err)
}

/**
 * The block's editor class, loaded if it is not yet. `null` when the block defines no hook, which
 * is the overlay's "unknown editor" rather than a failure: the block named a key nothing answers to.
 */
async function editorHook() {
  const tag = `block-${props.block?.block ?? ''}`
  if (!customElements.get(tag)) {
    await commonStore.loadBlocks([tag])
  }
  const component = customElements.get(tag)
  return typeof component?.createEditor === 'function'
    ? component.createEditor.bind(component)
    : null
}

async function mount() {
  let createEditor
  try {
    createEditor = await editorHook()
  } catch (err) {
    state.error = errorText(err)
    return
  }
  if (!createEditor) {
    emit('unavailable')
    return
  }
  try {
    /*
      Every value is a copy and every callback is a plain function: the editor is not Vue code and
      must not be handed anything reactive, which it could mutate under the overlay or hold on to
      after it closes.
    */
    const result = await createEditor(mountEl.value, {
      value: props.modelValue,
      params: cloneDeep(toRaw(props.params)),
      block: cloneDeep(toRaw(props.block)),
      lang: props.lang,
      editor: props.editor,
      locale: commonStore.locale,
      dark: dark.isActive,
      onChange: (value) => {
        if (!unmounted) {
          emit('update:modelValue', String(value ?? ''))
        }
      },
      onApply: (value) => {
        if (unmounted) {
          return
        }
        if (value !== undefined) {
          emit('update:modelValue', String(value ?? ''))
        }
        emit('save')
      }
    })
    if (typeof result?.destroy !== 'function') {
      throw new TypeError('createEditor() must return an object with a destroy() method.')
    }
    handle = result
  } catch (err) {
    console.warn(err)
    state.error = errorText(err)
    return
  }
  if (unmounted) {
    teardown()
    return
  }
  state.ready = true
}

function teardown() {
  const current = handle
  handle = null
  try {
    current?.destroy()
  } catch (err) {
    console.warn(err)
  }
}

/**
 * Brings the model up to date from an editor that serializes on request, before Apply reads it.
 * Throws when the editor fails to produce its value, so Apply stops rather than writing back a body
 * that is not what the author sees.
 */
async function flush() {
  if (!state.ready || typeof handle?.getValue !== 'function') {
    return
  }
  const value = await handle.getValue()
  if (value !== undefined) {
    emit('update:modelValue', String(value ?? ''))
  }
}

defineExpose({ flush })

// LIFECYCLE

onMounted(mount)

onBeforeUnmount(() => {
  unmounted = true
  teardown()
})
</script>

<style lang="scss">
.block-content-custom {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 0;

  &-mount {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
  }

  &-veil {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    text-align: center;

    @at-root .body--light & {
      background-color: #fff;
    }
    @at-root .body--dark & {
      background-color: $dark-5;
    }
  }
}
</style>
