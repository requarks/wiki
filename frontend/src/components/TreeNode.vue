<template>
  <li class="treeview-node">
    <!-- NODE -->
    <div
      class="treeview-label"
      @click="openNode"
      :class="{
        active: isActive,
        'is-menu-open': state.isContextMenuShown,
        'is-drop-target': isDropTarget
      }"
      @dragenter="dropTarget.over($event, node.id)"
      @dragover="dropTarget.over($event, node.id)"
      @dragleave="dropTarget.leave($event, node.id)"
      @drop="dropTarget.drop($event, node.id)">
      <w-icon :name="icon" size="sm" :style="hueFilter" @click.stop="toggleNode()" />
      <div class="treeview-label-text">
        {{ displayMode === 'path' ? node.fileName : node.title }}
      </div>
      <w-spinner class="mr-1" color="primary" v-if="state.isLoading" />
      <!-- -> The way into the menu below for whoever never thinks to right-click -->
      <w-btn
        v-if="contextActionList.length > 0"
        class="treeview-label-more"
        flat
        round
        dense
        size="sm"
        icon="la:ellipsis-v"
        :aria-label="t(`fileman.moreActions`)"
        @click.stop="openMenu" />
      <w-icon
        v-if="isActive"
        name="la:angle-right"
        :color="dark.isActive ? `yellow-9` : `brown-4`" />
      <!-- RIGHT-CLICK MENU -->
      <w-menu
        v-if="contextActionList.length > 0"
        ref="menuRef"
        touch-position
        context-menu
        auto-close
        transition-show="jump-down"
        transition-hide="jump-up"
        @show="state.isContextMenuShown = true"
        @hide="state.isContextMenuShown = false">
        <w-card class="p-2">
          <w-list dense style="min-width: 150px">
            <w-item
              v-for="action of contextActionList"
              :key="action.key"
              clickable
              @click="action.handler(node.id)">
              <w-item-section side>
                <w-icon :name="action.icon" :color="action.iconColor" />
              </w-item-section>
              <w-item-section :class="action.labelColor && `text-` + action.labelColor">{{
                action.label
              }}</w-item-section>
            </w-item>
          </w-list>
        </w-card>
      </w-menu>
    </div>
    <!-- SUB-LEVEL -->
    <transition name="treeview">
      <tree-level
        v-if="hasChildren && isOpened"
        :parent-id="props.node.id"
        :depth="props.depth + 1" />
    </transition>
  </li>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { folderIconStyle } from '@/helpers/folderColors'

import TreeLevel from './TreeLevel.vue'

// PROPS

const props = defineProps({
  depth: {
    type: Number,
    default: 0
  },
  node: {
    required: true,
    type: Object
  },
  parentId: {
    type: String,
    default: null
  }
})

// INJECT

const loaded = inject('loaded')
const opened = inject('opened')
const displayMode = inject('displayMode')
const selection = inject('selection')
const emitLazyLoad = inject('emitLazyLoad')
// -> A computed, not a plain array: see the note where `TreeNav` provides it. Unwrapped by the
//    template, which is the only place it is read here.
const contextActionList = inject('contextActionList')
const dropTarget = inject('dropTarget')

/** How long a drag has to rest on a closed folder before it opens, to reach the folders inside. */
const DRAG_EXPAND_DELAY_MS = 700

// I18N

const { t } = useI18n()

// DATA

const menuRef = ref(null)

const state = reactive({
  isContextMenuShown: false,
  isLoading: false
})

// COMPOSABLES

const dark = useDark()

// COMPUTED

const icon = computed(() => {
  if (props.node.icon) {
    return props.node.icon
  }
  return isOpened.value
    ? 'img:/_assets/icons/fluent-opened-folder.svg'
    : 'img:/_assets/icons/fluent-folder.svg'
})

/**
 * The colour the folder was given, as a filter over the one folder icon every node draws. Nothing at
 * all for a folder left the colour it starts out, and for a node drawing an icon of its own.
 */
const hueFilter = computed(() => (props.node.icon ? undefined : folderIconStyle(props.node.hue)))

const hasChildren = computed(() => {
  return props.node.children?.length > 0
})
const isOpened = computed(() => {
  return opened[props.node.id]
})
// -> The selected folder only. A row whose menu is open is lit as a hovered one, by `is-menu-open`
const isActive = computed(() => {
  return selection.value === props.node.id
})
const isDragOver = computed(() => dropTarget.isOver(props.node.id))
const isDropTarget = computed(() => isDragOver.value && dropTarget.accepts(props.node.id))

// WATCHERS

/*
  Opens a closed folder a drag is resting on, droppable or not: the folder an item already sits in
  cannot take it, but a folder inside it can. Never closes one -- a drag passing over an open folder
  is on its way somewhere in it.
*/
let dragExpandTimer = null
watch(isDragOver, (over) => {
  clearTimeout(dragExpandTimer)
  if (over && !isOpened.value) {
    dragExpandTimer = setTimeout(() => {
      if (isDragOver.value && !isOpened.value) {
        toggleNode()
      }
    }, DRAG_EXPAND_DELAY_MS)
  }
})
onBeforeUnmount(() => {
  clearTimeout(dragExpandTimer)
})

// METHODS

async function toggleNode(isCurrent = false) {
  opened[props.node.id] = !(opened[props.node.id] === true)
  if (opened[props.node.id] && !loaded[props.node.id]) {
    state.isLoading = true
    await Promise.race([
      new Promise((resolve, reject) => {
        emitLazyLoad(props.node.id, isCurrent, { done: resolve, fail: reject })
      }),
      new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('Async tree loading timeout')), 30000)
      })
    ])
    loaded[props.node.id] = true
    state.isLoading = false
  }
}

// -> Under the button, its right edge on the button's: the button is at the end of the row
function openMenu(ev) {
  menuRef.value?.showFrom(ev.currentTarget, { anchor: 'bottom right', self: 'top right' })
}

function openNode() {
  selection.value = props.node.id
  if (selection.value !== props.node.id && opened[props.node.id]) {
    return
  }
  toggleNode(true)
}
</script>
