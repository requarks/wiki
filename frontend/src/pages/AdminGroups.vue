<template>
  <w-page class="admin-groups">
    <!--
      The title keeps a width it can be read at, so the buttons go to a line of their own when there is
      no room for both. On a phone the labelled ones stretch to fill it.
    -->
    <div class="flex flex-wrap items-center gap-y-3 p-4">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-people.svg" />
      </div>
      <div class="min-w-[220px] flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.groups.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.groups.subtitle') }}
        </div>
      </div>
      <div class="flex max-w-full flex-wrap items-center gap-2 max-sm:w-full">
        <w-btn
          class="acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/groups`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="acrylic-btn"
          icon="la:redo-alt"
          flat
          color="secondary"
          :aria-label="t(`common.actions.refresh`)"
          @click="load"
          :loading="state.loading > 0">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="max-sm:grow"
          v-if="canManage"
          unelevated
          icon="la:plus"
          :label="t(`admin.groups.create`)"
          color="primary"
          @click="createGroup" />
      </div>
    </div>
    <w-separator inset />
    <div class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12">
        <w-card>
          <w-card-section class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <w-input
              class="w-full sm:w-72"
              v-model="state.search"
              dense
              clearable
              :placeholder="t(`admin.groups.search`)">
              <template #prepend
                ><w-icon class="opacity-50" name="la:search" size="20px"
              /></template>
            </w-input>
            <!--
              Up 2px: the caps stand on a skirt drawn below their box and the selected one is sunk onto
              it, so centring the box leaves the group sitting lower than the field beside it.
            -->
            <w-btn-toggle
              class="relative -top-0.5"
              v-model="state.filter"
              depth
              no-caps
              toggle-color="primary"
              :aria-label="t(`admin.groups.filter`)"
              :options="filters" />
            <div class="ml-auto text-caption text-grey-7 dark:text-grey-5" aria-live="polite">
              {{ t('admin.groups.total', { count: visibleGroups.length }) }}
            </div>
          </w-card-section>
          <w-separator />
          <!--
            The row opens the group, so the only control in it is the menu. The name is a link to the
            same place, for the keyboard and for opening one in a new tab.
          -->
          <w-table
            class="[&_th]:bg-grey-1 dark:[&_th]:bg-dark-4"
            :rows="visibleGroups"
            :columns="headers"
            row-key="id"
            flat
            clickable-rows
            default-sort="name"
            :row-class="rowClass"
            :loading="state.loading > 0"
            @row-click="editGroup">
            <template #body-cell-name="props">
              <w-td :props="props">
                <div class="flex items-center gap-3 py-1">
                  <w-avatar
                    class="bg-blue-1 text-blue-9 dark:bg-blue-9/30 dark:text-blue-3"
                    size="36px"
                    rounded>
                    <w-icon name="la:users" size="22px" />
                  </w-avatar>
                  <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <router-link
                      class="font-medium group-hover:text-primary focus-visible:text-primary dark:group-hover:text-primary-light dark:focus-visible:text-primary-light"
                      :to="`/_admin/groups/` + props.row.id"
                      >{{ props.value }}</router-link
                    >
                    <w-chip
                      v-if="props.row.isSystem"
                      class="bg-blue-grey-1! text-blue-grey-8 dark:bg-dark-1! dark:text-blue-grey-2"
                      dense
                      square
                      size="sm"
                      icon="la:lock"
                      :label="t(`admin.groups.system`)" />
                    <w-chip
                      v-if="props.row.isElevated"
                      class="bg-orange-1! text-deep-orange-10 dark:bg-brown-9! dark:text-orange-3"
                      data-tooltip-anchor
                      tabindex="0"
                      dense
                      square
                      size="sm"
                      icon="la:shield-alt">
                      {{ t('admin.groups.administrative') }}
                      <w-tooltip>{{ t('admin.groups.administrativeHint') }}</w-tooltip>
                    </w-chip>
                    <!-- -> A group a directory owns, which is the one kind SCIM may delete -->
                    <w-chip
                      v-if="props.row.isProvisioned"
                      class="bg-teal-1! text-teal-10 dark:bg-teal-10! dark:text-teal-2"
                      data-tooltip-anchor
                      tabindex="0"
                      dense
                      square
                      size="sm"
                      icon="la:cloud-download-alt">
                      {{ t('admin.groups.directory') }}
                      <w-tooltip>{{ t('admin.groups.provisioned') }}</w-tooltip>
                    </w-chip>
                  </div>
                </div>
              </w-td>
            </template>
            <template #body-cell-members="props">
              <w-td :props="props" class="text-grey-8 tabular-nums dark:text-grey-5">
                <div class="flex items-center gap-1.5">
                  <w-icon name="la:user" size="16px" />{{ props.value }}
                </div>
              </w-td>
            </template>
            <template #body-cell-updated="props">
              <w-td :props="props" class="text-grey-8 dark:text-grey-5">
                <span data-tooltip-anchor>
                  {{ relativeDate(props.value) }}
                  <w-tooltip>{{ userStore.formatDateTime(t, props.value) }}</w-tooltip>
                </span>
              </w-td>
            </template>
            <template #body-cell-actions="props">
              <w-td :props="props">
                <w-btn
                  flat
                  dense
                  icon="la:ellipsis-v"
                  :color="dark.isActive ? `grey-5` : `grey-8`"
                  :aria-label="t(`admin.groups.actions`, { groupName: props.row.name })">
                  <w-menu
                    class="translucent-menu"
                    auto-close
                    anchor="bottom right"
                    self="top right"
                    @show="state.menuGroupId = props.row.id"
                    @hide="state.menuGroupId = null">
                    <w-list dense padding style="min-width: 200px">
                      <w-item clickable @click="editGroup(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:pen" class="text-blue-7" />
                        </w-item-section>
                        <w-item-section>{{ t('admin.groups.edit') }}</w-item-section>
                      </w-item>
                      <w-separator class="my-1" />
                      <w-item v-if="props.row.isSystem">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:lock" class="text-grey" />
                        </w-item-section>
                        <w-item-section class="text-grey-7 dark:text-grey-5">{{
                          t('admin.groups.deleteSystemForbidden')
                        }}</w-item-section>
                      </w-item>
                      <w-item v-else clickable @click="deleteGroup(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:trash" class="text-negative" />
                        </w-item-section>
                        <w-item-section class="text-negative">{{
                          t('admin.groups.delete')
                        }}</w-item-section>
                      </w-item>
                    </w-list>
                  </w-menu>
                </w-btn>
              </w-td>
            </template>
          </w-table>
          <div
            v-if="state.groups.length > 0 && visibleGroups.length === 0"
            class="p-8 text-center text-grey-7 dark:text-grey-5">
            {{ t('admin.groups.noMatch') }}
          </div>
        </w-card>
      </div>
    </div>
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed, onBeforeUnmount, onMounted, reactive, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'

