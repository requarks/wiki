<template>
  <ul class="treeview-level">
    <!-- ROOT NODE -->
    <li class="treeview-node" v-if="!props.parentId">
      <div
        class="treeview-label"
        @click="setRoot"
        :class="{
          active: !selection,
          'is-menu-open': state.isMenuShown,
          'is-drop-target': isDropTarget
        }"
        @dragenter="dropTarget.over($event, null)"
        @dragover="dropTarget.over($event, null)"
        @dragleave="dropTarget.leave($event, null)"
        @drop="dropTarget.drop($event, null)">
        <w-icon name="img:/_assets/icons/fluent-ftp.svg" size="sm" />
        <div class="treeview-label-text" :class="dark.isActive ? `text-purple-4` : `text-purple`">
          root
        </div>
        <!-- -> The way into the menu below for whoever never thinks to right-click -->
        <w-btn
          v-if="rootContextActionList.length > 0"
          class="treeview-label-more"
          flat
          round
          dense
          size="sm"
          icon="la:ellipsis-v"
          :aria-label="t(`fileman.moreActions`)"
          @click.stop="openMenu" />
        <w-menu
          v-if="rootContextActionList.length > 0"
          ref="menuRef"
          touch-position
          context-menu
          auto-close
          transition-show="jump-down"
          transition-hide="jump-up"
          @show="state.isMenuShown = true"
          @hide="state.isMenuShown = false">
          <w-card class="p-2">
            <w-list dense style="min-width: 150px">
              <w-item
                v-for="action of rootContextActionList"
                :key="action.key"
                clickable
                @click="action.handler(null)">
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
        <w-icon
          v-if="!selection"
          name="la:angle-right"
          :color="dark.isActive ? `purple-4` : `purple`" />
      </div>
    </li>
    <!-- NORMAL NODES -->
    <tree-node
      v-for="node of level"
      :key="node.id"
      :node="node"
      :depth="props.depth"
      :parent-id="props.parentId" />
  </ul>
</template>

<script setup>
import { computed, inject, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'

import TreeNode from './TreeNode.vue'

// PROPS

const props = defineProps({
  depth: {
    required: true,
    type: Number
  },
  parentId: {
    type: String,
    default: null
  }
})

// INJECT

const roots = inject('roots')
const nodes = inject('nodes')
const selection = inject('selection')
// -> A computed, not a plain array: see the note where `TreeNav` provides it
const contextActionList = inject('contextActionList')
const dropTarget = inject('dropTarget')

// COMPOSABLES

const dark = useDark()

// I18N

const { t } = useI18n()

// DATA

const menuRef = ref(null)

const state = reactive({
  // -> The root's menu, so its row stays lit while the pointer is on the menu
  isMenuShown: false
})

// COMPUTED

const rootContextActionList = computed(() => {
  if (props.parentId) {
    return []
  }
  return contextActionList.value.filter((c) => c.key === 'newFolder')
})

const isDropTarget = computed(() => dropTarget.isOver(null) && dropTarget.accepts(null))

const level = computed(() => {
  const items = []
  if (!props.parentId) {
    for (const root of roots.value) {
      items.push({
        id: root,
        ...nodes.value[root]
      })
    }
  } else {
    for (const node of nodes.value[props.parentId]?.children ?? []) {
      items.push({
        id: node,
        ...nodes.value[node]
      })
    }
  }
  return items
})

// METHODS

// -> Under the button, its right edge on the button's: the button is at the end of the row
function openMenu(ev) {
  menuRef.value?.showFrom(ev.currentTarget, { anchor: 'bottom right', self: 'top right' })
}

function setRoot() {
  selection.value = null
}
</script>
