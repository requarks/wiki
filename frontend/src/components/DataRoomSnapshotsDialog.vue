<template>
  <w-dialog v-model="dialogVisible" @hide="onDialogHide">
    <w-card style="width: 900px; max-width: calc(100vw - 32px)">
      <w-card-section class="card-header">
        <w-icon name="img:/_assets/icons/fluent-event-log.svg" size="sm" class="mr-2" />
        <span>{{ t('dataRoom.snapshots.title') }}</span>
      </w-card-section>
      <w-card-section class="text-body2 pb-0">{{ t('dataRoom.snapshots.hint') }}</w-card-section>
      <w-card-section>
        <div v-if="state.loading" class="p-8 text-center">
          <w-spinner color="primary" size="32px" />
        </div>
        <div v-else-if="state.snapshots.length < 1" class="p-8 text-center opacity-60">
          {{ t('dataRoom.snapshots.none') }}
        </div>
        <div v-else class="flex flex-wrap gap-4 sm:flex-nowrap">
          <w-list class="data-room-snapshot-list" dense>
            <w-item
              v-for="snapshot of state.snapshots"
              :key="snapshot.id"
              clickable
              :active="snapshot.id === state.selected?.id"
              active-class="bg-primary text-white"
              @click="state.selected = snapshot">
              <w-item-section>
                <w-item-label>{{ relativeDate(snapshot.createdAt) }}</w-item-label>
                <w-item-label caption>{{
                  userStore.formatDateTime(t, snapshot.createdAt)
                }}</w-item-label>
                <w-item-label v-if="isUpload" caption>{{
                  filesize(snapshot.size, { standard: 'jedec' })
                }}</w-item-label>
              </w-item-section>
            </w-item>
          </w-list>
          <div v-if="isUpload" class="text-body2 min-w-0 flex-1 opacity-70">
            {{ t('dataRoom.snapshots.noPreview') }}
          </div>
          <pre v-else class="data-room-snapshot">{{ state.selected?.content }}</pre>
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
        <w-btn
          unelevated
          :label="t(`dataRoom.snapshots.restore`)"
          color="primary"
          padding="xs md"
          :disabled="!state.selected"
          @click="restore" />
      </w-card-actions>
    </w-card>
  </w-dialog>
</template>

<script setup>
import { onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { filesize } from 'filesize'

import { useAttempt } from '@/composables/dataRoom'
import { dialogComponentEmits, useDialogComponent } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { answered } from '@/helpers/apiError'
import { relativeDate } from '@/helpers/datetime'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useUserStore } from '@/stores/user'

/**
 * What a file was at some moments of the last day, and putting one of them back. The server makes the
 * change, for everybody who has the file open. A document's are shown; an upload's, which may be
 * anything, are told apart by when they were replaced and how large they were.
 */

const props = defineProps({
  file: {
    type: Object,
    required: true
  }
})

defineEmits(dialogComponentEmits)

const { dialogVisible, onDialogHide, onDialogOK, onDialogCancel } = useDialogComponent()

const dataRoomStore = useDataRoomStore()
const userStore = useUserStore()

const { t } = useI18n()

const attempt = useAttempt()

const isUpload = props.file.kind === 'upload'

const path = dataRoomStore.apiPath(`/files/${props.file.id}/snapshots`)

const state = reactive({
  loading: true,
  snapshots: [],
  selected: null
})

onMounted(async () => {
  await attempt(async () => {
    state.snapshots = await API_CLIENT.get(path).json()
    state.selected = state.snapshots[0] ?? null
  })
  state.loading = false
})

async function restore() {
  if (
    await attempt(() =>
      answered(API_CLIENT.post(path, { json: { snapshotId: state.selected.id } }))
    )
  ) {
    notify({ type: 'positive', message: t('dataRoom.snapshots.restored') })
    onDialogOK()
  }
}
</script>

<style scoped lang="scss">
.data-room-snapshot-list {
  flex: none;
  width: 220px;
  max-height: 50vh;
  overflow-y: auto;

  // -> The grey of a caption cannot be read on the colour of the selected row
  .bg-primary :deep(.w-item-label) {
    color: inherit;
  }
}

.data-room-snapshot {
  flex: 1;
  min-width: 0;
  height: 50vh;
  margin: 0;
  padding: 0.75rem;
  overflow: auto;
  border: 1px solid rgb(0 0 0 / 0.12);
  border-radius: 4px;
  font-family: 'Roboto Mono', monospace;
  font-size: 0.8125rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;

  @at-root .body--dark & {
    border-color: rgb(255 255 255 / 0.15);
  }
}
</style>
