<template>
  <!--
    A base's header, in place of the page header and the actions rail (`pages/Index.vue`): what the page
    is on the left, and on the right what acts on the base as a whole -- who is in it, whether it is
    live, undo and redo, its history -- then watching the page and one menu holding what the rail
    offered. No Edit and no Print: a base is edited where it is read, and the page settings the editor
    holds are one entry of that menu.

    The page header's own background (`.page-header` in `css/_page-chrome.scss`, the tint of the page's
    icon colour included) on a shorter bar, so a base still reads as a page of this wiki.
  -->
  <div
    class="page-header base-page-header"
    :style="{ '--page-header-tint': pageIconColorValue(pageStore.iconColor) }"
    :lang="commonStore.locale"
    :dir="siteStore.localeDir(commonStore.locale)">
    <w-icon
      v-if="pageStore.icon"
      class="base-page-header-icon rounded"
      :class="pageIconColorClass(pageStore.iconColor)"
      :name="pageStore.icon"
      size="40px" />
    <!-- -> The page's own words, so in its language and direction -->
    <div
      class="base-page-header-text"
      :lang="pageStore.locale"
      :dir="siteStore.localeDir(pageStore.locale)">
      <h1 class="base-page-header-title">{{ pageStore.title }}</h1>
      <div v-if="pageStore.description" class="base-page-header-description">
        {{ pageStore.description }}
      </div>
    </div>

    <div class="base-page-header-actions">
      <!-- Who is here, and whether it is live -->
      <div class="base-page-header-presence">
        <w-avatar
          v-for="peer of people.slice(0, 6)"
          :key="peer.user.id"
          size="26px"
          class="base-page-header-peer"
          :style="{ backgroundColor: peer.user.color }">
          <img v-if="peer.user.hasAvatar" :src="`/_user/${peer.user.id}/avatar`" alt="" />
          <template v-else>{{ (peer.user.name || '?')[0].toUpperCase() }}</template>
          <w-tooltip>{{ peer.user.name }}</w-tooltip>
        </w-avatar>
        <span v-if="people.length > 6" class="base-page-header-more">+{{ people.length - 6 }}</span>
      </div>
      <div class="base-page-header-status" :class="`is-${statusKey}`">
        <span class="base-page-header-dot" />
        <template v-if="isHoldingChanges">
          {{ t('bases.status.unsent', { count: baseStore.pendingCount }, baseStore.pendingCount) }}
          <w-tooltip>{{ t('bases.status.unsentHint') }}</w-tooltip>
        </template>
        <template v-else>{{ t(`bases.status.${statusKey}`) }}</template>
      </div>
      <w-btn
        class="base-page-header-undo"
        flat
        dense
        round
        size="14px"
        icon="la:undo"
        color="grey"
        :disable="!baseStore.undoDepth || !canEdit || baseStore.unreachable"
        :aria-label="t('bases.undo')"
        @click="baseStore.undo()">
        <w-tooltip>{{ t('bases.undo') }}</w-tooltip>
      </w-btn>
      <w-btn
        class="base-page-header-undo"
        flat
        dense
        round
        size="14px"
        icon="la:redo"
        color="grey"
        :disable="!baseStore.redoDepth || !canEdit || baseStore.unreachable"
        :aria-label="t('bases.redo')"
        @click="baseStore.redo()">
        <w-tooltip>{{ t('bases.redo') }}</w-tooltip>
      </w-btn>
      <w-btn
        v-if="baseStore.rights.canReadHistory"
        flat
        dense
        round
        size="14px"
        icon="la:history"
        :color="historyOpen ? `primary` : `grey`"
        :aria-label="t('bases.history.title')"
        :aria-pressed="historyOpen"
        @click="emit('toggleHistory')">
        <w-tooltip>{{ t('bases.history.title') }}</w-tooltip>
      </w-btn>
      <!--
        Watching, as on any page: the button is the state -- filled and orange while watched. `mdi` for
        the filled bell, which Line Awesome lacks (see `PageHeader.vue`).
      -->
      <w-btn
        v-if="userStore.authenticated"
        flat
        dense
        round
        size="14px"
        :icon="pageStore.isWatching ? `mdi:bell` : `la:bell`"
        :color="pageStore.isWatching ? `deep-orange-9` : `grey`"
        :aria-label="pageStore.isWatching ? t(`common.page.unwatch`) : t(`common.page.watch`)"
        :aria-pressed="pageStore.isWatching"
        @click="toggleWatch">
        <w-tooltip>
          {{ pageStore.isWatching ? t('common.page.unwatch') : t('common.page.watch') }}
        </w-tooltip>
      </w-btn>
      <w-btn
        flat
        dense
        round
        size="14px"
        icon="la:ellipsis-v"
        color="grey"
        :aria-label="t('common.header.pageActions')">
        <w-tooltip>{{ t('common.header.pageActions') }}</w-tooltip>
        <w-menu
          class="translucent-menu"
          auto-close
          :anchor="`bottom ${endSide}`"
          :self="`top ${endSide}`"
          content-class="base-menu">
          <!-- -> A fixed width, so that a hint wraps rather than widens the menu -->
          <w-list dense style="width: 270px">
            <!--
              The properties panel, opened over the base rather than through the editor, which has
              nothing of a base's own to show. Its changes are saved or thrown away as it closes --
              see `onSettingsClosed`. Offered on a locked page too: the panel is where the lock is
              lifted, and it says plainly that a change will be refused while it stands.
            -->
            <w-item v-if="mayWritePage" clickable @click="openSettings">
              <w-item-section avatar><w-icon name="la:pen-nib" size="16px" /></w-item-section>
              <w-item-section>{{ t('bases.pageSettings') }}</w-item-section>
            </w-item>
            <w-item v-if="canDuplicate" clickable @click="duplicatePage">
              <w-item-section avatar><w-icon name="la:copy" size="16px" /></w-item-section>
              <w-item-section>{{ t('pageActions.duplicate') }}</w-item-section>
            </w-item>
            <w-item v-if="canRename" clickable @click="renamePage">
              <w-item-section avatar><w-icon name="la:share" size="16px" /></w-item-section>
              <w-item-section>{{ t('fileman.renameMovePage') }}</w-item-section>
            </w-item>
            <w-separator v-if="hasPageEntries" class="my-2" inset />
            <w-item clickable @click="emit('exportCsv')">
              <w-item-section avatar><w-icon name="la:file-download" size="16px" /></w-item-section>
              <w-item-section>{{ t('bases.export') }}</w-item-section>
            </w-item>
            <w-item v-if="canEdit" clickable @click="emit('importCsv')">
              <w-item-section avatar><w-icon name="la:file-upload" size="16px" /></w-item-section>
              <w-item-section>{{ t('bases.importCsv') }}</w-item-section>
            </w-item>
            <template v-if="baseStore.rights.canManage">
              <w-separator class="my-2" inset />
              <!--
                The page's edit lock, which the properties panel offers too -- here beside the
                structure lock, the other lock a base has, so the two are found together.
              -->
              <w-item clickable @click="toggleEditLock">
                <w-item-section avatar
                  ><w-icon :name="baseStore.editLocked ? `la:lock-open` : `la:lock`" size="16px"
                /></w-item-section>
                <w-item-section>{{
                  baseStore.editLocked ? t('editor.props.editUnlock') : t('editor.props.editLock')
                }}</w-item-section>
              </w-item>
              <w-item clickable @click="baseStore.setStructureLock(!baseStore.structureLocked)">
                <w-item-section avatar
                  ><w-icon
                    :name="baseStore.structureLocked ? `la:lock-open` : `la:lock`"
                    size="16px"
                /></w-item-section>
                <w-item-section>
                  <w-item-label>{{
                    baseStore.structureLocked
                      ? t('bases.unlockStructure')
                      : t('bases.lockStructure')
                  }}</w-item-label>
                  <w-item-label caption>{{ t('bases.structureLockHint') }}</w-item-label>
                </w-item-section>
              </w-item>
            </template>
            <template v-if="canDelete">
              <w-separator class="my-2" inset />
              <w-item clickable @click="deletePage">
                <w-item-section avatar
                  ><w-icon name="la:trash" size="16px" color="negative"
                /></w-item-section>
                <w-item-section class="text-negative">{{ t('common.page.delete') }}</w-item-section>
              </w-item>
            </template>
          </w-list>
        </w-menu>
      </w-btn>
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { confirm, dialog } from '@/composables/dialog'
import { loading } from '@/composables/loading'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { usePageActions } from '@/composables/pageActions'
import { savePage } from '@/composables/pageSave'
import { pageIconColorClass, pageIconColorValue } from '@/helpers/pageIconColors'

