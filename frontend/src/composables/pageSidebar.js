import { ref } from 'vue'

/**
 * Whether the reader has folded a page's sidebar -- the contents, tags, rating and last editor beside
 * the article -- away into the actions rail, to give the article the room. Per browser, like the
 * editor's pane layout (`editorPanes.js`): it is how somebody likes to read, not something about the
 * page, so one entry for every page on the site.
 */
const STORAGE_KEY = 'wiki.page.sidebarCollapsed'

// -> A browser blocking site data throws on merely reading `localStorage`; that is a first visit
function storedCollapsed() {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

/*
  One ref for the whole app rather than one per caller: the rail's button (`PageActionsCol`) and the
  column it folds (`pages/Index.vue`) are two components that have to agree.
*/
const collapsed = ref(storedCollapsed())

export function usePageSidebar() {
  function toggleCollapsed() {
    collapsed.value = !collapsed.value
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, String(collapsed.value))
    } catch {
      // -> Full, or storage denied: the sidebar still folds, it is just not remembered
    }
  }

  return { collapsed, toggleCollapsed }
}
