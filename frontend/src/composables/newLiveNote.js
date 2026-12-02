import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'

import { useLiveNoteStore } from '@/stores/liveNote'

/**
 * A new live note, and straight into it -- shared by the New menu and the list of recent notes at
 * `/_notes`. (`/n` does the same as a URL, for a link or a bookmark; see `pages/LiveNote.vue`.)
 *
 * Created by the server rather than at a URL made up here, so that the key is drawn from a
 * cryptographic source and nobody can open a note at an address of their choosing -- the key is the
 * only thing guarding it. See `models/liveNotes.ts`. Pushed rather than replaced, so that Back from the
 * note returns to wherever it was made from.
 *
 * Call it during `setup()`, like any composable: it reads the i18n catalogue, the router and the store.
 *
 * @returns {{ createLiveNote: () => Promise<void> }}
 */
export function useNewLiveNote() {
  const { t } = useI18n()
  const router = useRouter()
  const liveNoteStore = useLiveNoteStore()

  async function createLiveNote() {
    loading.show()
    try {
      const key = await liveNoteStore.create()
      await router.push(`/n/${key}`)
    } catch (err) {
      notify({
        type: 'negative',
        message: t('liveNote.createFailed'),
        caption: apiErrorMessage(err)
      })
    } finally {
      loading.hide()
    }
  }

  return { createLiveNote }
}
