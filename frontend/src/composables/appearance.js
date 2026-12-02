import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { useUserStore } from '@/stores/user'

/*
  The same preference as Profile → Info's Site Appearance, in the order a click walks through it.
  Icons are literals so `scripts/generate-icons.mjs` inlines them.
*/
const APPEARANCES = [
  { value: 'site', icon: 'la:adjust', label: 'profile.appearanceDefault' },
  { value: 'dark', icon: 'la:moon', label: 'profile.appearanceDark' },
  { value: 'light', icon: 'la:sun', label: 'profile.appearanceLight' }
]

/**
 * The header's appearance button: which of the three is in force, and a click that moves to the next.
 *
 * One button for guests and accounts alike -- where the choice is kept is the store's business
 * (`userStore.saveAppearance`): the profile when signed in, this browser otherwise.
 */
export function useAppearanceCycle() {
  const userStore = useUserStore()
  const { t } = useI18n()

  const current = computed(
    () => APPEARANCES.find((a) => a.value === userStore.appearance) ?? APPEARANCES[0]
  )
  const icon = computed(() => current.value.icon)
  const label = computed(() => t('common.header.appearance', { mode: t(current.value.label) }))

  async function cycle() {
    const idx = APPEARANCES.findIndex((a) => a.value === userStore.appearance)
    try {
      await userStore.saveAppearance(APPEARANCES[(idx + 1) % APPEARANCES.length].value)
    } catch (err) {
      notify({
        type: 'negative',
        message: t('profile.saveFailed'),
        caption: apiErrorMessage(err)
      })
    }
  }

  return { icon, label, cycle }
}