import { useBaseStore } from '@/stores/base'
import { useCommonStore } from '@/stores/common'
import { useEditorStore } from '@/stores/editor'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

defineProps({
  /** Whether the base's history panel is open, which the button beside undo and redo toggles. */
  historyOpen: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['toggleHistory', 'exportCsv', 'importCsv'])

const baseStore = useBaseStore()
const commonStore = useCommonStore()
const editorStore = useEditorStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

const { t } = useI18n()

const { canDuplicate, canRename, canDelete, duplicatePage, renamePage, deletePage } =
  usePageActions()

const canEdit = computed(() => baseStore.rights.canEdit)
/** Who else is here, one face per person. */
const people = computed(() => baseStore.people)

// -> What Edit on any other page asks: `write:pages` here, which the page's save checks
const mayWritePage = computed(() => userStore.pagePermissions.includes('write:pages'))
const hasPageEntries = computed(() => mayWritePage.value || canDuplicate.value || canRename.value)

/** Whether changes made here are waiting for the server to be reachable again. */
const isHoldingChanges = computed(() => baseStore.unreachable && baseStore.pendingCount > 0)

const statusKey = computed(() => {
  if (isHoldingChanges.value) {
    return 'offline'
  }
  if (baseStore.pendingCount > 0) {
    return 'saving'
  }
  return ['live', 'connecting', 'offline'].includes(baseStore.status) ? baseStore.status : 'offline'
})

// -> The menu hangs from the far edge of its button, which is the window's edge on either direction
const endSide = computed(() =>
  siteStore.localeDir(commonStore.locale) === 'rtl' ? 'left' : 'right'
)

/**
 * The properties panel, over the base. No editor is opened: the panel writes to the page store, and
 * the page store is saved without one, as the article layout's rail button already does -- a save
 * that leaves the stored content alone, since none was loaded (`pageSaveFields`).
 */
function openSettings() {
  siteStore.$patch({ sideDialogComponent: 'PagePropertiesDialog', sideDialogShown: true })
}

/*
  The panel closing -- its X, Escape, or a click beside it -- is where its changes are settled, since a
  base has no Save and Discard in its header for them to wait on. Nothing to ask when nothing changed,
  or when the editor is open, whose own header asks.
*/
watch(
  () => siteStore.sideDialogShown,
  (shown, wasShown) => {
    if (
      shown ||
      !wasShown ||
      siteStore.sideDialogComponent !== 'PagePropertiesDialog' ||
      editorStore.isActive ||
      !editorStore.hasPendingChanges
    ) {
      return
    }
    onSettingsClosed()
  }
)

/**
 * Save, discard, or go back to the panel. Escape and Keep Editing are the last, so that no way of
 * dismissing the question throws the changes away.
 */
function onSettingsClosed() {
  confirm({
    title: t('bases.settingsUnsaved.title'),
    icon: 'la:pen-nib',
    message: t('bases.settingsUnsaved.message'),
    cancel: true,
    cancelLabel: t('bases.settingsUnsaved.keepEditing'),
    okLabel: t('common.actions.save'),
    altLabel: t('common.actions.discard')
  })
    .onOk((answer) => (answer === 'alt' ? discardSettings() : saveSettings()))
    .onCancel(openSettings)
}

/** As the page header's Save does: the reason for the change first, where the site asks for one. */
function saveSettings() {
  // -> A reason is recorded on the version a save produces, and changing only the owners produces none
  if (siteStore.features.reasonForChange !== 'off' && editorStore.hasPendingPageChanges) {
    dialog({
      component: defineAsyncComponent(() => import('@/components/PageReasonForChangeDialog.vue')),
      componentProps: {
        required: siteStore.features.reasonForChange === 'required'
      }
    })
      .onOk(({ reason }) => {
        editorStore.$patch({ reasonForChange: reason })
        commitSettings()
      })
      // -> Backing out of the reason is not a decision about the changes, which are still there
      .onCancel(openSettings)
  } else {
    commitSettings()
  }
}

async function commitSettings() {
  loading.show()
  try {
    if (!(await savePage(t))) {
      // -> Back to the panel, where the changes still are
      openSettings()
      return
    }
    notify({ type: 'positive', message: t('bases.settingsUnsaved.saved') })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('bases.settingsUnsaved.saveFailed'),
      caption: apiErrorMessage(err)
    })
    // -> Back to the panel, where what was refused is still there to correct or throw away
    openSettings()
  } finally {
    loading.hide()
  }
}

