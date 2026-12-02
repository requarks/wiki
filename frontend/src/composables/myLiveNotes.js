import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { debounce } from 'es-toolkit/function'

import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'

import { useSiteStore } from '@/stores/site'

const PAGE_SIZE = 20

/**
 * The live notes this account created on this site, newest first, a page at a time and filtered by
 * title -- `GET /sites/:siteId/notes`, which lists nobody else's. The My Notes tab at `/_notes`.
 *
 * Open to `read:notes` as well as `write:notes`, so that somebody who has lost the second can still
 * get back to what they wrote; they read it from there, as its creator, private or not.
 *
 * Nothing is fetched until the caller asks (`load`); after that a new search or page fetches again
 * by itself. A new search starts from the first page, which is itself a reload when it was not on it
 * already.
 *
 * Call it during `setup()`, like any composable: it reads the i18n catalogue and the site store.
 */
export function useMyLiveNotes() {
  const { t } = useI18n()
  const siteStore = useSiteStore()

  const state = reactive({
    notes: [],
    loading: 0,
    search: '',
    /** What the list on screen was filtered by, which is what decides which empty state it shows. */
    appliedSearch: '',
    currentPage: 1,
    totalPages: 1
  })

  /** Asked here as `LiveNote.vue` asks it, so that a site without notes is not a red toast. */
  const notesEnabled = computed(
    () => siteStore.features.liveNotes && siteStore.features.collaborativeEditing
  )

  watch(
    () => state.search,
    debounce(() => {
      if (state.currentPage === 1) {
        load()
      } else {
        state.currentPage = 1
      }
    }, 400)
  )

  watch(() => state.currentPage, load)

  async function load() {
    if (!notesEnabled.value) {
      return
    }
    const search = state.search?.trim() ?? ''
    state.loading++
    try {
      const resp = await API_CLIENT.get(`sites/${siteStore.id}/notes`, {
        searchParams: {
          ...(search ? { filter: search } : {}),
          page: state.currentPage,
          limit: PAGE_SIZE
        }
      }).json()
      state.notes = resp?.notes ?? []
      state.totalPages = Math.max(1, Math.ceil((resp?.total ?? 0) / PAGE_SIZE))
      state.appliedSearch = search
    } catch (err) {
      notify({
        type: 'negative',
        message: t('liveNote.history.mineLoadFailed'),
        caption: apiErrorMessage(err)
      })
    } finally {
      state.loading--
    }
  }

  return { state, load }
}

/** Whether anybody has typed into a note: one nobody has still carries its creation time as `updatedAt`. */
export function isNoteEdited(note) {
  return (
    Temporal.Instant.compare(
      Temporal.Instant.from(note.updatedAt),
      Temporal.Instant.from(note.createdAt)
    ) > 0
  )
}

/** What each access reads as at a glance, beside its name. */
export const NOTE_ACCESS_ICONS = {
  editable: 'la:pen',
  locked: 'la:lock',
  private: 'la:user-lock'
}
