import { defineStore } from 'pinia'

import { useSiteStore } from './site'
import { useUserStore } from './user'

/**
 * The `glossary/access` request in flight, as `{ key, promise }`, so that a second caller asking for
 * the same `accessKey` waits for its answer rather than reading what was there before it was sent.
 * Outside the store's state because a promise is not state.
 */
let accessRequest = null

/**
 * What the current session may do with this site's glossary.
 *
 * Asked once per site and session (`glossary/access`) rather than per route, because `read:glossary`
 * does not depend on the page: it is a page permission whose rule's path is ignored, answered per
 * locale. That is also why it is not part of `userStore.pagePermissions`, which is fetched with a page
 * and is empty on every route that is not one -- the Library menu has to know on `/_tags` too.
 *
 * The overlay fetches the terms it lists itself, when it opens. What is held here is what the ARTICLE
 * needs, which outlives any one overlay: the terms linked automatically in page text, once per locale,
 * and the terms a reader has hovered, for the card (`helpers/glossaryLinker.js`, spec §9). Both are
 * dropped by `invalidate`, which the overlay calls after every write so that the page behind it
 * re-links at once.
 */
export const useGlossaryStore = defineStore('glossary', {
  state: () => ({
    /** Which `accessKey` this answer is for. */
    loadedFor: null,
    enabled: false,
    readableLocales: [],
    /** The locales this session may edit the glossary in -- `manage:glossary`, asked per locale. */
    manageableLocales: [],
    /** Bumped by `invalidate`, which is what a page's links are re-made on. */
    revision: 0
  }),
  getters: {
    /**
     * Everything the access answer depends on: the site, who is asking, and the two parts of the
     * site's configuration it is drawn from -- the glossary switch and the active locales. Whatever
     * changes it is a reason to ask again, which is what the watchers calling `ensureAccess` key on.
     *
     * The configuration matters as much as the session: an administrator who turns a locale on and
     * goes to a page in it has changed nothing about who they are, and was otherwise sent to the
     * glossary of a locale the stale answer did list, until a reload.
     */
    accessKey() {
      const siteStore = useSiteStore()
      const userStore = useUserStore()
      const locales = siteStore.locales.active.map((lc) => lc.code).join(',')
      return [
        siteStore.id,
        userStore.authenticated ? userStore.id : 'guest',
        siteStore.features.glossary ? 'on' : 'off',
        locales
      ].join(':')
    },
    /** Whether there is a glossary this session may open, in any locale. */
    isAvailable: (state) => state.enabled && state.readableLocales.length > 0,
    /** Whether this session may create, edit and delete terms in a locale. */
    canManageIn: (state) => (locale) => state.manageableLocales.includes(locale)
  },
  actions: {
    /**
     * Fetch the access answer, unless it is already the one for `accessKey`.
     *
     * A failure leaves the glossary unavailable rather than throwing: the menu row is the only thing
     * waiting on it, and a missing row is the right answer to not knowing.
     *
     * Resolves once the answer is in, including for a caller that arrives while somebody else's request
     * for the same key is still out: the page and the Library menu ask at boot, and the overlay opened
     * straight after would otherwise read the answer from before and call the glossary unavailable.
     */
    async ensureAccess() {
      const siteStore = useSiteStore()
      if (!siteStore.id) {
        return
      }
      const key = this.accessKey
      if (this.loadedFor === key) {
        if (accessRequest?.key === key) {
          await accessRequest.promise
        }
        return
      }
      this.loadedFor = key
      // -> Somebody else may read other terms, or none
      this.invalidate()
      const promise = this.fetchAccess(siteStore.id, key)
      accessRequest = { key, promise }
      try {
        await promise
      } finally {
        if (accessRequest?.promise === promise) {
          accessRequest = null
        }
      }
    },
    async fetchAccess(siteId, key) {
      try {
        const access = await API_CLIENT.get(`sites/${siteId}/glossary/access`).json()
        // -> Asked again for somebody else while this was in flight: that answer is the one to keep
        if (this.loadedFor !== key) {
          return
        }
        this.$patch({
          enabled: access.enabled,
          readableLocales: access.readableLocales ?? [],
          manageableLocales: access.manageableLocales ?? []
        })
      } catch (err) {
        console.warn(`Failed to fetch glossary access: ${err.message}`)
        if (this.loadedFor === key) {
          this.$patch({
            loadedFor: null,
            enabled: false,
            readableLocales: [],
            manageableLocales: []
          })
        }
      }
    },
    /**
     * The terms a page in this locale links automatically. Fetched once per locale and held, and
     * revalidated by the browser with the ETag the server answers with -- so a reload costs a 304
     * rather than the list.
     *
     * An empty list where it cannot be had: a page is better unlinked than broken.
     */
    autoLinkTerms(locale) {
      const siteStore = useSiteStore()
      if (!autoLinkCache.has(locale)) {
        autoLinkCache.set(
          locale,
          API_CLIENT.get(`sites/${siteStore.id}/glossary/autolink`, { searchParams: { locale } })
            .json()
            .catch((err) => {
              console.warn(`Failed to fetch the glossary terms to link: ${err.message}`)
              autoLinkCache.delete(locale)
              return []
            })
        )
      }
      return autoLinkCache.get(locale)
    },
    /**
     * A term in full, for the card shown over a link to it. Held for the session, like the list.
     *
     * @returns {Promise<object|null>} Null for a term that is gone, or not this reader's to read.
     */
    term(id) {
      const siteStore = useSiteStore()
      if (!termCache.has(id)) {
        termCache.set(
          id,
          API_CLIENT.get(`sites/${siteStore.id}/glossary/${id}`)
            .json()
            .catch(() => {
              termCache.delete(id)
              return null
            })
        )
      }
      return termCache.get(id)
    },
    /**
     * The id of the term a name or an alias belongs to, for a link written by hand to a term that is
     * not in the auto-link list -- one with `autoLink` off, or every one where auto-linking is off.
     */
    lookup(locale, name) {
      const siteStore = useSiteStore()
      const key = `${locale}|${name.toLocaleLowerCase(locale)}`
      if (!lookupCache.has(key)) {
        lookupCache.set(
          key,
          API_CLIENT.get(`sites/${siteStore.id}/glossary/lookup`, {
            searchParams: { locale, name }
          })
            .json()
            .then((found) => found?.id ?? null)
            .catch(() => null)
        )
      }
      return lookupCache.get(key)
    },
    /** Forget every term held, after a write or a change of who is asking. */
    invalidate() {
      autoLinkCache.clear()
      termCache.clear()
      lookupCache.clear()
      this.revision++
    }
  }
})

/*
  Promises rather than values, so that a page asking twice while the first request is out makes one
  request -- and outside the store's state, since none of it is anything a component draws.
*/
const autoLinkCache = new Map()
const termCache = new Map()
const lookupCache = new Map()
