<template>
  <w-page class="admin-dashboard">
    <div class="flex flex-wrap p-4 items-center">
      <div class="flex-none">
        <img
          class="admin-icon animated fadeInLeft"
          src="/_assets/icons/fluent-apps-tab-animated.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.dashboard.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.dashboard.subtitle') }}
        </div>
      </div>
      <div class="flex-none flex">
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/dashboard`"
          target="_blank">
          <w-tooltip>{{ t(`common.actions.viewDocs`) }}</w-tooltip>
        </w-btn>
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:redo-alt"
          flat
          color="secondary"
          :loading="state.loading > 0"
          :aria-label="t(`common.actions.refresh`)"
          @click="load">
          <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
        </w-btn>
      </div>
    </div>
    <div class="grid grid-cols-12 px-4 gap-2">
      <!--
        A site on the `*` hostname answers to any Host header, so it has no address of its own to put
        in a link, and with no base URL set its emails are not sent at all (`mail.baseUrl`).

        Dark in both themes: `red-10` is the palette's deepest red, standing in on the light page for
        what `red-9/30` comes out as over the dark admin background. The icon is `red-2` there, since
        `negative` all but disappears against it.
      -->
      <w-banner
        v-if="wildcardSites.length > 0"
        class="col-span-12 bg-red-10 text-white dark:bg-red-9/30 dark:text-red-2"
        inline-actions>
        <template #avatar>
          <w-icon name="la:exclamation-triangle" class="text-red-2 dark:text-negative" size="lg" />
        </template>
        <div class="font-semibold">
          {{
            t(
              'admin.dashboard.wildcardHostname',
              { sites: wildcardSiteNames },
              wildcardSites.length
            )
          }}
        </div>
        <div class="mt-1 text-xs opacity-90">{{ t('admin.dashboard.wildcardHostnameHint') }}</div>
        <template #action>
          <w-btn
            unelevated
            :color="dark.isActive ? 'negative' : 'white'"
            :text-color="dark.isActive ? undefined : 'red-10'"
            icon="la:wrench"
            :label="t('admin.dashboard.wildcardHostnameFix')"
            :disable="!userStore.can(`manage:sites`)"
            @click="fixWildcardHostname" />
        </template>
      </w-banner>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-change-theme.svg" />
            <div>
              <strong>{{ t('admin.sites.title') }}</strong>
              <span>{{ adminStore.sites.length }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:plus-circle"
              :label="t(`common.actions.new`)"
              :disable="!userStore.can(`manage:sites`)"
              @click="newSite" />
            <w-separator vertical />
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:sitemap"
              :label="t(`common.actions.manage`)"
              :disable="!userStore.can(`manage:sites`)"
              to="/_admin/sites" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-people.svg" />
            <div>
              <strong>{{ t('admin.groups.title') }}</strong>
              <span>{{ adminStore.info.groupsTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:plus-circle"
              :label="t(`common.actions.new`)"
              :disable="!userStore.can(`manage:groups`)"
              @click="newGroup" />
            <w-separator vertical />
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:users"
              :label="t(`common.actions.manage`)"
              :disable="!groupsAreVisible"
              to="/_admin/groups" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-account.svg" />
            <div>
              <strong>{{ t('admin.users.title') }}</strong>
              <span>{{ adminStore.info.usersTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:user-plus"
              :label="t(`common.actions.new`)"
              :disable="!userStore.can(`manage:users`)"
              @click="newUser" />
            <w-separator vertical />
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:user-friends"
              :label="t(`common.actions.manage`)"
              :disable="!usersAreVisible"
              to="/_admin/users" />
          </w-card-actions>
        </w-card>
      </div>
      <!-- .col-12.col-sm-6.col-lg-3 -->
      <!-- q-card -->
      <!-- q-card-section.admin-dashboard-card -->
      <!-- img(src='/_assets/icons/fluent-tag.svg') -->
      <!-- div -->
      <!-- strong {{ t('admin.tags.title') }} -->
      <!-- span {{adminStore.info.tagsTotal}} -->
      <!-- q-separator -->
      <!-- q-card-actions(align='right') -->
      <!-- q-btn( -->
      <!-- flat -->
      <!-- color='primary' -->
      <!-- icon='la:tags' -->
      <!-- :label='t(`common.actions.manage`)' -->
      <!-- :disable='!userStore.can(`manage:sites`)' -->
      <!-- :to='`/_admin/` + adminStore.currentSiteId + `/tags`' -->
      <!-- ) -->
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-female-working-with-a-laptop-animated.svg" />
            <div>
              <strong>Logins</strong>
              <small>{{ adminStore.info.loginsPastDay }} <i>/ past 24h</i></small>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <!--
              Guarded like every other action on this dashboard, and on the permission the
              Authentication screen itself needs. Without this the one card action with no guard
              handed a live link into a section `access:admin` alone cannot load -- every sibling
              button was already disabled, so it read as the one thing such a user was meant to be
              able to open.
            -->
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:key"
              :label="t(`common.actions.manage`)"
              :disable="!userStore.can(`manage:system`)"
              to="/_admin/auth" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-document-in-folder.svg" />
            <div>
              <strong>{{ t('admin.dashboard.pages') }}</strong>
              <span>{{ adminStore.info.pagesTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:history"
              :label="t(`admin.audit.title`)"
              :disable="!userStore.can(`read:audit`)"
              to="/_admin/audit" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-photo-gallery.svg" />
            <div>
              <strong>{{ t('admin.dashboard.assets') }}</strong>
              <span>{{ adminStore.info.assetsTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:hdd"
              :label="t(`admin.storage.title`)"
              :disable="!userStore.can(`manage:storage`)"
              :to="`/_admin/` + adminStore.currentSiteId + `/storage`" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-database.svg" />
            <div>
              <strong>{{ t('admin.dashboard.assetsSize') }}</strong>
              <span>{{ filesize(adminStore.info.assetsSize) }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:hdd"
              :label="t(`admin.storage.title`)"
              :disable="!userStore.can(`manage:storage`)"
              :to="`/_admin/` + adminStore.currentSiteId + `/storage`" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-pencil-drawing.svg" />
            <div>
              <strong>{{ t('admin.dashboard.liveNotes') }}</strong>
              <span>{{ adminStore.info.liveNotesTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:cog"
              :label="t(`admin.general.title`)"
              :disable="!userStore.can(`manage:sites`)"
              :to="`/_admin/` + adminStore.currentSiteId + `/general`" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img :src="versionCard.icon" />
            <div>
              <strong>Wiki.js version</strong>
              <small :class="{ pending: versionCard.pending, outdated: versionCard.isOutdated }"
                >{{ versionCard.status }}
                <i v-if="versionCard.version"
                  >({{ versionCard.version
                  }}<w-icon
                    v-if="versionCard.latestVersion"
                    name="mdi:arrow-right"
                    class="mx-1 align-middle" />{{ versionCard.latestVersion }})</i
                ></small
              >
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:sync-alt"
              :label="t(`admin.system.checkForUpdates`)"
              :disable="!userStore.can(`manage:system`)"
              @click="checkForUpdates" />
            <w-separator vertical />
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:info-circle"
              :label="t(`admin.system.title`)"
              :disable="!userStore.can(`manage:system`)"
              to="/_admin/system" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-comments.svg" />
            <div>
              <strong>{{ t('admin.comments.title') }}</strong>
              <span>{{ adminStore.info.commentsTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:comments"
              :label="t(`common.actions.manage`)"
              :disable="!userStore.can(`manage:sites`)"
              :to="`/_admin/` + adminStore.currentSiteId + `/comments`" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-network.svg" />
            <div>
              <strong>{{ t('admin.instances.title') }}</strong>
              <span>{{ adminStore.info.instancesTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:server"
              :label="t(`common.actions.view`)"
              :disable="!userStore.can(`manage:system`)"
              to="/_admin/instances" />
          </w-card-actions>
        </w-card>
      </div>
      <div class="col-span-12 sm:col-span-6 lg:col-span-3">
        <w-card>
          <w-card-section class="admin-dashboard-card">
            <img src="/_assets/icons/fluent-lightning-bolt.svg" />
            <div>
              <strong>{{ t('admin.webhooks.title') }}</strong>
              <span>{{ adminStore.info.webhooksTotal }}</span>
            </div>
          </w-card-section>
          <w-separator />
          <w-card-actions align="right">
            <w-btn
              flat
              wrap
              :color="actionColor"
              icon="la:bolt"
              :label="t(`common.actions.manage`)"
              :disable="!userStore.can(`manage:system`)"
              to="/_admin/webhooks" />
          </w-card-actions>
        </w-card>
      </div>
      <!--
        Two stacked columns rather than a grid row per pair, so each second panel sits right under
        its first whatever the height of the panel across from it.
      -->
      <div class="col-span-12 lg:col-span-6 flex flex-col gap-2">
        <w-card>
          <w-card-section class="admin-dashboard-panel">
            <img src="/_assets/icons/fluent-key-2.svg" />
            <strong>{{ t('admin.dashboard.lastLogins') }}</strong>
          </w-card-section>
          <w-separator />
          <w-list separator>
            <!--
                Rows link only where the user list is reachable, the same condition the Users card puts on
                its Manage button: the panel itself is `access:admin`, and reading one account is
                `read:users`, so for a reader without it a link would land on a refusal.
              -->
            <w-item
              v-for="lastLogin of state.lastLogins"
              :key="lastLogin.id"
              :clickable="usersAreVisible"
              :to="usersAreVisible ? `/_admin/users/` + lastLogin.id : null">
              <w-item-section side>
                <w-icon name="la:user" :color="actionColor" />
              </w-item-section>
              <w-item-section>
                <w-item-label>{{ lastLogin.name }}</w-item-label>
                <w-item-label caption>{{ lastLogin.email }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <div class="text-caption">{{ relativeDate(lastLogin.lastLoginAt) }}</div>
                <!-- -> The exact moment, in the reader's own pattern and zone, behind the rough one -->
                <w-tooltip anchor="center left" self="center right">
                  {{ userStore.formatDateTime(t, lastLogin.lastLoginAt) }}
                </w-tooltip>
              </w-item-section>
            </w-item>
            <w-item v-if="state.lastLogins.length < 1">
              <w-item-section>
                <w-item-label caption>{{ t('admin.dashboard.lastLoginsNone') }}</w-item-label>
              </w-item-section>
            </w-item>
          </w-list>
        </w-card>
        <w-card>
          <w-card-section class="admin-dashboard-panel">
            <img src="/_assets/icons/fluent-user-update.svg" />
            <strong>{{ t('admin.dashboard.newestUsers') }}</strong>
          </w-card-section>
          <w-separator />
          <w-list separator>
            <!-- -> Linked on the same condition as the Last Logins rows above -->
            <w-item
              v-for="newestUser of state.newestUsers"
              :key="newestUser.id"
              :clickable="usersAreVisible"
              :to="usersAreVisible ? `/_admin/users/` + newestUser.id : null">
              <w-item-section side>
                <w-icon name="la:user-plus" :color="actionColor" />
              </w-item-section>
              <w-item-section>
                <w-item-label>{{ newestUser.name }}</w-item-label>
                <w-item-label caption>{{ newestUser.email }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <div class="text-caption">{{ relativeDate(newestUser.createdAt) }}</div>
                <!-- -> The exact moment, in the reader's own pattern and zone, behind the rough one -->
                <w-tooltip anchor="center left" self="center right">
                  {{ userStore.formatDateTime(t, newestUser.createdAt) }}
                </w-tooltip>
              </w-item-section>
            </w-item>
            <w-item v-if="state.newestUsers.length < 1">
              <w-item-section>
                <w-item-label caption>{{ t('admin.dashboard.newestUsersNone') }}</w-item-label>
              </w-item-section>
            </w-item>
          </w-list>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-6 flex flex-col gap-2">
        <w-card>
          <w-card-section class="admin-dashboard-panel">
            <img src="/_assets/icons/fluent-copybook.svg" />
            <strong>{{ t('admin.dashboard.recentPages') }}</strong>
          </w-card-section>
          <w-separator />
          <w-list separator>
            <!--
              Straight to the page itself. `url` is built by the server, because whether a path
              carries a locale prefix is a per-site setting and a dashboard listing every site has no
              way to know how each of them is configured.

              Two kinds of link, because leaving the admin area is not the same as leaving this
              wiki's host: a page on the site being browsed is a route this app can take itself, and
              one on another site is a plain href to that site's own host.
            -->
            <w-item
              v-for="pg of state.recentPages"
              :key="pg.id"
              clickable
              :to="isCurrentSite(pg) ? pg.url : null"
              :href="isCurrentSite(pg) ? null : externalPageUrl(pg)">
              <w-item-section side>
                <!-- -> Which of the two this was; `updatedAt` alone cannot say -->
                <w-icon :name="pg.isNew ? `la:plus-circle` : `la:pen`" :color="actionColor" />
              </w-item-section>
              <w-item-section>
                <w-item-label>{{ pg.title }}</w-item-label>
                <!--
                  `url`, not the locale and path spelled out: the address is what a reader wants to
                  see under the title, and on a site that does not bracket its URLs by locale the
                  prefix is not part of it — printing one would name a path that 404s. The site's
                  name goes in front, since the same path can exist on every site of the instance.
                -->
                <w-item-label caption>
                  {{ siteTitleOf(pg) }} ·
                  <span class="font-mono">{{ pg.url }}</span>
                </w-item-label>
              </w-item-section>
              <w-item-section side class="text-right">
                <div class="text-caption">{{ relativeDate(pg.updatedAt) }}</div>
                <div class="text-caption text-grey">
                  {{ pg.authorName || t('admin.dashboard.recentPagesAuthorGone') }}
                </div>
                <!-- -> The exact moment, in the reader's own pattern and zone, behind the rough one -->
                <w-tooltip anchor="center left" self="center right">
                  {{ userStore.formatDateTime(t, pg.updatedAt) }}
                </w-tooltip>
              </w-item-section>
            </w-item>
            <w-item v-if="state.recentPages.length < 1">
              <w-item-section>
                <w-item-label caption>{{ t('admin.dashboard.recentPagesNone') }}</w-item-label>
              </w-item-section>
            </w-item>
          </w-list>
        </w-card>
        <w-card>
          <w-card-section class="admin-dashboard-panel">
            <img src="/_assets/icons/fluent-document-in-folder.svg" />
            <strong>{{ t('admin.dashboard.newestPages') }}</strong>
          </w-card-section>
          <w-separator />
          <w-list separator>
            <!-- -> Linked the same two ways as the Recently Edited rows above -->
            <w-item
              v-for="pg of state.newestPages"
              :key="pg.id"
              clickable
              :to="isCurrentSite(pg) ? pg.url : null"
              :href="isCurrentSite(pg) ? null : externalPageUrl(pg)">
              <w-item-section side>
                <w-icon name="la:plus-circle" :color="actionColor" />
              </w-item-section>
              <w-item-section>
                <w-item-label>{{ pg.title }}</w-item-label>
                <w-item-label caption>
                  {{ siteTitleOf(pg) }} ·
                  <span class="font-mono">{{ pg.url }}</span>
                </w-item-label>
              </w-item-section>
              <w-item-section side class="text-right">
                <div class="text-caption">{{ relativeDate(pg.createdAt) }}</div>
                <div class="text-caption text-grey">
                  {{ pg.creatorName || t('admin.dashboard.recentPagesAuthorGone') }}
                </div>
                <!-- -> The exact moment, in the reader's own pattern and zone, behind the rough one -->
                <w-tooltip anchor="center left" self="center right">
                  {{ userStore.formatDateTime(t, pg.createdAt) }}
                </w-tooltip>
              </w-item-section>
            </w-item>
            <w-item v-if="state.newestPages.length < 1">
              <w-item-section>
                <w-item-label caption>{{ t('admin.dashboard.recentPagesNone') }}</w-item-label>
              </w-item-section>
            </w-item>
          </w-list>
        </w-card>
      </div>
    </div>
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { computed, onMounted, reactive } from 'vue'
import { filesize } from 'filesize'

import { useMeta } from '@/composables/meta'
import { dialog } from '@/composables/dialog'
import { useDark } from '@/composables/dark'
import { notify } from '@/composables/notify'
import { relativeDate } from '@/helpers/datetime'

import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

import { useAdminStore } from '../stores/admin'
import CheckUpdateDialog from '@/components/CheckUpdateDialog.vue'
import SiteCreateDialog from '@/components/SiteCreateDialog.vue'
import UserCreateDialog from '@/components/UserCreateDialog.vue'
import GroupCreateDialog from '@/components/GroupCreateDialog.vue'

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// COMPOSABLES

const dark = useDark()

/*
  WBtn emits its colour as an inline style, so no `dark:` class can reach it -- the theme has to be
  read here. `primary` is a mid-tone picked to read on white; on the dark card it needs the lightened
  mix, the same one the section headings use.
*/
const actionColor = computed(() => (dark.isActive ? 'primary-light' : 'primary'))

/*
  Manage only opens the list, which `read:*` is enough for -- the same rule the nav entries in
  `AdminLayout` use. Creating one is what needs `manage:*`.
*/
const groupsAreVisible = computed(
  () => userStore.can('read:groups') || userStore.can('manage:groups')
)
const usersAreVisible = computed(() => userStore.can('read:users') || userStore.can('manage:users'))

// ROUTER

const router = useRouter()

// I18N

const { t, locale } = useI18n()

// DATA

const state = reactive({
  loading: 0,
  lastLogins: [],
  newestPages: [],
  newestUsers: [],
  recentPages: []
})

// COMPUTED

const versionCard = computed(() => {
  switch (adminStore.versionStatus) {
    case 'latest':
      return {
        icon: '/_assets/icons/fluent-done.svg',
        status: t('admin.dashboard.versionUpToDate'),
        version: adminStore.info.currentVersion,
        latestVersion: null,
        pending: false,
        isOutdated: false
      }
    case 'outdated':
      return {
        icon: '/_assets/icons/fluent-double-up.svg',
        status: t('admin.dashboard.versionUpdateAvailable'),
        version: adminStore.info.currentVersion,
        latestVersion: adminStore.info.latestVersion,
        pending: false,
        isOutdated: true
      }
    default:
      return {
        icon: '/_assets/icons/fluent-refresh.svg',
        status: t('admin.dashboard.versionChecking'),
        version: null,
        latestVersion: null,
        pending: true,
        isOutdated: false
      }
  }
})

const wildcardSites = computed(() => adminStore.sites.filter((s) => s.hostname === '*'))
const wildcardSiteNames = computed(() =>
  new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(
    wildcardSites.value.map((s) => s.title || s.id)
  )
)

// META

useMeta(() => ({
  title: t('admin.dashboard.title')
}))

// METHODS

/*
  The counter cards read from the admin store, which `AdminLayout` fills once on mount -- `fetchInfo`
  for the counters on `info`, `fetchSites` for the sites card, which counts the list itself.

  The list panels are fetched here instead, and kept on this page's own state: nothing else shows
  them, and the store is filled by the layout that every admin screen mounts, so putting them there
  would ask for these rows on every one of them.
*/
// -> Reports its own failure rather than throwing on: one panel that could not be filled is not the
//    whole dashboard failing to refresh
async function loadLastLogins() {
  try {
    state.lastLogins = await API_CLIENT.get('users/recent-logins').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to load the last logins.',
      caption: err.message
    })
  }
}

// -> Same bargain as the logins panel: its own state, its own failure
async function loadNewestUsers() {
  try {
    state.newestUsers = await API_CLIENT.get('users/newest').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to load the newest users.',
      caption: err.message
    })
  }
}

// -> Same bargain as the panel beside it: its own state, its own failure
async function loadRecentPages() {
  try {
    state.recentPages = await API_CLIENT.get('pages/recent').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to load the recently edited pages.',
      caption: err.message
    })
  }
}

// -> Same bargain again
async function loadNewestPages() {
  try {
    state.newestPages = await API_CLIENT.get('pages/newest').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to load the newest pages.',
      caption: err.message
    })
  }
}

/**
 * Whether a page belongs to the site this admin area is being browsed on.
 *
 * Only then can the router take the reader there — every other site is a different host, and a
 * route this app pushes would resolve against the wrong one.
 */
function isCurrentSite(pg) {
  return !pg.hostname || pg.siteId === siteStore.id
}

/** The name of the site a page belongs to, from the site list the admin layout has loaded. */
function siteTitleOf(pg) {
  return adminStore.sites.find((site) => site.id === pg.siteId)?.title ?? pg.hostname ?? ''
}

/** A page on another site, as an absolute URL on that site's own host. */
function externalPageUrl(pg) {
  return `${window.location.protocol}//${pg.hostname}${pg.url}`
}

