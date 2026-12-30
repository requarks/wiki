import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { notify } from '@/composables/notify'
import { alertFixRoute } from '@/helpers/adminAlerts'
import { apiErrorMessage } from '@/helpers/apiError'
import { useAdminStore } from '@/stores/admin'

/**
 * What an administrator reads and does about an admin alert, for the dashboard's banners and the
 * Alerts screen alike.
 */
export function useAdminAlerts() {
  const adminStore = useAdminStore()
  const router = useRouter()
  const { t } = useI18n()

  function alertTitle(alert) {
    const siteId = alert.data.siteId
    return t(`admin.alerts.items.${alert.key}.title`, {
      site: adminStore.sites.find((site) => site.id === siteId)?.title || siteId
    })
  }

  function alertHint(alert) {
    return t(`admin.alerts.items.${alert.key}.hint`)
  }

  function fixAlert(alert) {
    // -> The site is selected before navigating, so its screen mounts already on it rather than
    //    loading the previous site and then reloading
    if (alert.data.siteId) {
      adminStore.$patch({ currentSiteId: alert.data.siteId })
    }
    router.push(alertFixRoute(alert))
  }

  async function setAcknowledged(alert, acknowledged) {
    try {
      await adminStore.setAlertAcknowledged(alert.key, acknowledged)
      if (acknowledged) {
        notify({ type: 'positive', message: t('admin.alerts.acknowledgeSuccess') })
      }
    } catch (err) {
      notify({
        type: 'negative',
        message: t('admin.alerts.updateFailed'),
        caption: apiErrorMessage(err)
      })
    }
  }

  return { alertTitle, alertHint, fixAlert, setAcknowledged }
}
