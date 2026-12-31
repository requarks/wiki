<template>
  <w-btn
    class="header-actions-btn ml-4"
    flat
    round
    dense
    icon="la:ellipsis-v"
    aria-label="More Actions">
    <!-- -> A dot for the unread notifications behind this menu, whose own row carries the count -->
    <w-badge v-if="notificationsStore.badge" color="negative" rounded floating />
    <w-menu ref="menu" class="translucent-menu" anchor="bottom right" self="top right">
      <!--
        Every row's icon takes its colour as a literal `text-*` class rather than through `WIcon`'s
        `color` prop, which builds `text-${color}` at runtime: Tailwind generates a utility only for a
        class name it can find as literal text in the source, so a constructed one resolves to nothing
        and the icon falls back to the menu's own ink. `color="negative"` happens to work because that
        string is written literally elsewhere in the app; `color="amber"` and `color="blue-4"` are not,
        and rendered black. The colours themselves match the buttons these rows stand in for.
      -->
      <w-list padding style="min-width: 250px">
        <!--
          Who is signed in. The account button this stands in for led with the same two lines, and
          nothing else in the phone header says whose session this is.
        -->
        <template v-if="userStore.authenticated">
          <w-item>
            <w-item-section avatar>
              <w-avatar v-if="userStore.hasAvatar" size="32px">
                <img :src="`/_user/current/avatar`" />
              </w-avatar>
              <w-icon v-else name="la:user-circle" />
            </w-item-section>
            <w-item-section>
              <w-item-label>{{ userStore.name }}</w-item-label>
              <w-item-label caption>{{ userStore.email }}</w-item-label>
            </w-item-section>
          </w-item>
          <w-separator class="my-2" />
        </template>
        <!--
          A submenu, because Create is a choice of editor rather than a single action -- the same
          choice, from the same component, as the header button on a wide screen. It anchors to this row
          because `WMenu` takes the nearest `.w-item` as its trigger.

          `hide-asset-btn` because the Library submenu directly below has a File Manager row of its own,
          and `@new-page` closes this menu once the submenu has acted: the editor opens behind it
          otherwise, with the menu still floating over it.
        -->
        <!-- -> To whoever may write pages or create live notes or data rooms, as the wide header's button
                is, and like it never while an editor is open -->
        <w-item v-if="canCreate" clickable>
          <w-item-section avatar>
            <w-icon name="la:plus-circle" class="text-blue-4" />
          </w-item-section>
          <w-item-section>{{ t('common.header.create') }}</w-item-section>
          <w-item-section side>
            <w-icon name="la:angle-right" />
          </w-item-section>
          <page-new-menu hide-asset-btn offer-shared @new-page="close" />
        </w-item>
        <!-- -> A submenu for the same reason as New Page above: the wide header's folder button is a menu
                too, and this opens the same one. Everybody's, since only its File Manager row is gated -->
        <w-item clickable>
          <w-item-section avatar>
            <w-icon name="mdi:museum-outline" class="text-browse" />
          </w-item-section>
          <w-item-section>{{ t('common.header.library') }}</w-item-section>
          <w-item-section side>
            <w-icon name="la:angle-right" />
          </w-item-section>
          <header-library-menu @navigate="close" />
        </w-item>
        <w-item v-if="userStore.authenticated" clickable to="/_inbox" @click="close">
          <w-item-section avatar>
            <w-icon name="mdi:inbox-full" class="text-amber" />
          </w-item-section>
          <w-item-section>{{ t('inbox.title') }}</w-item-section>
          <w-item-section v-if="notificationsStore.badge" side>
            <w-badge color="negative" rounded :label="notificationsStore.badge" />
          </w-item-section>
        </w-item>
        <w-item v-if="userStore.can(`access:admin`)" clickable to="/_admin" @click="close">
          <w-item-section avatar>
            <w-icon name="la:tools" class="text-pink" />
          </w-item-section>
          <w-item-section>{{ t('common.header.admin') }}</w-item-section>
        </w-item>
        <w-separator class="my-2" />
        <!--
          The appearance button, for guests (beside Login on a wide screen) and accounts (inside the
          account menu) alike. Leaves the menu open, as that button does, so each of the three can be
          seen landing before picking.
        -->
        <w-item clickable @click="cycleAppearance">
          <w-item-section avatar>
            <w-icon :name="appearanceIcon" class="text-primary" />
          </w-item-section>
          <w-item-section>{{ appearanceLabel }}</w-item-section>
        </w-item>
        <!--
          The account rows, flattened into this list rather than opened as a second submenu: they are two
          plain actions, and the panel they live in on a wide screen is 300px of card -- wider than this
          menu is on the screens it exists for.
        -->
        <template v-if="userStore.authenticated">
          <w-item clickable to="/_profile" @click="close">
            <w-item-section avatar>
              <w-icon name="la:user-alt" class="text-primary" />
            </w-item-section>
            <w-item-section>{{ t('common.header.profile') }}</w-item-section>
          </w-item>
          <w-item clickable @click="logout">
            <w-item-section avatar>
              <w-icon name="la:sign-out-alt" class="text-red" />
            </w-item-section>
            <w-item-section>{{ t('common.header.logout') }}</w-item-section>
          </w-item>
        </template>
        <!-- -> The header's Login button is one of the ones this menu stands in for, so a guest has to
                find it in here -->
        <w-item v-else clickable :to="loginLocationFrom(route.fullPath)" @click="close">
          <w-item-section avatar>
            <w-icon name="la:sign-in-alt" class="text-primary" />
          </w-item-section>
          <w-item-section>{{ t('common.actions.login') }}</w-item-section>
        </w-item>
      </w-list>
    </w-menu>
  </w-btn>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { useAppearanceCycle } from '@/composables/appearance'
