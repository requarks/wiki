<template>
  <w-btn class="account-avbtn ml-4" flat round dense>
    <w-icon v-if="!userStore.authenticated || !userStore.hasAvatar" name="la:user-circle" />
    <w-avatar v-else size="32px"><img :src="`/_user/current/avatar`" /></w-avatar>
    <w-menu class="translucent-menu" auto-close>
      <!--
        -> A floor, not a width: the menu sizes itself to its content, so the action row grows with
           however long the labels are in the reader's locale ("Se déconnecter") instead of wrapping
           them and scrolling sideways inside a box sized for the English ones
      -->
      <w-card flat class="min-w-[300px]" :dark="false">
        <!--
          -> The two greys are pitched for the light menu and go muddy on the dark one, where the
             surface is nearly black: the name takes white and the address a light grey, keeping the
             same relationship between them -- the name reads first, the address supports it
        -->
        <w-card-section align="center">
          <div class="text-subtitle1 text-grey-7 wrap-anywhere dark:text-white">
            {{ userStore.name }}
          </div>
          <div class="text-caption text-grey-8 wrap-anywhere dark:text-grey-5">
            {{ userStore.email }}
          </div>
        </w-card-section>
        <w-separator :dark="false" />
        <w-card-actions align="center">
          <!--
            -> `.stop` keeps the menu open: it auto-closes on any click inside it, and the point of
               cycling through the three is to see each one land before picking
          -->
          <w-btn
            flat
            round
            dense
            :icon="appearanceIcon"
            color="primary"
            :aria-label="appearanceTooltip"
            @click.stop="cycleAppearance">
            <w-tooltip>{{ appearanceTooltip }}</w-tooltip>
          </w-btn>
          <w-separator vertical inset :dark="false" />
          <w-btn
            flat
            :label="t(`common.header.profile`)"
            icon="la:user-alt"
            color="primary"
            to="/_profile"
            no-caps />
          <w-separator vertical inset :dark="false" />
          <w-btn
            flat
            :label="t(`common.header.logout`)"
            icon="la:sign-out-alt"
            color="red"
            @click="userStore.logout()"
            no-caps />
        </w-card-actions>
      </w-card>
    </w-menu>
    <w-tooltip>{{ t('common.header.account') }}</w-tooltip>
  </w-btn>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { useAppearanceCycle } from '@/composables/appearance'
import { useUserStore } from '@/stores/user'

// STORES

const userStore = useUserStore()

// I18N

const { t } = useI18n()

// APPEARANCE

const {
  icon: appearanceIcon,
  label: appearanceTooltip,
  cycle: cycleAppearance
} = useAppearanceCycle()
</script>

<style lang="scss">
// -> Where the button gets its colour, so it carries no `color` prop: `WBtn` emits an inline
//    `color`, which would outrank this rule
.account-avbtn {
  /* -> The surface's ink rather than the site header's: the admin header, always black, has one too */
  color: color-mix(in srgb, var(--w-surface-ink, #fff) 60%, transparent);
}
</style>