/** The panels this page fills itself, in parallel — none waits on another. */
function loadPanels() {
  return Promise.all([loadLastLogins(), loadNewestUsers(), loadRecentPages(), loadNewestPages()])
}

async function load() {
  state.loading++
  try {
    await Promise.all([adminStore.fetchInfo(), adminStore.fetchSites(), loadPanels()])
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to refresh the dashboard.',
      caption: err.message
    })
  }
  state.loading--
}

// -> The store is already filled by the layout; these panels are what this page has to ask for
onMounted(loadPanels)

/*
  The site is selected before navigating, so General mounts already on it rather than loading the
  previous site and then reloading.
*/
function fixWildcardHostname() {
  const siteId = wildcardSites.value[0]?.id
  if (!siteId) {
    return
  }
  adminStore.$patch({ currentSiteId: siteId })
  router.push(`/_admin/${siteId}/general`)
}

function newSite() {
  dialog({
    component: SiteCreateDialog
  }).onOk(() => {
    router.push('/_admin/sites')
  })
}
function newUser() {
  dialog({
    component: UserCreateDialog
  }).onOk(() => {
    router.push('/_admin/users')
  })
}
function newGroup() {
  dialog({
    component: GroupCreateDialog
  }).onOk(() => {
    router.push('/_admin/groups')
  })
}
function checkForUpdates() {
  dialog({
    component: CheckUpdateDialog
  })
}
</script>

