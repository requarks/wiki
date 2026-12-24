import { defineStore } from 'pinia'

import { answered } from '@/helpers/apiError'

import { useSiteStore } from './site'
import { useUserStore } from './user'

/** The `datarooms/_access` request in flight, as `{ key, promise }`: see `stores/liveNote.js`. */
let accessRequest = null

const NO_ACCESS = {
  canCreate: false,
  canListUsers: false,
  canListGroups: false,
  defaultLifetimeDays: 30,
  maxLifetimeDays: 90,
  allowNeverExpire: false
}

/**
 * What this session may do about data rooms on this site, before any one room.
 *
 * Apart from `stores/dataRoom.js`, which is the room that is open: the header asks this one on every
 * screen, and must not bring the room's collaboration along with it.
 */
export const useDataRoomAccessStore = defineStore('dataRoomAccess', {
  state: () => ({
    loadedFor: null,
    ...NO_ACCESS
  }),
  getters: {
    /** Whether the site has data rooms. They need collaborative editing, as live notes do. */
    isEnabled() {
      const { features } = useSiteStore()
      return Boolean(features.dataRooms && features.collaborativeEditing)
    },
    /** Everything the answer depends on. Whatever changes it is a reason to ask again. */
    accessKey() {
      const siteStore = useSiteStore()
      const userStore = useUserStore()
      return [
        siteStore.id,
        userStore.authenticated ? userStore.id : 'guest',
        this.isEnabled ? 'on' : 'off'
      ].join(':')
    }
  },
  actions: {
    /** Fetch the answer, unless it is known already. As `ensureAccess` in the live note store. */
    async ensure() {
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
      this.$patch({ loadedFor: key, ...NO_ACCESS })
      if (!this.isEnabled || !useUserStore().authenticated) {
        return
      }
      const promise = this.fetch(siteStore.id, key)
      accessRequest = { key, promise }
      try {
        await promise
      } finally {
        if (accessRequest?.promise === promise) {
          accessRequest = null
        }
      }
    },
    async fetch(siteId, key) {
      try {
        const { enabled, ...access } = await API_CLIENT.get(
          `sites/${siteId}/datarooms/_access`
        ).json()
        if (enabled && this.loadedFor === key) {
          this.$patch(access)
        }
      } catch (err) {
        console.warn(`Failed to fetch data rooms access: ${err.message}`)
      }
    },
    /** Create a room, answering with its key. */
    async create({ name, expiresAt }) {
      const resp = await answered(
        API_CLIENT.post(`sites/${useSiteStore().id}/datarooms`, { json: { name, expiresAt } })
      )
      return resp.key
    }
  }
})