import { useDark } from '@/composables/dark'
import { useMeta } from '@/composables/meta'
import { useScreen } from '@/composables/screen'
import { notify } from '@/composables/notify'
import { loading } from '@/composables/loading'
import { dialog } from '@/composables/dialog'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import { relativeDate } from '@/helpers/datetime'

import GroupCreateDialog from '../components/GroupCreateDialog.vue'
import GroupDeleteDialog from '../components/GroupDeleteDialog.vue'

// COMPOSABLES

const dark = useDark()
const screen = useScreen()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const router = useRouter()
const route = useRoute()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('admin.groups.title')
}))

// COMPUTED

/*
  `read:groups` reaches this page too (see the nav in `AdminLayout`), and writing needs one of the two
  group-editing rungs -- so the controls behind them are hidden rather than left to fail at the API.

  `write:groups` creates and arranges groups; `manage:groups` additionally decides what a group is
  ALLOWED to do and is the only one that may delete one. Hence two computeds rather than one: the
  New button takes either, the row's menu -- which is there for Delete, since the row itself opens
  the group -- takes only the second.
*/
const canManage = computed(() => userStore.can('manage:groups') || userStore.can('write:groups'))
const canDelete = computed(() => userStore.can('manage:groups'))

// DATA

const state = reactive({
  groups: [],
  loading: 0,
  search: '',
  filter: 'all',
  /** The group whose menu is open, whose row stays highlighted under it. */
  menuGroupId: null
})

