<template>
  <w-layout>
    <w-header><header-nav /></w-header>
    <w-page-container class="layout-rooms">
      <div class="layout-rooms-card">
        <div v-if="!accessStore.isEnabled || !userStore.authenticated" class="layout-rooms-empty">
          <w-icon class="page-placeholder-icon" name="la:lock" />
          <div class="text-h6">
            {{ accessStore.isEnabled ? t('dataRoom.list.signIn') : t('dataRoom.list.disabled') }}
          </div>
          <w-btn
            v-if="accessStore.isEnabled"
            class="mt-6"
            unelevated
            icon="la:sign-in-alt"
            color="primary"
            padding="sm xl"
            :label="t(`common.actions.login`)"
            :to="loginLocation(`/_rooms`)" />
        </div>
        <template v-else>
          <div class="layout-rooms-head">
            <img src="/_assets/icons/fluent-security-lock.svg" alt="" width="48" height="48" />
            <div class="min-w-0 flex-1">
              <h1 class="text-h6 m-0">{{ t('dataRoom.list.title') }}</h1>
              <div class="text-body2 opacity-60">{{ t('dataRoom.list.hint') }}</div>
            </div>
            <w-btn
              v-if="accessStore.canCreate"
              unelevated
              icon="la:plus"
              color="primary"
              padding="sm lg"
              :label="t(`common.createPage.dataRoom`)"
              @click="create" />
          </div>
          <div v-if="state.isLoading" class="layout-rooms-empty">
            <w-spinner color="primary" size="40px" />
          </div>
          <div v-else-if="state.rooms.length < 1" class="layout-rooms-empty">
            <img src="/_assets/icons/ultraviolet-lock.svg" alt="" width="80" height="80" />
            <div class="text-h6 mt-4">{{ t('dataRoom.list.none') }}</div>
            <div class="text-body2 mt-1 max-w-lg opacity-60">{{ t('dataRoom.list.noneHint') }}</div>
          </div>
          <w-list v-else separator class="pb-2">
            <!-- -> A link, and one the guard turns into a page load: see `isDataRoomPath` -->
            <w-item v-for="room of state.rooms" :key="room.key" clickable :to="`/p/${room.key}`">
              <blueprint-icon icon="lock" />
              <w-item-section>
                <w-item-label>{{ room.name ?? t('dataRoom.list.unreadable') }}</w-item-label>
                <w-item-label caption>{{
                  t('dataRoom.list.active', { when: relativeDate(room.lastActivityAt) })
                }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <div class="flex flex-col items-end gap-1">
                  <w-badge color="grey-7" :label="t(`dataRoom.role.${room.role}`)" />
                  <span class="text-caption" :class="{ 'text-negative': isEnding(room) }">{{
                    room.expiresAt
                      ? t('dataRoom.expiry.deleted', { when: daysUntil(room.expiresAt) })
                      : t('dataRoom.expiry.never')
                  }}</span>
                </div>
              </w-item-section>
            </w-item>
          </w-list>
        </template>
      </div>
    </w-page-container>
  </w-layout>
</template>

<script setup>
import { reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { dialog } from '@/composables/dialog'
import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { apiErrorMessage } from '@/helpers/apiError'
import { daysUntil, relativeDate } from '@/helpers/datetime'
import { loginLocation } from '@/helpers/loginRedirect'

import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import DataRoomCreateDialog from '@/components/DataRoomCreateDialog.vue'
import HeaderNav from '@/components/HeaderNav.vue'

/**
 * `/_rooms`: the data rooms this account created or was let into, the most recently active first. From
 * the server, unlike the recent notes at `/_notes`: a room knows who is in it.
 */

// STORES

const accessStore = useDataRoomAccessStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const { t } = useI18n()

// META

useMeta(() => {
  const siteTitle = siteStore.title
  return {
    title: t('dataRoom.list.title'),
    titleTemplate: (title) => `${title} - ${siteTitle}`
  }
})

// DATA

const state = reactive({
  isLoading: true,
  rooms: []
})

// WATCHERS

// -> The header asks what this session may do, on the same key: see `HeaderNav`
watch(() => accessStore.accessKey, load, { immediate: true })

// METHODS

async function load() {
  if (!siteStore.id || !accessStore.isEnabled || !userStore.authenticated) {
    return
  }
  state.isLoading = true
  try {
    state.rooms = await API_CLIENT.get(`sites/${siteStore.id}/datarooms`).json()
  } catch (err) {
    notify({ type: 'negative', message: t('dataRoom.failed'), caption: apiErrorMessage(err) })
  } finally {
    state.isLoading = false
  }
}

/** In its last week, which is when its managers are told as well. */
function isEnding(room) {
  return (
    room.expiresAt &&
    Temporal.Now.instant().until(Temporal.Instant.from(room.expiresAt)).total('hours') < 7 * 24
  )
}

function create() {
  dialog({ component: DataRoomCreateDialog })
}
</script>

<style scoped lang="scss">
/* -> The recent notes screen's arrangement (`LiveNoteHistory.vue`), for a plain list */
.layout-rooms {
  @at-root .body--light & {
    background-color: $dark-5;
  }
  @at-root .body--dark & {
    background-color: $dark-6;
  }

  &:before {
    content: '';
    height: 200px;
    position: fixed;
    top: 0;
    width: 100%;
    background: radial-gradient(ellipse at bottom, $dark-3, $dark-6);
    border-bottom: 1px solid $dark-3;
  }

  &-card {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 90%;
    max-width: 900px;
    margin: 50px auto;
    border-radius: 7px;
    box-shadow: $shadow-2;

    @at-root .body--light & {
      background-color: #fff;
      color: var(--color-black);
    }
    @at-root .body--dark & {
      background-color: $dark-3;
      color: var(--color-white);
    }
  }

  &-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    padding: 1.5rem;
    border-bottom: 1px solid rgb(0 0 0 / 0.1);

    @at-root .body--dark & {
      border-bottom-color: rgb(255 255 255 / 0.12);
    }
  }

  &-empty {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 4rem 1.5rem;
    text-align: center;
  }

  @media (max-width: $breakpoint-xs-max) {
    &-card {
      width: 100%;
      margin: 0;
      border-radius: 0;
      box-shadow: none;
    }
  }
}
</style>
