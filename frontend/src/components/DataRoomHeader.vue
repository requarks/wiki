<template>
  <div class="site-header data-room-header bg-header text-on-header">
    <w-toolbar class="flex-nowrap" style="height: 64px">
      <div class="data-room-header-side">
        <w-btn
          v-if="props.canToggleFiles"
          class="mr-1 shrink-0"
          flat
          round
          dense
          icon="la:bars"
          color="on-header"
          :aria-label="t(`dataRoom.files`)"
          @click="emit(`toggleFiles`)" />
        <!-- -> A page load, as every way out of a room is: see `isDataRoomPath` -->
        <w-btn class="shrink-0" dense flat to="/" :aria-label="siteStore.title">
          <w-avatar v-if="siteStore.logoText" size="34px" square>
            <img :src="`/_site/current/logo`" alt="" />
          </w-avatar>
          <img v-else :src="`/_site/current/logo`" alt="" style="height: 34px" />
        </w-btn>
        <div v-if="siteStore.logoText && isAtLeast900" class="text-h6 ml-2 shrink truncate">
          {{ siteStore.title }}
        </div>
        <!-- -> The space on its other side is the badge's own margin. A phone has no room for it -->
        <w-separator v-if="isAtLeast600" class="ml-3" vertical inset dark />
        <!-- -> What says at a glance that this is not a page of the wiki -->
        <div class="data-room-header-badge">
          <w-icon name="la:lock" size="16px" />
          <span v-if="isAtLeast600">{{ t('dataRoom.title') }}</span>
        </div>
        <!-- -> For everybody in the room and not only its managers: what they put here may be read by one -->
        <span
          v-if="isOpen && dataRoomStore.allowAssistants && dataRoomStore.assistantsAvailable"
          class="inline-flex shrink-0 align-middle"
          data-tooltip-anchor
          role="img"
          tabindex="0"
          :aria-label="t(`dataRoom.assistants.notice`)">
          <w-icon name="mdi:robot-excited-outline" size="20px" />
          <w-tooltip>{{ t('dataRoom.assistants.notice') }}</w-tooltip>
        </span>
      </div>
      <h1 v-if="isOpen" class="data-room-header-name truncate">{{ dataRoomStore.name }}</h1>
      <div class="data-room-header-side is-end">
        <template v-if="isOpen">
          <w-badge
            v-if="state.isCutOff"
            class="mr-3"
            color="negative"
            :label="t(`dataRoom.reconnecting`)" />
          <collab-presence v-if="isAtLeast600" :people="dataRoomStore.peopleHere" show-alone />
          <w-btn
            v-if="dataRoomStore.canManage"
            class="data-room-header-btn ml-4"
            flat
            no-caps
            color="on-header"
            icon="la:user-plus"
            :padding="isAtLeast600 ? `sm md` : `sm`"
            :label="isAtLeast600 ? t(`dataRoom.share.action`) : null"
            :aria-label="t(`dataRoom.share.action`)"
            @click="share" />
          <w-btn
            class="data-room-header-btn ml-2"
            flat
            icon="la:cog"
            color="on-header"
            padding="sm"
            :aria-label="t(`dataRoom.menu.title`)">
            <w-tooltip>{{ t('dataRoom.menu.title') }}</w-tooltip>
            <data-room-menu />
          </w-btn>
        </template>
        <account-menu v-if="userStore.authenticated" />
        <!--
          Somebody without an account: who they said they are, and the way out. The way out is Leave for
          good on this browser -- the pass still works for coming back.
        -->
        <w-btn
          v-else-if="isOpen"
          class="account-avbtn ml-4"
          flat
          round
          dense
          icon="la:user-circle"
          :aria-label="personName(dataRoomStore.person)">
          <w-menu class="translucent-menu" auto-close anchor="bottom right" self="top right">
            <w-list padding style="min-width: 240px">
              <w-item>
                <w-item-section>
                  <w-item-label>{{ dataRoomStore.person.name }}</w-item-label>
                  <w-item-label caption>{{
                    t('dataRoom.guestOf', { label: dataRoomStore.person.label })
                  }}</w-item-label>
                </w-item-section>
              </w-item>
              <w-separator class="my-2" />
              <w-item clickable @click.stop="cycleAppearance">
                <w-item-section avatar>
                  <w-icon :name="appearanceIcon" class="text-primary" />
                </w-item-section>
                <w-item-section>{{ appearanceLabel }}</w-item-section>
              </w-item>
              <w-item clickable @click="leave">
                <w-item-section avatar>
                  <w-icon name="la:sign-out-alt" class="text-red" />
                </w-item-section>
                <w-item-section>{{ t('dataRoom.leave.action') }}</w-item-section>
              </w-item>
            </w-list>
          </w-menu>
        </w-btn>
      </div>
    </w-toolbar>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAppearanceCycle } from '@/composables/appearance'
