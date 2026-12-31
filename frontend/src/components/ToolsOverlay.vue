<template>
  <w-layout class="tools" view="hHh lpR fFf" container>
    <!-- -> The title, and Close at the end; the quick find heads the list rather than sitting here -->
    <w-header class="card-header">
      <w-toolbar dark>
        <!-- -> Below 900px the list and the tool take turns; this is the way back to the list -->
        <w-btn
          v-if="!isWide && !state.listOpen"
          class="mr-2"
          icon="la:arrow-left"
          color="white"
          dense
          flat
          :aria-label="t(`tools.backToList`)"
          @click="state.listOpen = true" />
        <w-icon name="img:/_assets/icons/ultraviolet-administrative-tools.svg" left size="md" />
        <span>{{ t('tools.title') }}</span>
      </w-toolbar>
      <w-toolbar dark>
        <w-space />
        <w-btn
          push
          color="white"
          text-color="grey-7"
          :label="t(`common.actions.close`)"
          :aria-label="t(`common.actions.close`)"
          icon="la:times"
          @click="close" />
      </w-toolbar>
    </w-header>

    <!-- ----------------------------------------------------- -->
    <!-- LIST -->
    <!-- ----------------------------------------------------- -->
    <!-- -> Never an overlaying drawer, for the reason `GlossaryOverlay.vue` gives on its own -->
    <w-drawer
      class="tools-sidebar"
      :class="{ 'tools-sidebar--full': !isWide }"
      :model-value="isWide || state.listOpen"
      :width="300"
      :overlay-below="0">
      <!-- -> Above the list it narrows and outside its scroll, so it stays put however far it scrolls -->
      <div class="tools-sidebar-search">
        <w-input
          ref="iptFilter"
          v-model="state.filter"
          dense
          clearable
          :placeholder="t(`tools.filter`)"
          :aria-label="t(`tools.filter`)"
          autocomplete="off"
          @keydown.enter.prevent="selectFirstMatch">
          <template #prepend><w-icon name="la:search" /></template>
        </w-input>
      </div>
      <w-scroll-area class="tools-sidebar-list">
        <div v-if="groups.length < 1" class="p-4 text-grey-6 text-body2">
          {{ t('tools.noMatch') }}
        </div>
        <w-list v-else dense padding>
          <template v-for="group of groups" :key="group.key">
            <w-item-label class="tools-group" header>{{ group.label }}</w-item-label>
            <w-item
              v-for="tool of group.tools"
              :key="tool.id"
              clickable
              :active="tool.id === state.selectedId"
              active-class="tools-item-active"
              @click="selectTool(tool.id)">
              <w-item-section avatar>
                <w-icon :name="tool.icon" />
              </w-item-section>
              <w-item-section>
                <w-item-label class="truncate">{{ tool.title }}</w-item-label>
              </w-item-section>
            </w-item>
          </template>
        </w-list>
      </w-scroll-area>
    </w-drawer>

    <!-- ----------------------------------------------------- -->
    <!-- MAIN PANEL -->
    <!-- ----------------------------------------------------- -->
    <w-page-container v-show="isWide || !state.listOpen">
      <w-page class="tools-main">
        <div v-if="!selected" class="tools-empty">
          <w-icon name="img:/_assets/icons/ultraviolet-administrative-tools.svg" size="64px" />
          <div class="text-body1 text-grey-7 mt-4">{{ t('tools.pickTool') }}</div>
        </div>
        <section
          v-else
          class="tools-panel"
          :class="{ 'tools-panel--fill': selected.fill }"
          :key="selected.id">
          <div class="tools-panel-hdr">
            <w-icon class="tools-panel-icon" :name="selected.icon" size="32px" />
            <div class="min-w-0">
              <h2 class="tools-panel-title">{{ selected.title }}</h2>
              <div class="tools-panel-desc">{{ selected.description }}</div>
            </div>
          </div>
          <!--
            -> Kept alive, so that going to another tool and back finds what was typed into this one
               still there. Capped, since every tool kept is a component held in memory.
          -->
          <keep-alive :max="8">
            <component :is="componentFor(selected)" :key="selected.id" />
          </keep-alive>
        </section>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, provide, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { deburr } from 'es-toolkit/string'

import { useMinWidth } from '@/composables/screen'
import { TOOL_CATEGORIES, TOOLS } from '@/tools'