/** Put the stored page back, as the page header's Discard does for a property edit made without an editor. */
async function discardSettings() {
  // -> Settled first: what is thrown away must not count as unsaved to anything that asks meanwhile
  editorStore.settleChanges()
  loading.show()
  try {
    await pageStore.cancelPageEdit()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('bases.settingsUnsaved.revertFailed'),
      caption: err.message
    })
  } finally {
    loading.hide()
  }
}

/**
 * Locks or unlocks the page against edits, as the properties panel's lock button does.
 *
 * The lock is read off `baseStore.editLocked` here rather than `pageStore.isEditLocked`: the base's
 * socket carries a change of lock to everyone with it open, and only the base store hears it.
 */
function toggleEditLock() {
  const lock = !baseStore.editLocked
  confirm({
    title: lock ? t('editor.props.editLock') : t('editor.props.editUnlock'),
    icon: lock ? 'la:lock' : 'la:lock-open',
    message: lock ? t('editor.props.editLockConfirm') : t('editor.props.editUnlockConfirm'),
    cancel: true,
    color: lock ? 'negative' : 'primary',
    okLabel: lock ? t('editor.props.editLockAction') : t('editor.props.editUnlockAction')
  }).onOk(async () => {
    try {
      await pageStore.pageSetEditLock(lock)
      // -> The broadcast says the same to everyone, this tab included; this is for not waiting on it
      baseStore.$patch({ editLocked: lock })
      notify({
        type: 'positive',
        message: lock ? t('editor.props.editLockDone') : t('editor.props.editUnlockDone')
      })
    } catch (err) {
      notify({
        type: 'negative',
        message: t('editor.props.editLockFailed'),
        caption: apiErrorMessage(err)
      })
    }
  })
}