import { loginLocationFrom } from '@/helpers/loginRedirect'
import { useDataRoomAccessStore } from '@/stores/dataRoomAccess'
import { useEditorStore } from '@/stores/editor'
import { useLiveNoteStore } from '@/stores/liveNote'
import { useNotificationsStore } from '@/stores/notifications'
import { useUserStore } from '@/stores/user'

import HeaderLibraryMenu from '@/components/HeaderLibraryMenu.vue'
import PageNewMenu from '@/components/PageNewMenu.vue'

/**
 * The phone header's overflow menu: one button standing in for every action the bar shows as its own
 * icon on a wide screen -- New Page, Library, Inbox, Administration, appearance, and the account.
 *
 * Rendered only below 900px; see `HeaderNav`. The rows repeat the permission tests the buttons they
 * replace make, rather than being handed a list, so the two cannot drift apart.
 */

// STORES

const dataRoomAccessStore = useDataRoomAccessStore()
const editorStore = useEditorStore()
const liveNoteStore = useLiveNoteStore()
const userStore = useUserStore()
const notificationsStore = useNotificationsStore()

// ROUTER

const route = useRoute()

// I18N

const { t } = useI18n()

// APPEARANCE

const {
  icon: appearanceIcon,
  label: appearanceLabel,
  cycle: cycleAppearance
} = useAppearanceCycle()

// COMPUTED

/** The Create row, on the same answer as the wide header's New button -- see `canCreate` in `HeaderNav`. */
const canCreate = computed(
  () =>
    !editorStore.isActive &&
    (userStore.can('write:pages') || liveNoteStore.canCreate || dataRoomAccessStore.canCreate)
)

// REFS

const menu = ref(null)

// METHODS

/**
 * Dismiss the menu.
 *
 * Every row calls it, rather than the menu carrying `auto-close`: that closes on ANY click inside,
 * including the New Page row -- which would take the submenu's trigger out of the document in the same
 * tick it was pressed.
 */
function close() {
  menu.value?.hide()
}

function logout() {
  close()
  userStore.logout()
}
</script>

<style lang="scss">
// -> Where the button gets its colour, so it carries no `color` prop: `WBtn` emits an inline `color`,
//    which would outrank this rule. Matches `.account-avbtn`, the button it stands in for.
.header-actions-btn {
  color: color-mix(in srgb, var(--w-surface-ink, #fff) 75%, transparent);
}
</style>