/*
  A computed, not a plain array: the locale strings are fetched after the app mounts
  (`App.vue` -> `applyLocale`), so a `t()` called once during `setup()` can resolve before they
  land and leave the table header row showing raw keys for the life of the page — which is what a
  direct load of this screen does, as opposed to a navigation to it. Inside a computed
  it re-evaluates when `setLocaleMessage` fills the strings in.
*/
const headers = computed(() => [
  {
    label: t('common.field.name'),
    align: 'left',
    field: 'name',
    name: 'name',
    sortable: true
  },
  {
    label: t('admin.groups.members'),
    align: 'left',
    field: 'userCount',
    name: 'members',
    sortable: true,
    style: 'width: 150px'
  },
  // -> The one column a phone has no room for
  ...(screen.gte.sm
    ? [
        {
          label: t('common.field.lastUpdated'),
          align: 'left',
          field: 'updatedAt',
          name: 'updated',
          sortable: true,
          style: 'width: 200px'
        }
      ]
    : []),
  ...(canDelete.value
    ? [
        {
          label: '',
          align: 'right',
          field: 'id',
          name: 'actions',
          sortable: false,
          style: 'width: 70px'
        }
      ]
    : [])
])

const filters = computed(() => [
  { value: 'all', label: t('admin.groups.filterAll') },
  { value: 'isElevated', label: t('admin.groups.administrative') },
  { value: 'isSystem', label: t('admin.groups.system') },
  { value: 'isProvisioned', label: t('admin.groups.directory') }
])

const visibleGroups = computed(() => {
  // -> Null once the field's clear button has been used
  const needle = (state.search ?? '').trim().toLowerCase()
  return state.groups.filter(
    (gr) => (state.filter === 'all' || gr[state.filter]) && gr.name.toLowerCase().includes(needle)
  )
})

// WATCHERS

watch(
  () => adminStore.overlay,
  (newValue, oldValue) => {
    if (newValue === '' && oldValue === 'GroupEditOverlay') {
      router.push('/_admin/groups')
      load()
    }
  }
)

watch(() => route.params.id, checkOverlay)

// METHODS

/** `group` is what the name takes its colour from while the pointer is anywhere on the row. */
function rowClass(gr) {
  return ['group', gr.id === state.menuGroupId ? 'w-table__row--active' : '']
}

async function load() {
  state.loading++
  loading.show()
  try {
    state.groups = await API_CLIENT.get('groups').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.groups.loadFailed'),
      caption: err.message
    })
  }
  loading.hide()
  state.loading--
}

function checkOverlay() {
  if (route.params?.id) {
    adminStore.$patch({
      overlayOpts: { id: route.params.id },
      overlay: 'GroupEditOverlay'
    })
  } else {
    adminStore.$patch({
      overlay: ''
    })
  }
}

function createGroup() {
  dialog({
    component: GroupCreateDialog
  }).onOk(() => {
    load()
  })
}

function editGroup(gr) {
  router.push(`/_admin/groups/${gr.id}`)
}

function deleteGroup(gr) {
  dialog({
    component: GroupDeleteDialog,
    componentProps: {
      group: gr
    }
  }).onOk(() => {
    load()
  })
}

// MOUNTED

onMounted(() => {
  checkOverlay()
  load()
})

// BEFORE UNMOUNT

onBeforeUnmount(() => {
  adminStore.$patch({
    overlay: ''
  })
})
</script>