<style lang="scss">
.admin-dashboard {
  /*
    Header of a card that holds a list rather than a figure: the same wording weight as `-card` above,
    at the smaller icon a title line can carry -- 64px is sized for a card whose whole content is one
    number.
  */
  &-panel {
    display: flex;
    align-items: center;

    img {
      width: 32px;
      margin-right: 12px;
    }

    strong {
      font-size: 1.1rem;
      font-weight: 300;
    }
  }

  &-card {
    display: flex;
    align-items: center;

    img {
      width: 64px;
      margin-right: 12px;
    }

    strong {
      font-size: 1.1rem;
      font-weight: 300;
      display: block;
      line-height: 1.2rem;
      padding-left: 2px;
    }

    span {
      font-size: 2rem;
      line-height: 2rem;
      font-weight: 500;
      color: var(--q-secondary);
      display: block;
    }

    small {
      font-size: 1.4rem;
      line-height: 2rem;
      font-weight: 400;
      color: var(--q-secondary);
      display: block;

      i {
        font-size: 1rem;
        font-style: normal;
      }

      /*
        Amber itself (#ffc107) is picked to read on the dark surface; on the white card it lands
        around 1.7:1, so the light theme takes the darker end of the ramp instead.
      */
      &.pending {
        color: var(--color-amber-9);

        @at-root .body--dark & {
          color: var(--color-amber);
        }
      }

      // -> An update waiting is something to act on, not the all-clear the secondary green reads as
      &.outdated {
        color: var(--color-rose-600);

        @at-root .body--dark & {
          color: var(--color-rose-400);
        }
      }
    }
  }

  .w-card-actions {
    background: linear-gradient(to bottom, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.03));

    @at-root .body--dark & {
      background: linear-gradient(to bottom, rgba(0, 0, 0, 0), rgba(0, 0, 0, 0.2));
    }
  }
}
</style>
