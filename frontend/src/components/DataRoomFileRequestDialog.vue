<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card class="flex min-h-0 flex-col" style="width: 620px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header flex-none">
        <w-icon name="img:/_assets/icons/ultraviolet-inbox.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.request.title') }}</span>
      </w-card-section>
      <div class="min-h-0 flex-1 overflow-y-auto">
        <w-card-section class="text-body2 pb-0">{{ t('dataRoom.request.hint') }}</w-card-section>
        <w-card-section>
          <w-form ref="form" @submit="create">
            <w-input
              ref="nameField"
              v-model="state.name"
              dense
              no-autofill
              :label="t(`dataRoom.request.name`)"
              :hint="t(`dataRoom.request.nameHint`)"
              :rules="[(val) => val.trim().length > 0 || t(`dataRoom.share.passLabelMissing`)]"
              lazy-rules="ondemand" />
            <div class="mt-3 flex flex-wrap items-end gap-3 sm:flex-nowrap">
              <w-select
                v-model="state.uploads"
                class="min-w-0 flex-1"
                :options="uses"
                :label="t(`dataRoom.command.use`)"
                emit-value
                map-options
                options-dense
                dense
                hide-bottom-space />
              <w-select
                v-model="state.days"
                class="min-w-0 flex-1"
                :options="lifetimes"
                :label="t(`dataRoom.command.expiry`)"
                emit-value
                map-options
                options-dense
                dense
                hide-bottom-space />
              <w-btn
                unelevated
                no-caps
                color="primary"
                :label="t(`dataRoom.request.create`)"
                type="submit" />
            </div>
          </w-form>
        </w-card-section>
        <!-- -> Shown once: only a hash of what follows the # is stored -->
        <w-card-section v-if="state.made" class="pt-0">
          <div class="data-room-request">
            <div class="flex items-end gap-2">
              <w-input
                class="min-w-0 flex-1"
                :model-value="state.made.link"
                :label="t(`dataRoom.share.linkMade`, { label: state.made.name })"
                readonly
                dense
                hide-bottom-space />
              <w-btn
                class="acrylic-btn"
                flat
                icon="la:copy"
                :color="dark.isActive ? `primary-light` : `primary`"
                :label="t(`common.actions.copy`)"
                @click="copy" />
            </div>
            <div class="text-caption mt-2">{{ t('dataRoom.command.shownOnce') }}</div>
          </div>
        </w-card-section>
        <template v-if="state.requests.length > 0">
          <w-card-section class="text-subtitle2 pt-0 pb-1">
            {{ t('dataRoom.request.open') }}
          </w-card-section>
          <w-list dense class="px-1 pb-2">
            <w-item v-for="request of state.requests" :key="request.id">
              <w-item-section avatar class="!min-w-0 !pr-3">
                <w-icon name="la:inbox" size="24px" class="opacity-60" />
              </w-item-section>
              <w-item-section>
                <w-item-label>{{ request.name }}</w-item-label>
                <w-item-label caption>{{ summary(request) }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <w-btn
                  class="acrylic-btn"
                  flat
                  no-caps
                  size="sm"
                  color="negative"
                  :label="t(`dataRoom.share.revoke`)"
                  @click="revoke(request)" />
              </w-item-section>
            </w-item>
          </w-list>
        </template>
      </div>
      <w-card-actions class="card-actions flex-none">
        <w-space />
        <w-btn
          class="acrylic-btn"
          flat
          :label="t(`common.actions.close`)"
          color="cancel"
          padding="xs md"
          @click="onDialogCancel" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { useAttempt } from '@/composables/dataRoom'
import { confirm, dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { copyToClipboard } from '@/helpers/clipboard'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

/**
 * Makes a link for somebody outside to send files to the open data room without seeing any of it
 * (`pages/DataRoomUpload.vue` is what it opens), and takes back the ones that still work: a manager
 * any of them, anybody else their own.
 */

defineEmits(dialogComponentEmits)

const nameField = ref(null)
const form = ref(null)

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent({
  autofocus: () => nameField.value
})

// STORES

const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// COMPOSABLES

const dark = useDark()

// DATA

const attempt = useAttempt()

const state = reactive({
  name: '',
  /** How many files, or null for any number. */
  uploads: 5,
  days: 7,
  /** The link just made, as `{ name, link }`. Nothing shows it again. */
  made: null,
  requests: []
})

// COMPUTED

const uses = computed(() => [
  ...[1, 5, 10, 25].map((count) => ({ value: count, label: t('dataRoom.request.files', count) })),
  { value: null, label: t('dataRoom.command.useMany') }
])

const lifetimes = computed(() =>
  [1, 7, 30].map((days) => ({ value: days, label: t('dataRoom.share.passDays', days) }))
)

// METHODS

function summary(request) {
  return [
    request.uploadsLeft === null
      ? t('dataRoom.command.useMany')
      : t('dataRoom.request.filesLeft', request.uploadsLeft),
    t('dataRoom.share.passExpires', { when: userStore.formatDateTime(t, request.expiresAt) })
  ].join(' · ')
}

async function load() {
  state.requests = await API_CLIENT.get(dataRoomStore.apiPath('/file-requests')).json()
}

async function create() {
  if (!(await form.value.validate(true))) {
    return
  }
  await attempt(async () => {
    const name = state.name.trim()
    const { token } = await dataRoomStore.createFileRequest({
      name,
      uploads: state.uploads,
      minutes: state.days * 24 * 60
    })
    state.made = { name, link: `${window.location.origin}/p/${dataRoomStore.key}/upload#${token}` }
    state.name = ''
    await load()
  })
}

function revoke(request) {
  confirm({
    title: t('dataRoom.request.revokeTitle', { label: request.name }),
    message: t('dataRoom.request.revokeHint'),
    cancel: true,
    color: 'negative',
    okLabel: t('dataRoom.share.revoke')
  }).onOk(() =>
    attempt(async () => {
      await API_CLIENT.delete(dataRoomStore.apiPath(`/file-requests/${request.id}`)).json()
      state.made = null
      await load()
    })
  )
}

async function copy() {
  try {
    await copyToClipboard(state.made.link)
    notify({ type: 'positive', message: t('dataRoom.copied') })
  } catch (err) {
    notify({ type: 'negative', message: t('dataRoom.copyFailed'), caption: err.message })
  }
}

// MOUNTED

onMounted(() => attempt(load))
</script>

<style scoped lang="scss">
.data-room-request {
  padding: 0.875rem 1rem;
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--color-positive) 14%, transparent);
}
</style>
