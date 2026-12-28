<template>
  <!-- -> `relative` so the loading veil at the bottom covers this page, not the sidebar and header -->
  <w-page class="relative">
    <div class="flex flex-wrap items-center p-4">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-banner.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.banners.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.banners.subtitle') }}
        </div>
      </div>
      <div class="flex flex-none">
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/banners`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="acrylic-btn mr-2"
          icon="la:redo-alt"
          flat
          color="secondary"
          :loading="state.loading > 0"
          :aria-label="t(`common.actions.refresh`)"
          @click="load">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
        <w-btn
          unelevated
          icon="la:plus"
          :label="t(`admin.banners.newBanner`)"
          color="primary"
          @click="editBanner(null)" />
      </div>
    </div>
    <w-separator inset />
    <div class="p-4">
      <w-banner
        v-if="state.banners.length < 1 && state.loading < 1"
        rounded
        :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
        {{ t('admin.banners.empty') }}
      </w-banner>
      <w-card v-else>
        <w-list separator>
          <w-item v-for="banner of state.banners" :key="banner.id">
            <!-- -> One that is off is dimmed rather than hidden: it is still part of what is set up -->
            <w-item-section avatar :class="banner.isEnabled ? `` : `opacity-60`">
              <div
                class="flex size-10 items-center justify-center rounded-md"
                :class="bannerColorClass(banner.color)">
                <w-icon v-if="banner.icon" :name="banner.icon" size="24px" />
              </div>
            </w-item-section>
            <w-item-section :class="banner.isEnabled ? `` : `opacity-60`">
              <w-item-label>
                <strong>{{ banner.title }}</strong>
              </w-item-label>
              <div class="mt-1 flex flex-wrap gap-1">
                <w-chip
                  v-for="tag of banner.tags"
                  :key="tag"
                  class="bg-blue-1 text-blue-9 dark:bg-blue-9/30 dark:text-blue-3"
                  dense
                  square
                  size="sm"
                  icon="la:hashtag"
                  :label="tag" />
              </div>
            </w-item-section>
            <w-item-section side>
              <w-toggle
                :model-value="banner.isEnabled"
                :label="t(`admin.banners.enabled`)"
                :aria-label="t(`admin.banners.enabled`)"
                @update:model-value="(val) => setEnabled(banner, val)" />
            </w-item-section>
            <w-separator class="ml-4" vertical />
            <w-item-section side style="flex-direction: row; align-items: center">
              <w-btn
                class="acrylic-btn mr-2"
                flat
                icon="la:pen"
                :color="dark.isActive ? `indigo-4` : `indigo`"
                :label="t(`common.actions.edit`)"
                no-caps
                @click="editBanner(banner)" />
              <w-btn
                class="acrylic-btn"
                flat
                icon="la:trash"
                color="negative"
                :aria-label="t(`common.actions.delete`)"
                @click="deleteBanner(banner)" />
            </w-item-section>
          </w-item>
        </w-list>
      </w-card>
    </div>
    <w-inner-loading :showing="state.loading > 0" />
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { onMounted, reactive, watch } from 'vue'

import { useDark } from '@/composables/dark'
import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { confirm, dialog } from '@/composables/dialog'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'

import BannerEditDialog from '@/components/BannerEditDialog.vue'
import { apiErrorMessage } from '@/helpers/apiError'
import { bannerColorClass } from '@/helpers/pageIconColors'

// COMPOSABLES

const dark = useDark()

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('admin.banners.title')
}))

// DATA

const state = reactive({
  loading: 0,
  banners: []
})

// WATCHERS

watch(
  () => adminStore.currentSiteId,
  () => {
    state.banners = []
    load()
  }
)

// METHODS

async function load() {
  const siteId = adminStore.currentSiteId
  if (!siteId) {
    return
  }
  state.loading++
  try {
    const banners = await API_CLIENT.get(`sites/${siteId}/banners`).json()
    // -> Another site may have been selected while this one was loading
    if (siteId === adminStore.currentSiteId) {
      state.banners = banners ?? []
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.banners.loadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading--
}

/**
 * Turn a banner on or off, saved as soon as the switch moves. The row takes the server's answer, so a
 * refused change leaves the switch showing what is stored.
 */
async function setEnabled(banner, isEnabled) {
  state.loading++
  try {
    const resp = await API_CLIENT.put(`sites/${adminStore.currentSiteId}/banners/${banner.id}`, {
      json: { isEnabled }
    }).json()
    if (!resp?.ok) {
      throw new Error(resp?.message || 'An unexpected error occured.')
    }
    Object.assign(banner, resp.banner)
    notify({
      type: 'positive',
      message: isEnabled ? t('admin.banners.enableSuccess') : t('admin.banners.disableSuccess')
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.banners.saveFailed'),
      caption: apiErrorMessage(err)
    })
    await load()
  }
  state.loading--
}

/** @param banner The one to edit, or null to create one */
function editBanner(banner) {
  dialog({
    component: BannerEditDialog,
    componentProps: {
      siteId: adminStore.currentSiteId,
      banner
    }
  }).onOk(load)
}

function deleteBanner(banner) {
  const siteId = adminStore.currentSiteId
  confirm({
    title: t('admin.banners.deleteBanner'),
    icon: 'img:/_assets/icons/fluent-delete-bin.svg',
    message: t('admin.banners.deleteConfirm', { title: banner.title }),
    cancel: true,
    color: 'negative',
    okLabel: t('common.actions.delete')
  }).onOk(async () => {
    state.loading++
    try {
      await API_CLIENT.delete(`sites/${siteId}/banners/${banner.id}`)
      notify({
        type: 'positive',
        message: t('admin.banners.deleteSuccess')
      })
    } catch (err) {
      notify({
        type: 'negative',
        message: t('admin.banners.deleteFailed'),
        caption: apiErrorMessage(err)
      })
    }
    state.loading--
    await load()
  })
}

// MOUNTED

onMounted(load)
</script>