async function toggleWatch() {
  const watching = !pageStore.isWatching
  try {
    await pageStore.pageWatch(watching)
  } catch (err) {
    notify({
      type: 'negative',
      message: t(watching ? 'common.page.watchFailed' : 'common.page.unwatchFailed'),
      caption: err.message
    })
  }
}
</script>

<style lang="scss">
.base-page-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  /* -> Its own height: the page header's 95px is pitched for a 64px icon over 34px display type */
  height: auto;
  min-height: 64px;
  padding: 8px 12px 8px 16px;

  &-icon {
    flex: none;
  }
  &-text {
    flex: 1;
    min-width: 0;
  }
  &-title {
    margin: 0;
    overflow: hidden;
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.3;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  &-description {
    overflow: hidden;
    font-size: 0.85rem;
    opacity: 0.65;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
  }
  &-presence {
    display: flex;
    align-items: center;
    margin: 0 4px;
  }
  &-peer {
    margin-inline-start: -6px;
    border: 2px solid #fff;
    color: #fff;
    font-size: 0.7rem;

    @at-root body.body--dark &, .w-dark-surface & {
      border-color: $dark-4;
    }
  }
  &-more {
    margin-inline-start: 4px;
    font-size: 0.75rem;
    opacity: 0.6;
  }
  &-status {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 6px;
    font-size: 0.75rem;
    opacity: 0.75;
    white-space: nowrap;

    &.is-live .base-page-header-dot {
      background-color: var(--color-positive);
    }
    /* -> `page-base-pulse` is declared with the base itself, in `PageBase.vue` */
    &.is-saving .base-page-header-dot {
      background-color: $primary;
      animation: page-base-pulse 1s infinite;
    }
    &.is-connecting .base-page-header-dot {
      background-color: #fb8c00;
    }
    &.is-offline .base-page-header-dot {
      background-color: var(--color-negative);
    }
  }
  &-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }

  /*
    A phone: the title keeps the row. The icon, the description and undo / redo give way, and the
    status words to their dot. Through the header, since the icon's own `display` outranks a lone class.
  */
  @media (max-width: $breakpoint-xs-max) {
    padding-inline-start: 12px;

    & &-icon,
    & &-description,
    & &-undo {
      display: none;
    }
    &-status {
      font-size: 0;
      gap: 0;
    }
  }
}
</style>
