<template>
  <w-page class="admin-tags">
    <div class="flex flex-wrap items-center gap-y-3 p-4">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-tag.svg" />
      </div>
      <div class="min-w-[220px] flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.tags.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.tags.subtitle') }}
        </div>
      </div>
      <div class="flex max-w-full flex-wrap items-center gap-2">
        <w-btn
          class="acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/tags`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="acrylic-btn"
          icon="la:redo-alt"
          flat
          color="secondary"
          :aria-label="t(`common.actions.refresh`)"
          :loading="state.loading > 0"
          @click="load">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
      </div>
    </div>
    <w-separator inset />
    <div class="p-4">
      <w-card>
        <w-card-section class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <w-input
            class="w-full sm:w-72"
            v-model="state.search"
            dense
            clearable
            :placeholder="t(`admin.tags.search`)">
            <template #prepend><w-icon class="opacity-50" name="la:search" size="20px" /></template>
          </w-input>
          <!-- -> Up 2px, as on the Groups page, which says why -->
          <w-btn-toggle
            class="relative -top-0.5"
            v-model="state.filter"
            depth
            no-caps
            toggle-color="primary"
            :aria-label="t(`admin.tags.filter`)"
            :options="filters" />
          <div class="ml-auto text-caption text-grey-7 dark:text-grey-5" aria-live="polite">
            {{ t('admin.tags.total', { count: matchingTags.length }, matchingTags.length) }}
          </div>
        </w-card-section>
        <w-separator />
        <!-- -> The row opens the rename, which is also in its menu for the keyboard -->
        <w-table
          class="[&_th]:bg-grey-1 dark:[&_th]:bg-dark-4"
          :rows="pageOfTags"
          :columns="headers"
          row-key="tag"
          flat
          :clickable-rows="mayChange"
          v-model:sort="state.sort"
          :row-class="rowClass"
          :loading="state.loading > 0"
          @row-click="(row) => changeTag(`rename`, row)">
          <template #body-cell-tag="props">
            <w-td :props="props">
              <div class="flex items-center gap-3 py-1">
                <w-avatar
                  class="bg-blue-1 text-blue-9 dark:bg-blue-9/30 dark:text-blue-3"
                  size="36px"
                  rounded>
                  <w-icon name="la:hashtag" size="20px" />
                </w-avatar>
                <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span class="font-medium break-words whitespace-pre-wrap">{{ props.value }}</span>
                  <w-chip
                    v-if="props.row.isInPageRules"
                    class="bg-orange-1! text-deep-orange-10 dark:bg-brown-9! dark:text-orange-3"
                    data-tooltip-anchor
                    tabindex="0"
                    dense
                    square
                    size="sm"
                    icon="la:shield-alt">
                    {{ t('admin.tags.inPageRules') }}
                    <w-tooltip>{{ t('admin.tags.inPageRulesHint') }}</w-tooltip>
                  </w-chip>
                </div>
              </div>
            </w-td>
          </template>
          <template #body-cell-pages="props">
            <w-td :props="props" class="text-grey-8 tabular-nums dark:text-grey-5">
              <div class="flex items-center gap-1.5">
                <w-icon name="la:file-alt" size="16px" />{{ props.value }}
              </div>
            </w-td>
          </template>
          <template #body-cell-actions="props">
            <w-td :props="props">
              <w-btn
                flat
                dense
                icon="la:ellipsis-v"
                :color="dark.isActive ? `grey-5` : `grey-8`"
                :aria-label="t(`admin.tags.actions`, { tag: props.row.tag })">
                <w-menu
                  class="translucent-menu"
                  auto-close
                  anchor="bottom right"
                  self="top right"
                  @show="state.menuTag = props.row.tag"
                  @hide="state.menuTag = null">
                  <w-list dense padding style="min-width: 200px; max-width: 320px">
                    <w-item v-if="tagBrowserUrl" :href="tagBrowserUrl(props.row)" target="_blank">
                      <w-item-section avatar class="!min-w-0 !pr-2">
                        <w-icon name="la:external-link-alt" class="text-blue-7" />
                      </w-item-section>
                      <w-item-section>{{ t('admin.tags.viewPages') }}</w-item-section>
                    </w-item>
                    <w-separator v-if="tagBrowserUrl" class="my-1" />
                    <w-item v-if="!mayChange(props.row)">
                      <w-item-section avatar class="!min-w-0 !pr-2">
                        <w-icon name="la:lock" class="text-grey" />
                      </w-item-section>
                      <w-item-section class="text-grey-7 dark:text-grey-5">{{
                        t('admin.tags.inPageRulesLocked')
                      }}</w-item-section>
                    </w-item>
                    <w-item v-else clickable @click="changeTag(`rename`, props.row)">
                      <w-item-section avatar class="!min-w-0 !pr-2">
                        <w-icon name="la:pen" class="text-blue-7" />
                      </w-item-section>
                      <w-item-section>{{ t('admin.tags.rename') }}</w-item-section>
                    </w-item>
                    <w-item
                      v-if="mayNormalize(props.row)"
                      clickable
                      @click="changeTag(`normalize`, props.row)">
                      <w-item-section avatar class="!min-w-0 !pr-2">
                        <w-icon name="la:magic" class="text-blue-7" />
                      </w-item-section>
                      <w-item-section class="break-words">{{
                        props.row.normalized
                          ? t('admin.tags.normalizeTo', { to: props.row.normalized })
                          : t('admin.tags.normalize')
                      }}</w-item-section>
                    </w-item>
                    <template v-if="mayChange(props.row)">
                      <w-separator class="my-1" />
                      <w-item clickable @click="changeTag(`delete`, props.row)">
                        <w-item-section avatar class="!min-w-0 !pr-2">
                          <w-icon name="la:trash" class="text-negative" />
                        </w-item-section>
                        <w-item-section class="text-negative">{{
                          t('admin.tags.delete')
                        }}</w-item-section>
                      </w-item>
                    </template>
                  </w-list>
                </w-menu>
              </w-btn>
            </w-td>
          </template>
        </w-table>
        <div
          v-if="state.isLoaded && matchingTags.length === 0"
          class="p-8 text-center text-grey-7 dark:text-grey-5">
          {{ state.tags.length > 0 ? t('admin.tags.noMatch') : t('admin.tags.empty') }}
        </div>
      </w-card>
      <div class="flex items-center justify-center mt-6" v-if="totalPages > 1">
        <w-pagination
          v-model="state.currentPage"
          :max="totalPages"
          :max-pages="9"
          boundary-numbers
          direction-links />
      </div>
    </div>
  </w-page>
