<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 640px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-event-log.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.activity.title') }}</span>
      </w-card-section>
      <w-card-section class="text-body2 pb-0">{{ t('dataRoom.activity.hint') }}</w-card-section>
      <div v-if="state.loading" class="p-8 text-center">
        <w-spinner color="primary" size="32px" />
      </div>
      <w-list v-else class="my-2 overflow-y-auto" separator style="max-height: 55vh">
        <w-item v-for="entry of state.entries" :key="entry.id">
          <w-item-section side>
            <w-icon :name="ICONS[entry.action]" size="20px" class="opacity-60" />
          </w-item-section>
          <w-item-section>
            <w-item-label>
              {{ sentence(entry) }}
              <w-badge
                v-if="entry.person.via === `mcp` && siteStore.showAiBadge"
                class="ml-1"
                color="purple"
                rounded>
                {{ t('common.page.aiBadge') }}
                <w-tooltip>{{ t('dataRoom.assistants.badgeHint') }}</w-tooltip>
              </w-badge>
            </w-item-label>
            <w-item-label caption>{{ userStore.formatDateTime(t, entry.createdAt) }}</w-item-label>
          </w-item-section>
        </w-item>
      </w-list>
      <w-card-actions class="card-actions">
        <w-space />
        <w-btn
          unelevated
          :label="t(`common.actions.close`)"
          color="primary"
          padding="xs md"
          @click="onDialogCancel" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAttempt } from '@/composables/dataRoom'
import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { personName } from '@/helpers/dataRoomFiles'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/** The data room's own log, for its managers: who opened it and what they changed. */

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent()

const dataRoomStore = useDataRoomStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

const { t } = useI18n()

const attempt = useAttempt()

const state = reactive({
  loading: true,
  entries: []
})

const ICONS = {
  create: 'la:plus-circle',
  open: 'la:door-open',
  enter: 'la:sign-in-alt',
  addFile: 'la:file-upload',
  editFile: 'la:pen',
  replaceFile: 'la:sync',
  renameFile: 'la:i-cursor',
  deleteFile: 'la:trash',
  restoreFile: 'la:history',
  setStartPage: 'la:home',
  clearStartPage: 'la:home',
  clearHistory: 'la:eraser',
  share: 'la:user-friends',
  addPass: 'la:key',
  revokePass: 'la:ban',
  addUploadToken: 'la:terminal',
  addReplaceToken: 'la:terminal',
  addFileRequest: 'la:inbox',
  revokeFileRequest: 'la:ban',
  renameRoom: 'la:i-cursor',
  changeExpiry: 'la:clock',
  allowAssistants: 'mdi:robot-excited-outline',
  blockAssistants: 'la:ban'
}

onMounted(async () => {
  await attempt(async () => {
    state.entries = await API_CLIENT.get(dataRoomStore.apiPath('/activity')).json()
  })
  state.loading = false
})

/** What an entry says. `detail` names a file, a pass's label or a date, by what happened. */
function sentence({ action, person, detail }) {
  if (action === 'changeExpiry' && !detail.expiresAt) {
    return t('dataRoom.activity.neverExpires', { name: personName(person) })
  }
  return t(`dataRoom.activity.${action}`, {
    ...detail,
    name: personName(person),
    date: userStore.formatDateTime(t, detail.expiresAt)
  })
}
</script>
