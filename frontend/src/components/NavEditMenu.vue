<template>
  <!-- -> Teleported with the menu it opens in, so it states the interface's direction itself -->
  <w-card
    style="min-width: 350px"
    :lang="commonStore.locale"
    :dir="siteStore.localeDir(commonStore.locale)">
    <w-card-section class="card-header">
      <w-icon name="img:/_assets/icons/fluent-sidebar-menu.svg" left size="sm" />
      <span>{{ t(`navEdit.title`) }}</span>
    </w-card-section>
    <w-list padding>
      <template v-if="isRoot">
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="inherit" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeRootShow`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeRootShowHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="hide" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeRootHide`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeRootHideHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
      </template>
      <template v-else>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="inherit" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeInherit`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeInheritHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="override" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeOverride`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeOverrideHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="overrideExact" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeOverrideExact`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeOverrideExactHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="hide" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeHide`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeHideHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
        <w-item tag="label">
          <w-item-section side><w-radio v-model="state.mode" val="hideExact" /></w-item-section>
          <w-item-section>
            <w-item-label>{{ t(`navEdit.modeHideExact`) }}</w-item-label>
            <w-item-label caption>{{ t(`navEdit.modeHideExactHint`) }}</w-item-label>
          </w-item-section>
        </w-item>
      </template>
    </w-list>
    <template v-if="canEditMenuItems">
      <w-separator inset />
      <w-card-section>
        <w-btn
          class="w-full"
          unelevated
          icon="mdi:playlist-edit"
          color="deep-orange-9"
          :label="t(`navEdit.editMenuItems`)"
          @click="startEditing" />
      </w-card-section>
    </template>
    <w-card-actions class="card-actions">
      <w-space />
      <w-btn
        class="acrylic-btn"
        flat
        :label="t(`common.actions.cancel`)"
        color="cancel"
        padding="xs md"
        @click="props.menuHideHandler" />
      <w-btn
        unelevated
        :label="t(`common.actions.save`)"
        color="positive"
        padding="xs md"
        @click="save"
        :loading="state.loading > 0" />
    </w-card-actions>
  </w-card>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

import { notify } from '@/composables/notify'

import { useCommonStore } from '@/stores/common'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'
import { apiErrorMessage } from '@/helpers/apiError'

// PROPS

const props = defineProps({
  menuHideHandler: {
    type: Function,
    default: () => ({})
  },
  updatePositionHandler: {
    type: Function,
    default: () => ({})
  }
})

// STORES

const commonStore = useCommonStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()

// I18N

const { t } = useI18n()

// DATA

const state = reactive({
  mode: 'inherit',
  /**
   * The menu this page inherits, resolved on open — see the `inherited` endpoint. For the home page
   * that is the site-wide menu, which it owns as well as shows.
   *
   * Asked of the server rather than read off `pageStore.navigationId`, which only answers this while
   * the SAVED mode is `inherit`: on a page that currently overrides, picking Inherit here has to point
   * at the ancestor's menu, and the ancestor holding it is not something the page knows. The same holds
   * at the root, where a saved Hide leaves `navigationId` null while Show is picked here.
   *
   * Null means nothing to inherit: the sidebar above this page is hidden. Never for the home page,
   * since the site-wide menu always exists.
   */
  inheritedNavId: null,
  /*
    Whether the server will accept ITEMS from this page, which is a question about the entry the menu
    belongs to rather than about this one -- so it is answered by the server and not worked out here.
    See `manage:navigation` in the permissions section of CLAUDE.md.
  */
  canEditItems: false,
  loading: 0
})

// COMPUTED

// -> The home PAGE: a folder that happens to be called `home` is an ordinary folder
const isRoot = computed(() => {
  return Boolean(pageStore.id) && (pageStore.path === '' || pageStore.path === 'home')
})

const canEditMenuItems = computed(() => {
  /*
    Which menu the items belong to is the mode's answer, so which permission is needed follows it.

    An overriding page owns the menu it writes, so holding `manage:navigation` HERE is the whole of it
    -- and this menu is only rendered for somebody who does. Inheriting reaches up to an ancestor
    instead, and changing that menu changes what every page under it shows, which is why the server
    answers `canEditItems` separately: somebody who runs one section can re-point their own pages
    without being able to rewrite the menu handed down to them.
  */
  if (state.mode === 'inherit') {
    // -> And there has to BE one: an ancestor that hides the sidebar leaves nothing to edit
    return state.canEditItems && Boolean(state.inheritedNavId)
  }
  return ['inherit', 'override', 'overrideExact'].includes(state.mode)
})

// WATCHERS

watch(
  () => state.mode,
  () => {
    nextTick(() => {
      props.updatePositionHandler()
    })
  }
)

// METHODS

/**
 * Resolves the menu this page inherits, so that Inherit can offer to edit it.
 *
 * Quiet on failure: the mode itself is what this menu is for and can still be set, so a resolution
 * that did not come back only leaves the Edit Menu Items button out.
 */
async function loadInheritedNav() {
  // -> Deliberately outside `state.loading`, which is what the Save button spins on: this runs as the
  //    menu opens, and a spinner there would read as a save in flight
  try {
    const resp = await API_CLIENT.get(
      `sites/${siteStore.id}/navigation/pages/${pageStore.navEntryId}/inherited`
    ).json()
    state.inheritedNavId = resp?.navigationId ?? null
    state.canEditItems = Boolean(resp?.canEditItems)
    // -> A row appearing under the list makes the menu taller than the popup it was measured for
    nextTick(() => {
      props.updatePositionHandler()
    })
  } catch (err) {
    console.warn(`Could not resolve the inherited navigation menu: ${apiErrorMessage(err)}`)
  }
}

function startEditing() {
  siteStore.$patch({
    overlay: 'NavEdit',
    overlayOpts: {
      mode: state.mode,
      // -> The menu Inherit resolves to, which only the server can name: an ancestor's, or the
      //    site-wide one at the root, where inheriting and owning are the same menu. See
      //    NavEditOverlay's `navId`.
      ...(state.mode === 'inherit' && { navId: state.inheritedNavId })
    }
  })
  props.menuHideHandler()
}

async function save() {
  state.loading++
  try {
    // -> Only the mode: the menu items themselves are what the overlay saves
    const resp = await API_CLIENT.put(
      `sites/${siteStore.id}/navigation/pages/${pageStore.navEntryId}`,
      {
        json: { mode: state.mode }
      }
    ).json()
    // -> The API client does not throw on 400, so a refusal comes back as a parsed error
    if (resp?.ok === false) {
      throw new Error(resp.message || t(`common.error.unexpected`))
    }
    notify({
      type: 'positive',
      message: t('navEdit.saveModeSuccess')
    })
    // -> Patching the id is what makes the sidebar reload: it watches this and refetches the menu the
    //    page now resolves to
    pageStore.$patch({
      navigationMode: state.mode,
      navigationId: resp.navigationId ?? null
    })
    props.menuHideHandler()
  } catch (err) {
    notify({
      type: 'negative',
      message: apiErrorMessage(err)
    })
  }
  state.loading--
}

// MOUNTED

onMounted(() => {
  state.mode = pageStore.navigationMode
  loadInheritedNav()
})
</script>
