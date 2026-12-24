import { useI18n } from 'vue-i18n'

import { fileSave } from 'browser-fs-access'

import { confirm } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { copyToClipboard } from '@/helpers/clipboard'

import { useDataRoomStore } from '@/stores/dataRoom'

/** Characters a file name may not hold on one system or another. */
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE_NAME = /[\\/:*?"<>|\u0000-\u001f]+/g

/**
 * Run something that asks the server, saying so when it fails. Answers whether it worked.
 *
 * @returns {(work: () => Promise<any>) => Promise<boolean>}
 */
export function useAttempt() {
  const { t } = useI18n()
  return async (work) => {
    loading.show()
    try {
      await work()
      return true
    } catch (err) {
      notify({
        type: 'negative',
        message: t('dataRoom.failed'),
        caption: apiErrorMessage(err)
      })
      return false
    } finally {
      loading.hide()
    }
  }
}

/** Copy the link to a file. An address and not a credential: it works for whoever is in the room, and says so. */
export function useCopyFileLink() {
  const { t } = useI18n()
  const dataRoomStore = useDataRoomStore()
  return async (file) => {
    try {
      await copyToClipboard(window.location.origin + dataRoomStore.fileUrl(file))
      notify({
        type: 'positive',
        message: t('dataRoom.file.linkCopied'),
        caption: t('dataRoom.file.linkCopiedHint')
      })
    } catch (err) {
      notify({ type: 'negative', message: t('dataRoom.copyFailed'), caption: err.message })
    }
  }
}

/** Give up what a link gave, for somebody who came in with one. */
export function useLeaveDataRoom() {
  const { t } = useI18n()
  const dataRoomStore = useDataRoomStore()
  const attempt = useAttempt()
  return () => {
    confirm({
      title: t('dataRoom.leave.title'),
      message: t('dataRoom.leave.hint'),
      cancel: true,
      okLabel: t('dataRoom.leave.action')
    }).onOk(() => attempt(() => dataRoomStore.leave()))
  }
}

/**
 * Everything in the room as one zip file, put together in the browser: nothing is stored on the way.
 *
 * The file is handed to the save picker as a promise, because a browser only shows one in answer to a
 * click, and by the time a large room has been read that click is long past.
 */
export function useDownloadDataRoom() {
  const { t } = useI18n()
  const dataRoomStore = useDataRoomStore()
  const attempt = useAttempt()

  async function zip() {
    const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js')
    const writer = new ZipWriter(new BlobWriter('application/zip'))
    for (const file of dataRoomStore.files) {
      const content = await API_CLIENT.get(dataRoomStore.apiPath(`/files/${file.id}/content`), {
        timeout: false
      }).blob()
      await writer.add(file.name, new BlobReader(content), {
        lastModDate: new Date(file.updatedAt)
      })
    }
    return writer.close()
  }

  return () =>
    attempt(async () => {
      const name = dataRoomStore.name.replace(UNSAFE_NAME, ' ').trim() || t('dataRoom.title')
      try {
        await fileSave(zip(), {
          fileName: `${name}.zip`,
          extensions: ['.zip'],
          mimeTypes: ['application/zip']
        })
      } catch (err) {
        // -> Dismissing the file picker is not a failure
        if (err.name !== 'AbortError') {
          throw err
        }
      }
    })
}
