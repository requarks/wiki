<template>
  <w-page class="admin-groups">
    <!--
      The title keeps a width it can be read at, so the buttons go to a line of their own when there is
      no room for both. On a phone the labelled ones stretch to fill it.
    -->
    <div class="flex flex-wrap items-center gap-y-3 p-4">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-account.svg" />
      </div>
      <div class="min-w-[220px] flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">{{ t('admin.users.title') }}</div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.users.subtitle') }}
        </div>
      </div>
      <div class="flex max-w-full flex-wrap items-center gap-2 max-sm:w-full">
        <w-btn
          class="acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/users`"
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
        <!--
          Labelled rather than icon-only: `la:user-cog` reads as "edit a user" next to a table of
          users, which is not what it opens. No `aria-label` or tooltip alongside it — the label is
          the accessible name now, and a tooltip repeating it is one more thing to dismiss.
        -->
        <w-btn
          class="max-sm:grow"
          v-if="canManage"
          icon="la:user-cog"
          unelevated
          color="secondary"
          :label="t(`admin.users.defaultsButton`)">
          <user-defaults-menu />
        </w-btn>
        <w-btn
          class="max-sm:grow"
          v-if="canImport"
          icon="la:file-import"
          unelevated
          color="secondary"
          :label="t(`admin.users.import`)"
          @click="importUsers" />
        <w-btn
          class="max-sm:grow"
          v-if="canCreate"
          unelevated
          icon="la:plus"
          :label="t(`admin.users.create`)"
          color="primary"
          @click="createUser"
          :disabled="state.loading > 0" />
      </div>
    </div>
    <w-separator inset />
    <div class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12">
        <!--
          Left out rather than shown empty for somebody holding `write:users` alone: a table of no
          users is a statement that there are none, which is not what is being said.
        -->
        <w-card v-if="canList">
          <w-card-section class="flex flex-wrap items-center gap-x-4 gap-y-3">
            <w-input
              class="w-full sm:w-72"
              v-model="state.search"
              dense
              clearable
              :placeholder="t(`admin.users.searchUsers`)">
              <template #prepend
                ><w-icon class="opacity-50" name="la:search" size="20px"
              /></template>
            </w-input>
            <!-- -> Up 2px, for the skirt under the caps: see the same control in `AdminGroups` -->
            <w-btn-toggle
              class="relative -top-0.5"
              v-model="state.filter"
              depth
              no-caps
              toggle-color="primary"
              :aria-label="t(`admin.users.filter`)"
              :options="filters" />
            <div
              v-if="state.total !== null"
              class="ml-auto text-caption text-grey-7 dark:text-grey-5"
              aria-live="polite">
              {{ t('admin.users.total', { count: state.total }) }}
            </div>
          </w-card-section>
          <w-separator />
          <!--
            As in `AdminGroups`: the row opens the user, the name is a link to the same place, and the
            menu is the only control. A system user has no editor to open, so its row does nothing.
          -->
          <w-table
            class="[&_th]:bg-grey-1 dark:[&_th]:bg-dark-4"
            :rows="state.users"
            :columns="headers"
            row-key="id"
            flat
            :clickable-rows="isEditable"
            v-model:sort="state.sort"
            :row-class="rowClass"
            :loading="state.loading > 0"
            @row-click="editUser">
            <template #body-cell-name="props">
              <w-td :props="props">
                <div class="flex items-center gap-3 py-1">
                  <w-avatar v-if="props.row.hasAvatar" size="36px">
                    <img :src="`/_user/${props.row.id}/avatar`" alt="" />
                  </w-avatar>
                  <w-avatar
                    v-else
                    class="font-medium"
                    size="36px"
                    font-size="13px"
                    :color="avatarColorFor(props.row.id)"
                    text-color="white"
                    aria-hidden="true">
                    <span>{{ initials(props.value) }}</span>
                  </w-avatar>
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <router-link
                        v-if="isEditable(props.row)"
                        class="font-medium group-hover:text-primary focus-visible:text-primary dark:group-hover:text-primary-light dark:focus-visible:text-primary-light"
                        :to="`/_admin/users/` + props.row.id"
                        >{{ props.value }}</router-link
                      >
                      <span v-else class="font-medium">{{ props.value }}</span>
                      <w-chip
                        v-if="props.row.id === userStore.id"
                        class="bg-blue-1! text-blue-9 dark:bg-blue-9/30! dark:text-blue-3"
                        dense
                        square
                        size="sm"
                        :label="t(`admin.users.you`)" />
                      <w-chip
                        v-if="props.row.isSystem"
                        class="bg-blue-grey-1! text-blue-grey-8 dark:bg-dark-1! dark:text-blue-grey-2"
                        dense
                        square
                        size="sm"
                        icon="la:lock"
                        :label="t(`admin.users.system`)" />
                      <!-- -> An account a directory owns, which is the one kind SCIM may deprovision -->
                      <w-chip
                        v-if="props.row.isProvisioned"
                        class="bg-teal-1! text-teal-10 dark:bg-teal-10! dark:text-teal-2"
                        data-tooltip-anchor
                        tabindex="0"
                        dense
                        square
                        size="sm"
                        icon="la:cloud-download-alt">
                        {{ t('admin.users.directory') }}
                        <w-tooltip>{{ t('admin.users.provisioned') }}</w-tooltip>
                      </w-chip>
                    </div>
                    <div class="text-[13px] wrap-anywhere text-grey-8 dark:text-grey-5">
                      {{ props.row.email }}
                    </div>
                  </div>
                </div>
              </w-td>
            </template>
            <template #body-cell-isActive="props">
              <w-td :props="props">
                <div
                  v-if="props.value"
                  class="flex items-center gap-2 text-grey-8 dark:text-grey-5">
                  <span class="mx-[3px] size-2 rounded-full bg-positive" />
                  {{ t('admin.users.active') }}
                </div>
                <div v-else class="flex items-center gap-2 text-pink-8 dark:text-pink-3">
                  <w-icon name="la:ban" size="14px" />
                  {{ t('admin.users.inactive') }}
                </div>
              </w-td>
            </template>
            <template #body-cell-lastLoginAt="props">
              <w-td :props="props" class="text-grey-8 dark:text-grey-5">
                <span v-if="props.value" data-tooltip-anchor>
                  {{ relativeDate(props.value) }}
                  <w-tooltip>{{ formattedDate(props.value) }}</w-tooltip>
                </span>
                <template v-else>{{ t('admin.users.neverLoggedIn') }}</template>
              </w-td>
            </template>
            <template #body-cell-createdAt="props">
              <w-td :props="props" class="text-grey-8 dark:text-grey-5">
                <span data-tooltip-anchor>
                  {{ relativeDate(props.value) }}
                  <w-tooltip>{{ formattedDate(props.value) }}</w-tooltip>
                </span>
              </w-td>
            </template>
            <template #body-cell-actions="props">
              <w-td :props="props">
                <w-btn
                  v-if="isEditable(props.row)"
                  flat
                  dense
                  icon="la:ellipsis-v"
                  :color="dark.isActive ? `grey-5` : `grey-8`"
                  :aria-label="t(`admin.users.actions`, { username: props.row.name })">
                  <w-menu
                    class="translucent-menu"
                    auto-close
                    anchor="bottom right"
                    self="top right"
                    max-width="280px"
                    @show="state.menuUserId = props.row.id"
                    @hide="state.menuUserId = null">
                    <w-list dense padding style="min-width: 200px">
                      <w-item clickable @click="editUser(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:pen" class="text-blue-7" />
                        </w-item-section>
                        <w-item-section>{{ t('admin.users.edit') }}</w-item-section>
                      </w-item>
                      <w-separator class="my-1" />
                      <w-item clickable @click="toggleVerified(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon
                            :name="props.row.isVerified ? `la:user-clock` : `la:user-check`"
                            class="text-blue-7" />
                        </w-item-section>
                        <w-item-section>{{
                          props.row.isVerified ? t('admin.users.unverify') : t('admin.users.verify')
                        }}</w-item-section>
                      </w-item>
                      <w-item
                        v-if="props.row.id !== userStore.id"
                        clickable
                        @click="toggleBan(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon
                            :name="props.row.isActive ? `la:ban` : `la:unlock`"
                            :class="props.row.isActive ? `text-orange-8` : `text-blue-7`" />
                        </w-item-section>
                        <w-item-section>{{
                          props.row.isActive ? t('admin.users.ban') : t('admin.users.unban')
                        }}</w-item-section>
                      </w-item>
                      <w-separator class="my-1" />
                      <!--
                        Said rather than left out for your own account: the actions exist, they are
                        just not yours to take -- banning or deleting the account you are signed in as
                        would end the session that was doing it.
                      -->
                      <w-item v-if="props.row.id === userStore.id">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:lock" class="text-grey" />
                        </w-item-section>
                        <w-item-section class="text-grey-7 dark:text-grey-5">{{
                          t('admin.users.banDeleteSelfForbidden')
                        }}</w-item-section>
                      </w-item>
                      <w-item v-else clickable @click="deleteUser(props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:trash" class="text-negative" />
                        </w-item-section>
                        <w-item-section class="text-negative">{{
                          t('admin.users.delete')
                        }}</w-item-section>
                      </w-item>
                    </w-list>
                  </w-menu>
                </w-btn>
              </w-td>
            </template>
          </w-table>
          <div v-if="state.total === 0" class="p-8 text-center text-grey-7 dark:text-grey-5">
            {{ t('admin.users.noMatch') }}
          </div>
        </w-card>
        <div class="flex items-center justify-center mt-6" v-if="canList && totalPages > 1">
          <w-pagination
            v-model="state.currentPage"
            :max="totalPages"
            :max-pages="9"
            boundary-numbers
            direction-links />
        </div>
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

