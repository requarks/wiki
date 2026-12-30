import { defineStore } from 'pinia'

import { sortBy } from 'es-toolkit/array'
import { cloneDeep } from 'es-toolkit/object'
import semverGte from 'semver/functions/gte'

import { isAlertPending } from '@/helpers/adminAlerts'
import { answered } from '@/helpers/apiError'
import { useSiteStore } from './site'

export const useAdminStore = defineStore('admin', {
  state: () => ({
    currentSiteId: null,
    info: {
      currentVersion: 'n/a',
      latestVersion: 'n/a',
      assetsSize: 0,
      assetsTotal: 0,
      commentsTotal: 0,
      groupsTotal: 0,
      liveNotesTotal: 0,
      instancesTotal: 0,
      pagesTotal: 0,
      tagsTotal: 0,
      usersTotal: 0,
      webhooksTotal: 0,
      loginsPastDay: 0,
      isApiEnabled: false,
      isMCPEnabled: false,
      isMailConfigured: false,
      isMetricsEnabled: false,
      isScimEnabled: false,
      isSchedulerHealthy: false
    },
    /**
     * How the current site's storage is behaving, for the status light on the sidebar's Storage item.
     *
     * `degraded` names the targets that are not healthy, so the light can say more than that
     * something is wrong somewhere. Kept here rather than on the storage page because the sidebar
     * outlives it: the point of the light is to be visible from everywhere else in the admin area.
     */
    storageHealth: { status: 'healthy', degraded: [] },
    /**
     * Every admin alert this user may see, resolved ones included. Here rather than on the Alerts
     * screen because the dashboard and the sidebar's count read it too.
     */
    alerts: [],
    /** Whether `alerts` has been answered yet, so that an empty list can be told from an unknown one. */
    alertsLoaded: false,
    overlay: null,
    overlayOpts: {},
    sites: [],
    locales: [{ code: 'en', name: 'English' }]
  }),
  getters: {
    /**
     * `pending` until `fetchInfo` has both versions -- neither `latest` nor `outdated` can be
     * claimed before the server has answered.
     */
    versionStatus: (state) => {
      if (
        !state.info.currentVersion ||
        !state.info.latestVersion ||
        state.info.currentVersion === 'n/a' ||
        state.info.latestVersion === 'n/a'
      ) {
        return 'pending'
      }
      return semverGte(state.info.currentVersion, state.info.latestVersion) ? 'latest' : 'outdated'
    },
    /** The alerts waiting for somebody: what the dashboard shows. */
    pendingAlerts: (state) => state.alerts.filter(isAlertPending),
    /** The alerts somebody has acknowledged, and that still apply. */
    acknowledgedAlerts: (state) =>
      state.alerts.filter((alert) => !alert.resolvedAt && alert.acknowledgedAt),
    isVersionLatest() {
      return this.versionStatus === 'latest'
    }
  },
  actions: {
    async fetchLocales() {
      this.applyLocales(await API_CLIENT.get('locales').json())
    },
    /**
     * Take in the full list `GET /locales` answers with, from whoever already asked for it — the
     * locale admin page re-reads it after every install, and that is exactly when the interface
     * language menu has to learn about the new one.
     */
    applyLocales(locales) {
      // -> Installed only: everything reading this offers a locale to *use* — the interface language
      //    menu, a group's page rules — and one with no strings downloaded has nothing to offer.
      //    The locale admin page keeps the full list itself, since installing is what it is for.
      this.locales = sortBy(
        cloneDeep(locales ?? []).filter((lc) => lc.isInstalled),
        ['nativeName', 'name']
      )
    },
    async fetchInfo() {
      const resp = await API_CLIENT.get('system/info').json()
      this.info.pagesTotal = resp?.pagesTotal ?? 0
      this.info.assetsSize = resp?.assetsSize ?? 0
      this.info.assetsTotal = resp?.assetsTotal ?? 0
      this.info.commentsTotal = resp?.commentsTotal ?? 0
      this.info.groupsTotal = resp?.groupsTotal ?? 0
      this.info.instancesTotal = resp?.instancesTotal ?? 0
      this.info.liveNotesTotal = resp?.liveNotesTotal ?? 0
      this.info.tagsTotal = resp?.tagsTotal ?? 0
      this.info.usersTotal = resp?.usersTotal ?? 0
      this.info.webhooksTotal = resp?.webhooksTotal ?? 0
      this.info.loginsPastDay = resp?.loginsPastDay ?? 0
      this.info.currentVersion = resp?.currentVersion ?? 'n/a'
      this.info.latestVersion = resp?.latestVersion ?? 'n/a'
      this.info.isApiEnabled = resp?.isApiEnabled ?? false
      this.info.isMCPEnabled = resp?.isMCPEnabled ?? false
      this.info.isMetricsEnabled = resp?.isMetricsEnabled ?? false
      this.info.isScimEnabled = resp?.isScimEnabled ?? false
      this.info.isMailConfigured = resp?.isMailConfigured ?? false
      this.info.isSchedulerHealthy = resp?.isSchedulerHealthy ?? false
    },
    /**
     * Work out the site's storage health from a list of targets.
     *
     * The one place the rule lives, called both by `fetchStorageStatus` and by the storage page,
     * which has the same target list in front of it already and no reason to ask again for what it
     * just loaded. Both pass the same shape — `isEnabled` and `state.status` — which is why the
     * status endpoint answers with those fields rather than with a verdict of its own.
     */
    applyStorageTargets(targets) {
      const degraded = (targets ?? [])
        .filter((tgt) => tgt.isEnabled && ['warning', 'error'].includes(tgt.state?.status))
        .map((tgt) => ({ id: tgt.id, title: tgt.title, status: tgt.state.status }))
      this.storageHealth = {
        // -> Worst wins: one target that refused an upload is not softened by four that are fine
        status: degraded.some((tgt) => tgt.status === 'error')
          ? 'error'
          : degraded.length > 0
            ? 'warning'
            : 'healthy',
        degraded
      }
    },
    async fetchStorageStatus(siteId) {
      if (!siteId) {
        return
      }
      const resp = await API_CLIENT.get(`sites/${siteId}/storage/status`).json()
      this.applyStorageTargets(resp?.targets ?? [])
    },
    async fetchAlerts() {
      this.alerts = (await API_CLIENT.get('system/alerts').json()) ?? []
      this.alertsLoaded = true
    },
    /** Acknowledge an alert, for every administrator, or put it back on the dashboard. */
    async setAlertAcknowledged(key, acknowledged) {
      await answered(API_CLIENT.put(`system/alerts/${key}`, { json: { acknowledged } }))
      await this.fetchAlerts()
    },
    async fetchSites() {
      this.sites = (await API_CLIENT.get('sites').json()) ?? []
      /*
        A selection that is still listed stands. Otherwise -- nothing chosen yet, or the chosen site was
        just deleted -- fall back on the site being served at this hostname, so that the admin opens on
        the site in front of the user rather than on whichever one sorts first.
      */
      if (!this.sites.some((st) => st.id === this.currentSiteId)) {
        const hostSiteId = useSiteStore().id
        this.currentSiteId = this.sites.some((st) => st.id === hostSiteId)
          ? hostSiteId
          : (this.sites[0]?.id ?? null)
      }
    }
  }
})
