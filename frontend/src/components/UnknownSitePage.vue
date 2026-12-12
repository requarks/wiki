<template>
  <!--
    The whole window, in place of the app's own screens, drawn the way the maintenance page is: a
    login background behind everything and a panel of the login sidebar's frosted black glass on it.
    The wiki's built-in logo and background rather than `/_site/current/*`, which has no site to
    answer from at this hostname. Always dark -- `App.vue` pins the theme while this is up.
  -->
  <main class="unknown-site-page relative flex min-h-screen items-center justify-center px-4 py-12">
    <div class="unknown-site-page-bg" aria-hidden="true">
      <img src="/_assets/bg/login.jpg" alt="" />
    </div>
    <div
      class="unknown-site-page-panel relative z-[1] flex w-full max-w-3xl flex-col items-center gap-8 rounded-xl p-4 text-white sm:p-10">
      <img class="h-14 w-auto shrink-0 object-contain" src="/_assets/logo-wikijs.svg" alt="" />
      <section
        class="w-full rounded-lg bg-black/30 p-5 sm:p-8"
        aria-labelledby="unknown-site-page-title">
        <div class="flex items-start gap-4">
          <w-icon name="mdi:web-off" size="36px" class="mt-0.5 shrink-0 text-negative" />
          <div class="min-w-0 flex-1">
            <h1 id="unknown-site-page-title" class="text-2xl font-semibold leading-tight">
              {{ t('common.unknownSite.title') }}
            </h1>
            <p class="mt-4 break-words">
              <i18n-t keypath="common.unknownSite.message">
                <template #hostname>
                  <strong>{{ hostname }}</strong>
                </template>
              </i18n-t>
            </p>
            <p class="mt-2 text-grey-5">{{ t('common.unknownSite.hint') }}</p>
          </div>
        </div>
      </section>
    </div>
  </main>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import { useMeta } from '@/composables/meta'

/**
 * What the app shows when no site answers to the hostname it was loaded at: no site has that
 * hostname and there is no catch-all `*` site. Mounted by `App.vue` instead of the router view, as
 * the maintenance page is -- every screen behind it would ask the server about a site that is not
 * there, which is what used to leave a login screen loading for ever.
 *
 * The server answers the document with 404 too (the not-found handler in `backend/index.ts`).
 */

// I18N

const { t } = useI18n()

// DATA

const hostname = window.location.hostname

// META

useMeta(() => ({ title: t('common.unknownSite.title') }))
</script>

<style lang="scss">
.unknown-site-page {
  /* -> What shows if the background image fails to load, as on the login screen */
  background-color: $dark-6;

  &-bg {
    position: absolute;
    inset: 0;
    overflow: hidden;

    img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
      margin: 0;
      padding: 0;
    }
  }

  /* -> The login sidebar's glass, as the maintenance page draws it */
  &-panel {
    background-color: rgba($dark-6, 0.8);
    backdrop-filter: blur(24px) saturate(180%);
  }
}
</style>