import { apiErrorMessage } from '@/helpers/apiError'
import { avatarColorFor } from '@/helpers/avatarColors'
import { relativeDate } from '@/helpers/datetime'

import { debounce } from 'es-toolkit/function'
import UserCreateDialog from '../components/UserCreateDialog.vue'
import UserDeleteDialog from '../components/UserDeleteDialog.vue'
import UserDefaultsMenu from '@/components/UserDefaultsMenu.vue'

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
  title: t('admin.users.title')
}))

// COMPUTED

/*
  `read:users` reaches this page too (see the nav in `AdminLayout`), and everything that CHANGES an
  existing user needs `manage:users` -- so the controls behind it are hidden rather than left to fail
  at the API.
*/
const canManage = computed(() => userStore.can('manage:users'))

/*
  Creating one is a rung of its own: `write:users` brings an account into existence without being
  trusted with the accounts that already exist, so the New User button answers to either permission
  while every row control above stays on `manage:users`.
*/
const canCreate = computed(() => canManage.value || userStore.can('write:users'))

/** An import is `manage:system`'s alone, as every import is. See `POST /users/import`. */
const canImport = computed(() => userStore.can('manage:system'))

/** Whether this user may be shown the accounts that already exist. */
const canList = computed(() => canManage.value || userStore.can('read:users'))

