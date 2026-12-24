import { createRouter, createMemoryHistory, createWebHistory } from 'vue-router'
import routes from './routes'
import { catchPastedSecrets, takeSecretFromAddress } from '@/helpers/dataRoomSecret'
import { isGlossaryOnlyChange } from '@/helpers/glossaryUrl'
import { trackHistoryEntries } from '@/helpers/scrollMemory'

export function initializeRouter() {
  const createHistory = import.meta.env.SSR ? createMemoryHistory : createWebHistory

  // -> Before the router reads the address, or anything else is asked for
  if (!import.meta.env.SSR) {
    takeSecretFromAddress()
  }

  const router = createRouter({
    // -> Browsing the glossary rewrites the query of the page behind it, which must stay where it is
    scrollBehavior: (to, from) => (isGlossaryOnlyChange(to, from) ? false : { left: 0, top: 0 }),
    routes,
    history: createHistory(import.meta.env.BASE_URL)
  })

  // -> The article scrolls in a column of its own, which `scrollBehavior` cannot reach: see the helper
  if (!import.meta.env.SSR) {
    trackHistoryEntries(router)
    catchPastedSecrets(router)
  }

  return router
}