import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import LoadingGeneric from './LoadingGeneric.vue'

/**
 * Tools: small utilities for whoever is writing the wiki -- converters, generators, a hash, the
 * broken links of one's own pages. A list on the left, by category, and the selected tool on the
 * right, laid out as the glossary is.
 *
 * Opened by `siteStore.openTools()`, from the header's Library menu. The catalogue is `tools/index.js`;
 * each tool is a component of its own, loaded the first time it is opened, and everything but the
 * broken link finder and the page graph runs in the browser alone.
 */

/** Where the last tool opened is remembered, per browser, so the overlay reopens on it. */
const LAST_TOOL_STORAGE_KEY = 'tools.last'

/*
  Every field of every tool is kept from browsers and password managers (see `noAutofill` on
  `WInput`): the bcrypt, TOTP, key and Wi-Fi password fields look like logins to them, and none is.
*/
provide('wNoAutofill', true)

// STORES

const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t, locale } = useI18n()

// REFS

const iptFilter = ref(null)

// DATA

const state = reactive({
  filter: '',
  selectedId: null,
  /** Below 900px, whether the list rather than the tool is showing. */
  listOpen: true
})

const isWide = useMinWidth(900)

/** One async component per tool, made the first time the tool is shown and reused after. */
const loaded = new Map()

// COMPUTED

/** The tools this session is offered, with their strings. */
const tools = computed(() =>
  TOOLS.filter((tool) => !tool.available || tool.available(userStore)).map((tool) => ({
    ...tool,
    title: t(`tools.${tool.id}.title`),
    description: t(`tools.${tool.id}.description`)
  }))
)

/** The quick find, folded the same way as what it is matched against. */
const needle = computed(() => fold(state.filter.trim()))

/*
  Categories, and the tools in each, alphabetical by their label in the reader's language -- so the
  order holds in every locale, and a new tool needs no particular place in the catalogue.
*/
const groups = computed(() => {
  const collator = new Intl.Collator(locale.value)
  const byLabel = (a, b) => collator.compare(a.label, b.label)
  return TOOL_CATEGORIES.map((category) => ({
    key: category,
    label: t(`tools.categories.${category}`),
    tools: tools.value
      .filter(
        (tool) =>
          tool.category === category &&
          (!needle.value ||
            fold(`${tool.title} ${tool.description} ${tool.keywords}`).includes(needle.value))
      )
      .map((tool) => ({ ...tool, label: tool.title }))
      .sort(byLabel)
  }))
    .filter((group) => group.tools.length > 0)
    .sort(byLabel)
})

const selected = computed(() => tools.value.find((tool) => tool.id === state.selectedId) ?? null)

// METHODS

/** Lowercased and stripped of accents, so `écran` finds `ecran` and the other way round. */
function fold(str) {
  return deburr(str).toLowerCase()
}

function componentFor(tool) {
  if (!loaded.has(tool.id)) {
    loaded.set(
      tool.id,
      defineAsyncComponent({ loader: tool.component, loadingComponent: LoadingGeneric })
    )
  }
  return loaded.get(tool.id)
}

function selectTool(id) {
  state.selectedId = id
  if (!isWide.value) {
    state.listOpen = false
  }
  try {
    localStorage.setItem(LAST_TOOL_STORAGE_KEY, id)
  } catch {
    // -> Private browsing, or storage refused: the overlay just opens on the list next time
  }
}

/** Enter in the quick find opens the first tool it still lists. */
function selectFirstMatch() {
  const first = groups.value[0]?.tools[0]
  if (first) {
    selectTool(first.id)
  }
}

function close() {
  siteStore.$patch({ overlay: '' })
}

// MOUNTED

onMounted(() => {
  /*
    The tool asked for, else the one last used here -- either only if this session is still offered
    it. Below 900px the list is shown first all the same, since the list is how a phone gets anywhere.
  */
  let wanted = siteStore.overlayOpts?.tool ?? null
  if (!wanted) {
    try {
      wanted = localStorage.getItem(LAST_TOOL_STORAGE_KEY)
    } catch {
      wanted = null
    }
  }
  if (wanted && tools.value.some((tool) => tool.id === wanted)) {
    state.selectedId = wanted
    state.listOpen = !isWide.value && !siteStore.overlayOpts?.tool
  }
  // -> Straight into the quick find on a wide screen; on a phone a keyboard would cover the list
  if (isWide.value) {
    nextTick(() => iptFilter.value?.focus())
  }
})
</script>

