import { confirm } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { usePageStore } from '@/stores/page'
import { useUserStore } from '@/stores/user'

/**
 * Save the page in the store, asking first where that would undo what somebody else saved since it was
 * loaded.
 *
 * The server decides (`assertNothingUndone` in the backend's `models/pages.ts`): it refuses a save that
 * would change again a field a newer version changed. Saving over it sends the save again against that
 * newer version, so a third one arriving while the question was on screen is asked about in turn.
 *
 * Called with the loading overlay up, which is taken down while the question is.
 *
 * @param {Function} t The caller's `t`; there is no i18n instance to reach from outside a component.
 * @returns {Promise<boolean>} False when the author chose not to save: nothing was, and what they
 *   wrote is still unsaved in front of them.
 * @throws Whatever else the save failed with, for the caller to report.
 */
export async function savePage(t) {
  const pageStore = usePageStore()
  let options
  for (;;) {
    try {
      await pageStore.pageSave(options)
      return true
    } catch (err) {
      if (err?.data?.error !== 'pageSaveConflict') {
        throw err
      }
      const { conflict } = err.data
      loading.hide()
      if (!(await confirmOverwrite(t, conflict))) {
        return false
      }
      loading.show()
      options = { baseVersionId: conflict.versionId }
    }
  }
}

function confirmOverwrite(t, { authorName, versionDate }) {
  const date = useUserStore().formatDateTime(t, versionDate)
  return new Promise((resolve) => {
    confirm({
      title: t('editor.conflict.title'),
      message: [
        authorName
          ? t('editor.conflict.savedBy', { name: authorName, date })
          : t('editor.conflict.saved', { date }),
        t('editor.conflict.hint')
      ],
      cancel: true,
      persistent: true,
      color: 'negative',
      okLabel: t('editor.conflict.overwrite')
    })
      .onOk(() => resolve(true))
      .onCancel(() => resolve(false))
  })
}
