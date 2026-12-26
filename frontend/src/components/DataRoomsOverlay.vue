<template>
  <w-layout view="hHh lpR fFf" container>
    <w-header class="card-header">
      <div class="flex flex-1 items-center px-4 py-2">
        <w-icon name="img:/_assets/icons/ultraviolet-lock.svg" left size="md" />
        <div>
          <span>{{ t('admin.utilities.dataRooms.title') }}</span>
          <div class="text-caption">{{ t('admin.utilities.dataRooms.subtitle') }}</div>
        </div>
        <w-space />
        <w-btn-group push>
          <w-btn
            push
            color="grey-6"
            text-color="white"
            :aria-label="t(`common.actions.refresh`)"
            icon="la:redo-alt"
            :loading="state.loading"
            @click="load">
            <w-tooltip anchor="center left" self="center right">{{
              t(`common.actions.refresh`)
            }}</w-tooltip>
          </w-btn>
          <w-btn
            push
            color="white"
            text-color="grey-7"
            :label="t(`common.actions.close`)"
            icon="la:times"
            @click="close" />
        </w-btn-group>
      </div>
    </w-header>
    <w-page-container>
      <w-page class="flex flex-col gap-4 p-4">
        <w-banner
          v-if="state.instanceKey"
          rounded
          :class="
            isKeySettled
              ? dark.isActive
                ? `bg-dark-3 text-grey-4`
                : `bg-grey-2 text-grey-8`
              : `bg-orange-9 text-white`
          ">
          <template #avatar><w-icon name="la:key" size="sm" /></template>
          {{ keyStatus }}
        </w-banner>
        <w-card>
          <div class="flex flex-wrap items-center gap-4 px-4 py-3">
            <w-select
              v-model="state.siteId"
              style="min-width: 220px"
              :options="siteOptions"
              option-value="id"
              option-label="title"
              emit-value
              map-options
              options-dense
              dense
              hide-bottom-space
              :aria-label="t('admin.utilities.dataRooms.site')" />
            <w-checkbox
              v-model="state.neverExpiring"
              :label="t('admin.utilities.dataRooms.neverExpiring')" />
            <w-space />
            <span class="text-caption opacity-70">{{
              t(
                'admin.utilities.dataRooms.count',
                { count: rows.length, size: size(totalSize) },
                rows.length
              )
            }}</span>
          </div>
        </w-card>
        <w-banner
          v-if="rows.length < 1 && !state.loading"
          rounded
          :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
          {{ t('admin.utilities.dataRooms.none') }}
        </w-banner>
        <w-card v-else>
          <w-table :rows="rows" :columns="columns" row-key="id" flat :loading="state.loading">
            <template #body-cell-name="props">
              <w-td :props="props">
                <strong v-if="props.value" class="break-words">{{ props.value }}</strong>
                <span v-else class="text-grey italic">{{ t('dataRoom.list.unreadable') }}</span>
                <div class="text-caption opacity-60">
                  {{
                    t('admin.utilities.dataRooms.createdBy', {
                      name: props.row.creator?.name ?? t('admin.utilities.dataRooms.accountGone'),
                      when: relativeDate(props.row.createdAt)
                    })
                  }}
                </div>
              </w-td>
            </template>
            <template #body-cell-access="props">
              <w-td :props="props">
                <ul class="data-rooms-access">
                  <li v-for="member of props.row.members" :key="member.id">
                    <w-icon
                      :name="member.kind === `group` ? `la:users` : `la:user-circle`"
                      size="16px" />
                    <span class="break-words">{{ member.name }}</span>
                    <span class="opacity-60">{{ t(`dataRoom.role.${member.role}`) }}</span>
                  </li>
                  <li v-for="pass of props.row.passes" :key="pass.id">
                    <w-icon :name="pass.hasPassword ? `la:key` : `la:link`" size="16px" />
                    <span class="break-words">{{
                      pass.label ?? t('admin.utilities.dataRooms.passUnreadable')
                    }}</span>
                    <span class="opacity-60">{{ t(`dataRoom.role.${pass.role}`) }}</span>
                  </li>
                </ul>
              </w-td>
            </template>
            <template #body-cell-size="props">
              <w-td :props="props">
                <div>{{ size(props.value) }}</div>
                <small class="text-grey">{{
                  t('admin.utilities.dataRooms.files', props.row.files)
                }}</small>
              </w-td>
            </template>
            <template #body-cell-lastActivityAt="props">
              <w-td :props="props">
                <span :title="userStore.formatDateTime(t, props.value)">{{
                  relativeDate(props.value)
                }}</span>
              </w-td>
            </template>
            <template #body-cell-expiresAt="props">
              <w-td :props="props">
                <span v-if="props.value" :title="userStore.formatDateTime(t, props.value)">{{
                  daysUntil(props.value)
                }}</span>
                <strong v-else>{{ t('dataRoom.expiry.neverOption') }}</strong>
              </w-td>
            </template>
            <template #body-cell-actions="props">
              <w-td :props="props">
                <w-btn
                  class="acrylic-btn"
                  flat
                  size="sm"
                  icon="la:trash-alt"
                  color="negative"
                  :label="t('common.actions.delete')"
                  @click="remove(props.row)" />
              </w-td>
            </template>
          </w-table>
        </w-card>
      </w-page>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { computed, onMounted, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import { filesize } from 'filesize'

import { useDark } from '@/composables/dark'
import { confirm } from '@/composables/dialog'
import { notify } from '@/composables/notify'
import { answered, apiErrorMessage } from '@/helpers/apiError'
import { daysUntil, relativeDate } from '@/helpers/datetime'

import { useAdminStore } from '@/stores/admin'
import { useUserStore } from '@/stores/user'

/**
 * Every data room of the instance, for an administrator: its name, who may enter it, how much it holds
 * and when it goes. To find the ones nobody uses any more and delete them, and nothing else -- a room is
 * not opened from here, nor does its row carry its address, since an administrator is not let into a
 * room by being one (`GET /datarooms`).
 */

// COMPOSABLES

const dark = useDark()

// STORES

const adminStore = useAdminStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  loading: false,
  /** The site the list is narrowed to, or an empty string for all of them. */
  siteId: '',
  neverExpiring: false,
  rooms: [],
  instanceKey: null
})