<style lang="scss">
.tools {
  /* -> The ink, stated, for the reason `.glossary` gives */
  color: rgba(0, 0, 0, 0.87);

  @at-root .body--dark & {
    color: #fff;
  }

  &-sidebar {
    background-color: #f5f7fa;
    border-right: 1px solid rgba(0, 0, 0, 0.08);

    @at-root .body--dark & {
      background-color: $dark-5;
      border-right-color: rgba(255, 255, 255, 0.08);
    }
  }

  /* -> Three classes deep, to outrank the drawer's own scoped width; see `.glossary-sidebar--full` */
  & .tools-sidebar.tools-sidebar--full {
    grid-column: 1 / -1;
    width: 100%;

    &.w-drawer-enter-active,
    &.w-drawer-leave-active {
      transition: none;
    }
  }

  &-sidebar-search {
    flex-shrink: 0;
    padding: 12px 12px 4px;
  }

  &-sidebar-list {
    flex: 1 1 auto;
    min-height: 0;
  }

  /* -> Sticky over the sidebar's own colour, fainter than the tools, as the glossary's letters are */
  &-group {
    position: sticky;
    top: 0;
    z-index: 1;
    background-color: #f5f7fa;
    color: rgb(0 0 0 / 0.38);
    font-weight: 600;

    @at-root .body--dark & {
      background-color: $dark-5;
      color: rgb(255 255 255 / 0.45);
    }
  }

  &-item-active {
    background-color: rgba(25, 118, 210, 0.12);
    color: $primary;

    @at-root .body--dark & {
      background-color: rgba(255, 255, 255, 0.08);
      color: #fff;
    }
  }

  &-main {
    display: flex;
    flex-direction: column;

    @at-root .body--light & {
      background-color: $grey-1;
    }
  }

  &-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 2rem;
    text-align: center;
    opacity: 0.85;
  }

  &-panel {
    width: 100%;
    max-width: 960px;
    margin: 0 auto;
    padding: 2rem 1.5rem 3rem;
    container-type: inline-size;
  }

  /*
    A tool that is a drawing rather than a form (`fill` in the catalogue): the panel's whole width and
    height, which the tool's root takes with `flex: 1`.
  */
  &-panel--fill {
    max-width: none;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    padding-bottom: 1.5rem;
  }

  &-panel-hdr {
    display: flex;
    align-items: flex-start;
    gap: 1rem;
    margin-bottom: 2rem;
  }

  &-panel-icon {
    flex-shrink: 0;
    margin-top: 2px;
    color: $primary;

    @at-root .body--dark & {
      color: var(--color-primary-light);
    }
  }

  /* -> No `margin`: preflight already zeroes a heading's */
  &-panel-title {
    font-size: 1.75rem;
    font-weight: 600;
    line-height: 1.25;
  }

  &-panel-desc {
    margin-top: 0.25rem;
    font-size: 0.95rem;
    opacity: 0.7;
  }
}

/*
  The pieces every tool is built from, here with the overlay rather than repeated in each tool.

  `.tool-card` is a card on the panel -- white on its light grey, a step below its `dark-3` in dark
  mode, as the glossary's flags card is. `.tool-stack` spaces what is inside it; `.tool-grid` lays its
  children out in two columns where the panel has room for them, and one where it has not -- a
  container query, since the sidebar takes 300px of the window that a viewport breakpoint would not
  know about.
*/
.tool-card {
  padding: 1.25rem;
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 6px;
  background-color: #fff;

  @at-root .body--dark & {
    border-color: rgba(255, 255, 255, 0.14);
    background-color: var(--color-dark-4);
  }

  & + & {
    margin-top: 1rem;
  }
}

.tool-card-title {
  margin-bottom: 1rem;
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  opacity: 0.6;
}

.tool-stack {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.tool-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem 1.5rem;
  align-items: start;

  @container (min-width: 640px) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}

/* -> A line of controls -- toggles, a button -- that wraps rather than overflowing a phone */
.tool-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
}

.tool-error {
  font-size: 0.85rem;
  color: var(--color-negative);
}
</style>