import { useLeaveDataRoom } from '@/composables/dataRoom'
import { dialog } from '@/composables/dialog'
import { useMinWidth } from '@/composables/screen'
import { personName } from '@/helpers/dataRoomFiles'

import { useDataRoomStore } from '@/stores/dataRoom'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import AccountMenu from '@/components/AccountMenu.vue'
import CollabPresence from '@/components/CollabPresence.vue'
import DataRoomMenu from '@/components/DataRoomMenu.vue'

/**
 * The bar over a data room: the site's logo and name, what room this is, who is in it, and sharing.
 */

// PROPS

const props = defineProps({
  /** Whether the list of files is a drawer right now, for this bar to open. */
  canToggleFiles: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['toggleFiles'])

// STORES

const dataRoomStore = useDataRoomStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// COMPOSABLES

const leave = useLeaveDataRoom()
const {
  icon: appearanceIcon,
  label: appearanceLabel,
  cycle: cycleAppearance
} = useAppearanceCycle()

// DATA

const state = reactive({
  isCutOff: false
})

/** How long the socket may be gone before it is worth a word: one reconnection is not. */
const CUT_OFF_AFTER_MS = 4000
let cutOffTimer = null

// COMPUTED

const isAtLeast600 = useMinWidth(600)
const isAtLeast900 = useMinWidth(900)
const isOpen = computed(() => dataRoomStore.status === 'ready')

// WATCHERS

watch(
  () => isOpen.value && !dataRoomStore.isLive,
  (isDown) => {
    clearTimeout(cutOffTimer)
    state.isCutOff = false
    if (isDown) {
      cutOffTimer = setTimeout(() => {
        state.isCutOff = true
      }, CUT_OFF_AFTER_MS)
    }
  },
  { immediate: true }
)

onBeforeUnmount(() => {
  clearTimeout(cutOffTimer)
})

// METHODS

function share() {
  dialog({ component: defineAsyncComponent(() => import('./DataRoomShareDialog.vue')) })
}
</script>

<style scoped lang="scss">
.data-room-header {
  &-badge {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    margin-inline: 12px;
    padding: 4px 10px;
    border-radius: 6px;
    background-color: color-mix(in srgb, var(--color-on-header) 16%, transparent);
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    white-space: nowrap;
  }

  /*
    The same width on either side, which is what centers the name in the bar rather than in the space
    left over. Below 900px the two take what they need and the name is centered between them, since
    there is not enough for both to be as wide as the wider one.
  */
  &-side {
    display: flex;
    flex: none;
    align-items: center;

    &.is-end {
      justify-content: flex-end;
    }

    @media (min-width: 900px) {
      flex: 1 1 0;

      &:not(.is-end) {
        min-width: 0;
      }
    }
  }

  &-name {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    padding-inline: 12px;
    font-size: 1.0625rem;
    font-weight: 500;
    line-height: 1.5;
    text-align: center;

    @media (min-width: 900px) {
      flex: 0 1 auto;
      max-width: 34%;
    }
  }

  &-btn {
    flex: none;
    border-radius: 6px;
  }

  /* -> The faces' ring is the surface behind them, which here is the site's header colour */
  :deep(.collab-presence-bubble) {
    box-shadow: 0 0 0 2px var(--color-header);
  }
}
</style>
