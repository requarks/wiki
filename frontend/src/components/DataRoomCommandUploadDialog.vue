<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 620px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-linux-terminal.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.command.title') }}</span>
      </w-card-section>
      <w-card-section class="text-body2 pb-0">{{ t('dataRoom.command.hint') }}</w-card-section>
      <w-card-section>
        <div class="flex flex-wrap items-end gap-3 sm:flex-nowrap">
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
            v-model="state.minutes"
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
            :label="t(`dataRoom.command.create`)"
            @click="create" />
        </div>
        <w-checkbox
          v-model="state.overwrite"
          class="mt-3"
          dense
          :label="t(`dataRoom.command.overwrite`)" />
        <div class="text-caption mt-1 opacity-70">{{ t('dataRoom.command.overwriteHint') }}</div>
      </w-card-section>
      <!-- -> Shown once: only a hash of the token in it is stored -->
      <w-card-section v-if="state.made" class="pt-0">
        <div class="data-room-command">
          <w-input
            type="textarea"
            autogrow
            monospaced
            :model-value="state.made.command"
            :label="t(`dataRoom.command.label`)"
            readonly
            dense
            hide-bottom-space />
          <div class="mt-3 flex items-start gap-3">
            <div class="text-caption min-w-0 flex-1">
              <div>{{ t('dataRoom.command.replacePath', { path: FILE_PATH }) }}</div>
              <div>
                {{
                  t(
                    state.made.uploads
                      ? 'dataRoom.command.worksOnce'
                      : 'dataRoom.command.worksUntil',
                    { date: userStore.formatDateTime(t, state.made.expiresAt) }
                  )
                }}
              </div>
              <div>
                {{
                  t(
                    state.made.overwrite
                      ? 'dataRoom.command.shownOnceOverwrite'
                      : 'dataRoom.command.shownOnce'
                  )
                }}
              </div>
            </div>
            <w-btn
              class="acrylic-btn flex-none"
              flat
              icon="la:copy"
              :color="dark.isActive ? `primary-light` : `primary`"
              :label="t(`common.actions.copy`)"
              @click="copy" />
          </div>
        </div>
      </w-card-section>
      <w-card-actions class="card-actions">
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
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDark } from '@/composables/dark'
import { useAttempt } from '@/composables/dataRoom'
import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { copyToClipboard } from '@/helpers/clipboard'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

/**
 * Makes a `curl` command that adds a file to the open data room, or replaces the one of its name, for a file on a server that nobody
 * wants to download only to upload it again.
 */

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogCancel } = useDialogComponent()

/** What stands in the command for the file, which only whoever runs it knows. */
const FILE_PATH = '/path/to/file'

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
  /** How many files, or null for any number. */
  uploads: 1,
  minutes: 60,
  /** Whether a file replaces the one that has its name. */
  overwrite: false,
  /** The command just made, as `{ command, uploads, overwrite, expiresAt }`. Nothing shows it again. */
  made: null
})

// COMPUTED

const uses = computed(() => [
  { value: 1, label: t('dataRoom.command.useOnce') },
  { value: null, label: t('dataRoom.command.useMany') }
])

const lifetimes = computed(() => [
  { value: 15, label: t('dataRoom.command.minutes', 15) },
  { value: 60, label: t('dataRoom.command.hours', 1) },
  { value: 24 * 60, label: t('dataRoom.command.hours', 24) }
])

// METHODS

function create() {
  return attempt(async () => {
    const { uploads, minutes, overwrite } = state
    const { token, expiresAt } = await dataRoomStore.createUploadToken({
      uploads,
      minutes,
      overwrite
    })
    const address = `${window.location.origin}/_api/${dataRoomStore.apiPath('/upload')}`
    state.made = {
      // -> Double quotes, which every shell takes, those of Windows included. The path goes last, where
      //    it is quickest to change
      command: `curl -H "X-Upload-Token: ${token}" "${address}" -F "file=@${FILE_PATH}"`,
      uploads,
      overwrite,
      expiresAt
    }
  })
}

async function copy() {
  try {
    await copyToClipboard(state.made.command)
    notify({ type: 'positive', message: t('dataRoom.copied') })
  } catch (err) {
    notify({ type: 'negative', message: t('dataRoom.copyFailed'), caption: err.message })
  }
}
</script>

<style scoped lang="scss">
.data-room-command {
  padding: 0.875rem 1rem;
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--color-positive) 14%, transparent);
}
</style>