</template>

<script setup>
import { computed, onMounted, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { useDark } from '@/composables/dark'
import { dialog } from '@/composables/dialog'
import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { tagBrowserRoute } from '@/helpers/tagBrowser'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import TagChangeDialog from '@/components/TagChangeDialog.vue'

const PAGE_SIZE = 50

// COMPOSABLES

const dark = useDark()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// ROUTER

const router = useRouter()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('admin.tags.title')
}))

// DATA

const state = reactive({
  /** `{ tag, usageCount, normalized, isInPageRules }` */
  tags: [],
  /** Rules and boards naming tags, which `TagChangeDialog` warns about. */
  references: [],
  loading: 0,
  isLoaded: false,
  search: '',
  filter: 'all',
  sort: { name: 'tag', descending: false },
  currentPage: 1,
  /** The tag whose menu is open, whose row stays highlighted under it. */
  menuTag: null
})

// COMPUTED

// -> A computed so that the labels follow the locale strings, as on the Groups page
const headers = computed(() => [
  {
    label: t('admin.tags.tag'),
    align: 'left',
    field: 'tag',
    name: 'tag',
    sortable: true
  },
  {
    label: t('admin.tags.pages'),
    align: 'left',
    field: 'usageCount',
    name: 'pages',
    sortable: true,
    style: 'width: 150px'
  },
  {
    label: '',
    align: 'right',
    field: 'tag',
    name: 'actions',
    sortable: false,
    style: 'width: 70px'
  }
])