// DATA

const state = reactive({
  users: [],
  loading: 0,
  search: '',
  filter: 'all',
  /** Sorted by the server, since it is what cuts the list into pages. */
  sort: { name: 'name', descending: false },
  currentPage: 1,
  pageSize: 20,
  /** How many users match, over every page. Null until the first page is in. */
  total: null,
  /** The user whose menu is open, whose row stays highlighted under it. */
  menuUserId: null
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
    label: t('admin.users.status'),
    align: 'left',
    field: 'isActive',
    name: 'isActive',
    sortable: true,
    style: 'width: 130px'
  },
  // -> The two columns that give way as the screen narrows
  ...(screen.gte.sm
    ? [
        {
          label: t('admin.users.lastLogin'),
          align: 'left',
          field: 'lastLoginAt',
          name: 'lastLoginAt',
          sortable: true,
          style: 'width: 170px'
        }
      ]
    : []),
  ...(screen.gte.md
    ? [
        {
          label: t('common.field.createdOn'),
          align: 'left',
          field: 'createdAt',
          name: 'createdAt',
          sortable: true,
          style: 'width: 170px'
        }
      ]
    : []),
  ...(canManage.value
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
  { value: 'all', label: t('admin.users.filterAll') },
  { value: 'active', label: t('admin.users.active') },
  { value: 'inactive', label: t('admin.users.inactive') }
])

const totalPages = computed(() => Math.ceil((state.total || 1) / state.pageSize))

// WATCHERS

watch(
  () => adminStore.overlay,
  (newValue, oldValue) => {
    if (newValue === '' && oldValue === 'UserEditOverlay') {
      router.push('/_admin/users')
      load()
    }
    if (newValue === '' && oldValue === 'ImportUsersOverlay') {
      load()
    }
  }
)

