import { defineStore } from 'pinia'

/**
 * What the instance-wide authentication settings allow whoever is looking — the admin area's
 * Authentication → Configuration screen, which is not part of any site.
 *
 * Each of those settings can be for some groups only, so what is held here is the server's answer for
 * the signed-in user rather than the setting. Before there is a session it is whether anybody at all is
 * allowed it, which is what the login panel needs to know about `allowPasskeys`.
 *
 * Separate from `site` because these hold for the whole instance, and from `user` because they have an
 * answer before there is one. `bootstrap` hands them over with the site, the flags and the session, so
 * an app load gets them without a request of its own.
 *
 * All default to what an untouched instance allows, so the first paint offers it rather than briefly
 * hiding it.
 */
export const useAuthConfigStore = defineStore('authConfig', {
  state: () => ({
    allowPasskeys: true,
    allowProfileEditing: true,
    allowPersonalTokens: true
  }),
  getters: {},
  actions: {
    apply(authConfig) {
      this.$patch({ ...authConfig })
    },
    /** Ask again, for the screen that changes the settings behind these. */
    async refresh() {
      const { auth } = await API_CLIENT.get('bootstrap', {
        searchParams: { hostname: window.location.hostname },
        cache: 'no-store'
      }).json()
      this.apply(auth)
    }
  }
})