const filters = computed(() => [
  { value: 'all', label: t('admin.tags.filterAll') },
  { value: 'notNormalized', label: t('admin.tags.filterNotNormalized') }
])

/** Sorted here rather than by the table, which only has the page of them being shown. */
const matchingTags = computed(() => {
  // -> Null once the field's clear button has been used
  const needle = (state.search ?? '').trim().toLowerCase()
  const direction = state.sort.descending ? -1 : 1
  return state.tags
    .filter(
      (row) =>
        (state.filter === 'all' || !isNormalized(row)) && row.tag.toLowerCase().includes(needle)
    )
    .sort(
      (a, b) =>
        (state.sort.name === 'pages'
          ? a.usageCount - b.usageCount || a.tag.localeCompare(b.tag)
          : a.tag.localeCompare(b.tag)) * direction
    )
})

const totalPages = computed(() => Math.max(1, Math.ceil(matchingTags.value.length / PAGE_SIZE)))

const pageOfTags = computed(() =>
  matchingTags.value.slice((state.currentPage - 1) * PAGE_SIZE, state.currentPage * PAGE_SIZE)
)

/**
 * The address of the pages carrying a tag, on the site being administered. Null for a catch-all site
 * other than the one being browsed, which has no address of its own to link to.
 */
const tagBrowserUrl = computed(() => {
  let origin = ''
  if (adminStore.currentSiteId !== siteStore.id) {
    const hostname = adminStore.sites.find((site) => site.id === adminStore.currentSiteId)?.hostname
    if (!hostname || hostname === '*') {
      return null
    }
    origin = `${window.location.protocol}//${hostname}`
  }
  return (row) => origin + router.resolve(tagBrowserRoute([row.tag])).href
})

// WATCHERS

watch(
  () => adminStore.currentSiteId,
  () => {
    state.tags = []
    state.references = []
    state.isLoaded = false
    state.currentPage = 1
    load()
  }
)

watch([() => state.search, () => state.filter], () => {
  state.currentPage = 1
})

// -> Deleting the last tag of the last page leaves that page empty; step back onto one that is not
watch(totalPages, (newValue) => {
  if (state.currentPage > newValue) {
    state.currentPage = newValue
  }
})

// METHODS

function isNormalized(row) {
  return row.normalized === row.tag
}

/** The server's rule: a tag a page rule names decides who may access pages, as writing one does. */
function mayChange(row) {
  return !row.isInPageRules || userStore.can('write:groups') || userStore.can('manage:groups')
}

/** A change of case alone is open to everyone who can see this screen, since page rules ignore case. */
function mayNormalize(row) {
  return (
    !isNormalized(row) &&
    (mayChange(row) || row.normalized?.toLowerCase() === row.tag.toLowerCase())
  )
}

function rowClass(row) {
  return row.tag === state.menuTag ? 'w-table__row--active' : ''
}

async function load() {
  const siteId = adminStore.currentSiteId
  if (!siteId) {
    return
  }
  state.loading++
  try {
    const resp = await API_CLIENT.get(`sites/${siteId}/tags/manage`).json()
    // -> Another site may have been selected while this one was loading
    if (siteId === adminStore.currentSiteId) {
      state.tags = resp?.tags ?? []
      state.references = resp?.references ?? []
      state.isLoaded = true
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.tags.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading--
}

function changeTag(action, row) {
  dialog({
    component: TagChangeDialog,
    componentProps: {
      siteId: adminStore.currentSiteId,
      action,
      tag: row,
      existingTags: state.tags.map((entry) => entry.tag),
      references: state.references
    }
  }).onOk(load)
}

// MOUNTED

onMounted(load)
</script>