watch(() => route.params.id, checkOverlay)

watch(() => state.search, debounce(loadFirstPage, 400))
watch([() => state.filter, () => state.sort], loadFirstPage)
watch(
  () => state.currentPage,
  (newValue) => {
    load({ page: newValue })
  }
)

// METHODS

/** A system user (the guest account) has no editor to open. */
function isEditable(usr) {
  return !usr.isSystem
}

/** `group` is what the name takes its colour from while the pointer is anywhere on the row. */
function rowClass(usr) {
  return ['group', usr.id === state.menuUserId ? 'w-table__row--active' : '']
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0])
    .join('')
    .toUpperCase()
}

/** After what is listed, or its order, has changed: the page being looked at means nothing any more. */
function loadFirstPage() {
  // -> Resetting the page triggers the currentPage watcher, which does the load
  if (state.currentPage !== 1) {
    state.currentPage = 1
  } else {
    load({ page: 1 })
  }
}

async function load({ page } = {}) {
  /*
    `write:users` reaches this page to use the Create button and nothing else -- seeing the accounts
    that already exist is `read:users`. Asking anyway would answer 403 and put a red toast over a
    page that is working exactly as intended, so the listing is simply not requested.
  */
  if (!canList.value) {
    return
  }
  state.loading++
  loading.show()
  try {
    const resp = await API_CLIENT.get('users', {
      searchParams: {
        ...(state.search ? { filter: state.search } : {}),
        ...(state.filter !== 'all' ? { isActive: state.filter === 'active' } : {}),
        sort: state.sort.name,
        descending: state.sort.descending,
        page: page ?? state.currentPage ?? 1,
        limit: state.pageSize ?? 20
      }
    }).json()
    state.total = resp?.total ?? 0
    state.users = resp?.users ?? []
    // -> The last user of the last page is gone from it, deleted or no longer matching the filter.
    //    The currentPage watcher loads the page there is now.
    if (state.currentPage > totalPages.value) {
      state.currentPage = totalPages.value
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.users.loadFailed'),
      caption: err.message
    })
  }
  loading.hide()
  state.loading--
}

function formattedDate(val) {
  return userStore.formatDateTime(t, val)
}

function checkOverlay() {
  if (route.params?.id) {
    adminStore.$patch({
      overlayOpts: { id: route.params.id },
      overlay: 'UserEditOverlay'
    })
  } else {
    adminStore.$patch({
      overlay: ''
    })
  }
}

function importUsers() {
  adminStore.$patch({ overlay: 'ImportUsersOverlay' })
}

function createUser() {
  dialog({
    component: UserCreateDialog
  }).onOk(() => {
    load()
  })
}

function editUser(usr) {
  router.push(`/_admin/users/${usr.id}`)
}

function toggleVerified(usr) {
  return updateUser(
    usr,
    { isVerified: !usr.isVerified },
    usr.isVerified ? 'admin.users.unverifySuccess' : 'admin.users.verifySuccess'
  )
}

function toggleBan(usr) {
  return updateUser(
    usr,
    { isActive: !usr.isActive },
    usr.isActive ? 'admin.users.banSuccess' : 'admin.users.unbanSuccess'
  )
}

async function updateUser(usr, patch, successKey) {
  loading.show()
  try {
    const resp = await API_CLIENT.put(`users/${usr.id}`, { json: patch }).json()
    if (!resp?.ok) {
      throw new Error(resp?.message || t('admin.users.updateFailed'))
    }
    notify({
      type: 'positive',
      message: t(successKey, { username: usr.name })
    })
    // -> Reloaded rather than changed in place, since the user may no longer match the filter
    await load()
  } catch (err) {
    notify({
      type: 'negative',
      message: apiErrorMessage(err, t('admin.users.updateFailed'))
    })
  }
  loading.hide()
}

function deleteUser(usr) {
  dialog({
    component: UserDeleteDialog,
    componentProps: {
      user: usr
    }
  }).onOk(load)
}

// MOUNTED

onMounted(() => {
  checkOverlay()
  load({ page: 1 })
})

// BEFORE UNMOUNT

onBeforeUnmount(() => {
  adminStore.$patch({
    overlay: ''
  })
})
</script>

<style lang="scss"></style>