// COMPUTED

const siteOptions = computed(() => [
  { id: '', title: t('admin.utilities.dataRooms.allSites') },
  ...adminStore.sites
])

const rows = computed(() =>
  state.rooms.filter(
    (room) =>
      (!state.siteId || room.siteId === state.siteId) && (!state.neverExpiring || !room.expiresAt)
  )
)

const totalSize = computed(() => rows.value.reduce((sum, room) => sum + room.size, 0))

/** Whether the key in use is one this server has, and the one it was told to use. */
const isKeySettled = computed(
  () => state.instanceKey.source !== 'missing' && !state.instanceKey.pendingKeyId
)

const keyStatus = computed(() => {
  const { source, activeKeyId, pendingKeyId } = state.instanceKey
  if (source === 'missing') {
    return t('admin.utilities.dataRooms.key.missing', { id: activeKeyId })
  }
  if (pendingKeyId) {
    return t('admin.utilities.dataRooms.key.pending', { id: activeKeyId, pending: pendingKeyId })
  }
  return source === 'supplied'
    ? t('admin.utilities.dataRooms.key.supplied', { id: activeKeyId })
    : t('admin.utilities.dataRooms.key.stored', { id: activeKeyId })
})

const columns = computed(() => [
  {
    name: 'name',
    label: t('admin.utilities.dataRooms.field.name'),
    align: 'left',
    field: 'name',
    sortable: true
  },
  { name: 'access', label: t('admin.utilities.dataRooms.field.access'), align: 'left' },
  {
    name: 'size',
    label: t('admin.utilities.dataRooms.field.size'),
    align: 'left',
    field: 'size',
    sortable: true
  },
  {
    name: 'lastActivityAt',
    label: t('admin.utilities.dataRooms.field.lastActivity'),
    align: 'left',
    field: 'lastActivityAt',
    sortable: true
  },
  {
    name: 'expiresAt',
    label: t('admin.utilities.dataRooms.field.expires'),
    align: 'left',
    field: 'expiresAt',
    sortable: true
  },
  { name: 'actions', label: '', align: 'right' }
])

// METHODS

function close() {
  adminStore.$patch({ overlay: '' })
}

function size(bytes) {
  return filesize(bytes, { round: 0, standard: 'jedec' })
}

async function load() {
  state.loading = true
  try {
    const { rooms, instanceKey } = await API_CLIENT.get('datarooms').json()
    Object.assign(state, { rooms, instanceKey })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.utilities.dataRooms.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading = false
}

function remove(room) {
  confirm({
    title: t('dataRoom.delete.title'),
    icon: 'img:/_assets/icons/fluent-delete-bin.svg',
    message: t('admin.utilities.dataRooms.deleteConfirm', {
      name: room.name ?? t('dataRoom.list.unreadable')
    }),
    caption: t('admin.utilities.dataRooms.deleteHint'),
    cancel: true,
    color: 'negative',
    okLabel: t('common.actions.delete')
  }).onOk(async () => {
    try {
      await answered(API_CLIENT.delete(`datarooms/${room.id}`))
      state.rooms = state.rooms.filter((entry) => entry.id !== room.id)
      notify({ type: 'positive', message: t('admin.utilities.dataRooms.deleted') })
    } catch (err) {
      notify({
        type: 'negative',
        message: t('admin.utilities.dataRooms.deleteFailed'),
        caption: apiErrorMessage(err)
      })
    }
  })
}

// MOUNTED

onMounted(load)
</script>

<style scoped lang="scss">
.data-rooms-access {
  margin: 0;
  padding: 0;
  list-style: none;

  > li {
    display: flex;
    align-items: center;
    gap: 6px;
    line-height: 1.6;
  }
}
</style>
