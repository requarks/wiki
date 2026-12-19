import { computed, defineAsyncComponent } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { dialog } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { notifyRelinked } from '@/helpers/pageRelink'

import { usePageStore } from '@/stores/page'
import { useUserStore } from '@/stores/user'

/**
 * What can be done to the page on screen as a whole -- duplicate it, rename or move it, delete it --
 * for whichever control offers it: the page actions rail (`PageActionsCol.vue`) and a base's own header
 * (`BasePageHeader.vue`), which takes the rail's place on a base.
 */
export function usePageActions() {
  const pageStore = usePageStore()
  const userStore = useUserStore()
  const router = useRouter()
  const { t } = useI18n()

  /*
    Whoever may write the page may read its source too — the editor is what opens it — so the button is
    not hidden from an author whose rule grants the one and not the other. The API decides the same way.
  */
  const canViewSource = computed(
    () =>
      userStore.can('read:source') || userStore.can('write:pages') || userStore.can('manage:pages')
  )

  /**
   * Whether Duplicate Page is offered.
   *
   * Not `write:pages` on THIS page: a copy is a new page, saved wherever the author picks, and the save
   * is checked there. What duplicating needs of the source is its source, which is how a page can serve
   * as a template for authors who may not edit the template itself. So: source access here, and
   * `write:pages` somewhere on the site, or there is nowhere the copy could go.
   */
  const canDuplicate = computed(() => canViewSource.value && userStore.canWriteOnSite)
  const canRename = computed(() => userStore.can('manage:pages'))
  const canDelete = computed(() => userStore.can('delete:pages'))

  function duplicatePage() {
    dialog({
      component: defineAsyncComponent(() => import('../components/TreeBrowserDialog.vue')),
      componentProps: {
        mode: 'duplicatePage',
        folderPath: '',
        itemId: pageStore.id,
        itemTitle: pageStore.title,
        itemFileName: pageStore.path,
        locale: pageStore.locale
      }
    }).onOk((newPageOpts) => {
      pageStore.pageDuplicate({
        sourcePageId: pageStore.id,
        path: newPageOpts.path,
        title: newPageOpts.title,
        locale: newPageOpts.locale
      })
    })
  }

  function renamePage() {
    dialog({
      component: defineAsyncComponent(() => import('../components/TreeBrowserDialog.vue')),
      componentProps: {
        mode: 'renamePage',
        folderPath: '',
        itemId: pageStore.id,
        itemTitle: pageStore.title,
        itemFileName: pageStore.path,
        locale: pageStore.locale
      }
    }).onOk(async (renamedPageOpts) => {
      try {
        // -> The destination is a locale as well as a path: the same path in another locale is a move
        if (
          renamedPageOpts.path === pageStore.path &&
          renamedPageOpts.locale === pageStore.locale
        ) {
          await pageStore.pageRename({ id: pageStore.id, title: renamedPageOpts.title })
          notify({
            type: 'positive',
            message: t('pageActions.renameSuccess')
          })
        } else {
          const relinked = await pageStore.pageMove({
            id: pageStore.id,
            path: renamedPageOpts.path,
            title: renamedPageOpts.title,
            locale: renamedPageOpts.locale,
            updateLinks: renamedPageOpts.updateLinks
          })
          notify({
            type: 'positive',
            message: t('pageActions.moveSuccess')
          })
          notifyRelinked(relinked, t)
        }
      } catch (err) {
        notify({
          type: 'negative',
          message: err.message
        })
      }
    })
  }

  function deletePage() {
    dialog({
      component: defineAsyncComponent(() => import('../components/PageDeleteDialog.vue')),
      componentProps: {
        pageId: pageStore.id,
        pageName: pageStore.title
      }
    }).onOk(() => {
      router.replace('/')
    })
  }

  return {
    canViewSource,
    canDuplicate,
    canRename,
    canDelete,
    duplicatePage,
    renamePage,
    deletePage
  }
}
