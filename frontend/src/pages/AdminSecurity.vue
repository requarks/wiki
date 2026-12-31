<template>
  <w-page class="admin-mail">
    <div class="flex flex-wrap p-4 items-center">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-protect.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.security.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.security.subtitle') }}
        </div>
      </div>
      <div class="flex-none">
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/security`"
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
        <w-btn
          unelevated
          icon="mdi:check"
          :label="t(`common.actions.apply`)"
          color="secondary"
          @click="save"
          :loading="state.loading > 0" />
      </div>
    </div>
    <w-separator inset />
    <div class="px-4 pt-4">
      <w-tabs v-model="state.tab" no-caps inline-label :aria-label="t('admin.security.title')">
        <w-tab name="general" icon="la:sliders-h" :label="t('admin.security.general')" />
        <w-tab name="proxy" icon="la:network-wired" :label="t('admin.security.proxy')" />
        <w-tab name="outbound" icon="la:plug" :label="t('admin.security.outbound')" />
        <w-tab name="csp" icon="la:shield-alt" :label="t('admin.security.csp')" />
        <w-tab name="rateLimits" icon="la:tachometer-alt" :label="t('admin.security.rateLimit')" />
      </w-tabs>
    </div>
    <div v-if="state.tab === `general`" class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12 lg:col-span-6">
        <!-- ----------------------- -->
        <!-- Security -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.security.title') }}</w-card-header>
          <w-item class="pt-0">
            <w-item-section>
              <w-card class="bg-negative text-white rounded" flat>
                <w-card-section class="items-center" horizontal>
                  <w-card-section class="flex-none pr-0">
                    <w-icon name="la:exclamation-triangle" size="lg" />
                  </w-card-section>
                  <w-card-section class="text-caption">
                    <div>{{ t('admin.security.warn') }}</div>
                  </w-card-section>
                </w-card-section>
              </w-card>
            </w-item-section>
          </w-item>
          <w-item tag="label">
            <blueprint-icon icon="do-not-touch" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.enforceSameOriginReferrerPolicy`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.enforceSameOriginReferrerPolicyHint`)
              }}</w-item-label>
              <w-item-label class="text-caption text-negative flex items-center">
                <w-icon class="mr-1" name="la:exclamation-triangle" size="xs" />
                {{ t('admin.security.restartRequired') }}
              </w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.enforceSameOriginReferrerPolicy"
                :aria-label="t(`admin.security.enforceSameOriginReferrerPolicy`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="curly-arrow" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.disallowOpenRedirect`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.disallowOpenRedirectHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.disallowOpenRedirect"
                :aria-label="t(`admin.security.disallowOpenRedirect`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="download-from-cloud" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.forceAssetDownload`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.forceAssetDownloadHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.forceAssetDownload"
                :aria-label="t(`admin.security.forceAssetDownload`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="dns" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.refuseUnknownHostnames`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.refuseUnknownHostnamesHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.refuseUnknownHostnames"
                :aria-label="t(`admin.security.refuseUnknownHostnames`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Embedding -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.security.framing') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="maximize-window" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.framingMode`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.framingModeHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section style="flex: 0 0 240px">
              <w-select
                v-model="state.config.framing.mode"
                :options="framingModes"
                option-value="value"
                option-label="text"
                emit-value
                map-options
                dense
                :aria-label="t(`admin.security.framingMode`)" />
            </w-item-section>
          </w-item>
          <template v-if="state.config.framing.mode === `ORIGINS`">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="website" top />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.framingOrigins`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.framingOriginsHint`) }}</w-item-label>
                <w-input
                  class="mt-2"
                  dense
                  type="textarea"
                  :rows="3"
                  v-model="state.framingOriginsText"
                  :placeholder="t(`admin.security.framingOriginsPlaceholder`)"
                  :aria-label="t(`admin.security.framingOrigins`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-6">
        <!-- ----------------------- -->
        <!-- Uploads -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.security.uploads') }}</w-card-header>
          <w-item class="pt-0">
            <w-item-section>
              <w-card class="bg-info text-white rounded" flat>
                <w-card-section class="items-center" horizontal>
                  <w-card-section class="flex-none pr-0">
                    <w-icon name="la:info-circle" size="lg" />
                  </w-card-section>
                  <w-card-section class="text-caption">
                    <div>{{ t('admin.security.uploadsInfo') }}</div>
                    <!-- Saved, but nothing reads them: there is no upload endpoint yet -->
                    <div class="mt-1">{{ t('admin.security.uploadsNotEnforced') }}</div>
                  </w-card-section>
                </w-card-section>
              </w-card>
            </w-item-section>
          </w-item>
          <w-item>
            <blueprint-icon icon="upload-to-the-cloud" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.maxUploadSize`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.maxUploadSizeHint`) }}</w-item-label>
              <w-item-label class="text-caption text-negative flex items-center">
                <w-icon class="mr-1" name="la:exclamation-triangle" size="xs" />
                {{ t('admin.security.restartRequired') }}
              </w-item-label>
            </w-item-section>
            <w-item-section style="flex: 0 0 200px">
              <w-input
                v-model="state.humanUploadMaxFileSize"
                dense
                :aria-label="t(`admin.security.maxUploadSize`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="upload-to-ftp" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.maxUploadBatch`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.maxUploadBatchHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section style="flex: 0 0 200px">
              <w-input
                v-model.number="state.config.uploadMaxFiles"
                dense
                :suffix="t(`admin.security.maxUploadBatchSuffix`)"
                :aria-label="t(`admin.security.maxUploadBatch`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="scan-stock" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.scanSVG`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.scanSVGHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.uploadScanSVG"
                :aria-label="t(`admin.security.scanSVG`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- CORS -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.security.cors') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="firewall" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.corsMode`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.corsModeHint`) }}</w-item-label>
              <w-item-label class="text-caption text-negative flex items-center">
                <w-icon class="mr-1" name="la:exclamation-triangle" size="xs" />
                {{ t('admin.security.restartRequired') }}
              </w-item-label>
            </w-item-section>
            <w-item-section>
              <w-select
                v-model="state.config.corsMode"
                :options="corsModes"
                option-value="value"
                option-label="text"
                emit-value
                map-options
                dense
                :aria-label="t(`admin.security.corsMode`)" />
            </w-item-section>
          </w-item>
          <template v-if="state.config.corsMode === `HOSTNAMES`">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="todo-list" key="corsHostnames" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.corsHostnames`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.corsHostnamesHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section>
                <w-input
                  v-model="state.config.corsConfig"
                  dense
                  type="textarea"
                  :aria-label="t(`admin.security.corsHostnames`)" />
              </w-item-section>
            </w-item>
          </template>
          <template v-else-if="state.config.corsMode === `REGEX`">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="validation" key="corsRegex" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.corsRegex`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.corsRegexHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section>
                <w-input
                  v-model="state.config.corsConfig"
                  dense
                  :aria-label="t(`admin.security.corsRegex`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
        <!-- ----------------------- -->
        <!-- HSTS -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.security.hsts') }}</w-card-header>
          <w-item tag="label">
            <blueprint-icon icon="hips" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.enforceHsts`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.enforceHstsHint`) }}</w-item-label>
              <w-item-label class="text-caption text-negative flex items-center">
                <w-icon class="mr-1" name="la:exclamation-triangle" size="xs" />
                {{ t('admin.security.restartRequired') }}
              </w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.enforceHsts"
                :aria-label="t(`admin.security.enforceHsts`)" />
            </w-item-section>
          </w-item>
          <template v-if="state.config.enforceHsts">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="timer" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.hstsDuration`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.hstsDurationHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section style="flex: 0 0 200px">
                <w-select
                  v-model="state.config.hstsDuration"
                  :options="hstsDurations"
                  option-value="value"
                  option-label="text"
                  emit-value
                  map-options
                  dense
                  :aria-label="t(`admin.security.hstsDuration`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
      </div>
    </div>
    <!-- ----------------------- -->
    <!-- REVERSE PROXY -->
    <!-- ----------------------- -->
    <div v-else-if="state.tab === `proxy`" class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12 lg:col-span-7">
        <w-card>
          <w-card-header>
            {{ t('admin.security.proxyPreset') }}
            <template #hint>{{ t('admin.security.proxyPresetHint') }}</template>
          </w-card-header>
          <w-card-section>
            <w-card
              v-if="proxyTrust.mode === `ALL`"
              class="mb-4 bg-negative text-white rounded"
              flat>
              <w-card-section class="items-center" horizontal>
                <w-card-section class="flex-none pr-0">
                  <w-icon name="la:exclamation-triangle" size="lg" />
                </w-card-section>
                <w-card-section class="text-caption">
                  {{ t('admin.security.proxyTrustAllWarn') }}
                </w-card-section>
              </w-card-section>
            </w-card>
            <div
              class="grid gap-3 sm:grid-cols-2"
              role="radiogroup"
              :aria-label="t('admin.security.proxyPreset')">
              <label
                v-for="preset of proxyPresets"
                :key="preset.key"
                class="relative flex cursor-pointer flex-col rounded border px-4 py-3 transition-colors focus-within:outline-2 focus-within:outline-offset-2"
                :class="
                  state.proxy.preset === preset.key
                    ? `border-primary bg-primary/10`
                    : `border-black/12 hover:bg-black/4 dark:border-white/15 dark:hover:bg-white/6`
                ">
                <input
                  class="sr-only"
                  type="radio"
                  name="proxy-preset"
                  :value="preset.key"
                  :checked="state.proxy.preset === preset.key"
                  @change="selectProxyPreset(preset.key)" />
                <!-- The way a request takes. Decorative: the text under it says the same -->
                <span class="admin-security-path" aria-hidden="true">
                  <template v-for="(machine, idx) of preset.path" :key="idx">
                    <w-icon
                      v-if="idx > 0"
                      class="admin-security-path__arrow text-grey"
                      name="la:long-arrow-alt-right" />
                    <span
                      class="admin-security-path__machine"
                      :class="{ 'admin-security-path__machine--shared': machine.length > 1 }">
                      <template v-for="(stop, stopIdx) of machine" :key="stop">
                        <w-icon
                          v-if="stopIdx > 0"
                          class="admin-security-path__arrow text-grey"
                          name="la:long-arrow-alt-right" />
                        <span class="admin-security-path__stop">
                          <w-icon
                            :name="proxyStops[stop].icon"
                            size="28px"
                            :class="proxyStops[stop].color" />
                          <span>{{ proxyStops[stop].label }}</span>
                        </span>
                      </template>
                    </span>
                  </template>
                </span>
                <span class="mt-2 flex flex-wrap items-center gap-2">
                  <span class="text-body2 font-semibold">{{ preset.title }}</span>
                  <w-chip
                    v-if="preset.isMatch"
                    dense
                    square
                    color="positive"
                    text-color="white"
                    icon="la:check-circle"
                    :label="t('admin.security.proxyPresetMatch')" />
                </span>
                <span class="mt-1 text-caption text-grey-7 dark:text-grey-5">{{
                  preset.hint
                }}</span>
              </label>
            </div>
          </w-card-section>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-5">
        <w-card class="pb-2">
          <w-card-header>
            {{ t(`admin.security.proxyPresets.${state.proxy.preset}`) }}
            <template #hint>{{
              t(`admin.security.proxyPresets.${state.proxy.preset}Details`)
            }}</template>
          </w-card-header>
          <template v-if="state.proxy.preset === `custom`">
            <w-item>
              <blueprint-icon icon="door-sensor-alarmed" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.proxyTrust`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.proxyTrustHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section style="flex: 0 0 240px">
                <w-select
                  v-model="state.proxy.mode"
                  :options="proxyTrustModes"
                  option-value="value"
                  option-label="text"
                  emit-value
                  map-options
                  dense
                  :aria-label="t(`admin.security.proxyTrust`)" />
              </w-item-section>
            </w-item>
            <template v-if="state.proxy.mode === `HOPS`">
              <w-separator class="my-2" inset />
              <w-item>
                <blueprint-icon icon="symlink-directory" />
                <w-item-section>
                  <w-item-label>{{ t(`admin.security.proxyHops`) }}</w-item-label>
                  <w-item-label caption>{{ t(`admin.security.proxyHopsHint`) }}</w-item-label>
                </w-item-section>
                <w-item-section style="flex: 0 0 240px">
                  <w-input
                    v-model.number="state.proxy.hops"
                    dense
                    :aria-label="t(`admin.security.proxyHops`)" />
                </w-item-section>
              </w-item>
            </template>
            <w-separator v-if="state.proxy.mode === `ADDRESSES`" class="my-2" inset />
          </template>
          <template v-if="asksProxyAddresses">
            <w-item>
              <blueprint-icon icon="address" top />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.proxyAddresses`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.proxyAddressesHint`) }}</w-item-label>
                <w-input
                  class="mt-2"
                  dense
                  type="textarea"
                  :rows="3"
                  v-model="state.proxy.addressesText"
                  :placeholder="t(`admin.security.proxyAddressesPlaceholder`)"
                  :aria-label="t(`admin.security.proxyAddresses`)" />
                <!-- An administrator reading this through the proxy is connected from its address -->
                <div v-if="missesConnectedProxy" class="mt-2">
                  <w-btn
                    flat
                    dense
                    no-caps
                    color="primary"
                    icon="la:plus"
                    :label="t(`admin.security.proxyAddressesAdd`, { address: connectedProxy })"
                    @click="addConnectedProxy" />
                </div>
              </w-item-section>
            </w-item>
          </template>
          <template v-if="state.proxy.preset !== `none`">
            <template v-if="proxyTrust.cloudflare">
              <w-separator v-if="asksProxyAddresses" class="my-2" inset />
              <w-item>
                <blueprint-icon icon="download-from-cloud" top />
                <w-item-section>
                  <div class="flex items-start gap-4">
                    <div class="flex min-w-0 flex-1 flex-col">
                      <w-item-label>{{ t(`admin.security.proxyCloudflareRanges`) }}</w-item-label>
                      <w-item-label caption>{{
                        t(`admin.security.proxyCloudflareRangesHint`)
                      }}</w-item-label>
                      <w-item-label caption>{{
                        state.cloudflare.updatedAt
                          ? t(`admin.security.proxyCloudflareUpdated`, {
                              date: userStore.formatDateTime(t, state.cloudflare.updatedAt)
                            })
                          : t(`admin.security.proxyCloudflareShipped`)
                      }}</w-item-label>
                    </div>
                    <w-btn
                      class="acrylic-btn flex-none"
                      flat
                      color="primary"
                      icon="la:redo-alt"
                      :label="t(`admin.security.proxyCloudflareRefresh`)"
                      :loading="state.isCloudflareRefreshing"
                      @click="refreshCloudflare" />
                  </div>
                  <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption">
                    <code v-for="range of state.cloudflare.ranges" :key="range">{{ range }}</code>
                  </div>
                </w-item-section>
              </w-item>
            </template>
            <template v-else-if="[`local`, `container`].includes(state.proxy.preset)">
              <w-item>
                <blueprint-icon icon="door-sensor-alarmed" top />
                <w-item-section>
                  <w-item-label>{{ t(`admin.security.proxyTrust`) }}</w-item-label>
                  <w-item-label caption>{{
                    proxyTrust.mode === `HOPS`
                      ? t(`admin.security.proxyTrustedOne`)
                      : t(`admin.security.proxyTrustedAddresses`)
                  }}</w-item-label>
                  <div
                    v-if="proxyTrust.addresses.length > 0"
                    class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption">
                    <code v-for="address of proxyTrust.addresses" :key="address">{{
                      address
                    }}</code>
                  </div>
                </w-item-section>
              </w-item>
            </template>
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="validation" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.proxyHeaders`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.security.proxyHeadersHint`) }}</w-item-label>
              </w-item-section>
            </w-item>
            <w-separator class="my-2" inset />
            <w-item tag="label">
              <blueprint-icon icon="website" />
              <w-item-section>
                <w-item-label>{{ t(`admin.security.trustForwardedHost`) }}</w-item-label>
                <w-item-label caption>{{
                  t(`admin.security.trustForwardedHostHint`)
                }}</w-item-label>
              </w-item-section>
              <w-item-section avatar>
                <w-toggle
                  v-model="state.config.trustForwardedHost"
                  :aria-label="t(`admin.security.trustForwardedHost`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
        <w-card v-if="state.proxyPreview" class="pb-2 mt-4">
          <w-card-header>
            {{ t('admin.security.proxyPreview') }}
            <template #hint>{{ t('admin.security.proxyPreviewHint') }}</template>
          </w-card-header>
          <w-card-section>
            <div
              class="flex items-start gap-2 text-body2"
              :class="proxyVerdict.isGood ? `text-positive` : `text-negative`"
              role="status">
              <w-icon
                class="mt-0.5 flex-none"
                :name="proxyVerdict.isGood ? `la:check-circle` : `la:exclamation-triangle`"
                size="sm" />
              <span>{{ proxyVerdict.text }}</span>
            </div>
            <dl v-if="!state.proxyPreview.message" class="admin-security-seen mt-4 text-caption">
              <template v-for="row of proxyPreviewRows" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd :class="{ 'font-semibold': row.isResult }">
                  <code>{{ row.value || '—' }}</code>
                </dd>
              </template>
            </dl>
          </w-card-section>
        </w-card>
      </div>
    </div>
    <!-- ----------------------- -->
    <!-- OUTBOUND ACCESS -->
    <!-- ----------------------- -->
    <div v-else-if="state.tab === `outbound`" class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12 lg:col-span-6">
        <!-- ----------------------- -->
        <!-- STORAGE -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.security.storage') }}</w-card-header>
          <w-item class="pt-0">
            <w-item-section>
              <w-card class="bg-info text-white rounded" flat>
                <w-card-section class="items-center" horizontal>
                  <w-card-section class="flex-none pr-0">
                    <w-icon name="la:info-circle" size="lg" />
                  </w-card-section>
                  <w-card-section class="text-caption">
                    <div>{{ t('admin.security.storageInfo') }}</div>
                  </w-card-section>
                </w-card-section>
              </w-card>
            </w-item-section>
          </w-item>
          <w-item tag="label">
            <blueprint-icon icon="grand-master-key" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.storageAllowLocalCredentials`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.storageAllowLocalCredentialsHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.storageAllowLocalCredentials"
                :aria-label="t(`admin.security.storageAllowLocalCredentials`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="cellular-network" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.storageAllowPrivateNetworks`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.storageAllowPrivateNetworksHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.storageAllowPrivateNetworks"
                :aria-label="t(`admin.security.storageAllowPrivateNetworks`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="server" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.storageAllowLoopback`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.storageAllowLoopbackHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.storageAllowLoopback"
                :aria-label="t(`admin.security.storageAllowLoopback`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="opened-folder" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.storageAllowExternalPaths`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.storageAllowExternalPathsHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.storageAllowExternalPaths"
                :aria-label="t(`admin.security.storageAllowExternalPaths`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="fingerprint-scan" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.storageAllowAnyHostKey`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.storageAllowAnyHostKeyHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.storageAllowAnyHostKey"
                :aria-label="t(`admin.security.storageAllowAnyHostKey`)" />
            </w-item-section>
          </w-item>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-6">
        <!-- ----------------------- -->
        <!-- WEBHOOKS -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.security.webhooks') }}</w-card-header>
          <w-item class="pt-0">
            <w-item-section>
              <w-card class="bg-info text-white rounded" flat>
                <w-card-section class="items-center" horizontal>
                  <w-card-section class="flex-none pr-0">
                    <w-icon name="la:info-circle" size="lg" />
                  </w-card-section>
                  <w-card-section class="text-caption">
                    <div>{{ t('admin.security.webhooksInfo') }}</div>
                  </w-card-section>
                </w-card-section>
              </w-card>
            </w-item-section>
          </w-item>
          <w-item tag="label">
            <blueprint-icon icon="cellular-network" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.webhookAllowPrivateNetworks`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.webhookAllowPrivateNetworksHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.webhookAllowPrivateNetworks"
                :aria-label="t(`admin.security.webhookAllowPrivateNetworks`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="server" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.webhookAllowLoopback`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.webhookAllowLoopbackHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.webhookAllowLoopback"
                :aria-label="t(`admin.security.webhookAllowLoopback`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- OUTBOUND REQUESTS -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.security.outboundRequests') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="firewall" top />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.privateFetchAllowList`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.security.privateFetchAllowListHint`)
              }}</w-item-label>
              <w-input
                class="mt-2"
                dense
                type="textarea"
                :rows="3"
                v-model="state.privateFetchAllowListText"
                :placeholder="t(`admin.security.privateFetchAllowListPlaceholder`)"
                :aria-label="t(`admin.security.privateFetchAllowList`)" />
            </w-item-section>
          </w-item>
        </w-card>
      </div>
    </div>
    <div v-else-if="state.tab === `rateLimits`" class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12">
        <w-card class="bg-info text-white rounded" flat>
          <w-card-section class="items-center" horizontal>
            <w-card-section class="flex-none pr-0">
              <w-icon name="la:info-circle" size="lg" />
            </w-card-section>
            <w-card-section class="text-caption">
              {{ t('admin.security.rateLimitInfo') }}
            </w-card-section>
          </w-card-section>
        </w-card>
      </div>
      <div
        v-for="(column, columnIdx) of rateLimitColumns"
        :key="columnIdx"
        class="col-span-12 lg:col-span-6">
        <w-card
          v-for="(card, cardIdx) of column"
          :key="card.key"
          class="pb-2"
          :class="{ 'mt-4': cardIdx > 0 }">
          <w-card-header>{{ card.title }}</w-card-header>
          <!--
            First thing in the card, and in the same red as the Security card's warning: both say
            something that decides whether the settings under them do what they look like they do.
          -->
          <w-item v-if="card.key === `auth`" class="pt-0">
            <w-item-section>
              <w-card class="bg-negative text-white rounded" flat>
                <w-card-section class="items-center" horizontal>
                  <w-card-section class="flex-none pr-0">
                    <w-icon name="la:exclamation-triangle" size="lg" />
                  </w-card-section>
                  <w-card-section class="text-caption">
                    <!-- -> With no proxy trusted behind one, every request carries the proxy's
                         address, so one visitor going over the limit takes everybody with them -->
                    <div v-if="proxyTrust.mode === `NONE`">
                      {{ t('admin.security.rateLimitProxyWarn') }}
                    </div>
                    <div :class="{ 'mt-1': proxyTrust.mode === `NONE` }">
                      {{ t('admin.security.rateLimitRecommended') }}
                    </div>
                  </w-card-section>
                </w-card-section>
              </w-card>
            </w-item-section>
          </w-item>
          <template v-for="(limit, limitIdx) of card.limits" :key="limit.name">
            <w-separator v-if="limitIdx > 0" class="my-2" inset />
            <w-item tag="label">
              <blueprint-icon :icon="limit.icon" />
              <w-item-section>
                <w-item-label>{{ limit.label }}</w-item-label>
                <w-item-label caption>{{ limit.hint }}</w-item-label>
              </w-item-section>
              <w-item-section avatar>
                <w-toggle
                  v-model="state.config.rateLimits[limit.name].isEnabled"
                  :aria-label="limit.label" />
              </w-item-section>
            </w-item>
            <div
              v-if="state.config.rateLimits[limit.name].isEnabled"
              class="grid grid-cols-1 sm:grid-cols-3 gap-3 pl-[72px] pr-4 pb-2"
              role="group"
              :aria-label="limit.label">
              <w-input
                v-model.number="state.config.rateLimits[limit.name].max"
                dense
                :label="t(`admin.security.rateLimitMax`)" />
              <w-input
                v-model="state.config.rateLimits[limit.name].window"
                dense
                :label="t(`admin.security.rateLimitWindow`)"
                :placeholder="t(`admin.security.durationPlaceholder`)" />
              <w-input
                v-model="state.config.rateLimits[limit.name].ban"
                dense
                :label="t(`admin.security.rateLimitBan`)"
                :placeholder="t(`admin.security.durationPlaceholder`)" />
            </div>
          </template>
        </w-card>
        <!-- ----------------------- -->
        <!-- LIMITS SET ON THE SCREEN OF WHAT THEY LIMIT -->
        <!-- ----------------------- -->
        <w-card v-if="columnIdx === 0" class="pb-2 mt-4">
          <w-card-header>
            {{ t('admin.security.rateLimitElsewhere') }}
            <template #hint>{{ t('admin.security.rateLimitElsewhereHint') }}</template>
          </w-card-header>
          <w-list separator>
            <w-item v-for="link of rateLimitLinks" :key="link.to" clickable :to="link.to">
              <blueprint-icon :icon="link.icon" />
              <w-item-section>
                <w-item-label>{{ link.label }}</w-item-label>
                <w-item-label caption>{{ link.hint }}</w-item-label>
              </w-item-section>
              <w-item-section side>
                <w-icon name="la:angle-right" size="xs" />
              </w-item-section>
            </w-item>
          </w-list>
        </w-card>
      </div>
    </div>
    <div v-else class="p-4">
      <!-- ----------------------- -->
      <!-- POLICY MODE -->
      <!-- ----------------------- -->
      <w-card class="pb-2">
        <w-card-header>{{ t('admin.security.cspMode') }}</w-card-header>
        <w-item class="pt-0">
          <w-item-section>
            <w-card class="bg-info text-white rounded" flat>
              <w-card-section class="items-center" horizontal>
                <w-card-section class="flex-none pr-0">
                  <w-icon name="la:info-circle" size="lg" />
                </w-card-section>
                <w-card-section class="text-caption">
                  {{ t('admin.security.cspInfo') }}
                </w-card-section>
              </w-card-section>
            </w-card>
          </w-item-section>
        </w-item>
        <w-item>
          <blueprint-icon icon="security-configuration" />
          <w-item-section>
            <w-item-label caption>{{ t(`admin.security.cspModeHint`) }}</w-item-label>
          </w-item-section>
          <w-item-section class="flex-none">
            <w-btn-toggle
              v-model="state.config.csp.mode"
              depth
              no-caps
              toggle-color="primary"
              :options="cspModes"
              :aria-label="t(`admin.security.cspMode`)" />
          </w-item-section>
        </w-item>
      </w-card>
      <!-- ----------------------- -->
      <!-- POLICIES -->
      <!-- ----------------------- -->
      <w-card class="pb-2 mt-4">
        <w-card-header>
          {{ t('admin.security.cspPolicies') }}
          <template #action>
            <w-btn
              class="acrylic-btn"
              flat
              size="sm"
              color="primary"
              icon="la:magic"
              :label="t(`admin.security.cspRecommended`)"
              @click="useRecommendedPolicy" />
          </template>
        </w-card-header>
        <div class="flex flex-wrap items-center gap-2 px-4 py-2">
          <w-btn-toggle
            :model-value="state.cspView"
            no-caps
            toggle-color="secondary"
            :options="cspViews"
            :aria-label="t(`admin.security.csp`)"
            @update:model-value="setCspView" />
        </div>
        <!-- Simple: one row per directive most policies are made of -->
        <template v-if="state.cspView === `simple`">
          <template v-for="(directive, idx) of simpleDirectives" :key="directive.name">
            <w-separator v-if="idx > 0" class="my-2" inset />
            <w-item>
              <blueprint-icon :icon="directive.icon" top />
              <w-item-section>
                <w-item-label>
                  {{ t(`admin.security.cspDirective.${directive.key}`) }}
                  <code class="ml-1 text-caption text-grey">{{ directive.name }}</code>
                </w-item-label>
                <w-item-label caption>{{
                  t(`admin.security.cspDirective.${directive.key}Hint`)
                }}</w-item-label>
                <template v-if="state.config.csp.directives[directive.name]">
                  <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                    <w-checkbox
                      v-for="token of directive.presets"
                      :key="token"
                      :model-value="hasToken(directive.name, token)"
                      :label="token"
                      @update:model-value="(on) => toggleToken(directive.name, token, on)" />
                  </div>
                  <w-input
                    class="mt-2"
                    dense
                    :model-value="state.cspOther[directive.name] ?? ``"
                    :label="t(`admin.security.cspOtherSources`)"
                    @update:model-value="(value) => setOtherSources(directive.name, value)" />
                </template>
                <w-item-label v-else caption class="mt-1 text-grey italic">
                  {{
                    directive.followsDefault && state.config.csp.directives[`default-src`]
                      ? t(`admin.security.cspFollowsDefault`)
                      : t(`admin.security.cspUnrestricted`)
                  }}
                </w-item-label>
              </w-item-section>
              <w-item-section avatar top>
                <w-toggle
                  :model-value="!!state.config.csp.directives[directive.name]"
                  :aria-label="`${t(`admin.security.cspRestrict`)}: ${directive.name}`"
                  @update:model-value="(on) => setRestricted(directive.name, on)" />
              </w-item-section>
            </w-item>
          </template>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="security-ssl" />
            <w-item-section>
              <w-item-label>{{ t(`admin.security.cspUpgradeInsecure`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.security.cspUpgradeInsecureHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                :model-value="!!state.config.csp.directives[`upgrade-insecure-requests`]"
                :aria-label="t(`admin.security.cspUpgradeInsecure`)"
                @update:model-value="setUpgradeInsecure" />
            </w-item-section>
          </w-item>
          <w-item v-if="otherDirectives.length > 0">
            <w-item-section>
              <w-item-label caption class="text-warning">
                {{ t('admin.security.cspAlsoInPolicy', { names: otherDirectives.join(', ') }) }}
              </w-item-label>
            </w-item-section>
          </w-item>
        </template>
        <!-- Advanced: the policy as text -->
        <w-item v-else>
          <blueprint-icon icon="code" top />
          <w-item-section>
            <w-item-label caption>{{ t(`admin.security.cspAdvancedHint`) }}</w-item-label>
            <w-input
              class="mt-2 admin-security-policy"
              dense
              type="textarea"
              :rows="10"
              :model-value="state.cspText"
              placeholder="default-src 'self';"
              :aria-label="t(`admin.security.csp`)"
              @update:model-value="setCspText" />
          </w-item-section>
        </w-item>
      </w-card>
      <!-- ----------------------- -->
      <!-- HEADERS -->
      <!-- ----------------------- -->
      <w-card class="pb-2 mt-4">
        <w-card-header>{{ t('admin.security.cspHeaders') }}</w-card-header>
        <w-item>
          <blueprint-icon icon="html" top />
          <w-item-section>
            <w-item-label>{{ t(`admin.security.cspPreview`) }}</w-item-label>
            <w-item-label caption>{{ t(`admin.security.cspPreviewHint`) }}</w-item-label>
            <w-item-label v-if="state.preview.message" class="mt-2 text-caption text-negative">
              {{ t('admin.security.cspPreviewInvalid', { message: state.preview.message }) }}
            </w-item-label>
            <div v-for="site of state.preview.sites" :key="site.id" class="mt-3">
              <div class="text-body2 font-medium">
                {{ site.title }} <span class="text-caption text-grey">{{ site.hostname }}</span>
              </div>
              <pre
                v-if="site.xFrameOptions"
                class="admin-security-header"><strong>X-Frame-Options:</strong> {{ site.xFrameOptions }}</pre>
              <pre
                v-if="site.header"
                class="admin-security-header"><strong>Content-Security-Policy:</strong> {{ site.header }}</pre>
              <pre
                v-if="site.reportOnlyHeader"
                class="admin-security-header"><strong>Content-Security-Policy-Report-Only:</strong> {{ site.reportOnlyHeader }}</pre>
              <w-expansion-item
                v-if="state.config.csp.mode !== `OFF`"
                dense
                :label="t('admin.security.cspAutoSources', { site: site.title })">
                <div class="px-4 pb-2">
                  <div
                    v-for="req of site.requirements"
                    :key="`${req.kind}:${req.key}`"
                    class="mt-2 text-caption">
                    <w-chip dense square :label="t(`admin.security.cspKind.${req.kind}`)" />
                    <strong v-if="req.kind !== `wiki`" class="ml-1">{{ req.title }}</strong>
                    <div v-for="(sources, name) of req.sources" :key="name" class="ml-4">
                      <code>{{ name }}</code> {{ sources.map(displaySource).join(' ') }}
                    </div>
                  </div>
                </div>
              </w-expansion-item>
            </div>
          </w-item-section>
        </w-item>
      </w-card>
      <!-- ----------------------- -->
      <!-- VIOLATION REPORTS -->
      <!-- ----------------------- -->
      <w-card class="pb-2 mt-4">
        <w-card-header>{{ t('admin.security.cspReports') }}</w-card-header>
        <w-item>
          <blueprint-icon icon="activity-feed" top />
          <w-item-section>
            <w-item-label caption>{{ t(`admin.security.cspReportsHint`) }}</w-item-label>
          </w-item-section>
          <w-item-section class="flex-none" top>
            <div class="flex gap-2">
              <w-btn
                flat
                icon="la:redo-alt"
                color="secondary"
                :aria-label="t(`common.actions.refresh`)"
                :loading="state.reportsLoading"
                @click="loadReports">
                <w-tooltip>{{ t(`common.actions.refresh`) }}</w-tooltip>
              </w-btn>
              <w-btn
                flat
                no-caps
                icon="la:trash-alt"
                color="negative"
                :label="t(`admin.security.cspReportsClear`)"
                :disable="state.reports.length < 1"
                @click="clearReports" />
            </div>
          </w-item-section>
        </w-item>
        <div class="px-4 pb-2">
          <w-banner
            v-if="state.reports.length < 1"
            rounded
            dense
            :class="dark.isActive ? `bg-dark-3 text-grey-4` : `bg-grey-2 text-grey-8`">
            {{ t('admin.security.cspReportsNone') }}
          </w-banner>
          <w-table v-else :rows="state.reports" :columns="reportColumns" row-key="id" flat>
            <template #body-cell-lastSeenAt="props">
              <w-td :props="props">{{ userStore.formatDateTime(t, props.value) }}</w-td>
            </template>
            <template #body-cell-blocked="props">
              <w-td :props="props">
                <code>{{ props.value }}</code>
                <w-chip
                  dense
                  square
                  class="ml-2"
                  :color="props.row.disposition === `enforce` ? `negative` : `warning`"
                  text-color="white"
                  :label="
                    props.row.disposition === `enforce`
                      ? t(`admin.security.cspReportBlocked`)
                      : t(`admin.security.cspReportReported`)
                  " />
              </w-td>
            </template>
            <template #body-cell-page="props">
              <w-td :props="props">
                <div class="break-all">{{ props.row.documentUrl }}</div>
                <small v-if="props.row.sourceFile" class="text-grey break-all">
                  {{ props.row.sourceFile
                  }}{{ props.row.lineNumber ? `:${props.row.lineNumber}` : '' }}
                </small>
              </w-td>
            </template>
          </w-table>
        </div>
      </w-card>
    </div>
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed, onMounted, reactive, watch } from 'vue'
import { useRoute } from 'vue-router'
import { debounce } from 'es-toolkit/function'

import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { loading } from '@/composables/loading'
import { useDark } from '@/composables/dark'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'
import { formatCspPolicy, parseCspPolicy } from '@/helpers/csp'
import {
  isCloudflareAddress,
  LOOPBACK_ADDRESSES,
  matchingPresets,
  parseAddresses,
  plainAddress,
  PROXY_PRESETS,
  proxyPresetOf,
  proxyTrustOf
} from '@/helpers/proxyPresets'

import { filesize } from 'filesize'
import filesizeParser from 'filesize-parser'
import { answered, apiErrorMessage } from '@/helpers/apiError'

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

const dark = useDark()

// ROUTER

const route = useRoute()

// I18N

const { t } = useI18n()

// META

useMeta(() => ({
  title: t('admin.security.title')
}))

// DATA

const state = reactive({
  loading: 0,
  config: {
    corsConfig: '',
    corsMode: 'OFF',
    csp: { mode: 'OFF', directives: {} },
    disallowOpenRedirect: false,
    enforceHsts: false,
    enforceSameOriginReferrerPolicy: false,
    forceAssetDownload: false,
    framing: { mode: 'NONE', origins: [] },
    hstsDuration: 0,
    trustForwardedHost: false,
    refuseUnknownHostnames: true,
    // -> Every limit the screen shows, empty until the settings are loaded
    rateLimits: Object.fromEntries(
      [
        'auth',
        'tfaAccount',
        'dataRoomPassword',
        'dataRoomChange',
        'dataRoomRewrite',
        'pageRender',
        'suggestion',
        'assistantWrite',
        'oauthRegistration'
      ].map((name) => [name, { isEnabled: false, max: 1, window: '', ban: '' }])
    ),
    uploadMaxFileSize: 0,
    uploadMaxFiles: 0,
    uploadScanSVG: false,
    storageAllowLocalCredentials: false,
    storageAllowPrivateNetworks: false,
    storageAllowLoopback: false,
    storageAllowExternalPaths: false,
    storageAllowAnyHostKey: false,
    webhookAllowPrivateNetworks: false,
    webhookAllowLoopback: false
  },
  /**
   * Which of the page's views is shown: `general`, `proxy`, `outbound`, `csp` or
   * `rateLimits`. All are saved
   * together. A link from another screen names the one it is about in `?tab=`.
   */
  tab: ['proxy', 'outbound', 'csp', 'rateLimits'].includes(route.query.tab)
    ? route.query.tab
    : 'general',
  humanUploadMaxFileSize: '0',
  // -> A list in the API, one entry per line here
  privateFetchAllowListText: '',
  framingOriginsText: '',
  /** The `proxyTrust` setting as it is edited: a preset, and the fields some of them have. */
  proxy: { preset: 'none', addressesText: '', mode: 'ADDRESSES', hops: 1 },
  /** Whether every proxy is trusted as saved: the one case where that is still offered. */
  trustsAllProxies: false,
  /** Where Cloudflare connects from, as the server has it, and when it was last downloaded. */
  cloudflare: { ranges: [], updatedAt: null },
  isCloudflareRefreshing: false,
  /** What the server makes of this browser's own requests under the settings on screen. */
  proxyPreview: null,
  // -> Which view edits the policy. Both edit `config.csp.directives`; neither keeps a copy of its own
  //    beyond the text being typed into it
  cspView: 'simple',
  /** The advanced view's text, as typed. */
  cspText: '',
  /** The simple view's "other sources" field per directive, as typed. */
  cspOther: {},
  preview: { message: '', sites: [] },
  reports: [],
  reportsLoading: false
})

// COMPUTED

/** The textarea as the API wants it: trimmed, blanks dropped, one entry per line or comma. */
const privateFetchAllowListEntries = computed(() =>
  state.privateFetchAllowListText
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
)

/** The origins textarea as the API wants it. */
const framingOrigins = computed(() =>
  state.framingOriginsText
    .split(/[\n,\s]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
)

/** The proxy settings on screen as the API wants them. */
const proxyTrust = computed(() =>
  proxyTrustOf(state.proxy.preset, {
    addresses: parseAddresses(state.proxy.addressesText),
    mode: state.proxy.mode,
    hops: state.proxy.hops
  })
)

const proxyTrustModes = computed(() => [
  { value: 'ADDRESSES', text: t('admin.security.proxyTrustAddresses') },
  { value: 'HOPS', text: t('admin.security.proxyTrustHops') },
  ...(state.trustsAllProxies ? [{ value: 'ALL', text: t('admin.security.proxyTrustAll') }] : [])
])

/** What each stop on the way to the wiki is drawn as. */
const proxyStops = computed(() => ({
  visitor: { icon: 'la:user', label: t('admin.security.proxyStops.visitor') },
  cloudflare: { icon: 'la:cloud', color: 'text-orange', label: 'Cloudflare' },
  proxy: {
    icon: 'la:server',
    color: 'text-primary',
    label: t('admin.security.proxyStops.proxy')
  },
  ingress: {
    icon: 'la:cubes',
    color: 'text-primary',
    label: t('admin.security.proxyStops.proxy')
  },
  custom: {
    icon: 'la:question-circle',
    color: 'text-primary',
    label: t('admin.security.proxyStops.custom')
  },
  wiki: { icon: 'img:/_assets/logo-wikijs.svg', label: t('admin.security.proxyStops.wiki') }
}))

const proxyPresets = computed(() => {
  // -> What arrived does not depend on the settings, so it is there even when they are refused. Only a
  //    preview that failed altogether has none of it
  const seen = state.proxyPreview
  const matches = seen?.connectionAddress ? matchingPresets(seen, state.cloudflare.ranges) : []
  return PROXY_PRESETS.map((preset) => ({
    ...preset,
    title: t(`admin.security.proxyPresets.${preset.key}`),
    hint: t(`admin.security.proxyPresets.${preset.key}Hint`),
    isMatch: matches.includes(preset.key)
  }))
})

/** Whether the preset chosen needs to be told where the proxy is. */
const asksProxyAddresses = computed(
  () =>
    ['remote', 'cloudflareProxy'].includes(state.proxy.preset) ||
    (state.proxy.preset === 'custom' && state.proxy.mode === 'ADDRESSES')
)

/** The proxy this very request came through, other than Cloudflare. Empty when there is none. */
const connectedProxy = computed(() => {
  const seen = state.proxyPreview
  return seen?.forwardedFor && !isCloudflareAddress(seen.connectionAddress, state.cloudflare.ranges)
    ? plainAddress(seen.connectionAddress)
    : ''
})

/** Whether the settings on screen leave that proxy out, and so take it for the visitor. */
const missesConnectedProxy = computed(
  () =>
    connectedProxy.value !== '' &&
    !proxyTrust.value.addresses.includes(connectedProxy.value) &&
    state.proxyPreview.clientAddress === state.proxyPreview.connectionAddress
)

/** What the preview comes down to: whether the address the wiki would take looks like the visitor's. */
const proxyVerdict = computed(() => {
  const seen = state.proxyPreview
  if (seen.message) {
    return { isGood: false, text: seen.message }
  }
  if (!seen.forwardedFor) {
    return state.proxy.preset === 'none'
      ? { isGood: true, text: t('admin.security.proxyVerdict.direct') }
      : { isGood: false, text: t('admin.security.proxyVerdict.noHeader') }
  }
  const address = plainAddress(seen.clientAddress)
  if (seen.clientAddress === seen.connectionAddress) {
    return { isGood: false, text: t('admin.security.proxyVerdict.proxy', { address }) }
  }
  if (isCloudflareAddress(address, state.cloudflare.ranges)) {
    return { isGood: false, text: t('admin.security.proxyVerdict.cloudflare', { address }) }
  }
  return { isGood: true, text: t('admin.security.proxyVerdict.good', { address }) }
})

const proxyPreviewRows = computed(() => {
  const seen = state.proxyPreview
  return [
    { label: t('admin.security.proxyPreviewConnection'), value: seen.connectionAddress },
    { label: 'X-Forwarded-For', value: seen.forwardedFor },
    { label: 'X-Forwarded-Host', value: seen.forwardedHost },
    { label: 'Host', value: seen.host },
    {
      label: t('admin.security.proxyPreviewClient'),
      value: seen.clientAddress,
      isResult: true
    },
    { label: t('admin.security.proxyPreviewHostname'), value: seen.hostname, isResult: true }
  ]
})

/** One limit as a card shows it: its own switch, and the three numbers under it while it is on. */
function rateLimitEntry(name, icon) {
  return {
    name,
    icon,
    label: t(`admin.security.rateLimits.${name}`),
    hint: t(`admin.security.rateLimits.${name}Hint`)
  }
}

/** The cards of the rate limits view, in the two columns they are laid out in. */
const rateLimitColumns = computed(() => [
  [
    {
      key: 'auth',
      title: t('admin.security.rateLimitAuth'),
      limits: [rateLimitEntry('auth', 'filtration'), rateLimitEntry('tfaAccount', 'pin-pad')]
    },
    {
      key: 'pages',
      title: t('admin.security.rateLimitPages'),
      limits: [
        rateLimitEntry('pageRender', 'synchronize'),
        rateLimitEntry('suggestion', 'code-fork')
      ]
    }
  ],
  [
    {
      key: 'dataRooms',
      title: t('admin.security.rateLimitDataRooms'),
      limits: [
        rateLimitEntry('dataRoomPassword', 'password'),
        rateLimitEntry('dataRoomChange', 'folder'),
        rateLimitEntry('dataRoomRewrite', 'rename')
      ]
    },
    {
      key: 'mcp',
      title: t('admin.mcp.title'),
      limits: [
        rateLimitEntry('assistantWrite', 'typewriter-with-paper'),
        rateLimitEntry('oauthRegistration', 'oauth2')
      ]
    }
  ]
])

/** The limits that are set with the feature they belong to, and where. */
const rateLimitLinks = computed(() => [
  {
    label: t('admin.mcp.title'),
    hint: t('admin.security.rateLimitElsewhereMcp'),
    icon: 'api',
    to: '/_admin/mcp'
  },
  {
    label: t('admin.scim.title'),
    hint: t('admin.security.rateLimitElsewhereScim'),
    icon: 'user-groups',
    to: '/_admin/scim'
  },
  {
    label: t('admin.comments.title'),
    hint: t('admin.security.rateLimitElsewhereComments'),
    icon: 'comments2',
    to: `/_admin/${adminStore.currentSiteId}/comments`
  },
  {
    label: t('admin.editors.title'),
    hint: t('admin.security.rateLimitElsewhereFeedback'),
    icon: 'light-on',
    to: `/_admin/${adminStore.currentSiteId}/editors`
  }
])

const framingModes = computed(() => [
  { value: 'NONE', text: t('admin.security.framingModeNone') },
  { value: 'SELF', text: t('admin.security.framingModeSelf') },
  { value: 'ORIGINS', text: t('admin.security.framingModeOrigins') }
])

const cspModes = computed(() => [
  { value: 'OFF', label: t('admin.security.cspModeOff') },
  { value: 'REPORT_ONLY', label: t('admin.security.cspModeReportOnly') },
  { value: 'ENFORCE', label: t('admin.security.cspModeEnforce') }
])

const cspViews = computed(() => [
  { value: 'simple', label: t('admin.security.cspSimple'), icon: 'la:sliders-h' },
  { value: 'advanced', label: t('admin.security.cspAdvanced'), icon: 'la:code' }
])

/**
 * The directives the simple view has a row for, with the sources it offers as checkboxes.
 * `followsDefault` marks the fetch directives, which take `default-src` when absent; `base-uri` and
 * `form-action` do not, and are unrestricted when absent regardless of what `default-src` says. A source
 * that is not one of these goes in the row's "other sources" field, so every policy is shown in full;
 * only a directive with no row at all is left to the advanced view (`otherDirectives`).
 */
const simpleDirectives = [
  { name: 'default-src', key: 'defaultSrc', icon: 'asterisk', presets: ["'self'", "'none'"] },
  {
    name: 'script-src',
    followsDefault: true,
    key: 'scriptSrc',
    icon: 'code',
    presets: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'strict-dynamic'"]
  },
  {
    name: 'style-src',
    followsDefault: true,
    key: 'styleSrc',
    icon: 'css',
    presets: ["'self'", "'unsafe-inline'"]
  },
  {
    name: 'img-src',
    followsDefault: true,
    key: 'imgSrc',
    icon: 'image',
    presets: ["'self'", 'https:', 'data:', 'blob:']
  },
  {
    name: 'font-src',
    followsDefault: true,
    key: 'fontSrc',
    icon: 'fonts-app',
    presets: ["'self'", 'https:', 'data:']
  },
  {
    name: 'connect-src',
    followsDefault: true,
    key: 'connectSrc',
    icon: 'cellular-network',
    presets: ["'self'", 'https:']
  },
  {
    name: 'media-src',
    followsDefault: true,
    key: 'mediaSrc',
    icon: 'video-playlist',
    presets: ["'self'", 'https:', 'blob:']
  },
  {
    name: 'frame-src',
    followsDefault: true,
    key: 'frameSrc',
    icon: 'web-design',
    presets: ["'self'", 'https:']
  },
  {
    name: 'object-src',
    followsDefault: true,
    key: 'objectSrc',
    icon: 'plugin',
    presets: ["'none'", "'self'"]
  },
  { name: 'base-uri', key: 'baseUri', icon: 'link', presets: ["'self'", "'none'"] },
  { name: 'form-action', key: 'formAction', icon: 'enter', presets: ["'self'"] }
]

/** What a directive starts on when its row is switched on. */
const RESTRICT_DEFAULTS = {
  'object-src': ["'none'"]
}

/**
 * A starting point that suits most wikis: the wiki's own origin for everything, images and media
 * from any secure site since pages embed them, no plugins, and no rewriting of where links or forms
 * go. What the wiki and each site's features need is added to it by the server as it is sent.
 */
const RECOMMENDED_POLICY = {
  'default-src': ["'self'"],
  'img-src': ["'self'", 'https:', 'data:'],
  'media-src': ["'self'", 'https:'],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"]
}

/** Directives in the policy that the simple view has no row for. */
const otherDirectives = computed(() =>
  Object.keys(state.config.csp.directives).filter(
    (name) => name !== 'upgrade-insecure-requests' && !simpleDirectives.some((d) => d.name === name)
  )
)

const reportColumns = computed(() => [
  {
    name: 'lastSeenAt',
    field: 'lastSeenAt',
    label: t('admin.security.cspReportsField.lastSeen'),
    align: 'left',
    style: 'width: 180px'
  },
  {
    name: 'directive',
    field: 'directive',
    label: t('admin.security.cspReportsField.directive'),
    align: 'left',
    style: 'width: 160px'
  },
  {
    name: 'blocked',
    field: 'blocked',
    label: t('admin.security.cspReportsField.blocked'),
    align: 'left'
  },
  {
    name: 'count',
    field: 'count',
    label: t('admin.security.cspReportsField.count'),
    align: 'right',
    style: 'width: 80px'
  },
  {
    name: 'page',
    field: 'documentUrl',
    label: t('admin.security.cspReportsField.page'),
    align: 'left'
  }
])

const hstsDurations = [
  { value: 300, text: '5 minutes' },
  { value: 86400, text: '1 day' },
  { value: 604800, text: '1 week' },
  { value: 2592000, text: '1 month' },
  { value: 31536000, text: '1 year' },
  { value: 63072000, text: '2 years' }
]

const corsModes = [
  { value: 'OFF', text: 'Off / Same-Origin' },
  { value: 'REFLECT', text: 'Reflect Request Origin' },
  { value: 'HOSTNAMES', text: 'Hostnames Whitelist' },
  { value: 'REGEX', text: 'Regex Pattern Match' }
]

// METHODS

/** A source as the preview lists it: the nonce placeholder the server sends is not a real one. */
function displaySource(source) {
  return source === "'nonce'" ? "'nonce-…'" : source
}

function directivePresets(name) {
  return simpleDirectives.find((d) => d.name === name)?.presets ?? []
}

/** Refill the simple view's "other sources" fields from the policy, as after a load. */
function syncOtherSources() {
  const other = {}
  for (const { name, presets } of simpleDirectives) {
    other[name] = (state.config.csp.directives[name] ?? [])
      .filter((source) => !presets.includes(source))
      .join(' ')
  }
  state.cspOther = other
}

function hasToken(name, token) {
  return (state.config.csp.directives[name] ?? []).includes(token)
}

function toggleToken(name, token, on) {
  const sources = (state.config.csp.directives[name] ?? []).filter((s) => s !== token)
  state.config.csp.directives[name] = on ? [token, ...sources] : sources
}

function setOtherSources(name, value) {
  state.cspOther[name] = value
  const presets = directivePresets(name)
  state.config.csp.directives[name] = [
    ...(state.config.csp.directives[name] ?? []).filter((source) => presets.includes(source)),
    ...value.split(/\s+/).filter(Boolean)
  ]
}

function setRestricted(name, on) {
  if (on) {
    state.config.csp.directives[name] = [...(RESTRICT_DEFAULTS[name] ?? ["'self'"])]
    state.cspOther[name] = ''
  } else {
    delete state.config.csp.directives[name]
  }
}

function setUpgradeInsecure(on) {
  if (on) {
    state.config.csp.directives['upgrade-insecure-requests'] = []
  } else {
    delete state.config.csp.directives['upgrade-insecure-requests']
  }
}

function setCspText(value) {
  state.cspText = value
  state.config.csp.directives = parseCspPolicy(value)
}

function setCspView(view) {
  if (view === 'advanced') {
    state.cspText = formatCspPolicy(state.config.csp.directives)
  } else {
    syncOtherSources()
  }
  state.cspView = view
}

function useRecommendedPolicy() {
  state.config.csp.directives = structuredClone(RECOMMENDED_POLICY)
  state.cspText = formatCspPolicy(state.config.csp.directives)
  syncOtherSources()
}

/**
 * Ask the server what the policy being edited would send on each site. Not saved: the point is to
 * see the effect of a change before applying it, with what each site's features add to it.
 */
const refreshPreview = debounce(async () => {
  try {
    const resp = await API_CLIENT.post('system/security/csp-preview', {
      json: {
        csp: state.config.csp,
        framing: { ...state.config.framing, origins: framingOrigins.value }
      }
    }).json()
    state.preview = { message: resp.message ?? '', sites: resp.sites ?? [] }
  } catch (err) {
    state.preview = { message: apiErrorMessage(err), sites: state.preview.sites }
  }
}, 400)

/**
 * Choose a preset, carrying what was typed over where it still means something: `custom` starts from
 * the setting the previous preset stood for, so that it can be adjusted from there. Cloudflare is not
 * carried over: only its own presets trust it.
 */
function selectProxyPreset(preset) {
  const { mode, addresses, hops } = proxyTrust.value
  if (preset === 'custom') {
    // -> Trusting nobody is the "no proxy" preset, so there is nothing of it to adjust
    state.proxy.mode = mode === 'NONE' ? 'ADDRESSES' : mode
    state.proxy.hops = hops
    if (mode === 'ADDRESSES') {
      state.proxy.addressesText = addresses.join('\n')
    }
  }
  state.proxy.preset = preset
  if (preset === 'cloudflareProxy' && !state.proxy.addressesText.trim()) {
    state.proxy.addressesText = connectedProxy.value || LOOPBACK_ADDRESSES.join('\n')
  }
}

function addConnectedProxy() {
  state.proxy.addressesText = [
    ...parseAddresses(state.proxy.addressesText),
    connectedProxy.value
  ].join('\n')
}

/** Have the server download the ranges from Cloudflare. In force at once, with nothing to apply. */
async function refreshCloudflare() {
  state.isCloudflareRefreshing = true
  try {
    state.cloudflare = await answered(
      API_CLIENT.post('system/security/cloudflare-ranges/refresh', { timeout: 20000 })
    )
    refreshProxyPreview()
    notify({ type: 'positive', message: t('admin.security.proxyCloudflareRefreshed') })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.security.proxyCloudflareRefreshFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.isCloudflareRefreshing = false
}

/** Show a saved setting as the preset it is. */
function showProxyTrust(trust) {
  // -> Left on `custom` by whoever saved from it, rather than moved to another card under
  //    them. Not when Cloudflare is trusted, which `custom` has no way to show
  const preset =
    state.proxy.preset === 'custom' && !trust.cloudflare ? 'custom' : proxyPresetOf(trust)
  state.proxy = {
    preset,
    // -> Loopback is what `local` stands for rather than something typed
    addressesText: preset === 'local' ? '' : trust.addresses.join('\n'),
    mode: trust.mode === 'NONE' ? 'ADDRESSES' : trust.mode,
    hops: trust.hops
  }
  state.trustsAllProxies = trust.mode === 'ALL'
}

/**
 * Ask the server what this very request looks like under the proxy settings being edited, so that an
 * administrator can check their own address before saving something that could lock everybody out.
 */
const refreshProxyPreview = debounce(async () => {
  try {
    state.proxyPreview = await answered(
      API_CLIENT.post('system/security/proxy-preview', {
        json: {
          proxyTrust: proxyTrust.value,
          trustForwardedHost: state.config.trustForwardedHost
        }
      })
    )
  } catch (err) {
    state.proxyPreview = { message: apiErrorMessage(err) }
  }
}, 400)

async function loadReports() {
  state.reportsLoading = true
  try {
    state.reports = await API_CLIENT.get('system/security/csp-reports').json()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.security.cspReportsLoadFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.reportsLoading = false
}

async function clearReports() {
  try {
    await API_CLIENT.delete('system/security/csp-reports').json()
    state.reports = []
    notify({ type: 'positive', message: t('admin.security.cspReportsCleared') })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.security.cspReportsClearFailed'),
      caption: apiErrorMessage(err)
    })
  }
}

async function load() {
  state.loading++
  loading.show()
  try {
    const [{ privateFetchAllowList, proxyTrust: savedTrust, ...resp }, cloudflare] =
      await Promise.all([
        API_CLIENT.get('system/security').json(),
        API_CLIENT.get('system/security/cloudflare-ranges').json()
      ])
    state.cloudflare = cloudflare
    state.config = { ...state.config, ...resp }
    state.privateFetchAllowListText = (privateFetchAllowList ?? []).join('\n')
    state.framingOriginsText = (resp.framing?.origins ?? []).join('\n')
    showProxyTrust(savedTrust)
    state.cspText = formatCspPolicy(state.config.csp.directives)
    syncOtherSources()
    state.humanUploadMaxFileSize = filesize(state.config.uploadMaxFileSize ?? 0, {
      base: 2,
      standard: 'jedec'
    })
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.security.loadFailed'),
      caption: err.message
    })
  }
  loading.hide()
  state.loading--
}

async function save() {
  state.loading++
  try {
    let uploadMaxFileSize
    try {
      uploadMaxFileSize = filesizeParser(state.humanUploadMaxFileSize || '0')
    } catch {
      throw new Error(t('admin.security.maxUploadSizeInvalid'))
    }
    if (!(uploadMaxFileSize > 0)) {
      throw new Error(t('admin.security.maxUploadSizeInvalid'))
    }

    const resp = await API_CLIENT.put('system/security', {
      json: {
        ...state.config,
        uploadMaxFileSize,
        privateFetchAllowList: privateFetchAllowListEntries.value,
        proxyTrust: proxyTrust.value,
        framing: { ...state.config.framing, origins: framingOrigins.value }
      }
    }).json()
    if (!resp?.ok) {
      throw new Error(resp?.message || 'An unexpected error occured.')
    }
    notify({
      type: 'positive',
      message: t('admin.security.saveSuccess')
    })
    await Promise.all([load(), adminStore.fetchAlerts()])
  } catch (err) {
    // -> ky throws above 400 — the server rejects combinations that would store a setting doing
    //    nothing, e.g. enforcing a CSP with no directives, and a policy a browser would misread
    notify({
      type: 'negative',
      message: t('admin.security.saveFailed'),
      caption: apiErrorMessage(err)
    })
  }
  state.loading--
}

// MOUNTED

// WATCHERS

watch(
  () => [state.config.csp, state.config.framing, state.framingOriginsText],
  () => refreshPreview(),
  { deep: true }
)

watch(
  () => [proxyTrust.value, state.config.trustForwardedHost],
  () => refreshProxyPreview(),
  { deep: true }
)

onMounted(() => {
  load()
  loadReports()
})
</script>

<style lang="scss">
.admin-security-policy textarea {
  font-family: var(--font-mono, monospace);
}

.admin-security-seen {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 16px;

  dd {
    word-break: break-all;
  }
}

.admin-security-path {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-height: 62px;

  &__machine {
    display: flex;
    align-items: center;
    gap: 8px;

    // -> A box round what runs on one machine
    &--shared {
      padding: 6px 10px;
      border: 1px dashed currentColor;
      border-radius: 6px;
    }
  }

  // -> Level with the icons, not with the middle of an icon and its label
  &__arrow {
    margin-bottom: 17px;
  }

  &__stop {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    line-height: 1.2;
  }
}

.admin-security-header {
  margin: 4px 0 0;
  padding: 8px 12px;
  border-radius: 4px;
  background-color: rgba(0, 0, 0, 0.05);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;

  body.body--dark &,
  .w-dark-surface & {
    background-color: rgba(255, 255, 255, 0.06);
  }
}
</style>
