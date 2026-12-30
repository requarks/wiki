<template>
  <w-page class="admin-general">
    <div class="flex flex-wrap p-4 items-center">
      <div class="flex-none">
        <img class="admin-icon animated fadeInLeft" src="/_assets/icons/fluent-web.svg" />
      </div>
      <div class="min-w-0 flex-1 pl-4">
        <div class="text-h5 admin-page-title animated fadeInLeft">
          {{ t('admin.general.title') }}
        </div>
        <div class="text-subtitle1 text-grey animated fadeInLeft wait-p2s">
          {{ t('admin.general.subtitle') }}
        </div>
      </div>
      <div class="flex-none">
        <w-btn
          class="mr-2 acrylic-btn"
          icon="la:question-circle"
          flat
          color="grey"
          :aria-label="t(`common.actions.viewDocs`)"
          :href="siteStore.docsBase + `/admin/general`"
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
          :disabled="state.loading > 0" />
      </div>
    </div>
    <w-separator inset />
    <div class="grid grid-cols-12 p-4 gap-4">
      <div class="col-span-12 lg:col-span-7">
        <!-- ----------------------- -->
        <!-- Site Info -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.general.siteInfo') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="home" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.siteTitle`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.siteTitleHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.title"
                dense
                :rules="rulesTitle"
                hide-bottom-space
                :aria-label="t(`admin.general.siteTitle`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="select-all" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.siteDescription`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.siteDescriptionHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.description"
                dense
                :aria-label="t(`admin.general.siteDescription`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="dns" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.siteHostname`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.siteHostnameHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.hostname"
                dense
                :rules="rulesHostname"
                hide-bottom-space
                :aria-label="t(`admin.general.siteHostname`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Footer / Copyright -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.footerCopyright') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="building" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.companyName`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.companyNameHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.company"
                dense
                :aria-label="t(`admin.general.companyName`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="copyright" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.contentLicense`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.contentLicenseHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-select
                v-model="state.config.contentLicense"
                :options="contentLicenses"
                option-value="value"
                option-label="text"
                emit-value
                map-options
                dense
                :aria-label="t(`admin.general.contentLicense`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="subtitles" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.footerExtra`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.footerExtraHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.footerExtra"
                dense
                :aria-label="t(`admin.general.footerExtra`)">
                <template #append>
                  <w-icon name="mdi:language-markdown-outline" color="grey" size="sm" />
                </template>
              </w-input>
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- FEATURES -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.features') }}</w-card-header>
          <!--
            The site-wide switch for the Links tab. It hides the tab and closes the route behind it;
            what links to what goes on being recorded regardless, so turning this back on finds a
            complete answer rather than an empty list.
          -->
          <w-item tag="label">
            <blueprint-icon icon="link" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowBacklinks`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowBacklinksHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.backlinks"
                :aria-label="t(`admin.general.allowBacklinks`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="tree-structure" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowBrowse`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowBrowseHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.browse"
                :aria-label="t(`admin.general.allowBrowse`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="user-typing-using-typewriter" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowCollaborativeEditing`) }}</w-item-label>
              <w-item-label caption>
                {{ t(`admin.general.allowCollaborativeEditingHint`) }}
              </w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.collaborativeEditing"
                :aria-label="t(`admin.general.allowCollaborativeEditing`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <!--
            Beside the switch it depends on: a live note is a collaboration room that keeps what is
            typed into it, so with collaborative editing off there is no room to keep anything in. The
            toggle keeps its value while disabled, which is what the server reads too -- both switches
            have to be on (`liveNotes.isEnabled`).
          -->
          <w-item tag="label">
            <blueprint-icon icon="note" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowLiveNotes`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowLiveNotesHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.liveNotes"
                :disable="!state.config.features.collaborativeEditing"
                :aria-label="t(`admin.general.allowLiveNotes`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <!--
            The same dependency, for the documents of a data room. What a room may be is set under it,
            and only once there can be one: none of it means anything before that.
          -->
          <w-item tag="label">
            <blueprint-icon icon="lock" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowDataRooms`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowDataRoomsHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.dataRooms"
                :disable="!state.config.features.collaborativeEditing"
                :aria-label="t(`admin.general.allowDataRooms`)" />
            </w-item-section>
          </w-item>
          <div
            v-if="state.config.features.dataRooms && state.config.features.collaborativeEditing"
            class="pl-14">
            <w-item>
              <w-item-section>
                <w-item-label>{{ t(`admin.general.dataRoomDefaultLifetime`) }}</w-item-label>
                <w-item-label caption>{{
                  t(`admin.general.dataRoomDefaultLifetimeHint`)
                }}</w-item-label>
              </w-item-section>
              <w-item-section style="flex: 0 0 150px">
                <w-input
                  v-model.number="state.config.dataRooms.defaultLifetimeDays"
                  type="number"
                  dense
                  hide-bottom-space
                  min="1"
                  max="3650"
                  :suffix="t(`admin.general.daysSuffix`)"
                  :aria-label="t(`admin.general.dataRoomDefaultLifetime`)" />
              </w-item-section>
            </w-item>
            <w-item>
              <w-item-section>
                <w-item-label>{{ t(`admin.general.dataRoomMaxLifetime`) }}</w-item-label>
                <w-item-label caption>{{
                  t(`admin.general.dataRoomMaxLifetimeHint`)
                }}</w-item-label>
              </w-item-section>
              <w-item-section style="flex: 0 0 150px">
                <w-input
                  v-model.number="state.config.dataRooms.maxLifetimeDays"
                  type="number"
                  dense
                  hide-bottom-space
                  min="1"
                  max="3650"
                  :suffix="t(`admin.general.daysSuffix`)"
                  :aria-label="t(`admin.general.dataRoomMaxLifetime`)" />
              </w-item-section>
            </w-item>
            <w-item>
              <w-item-section>
                <w-item-label>{{ t(`admin.general.dataRoomMaxSize`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.general.dataRoomMaxSizeHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section style="flex: 0 0 150px">
                <w-input
                  v-model.number="dataRoomSizeMb"
                  type="number"
                  dense
                  hide-bottom-space
                  min="1"
                  :suffix="t(`admin.general.megabytesSuffix`)"
                  :aria-label="t(`admin.general.dataRoomMaxSize`)" />
              </w-item-section>
            </w-item>
            <w-item tag="label">
              <w-item-section>
                <w-item-label>{{ t(`admin.general.dataRoomNeverExpire`) }}</w-item-label>
                <w-item-label caption>{{
                  t(`admin.general.dataRoomNeverExpireHint`)
                }}</w-item-label>
              </w-item-section>
              <w-item-section avatar>
                <w-toggle
                  v-model="state.config.dataRooms.allowNeverExpire"
                  :aria-label="t(`admin.general.dataRoomNeverExpire`)" />
              </w-item-section>
            </w-item>
          </div>
          <w-separator class="my-2" inset />
          <!--
            The site-wide switch. Which provider handles the discussion is the Comments screen's
            question; this one is whether there is a discussion at all, and it is here because it
            reads as a feature of the site alongside browsing, ratings and search.
          -->
          <w-item tag="label">
            <blueprint-icon icon="discussion-forum" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowComments`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowCommentsHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.comments"
                :aria-label="t(`admin.general.allowComments`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="person" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowLastEditedBy`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowLastEditedByHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.lastEditedBy"
                :aria-label="t(`admin.general.allowLastEditedBy`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="inbox" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowNotifications`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowNotificationsHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.notifications"
                :aria-label="t(`admin.general.allowNotifications`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="star-half-empty" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowRatings`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowRatingsHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section class="flex-none">
              <w-btn-toggle
                v-model="state.config.features.ratingsMode"
                depth
                no-caps
                toggle-color="primary"
                :options="ratingsModes" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="search" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowSearch`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowSearchHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.search"
                :aria-label="t(`admin.general.allowSearch`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="parchment" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowGlossary`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.allowGlossaryHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.glossary"
                :aria-label="t(`admin.general.allowGlossary`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="underline" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.glossaryAutoLink`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.glossaryAutoLinkHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.glossaryAutoLink"
                :disable="!state.config.features.glossary"
                :aria-label="t(`admin.general.glossaryAutoLink`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <!--
            What the missing-page screen shows at a path with pages under it. Off, that screen is
            only the notice and the Create button.
          -->
          <w-item tag="label">
            <blueprint-icon icon="opened-folder" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.allowListFolderChildren`) }}</w-item-label>
              <w-item-label caption>
                {{ t(`admin.general.allowListFolderChildrenHint`) }}
              </w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.features.listFolderChildren"
                :aria-label="t(`admin.general.allowListFolderChildren`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="confusion" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.reasonForChange`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.reasonForChangeHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-btn-toggle
                v-model="state.config.features.reasonForChange"
                depth
                no-caps
                toggle-color="primary"
                :options="reasonForChangeModes" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Defaults -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4" v-if="state.config.defaults">
          <w-card-header>
            {{ t('admin.general.defaults') }}
            <template #action>
              <w-btn
                class="acrylic-btn"
                icon="la:clone"
                :label="t(`admin.general.overrideAllPages`)"
                flat
                size="sm"
                color="pink"
                @click="overrideAllPages" />
            </template>
          </w-card-header>
          <w-item>
            <blueprint-icon icon="depth" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.defaultTocDepth`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.defaultTocDepthHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section class="flex-none pl-2" style="min-width: 180px">
              <div class="text-caption">
                {{ t('editor.props.tocMinMaxDepth') }}
                <strong
                  >(H{{ state.config.defaults.tocDepth.min }} &rarr; H{{
                    state.config.defaults.tocDepth.max
                  }})</strong
                >
              </div>
              <w-range
                v-model="state.config.defaults.tocDepth"
                :min="1"
                :max="6"
                color="primary"
                :left-label-value="`H` + state.config.defaults.tocDepth.min"
                :right-label-value="`H` + state.config.defaults.tocDepth.max"
                label
                markers />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Discovery -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.discovery') }}</w-card-header>
          <w-item tag="label">
            <blueprint-icon icon="cellular-network" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.discoverable`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.discoverableHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.discoverable"
                :aria-label="t(`admin.general.discoverable`)" />
            </w-item-section>
          </w-item>
        </w-card>
      </div>
      <div class="col-span-12 lg:col-span-5">
        <!-- ----------------------- -->
        <!-- Logo -->
        <!-- ----------------------- -->
        <w-card class="pb-2">
          <w-card-header>{{ t('admin.general.logo') }}</w-card-header>
          <w-item>
            <blueprint-icon
              class="self-start"
              icon="butterfly"
              indicator
              :indicator-text="t(`admin.extensions.requiresSharp`)" />
            <w-item-section>
              <div class="flex">
                <w-item-section>
                  <w-item-label>{{ t(`admin.general.logoUpl`) }}</w-item-label>
                  <w-item-label caption>{{ t(`admin.general.logoUplHint`) }}</w-item-label>
                </w-item-section>
                <w-item-section class="flex-none">
                  <div class="flex gap-2">
                    <w-btn
                      :label="t(`common.actions.upload`)"
                      unelevated
                      icon="la:upload"
                      color="primary"
                      text-color="white"
                      @click="uploadLogo" />
                    <w-btn
                      :label="t(`common.actions.clear`)"
                      outline
                      icon="la:times"
                      color="primary"
                      :disable="!state.hasLogo"
                      @click="clearLogo" />
                  </div>
                </w-item-section>
              </div>
              <w-toolbar class="bg-header mt-4 rounded text-white" style="height: 64px">
                <w-btn dense flat v-if="adminStore.currentSiteId">
                  <w-avatar v-if="state.config.logoText" size="34px" square>
                    <img
                      :src="
                        `/_site/` + adminStore.currentSiteId + `/logo?` + state.assetTimestamp
                      " />
                  </w-avatar>
                  <img
                    v-else
                    :src="`/_site/` + adminStore.currentSiteId + `/logo?` + state.assetTimestamp"
                    style="height: 34px" />
                </w-btn>
                <w-toolbar-title v-if="state.config.logoText">{{
                  state.config.title
                }}</w-toolbar-title>
              </w-toolbar>
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="information" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.displaySiteTitle`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.displaySiteTitleHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.logoText"
                :aria-label="t(`admin.general.displaySiteTitle`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon
              class="self-start"
              icon="starfish"
              indicator
              :indicator-text="t(`admin.extensions.requiresSharp`)" />
            <w-item-section>
              <div class="flex">
                <w-item-section>
                  <w-item-label>{{ t(`admin.general.favicon`) }}</w-item-label>
                  <w-item-label caption>{{ t(`admin.general.faviconHint`) }}</w-item-label>
                </w-item-section>
                <w-item-section class="flex-none">
                  <div class="flex gap-2">
                    <w-btn
                      :label="t(`common.actions.upload`)"
                      unelevated
                      icon="la:upload"
                      color="primary"
                      text-color="white"
                      @click="uploadFavicon" />
                    <w-btn
                      :label="t(`common.actions.clear`)"
                      outline
                      icon="la:times"
                      color="primary"
                      :disable="!state.hasFavicon"
                      @click="clearFavicon" />
                  </div>
                </w-item-section>
              </div>
              <div class="admin-general-favicontabs mt-4">
                <div>
                  <w-avatar v-if="adminStore.currentSiteId" size="24px" square>
                    <img
                      :src="
                        `/_site/` + adminStore.currentSiteId + `/favicon?` + state.assetTimestamp
                      " />
                  </w-avatar>
                  <div class="text-caption ml-2">{{ state.config.title }}</div>
                </div>
                <div>
                  <w-icon name="la:otter" size="24px" color="grey" />
                  <div class="text-caption ml-2">Lorem ipsum</div>
                </div>
                <div>
                  <w-icon name="la:mountain" size="24px" color="grey" />
                  <div class="text-caption ml-2">Dolor sit amet...</div>
                </div>
              </div>
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- Site-wide Banner -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.banner') }}</w-card-header>
          <w-item tag="label">
            <blueprint-icon icon="flag-filled" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.bannerEnabled`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.bannerEnabledHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.banner.isEnabled"
                :aria-label="t(`admin.general.bannerEnabled`)" />
            </w-item-section>
          </w-item>
          <!--
            The title and contents are also what a maintenance mode shows -- as the banner, or as the
            maintenance page -- whether or not the banner itself is on, so they stay editable then too.
          -->
          <template v-if="state.config.banner.isEnabled || state.config.maintenance.mode !== 'off'">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="typography" />
              <w-item-section>
                <w-item-label>{{ t(`admin.general.bannerTitle`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.general.bannerTitleHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section>
                <w-input
                  v-model="state.config.banner.title"
                  dense
                  :aria-label="t(`admin.general.bannerTitle`)" />
              </w-item-section>
            </w-item>
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="markdown" class="self-start" />
              <w-item-section>
                <w-item-label>{{ t(`admin.general.bannerContent`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.general.bannerContentHint`) }}</w-item-label>
              </w-item-section>
            </w-item>
            <w-item>
              <w-item-section>
                <util-code-editor
                  v-model="state.config.banner.content"
                  language="markdown"
                  :aria-label="t(`admin.general.bannerContent`)" />
              </w-item-section>
            </w-item>
          </template>
          <w-separator class="my-2" inset />
          <w-item>
            <blueprint-icon icon="administrative-tools" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.maintenanceMode`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.maintenanceModeHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section class="flex-none">
              <w-btn-toggle
                v-model="state.config.maintenance.mode"
                depth
                no-caps
                toggle-color="primary"
                :options="maintenanceModes" />
            </w-item-section>
          </w-item>
          <template v-if="state.config.maintenance.mode !== 'off'">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="user-groups" />
              <w-item-section>
                <w-item-label>{{ t(`admin.general.maintenanceBypass`) }}</w-item-label>
                <w-item-label caption>{{ t(`admin.general.maintenanceBypassHint`) }}</w-item-label>
              </w-item-section>
              <w-item-section>
                <w-select
                  v-model="state.config.maintenance.bypassGroups"
                  dense
                  :options="state.groups"
                  multiple
                  map-options
                  emit-value
                  option-value="id"
                  option-label="name"
                  options-dense
                  :aria-label="t(`admin.general.maintenanceBypass`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
        <!-- ----------------------- -->
        <!-- Cookie Consent -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.cookieConsent') }}</w-card-header>
          <w-item tag="label">
            <blueprint-icon icon="cookies" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.cookieConsentEnabled`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.cookieConsentEnabledHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.cookieConsent.isEnabled"
                :aria-label="t(`admin.general.cookieConsentEnabled`)" />
            </w-item-section>
          </w-item>
          <w-item v-if="state.config.cookieConsent.isEnabled">
            <w-item-section>
              <w-item-label caption>
                {{
                  state.hasAnalytics
                    ? t('admin.general.cookieConsentAnalyticsOn')
                    : t('admin.general.cookieConsentAnalyticsOff')
                }}
              </w-item-label>
            </w-item-section>
          </w-item>
          <template v-if="state.config.cookieConsent.isEnabled">
            <w-separator class="my-2" inset />
            <w-item>
              <blueprint-icon icon="markdown" class="self-start" />
              <w-item-section>
                <w-item-label>{{ t(`admin.general.cookieConsentMessage`) }}</w-item-label>
                <w-item-label caption>{{
                  t(`admin.general.cookieConsentMessageHint`)
                }}</w-item-label>
              </w-item-section>
            </w-item>
            <w-item>
              <w-item-section>
                <util-code-editor
                  v-model="state.config.cookieConsent.message"
                  language="markdown"
                  :aria-label="t(`admin.general.cookieConsentMessage`)" />
              </w-item-section>
            </w-item>
          </template>
        </w-card>
        <!-- ----------------------- -->
        <!-- Uploads -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4" v-if="state.config.uploads">
          <w-card-header>{{ t('admin.general.uploads') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="merge-files" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.uploadConflictBehavior`) }}</w-item-label>
              <w-item-label caption>{{
                t(`admin.general.uploadConflictBehaviorHint`)
              }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-select
                v-model="state.config.uploads.conflictBehavior"
                :options="uploadConflictBehaviors"
                option-value="value"
                option-label="label"
                emit-value
                map-options
                dense
                options-dense
                :aria-label="t(`admin.general.uploadConflictBehavior`)" />
            </w-item-section>
          </w-item>
          <w-item>
            <blueprint-icon icon="opened-folder" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.pastedDestination`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.pastedDestinationHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.uploads.pastedDestination"
                dense
                :placeholder="t(`admin.general.pastedDestinationPlaceholder`)"
                :aria-label="t(`admin.general.pastedDestination`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- URL Handling -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4">
          <w-card-header>{{ t('admin.general.urlHandling') }}</w-card-header>
          <w-item>
            <blueprint-icon icon="sort-by-follow-up-date" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.pageExtensions`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.pageExtensionsHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section>
              <w-input
                v-model="state.config.pageExtensions"
                dense
                :aria-label="t(`admin.general.pageExtensions`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="broken-link" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.colorizeBrokenLinks`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.colorizeBrokenLinksHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.colorizeBrokenLinks"
                :aria-label="t(`admin.general.colorizeBrokenLinks`)" />
            </w-item-section>
          </w-item>
        </w-card>
        <!-- ----------------------- -->
        <!-- SEO -->
        <!-- ----------------------- -->
        <w-card class="pb-2 mt-4" v-if="state.config.robots">
          <w-card-header>SEO</w-card-header>
          <w-item tag="label">
            <blueprint-icon icon="bot" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.searchAllowIndexing`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.searchAllowIndexingHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.robots.index"
                :aria-label="t(`admin.general.searchAllowIndexing`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="polyline" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.searchAllowFollow`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.searchAllowFollowHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle
                v-model="state.config.robots.follow"
                :aria-label="t(`admin.general.searchAllowFollow`)" />
            </w-item-section>
          </w-item>
          <w-separator class="my-2" inset />
          <w-item tag="label">
            <blueprint-icon icon="genealogy" />
            <w-item-section>
              <w-item-label>{{ t(`admin.general.sitemap`) }}</w-item-label>
              <w-item-label caption>{{ t(`admin.general.sitemapHint`) }}</w-item-label>
            </w-item-section>
            <w-item-section avatar>
              <w-toggle v-model="state.config.sitemap" :aria-label="t(`admin.general.sitemap`)" />
            </w-item-section>
          </w-item>
        </w-card>
      </div>
    </div>
  </w-page>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import { computed, onMounted, reactive, watch } from 'vue'

import { useMeta } from '@/composables/meta'
import { notify } from '@/composables/notify'
import { loading } from '@/composables/loading'
import { confirm } from '@/composables/dialog'
import { apiErrorMessage, apiFailureMessage } from '@/helpers/apiError'

import { useAdminStore } from '@/stores/admin'
import { useSiteStore } from '@/stores/site'

import UtilCodeEditor from '@/components/UtilCodeEditor.vue'

import {
  clearSiteImage,
  isAcceptedSiteImage,
  pickSiteImage,
  uploadSiteImage
} from '@/helpers/siteImages'

import { toMerged } from 'es-toolkit/object'

// STORES

const adminStore = useAdminStore()
const siteStore = useSiteStore()

// I18N

const { t, te } = useI18n()

// META

useMeta(() => ({
  title: t('admin.dashboard.title')
}))

// DATA

const MEGABYTE = 1024 * 1024

/**
 * Fallbacks for config keys a site may not have stored yet, so that every control renders with a
 * defined value. Must mirror the defaults used by the backend when creating a site.
 */
function defaultConfig() {
  return {
    hostname: '',
    title: '',
    description: '',
    company: '',
    contentLicense: '',
    footerExtra: '',
    banner: {
      isEnabled: false,
      title: '',
      content: ''
    },
    maintenance: {
      mode: 'off',
      bypassGroups: []
    },
    cookieConsent: {
      isEnabled: false,
      message: ''
    },
    pageExtensions: '',
    colorizeBrokenLinks: true,
    logoText: false,
    features: {
      backlinks: true,
      /*
        False, where the site's own default is true, because this is what the SERVER makes of the key
        being absent: `controllers/collab.ts` tests it for truthiness, so a config blob without it is
        a site where collaboration is off, and the toggle has to say so rather than offer to turn off
        something that already is. `backlinks` and `comments` above default the other way for the same
        reason read the other way -- both are `!== false` on the server.
      */
      collaborativeEditing: false,
      // -> False, for the reason `collaborativeEditing` is: the server reads a missing key as off
      liveNotes: true,
      dataRooms: false,
      ratingsMode: 'off',
      comments: true,
      glossary: true,
      glossaryAutoLink: true,
      lastEditedBy: true,
      listFolderChildren: false,
      notifications: true,
      reasonForChange: 'required'
    },
    // -> `DEFAULT_DATA_ROOMS` in the backend's `models/sites.ts`
    dataRooms: {
      defaultLifetimeDays: 30,
      maxLifetimeDays: 90,
      allowNeverExpire: false,
      maxRoomSize: 250 * MEGABYTE
    },
    discoverable: false,
    defaults: {
      timezone: '',
      dateFormat: '',
      timeFormat: '',
      tocDepth: {
        min: 1,
        max: 2
      }
    },
    robots: {
      index: false,
      follow: false
    },
    sitemap: false
  }
}

const state = reactive({
  loading: 0,
  assetTimestamp: new Date().toISOString(),
  // -> Whether this site has a logo / favicon of its own, i.e. whether there is anything to clear.
  //    The previews always render: without one they show the default that is served instead.
  hasLogo: false,
  hasFavicon: false,
  // -> Whether the site serves any analytics tag, which decides what the consent banner offers
  hasAnalytics: false,
  // -> What the maintenance bypass list offers, by id and name
  groups: [],
  config: defaultConfig()
})

/*
  Computed, not plain arrays: the locale strings are fetched after the app mounts
  (`App.vue` -> `applyLocale`), so a `t()` called once during `setup()` can resolve before they
  land and leave each of these selects showing raw keys for the life of the page — which is what a
  direct load of this screen does, as opposed to a navigation to it. Inside a computed
  they re-evaluate when `setLocaleMessage` fills the strings in.
*/
/** The size limit of a data room, which is stored in bytes. */
const dataRoomSizeMb = computed({
  get: () => Math.round(state.config.dataRooms.maxRoomSize / MEGABYTE),
  set: (value) => {
    state.config.dataRooms.maxRoomSize = Math.max(1, Math.round(value || 0)) * MEGABYTE
  }
})

const contentLicenses = computed(() => [
  { value: '', text: t('common.license.none') },
  { value: 'alr', text: t('common.license.alr') },
  { value: 'cc0', text: t('common.license.cc0') },
  { value: 'ccby', text: t('common.license.ccby') },
  { value: 'ccbysa', text: t('common.license.ccbysa') },
  { value: 'ccbynd', text: t('common.license.ccbynd') },
  { value: 'ccbync', text: t('common.license.ccbync') },
  { value: 'ccbyncsa', text: t('common.license.ccbyncsa') },
  { value: 'ccbyncnd', text: t('common.license.ccbyncnd') }
])
const ratingsModes = computed(() => [
  { value: 'off', label: t('admin.general.ratingsOff') },
  { value: 'thumbs', label: t('admin.general.ratingsThumbs') },
  { value: 'stars', label: t('admin.general.ratingsStars') }
])
const maintenanceModes = computed(() => [
  { value: 'off', label: t('admin.general.maintenanceModeOff') },
  { value: 'readonly', label: t('admin.general.maintenanceModeReadOnly') },
  { value: 'restricted', label: t('admin.general.maintenanceModeRestricted') }
])
const reasonForChangeModes = computed(() => [
  { value: 'off', label: t('admin.general.reasonForChangeOff') },
  { value: 'optional', label: t('admin.general.reasonForChangeOptional') },
  { value: 'required', label: t('admin.general.reasonForChangeRequired') }
])
const uploadConflictBehaviors = computed(() => [
  { value: 'overwrite', label: t('admin.general.uploadConflictBehaviorOverwrite') },
  { value: 'reject', label: t('admin.general.uploadConflictBehaviorReject') },
  { value: 'new', label: t('admin.general.uploadConflictBehaviorNew') }
])

const rulesTitle = [(val) => /^[^<>"]+$/.test(val) || t('admin.general.siteTitleInvalidChars')]
const rulesHostname = [
  (val) => /^(([a-z0-9.-]+)|([*]{1}))$/.test(val) || t('admin.general.siteHostnameInvalid')
]

// WATCHERS

watch(
  () => adminStore.currentSiteId,
  (newValue) => {
    load()
  }
)

// METHODS

async function load() {
  state.loading++
  loading.show()
  const resp = await API_CLIENT.get(`sites/${adminStore.currentSiteId}?strict=true`).json()
  state.config = toMerged(defaultConfig(), {
    ...resp,
    pageExtensions: resp.pageExtensions.join(',')
  })
  state.hasLogo = resp?.assets?.logo ?? false
  state.hasFavicon = resp?.assets?.favicon ?? false
  state.hasAnalytics = resp?.hasAnalytics === true
  loading.hide()
  state.loading--
}

/**
 * The groups the maintenance bypass list can name. Every group but Guests, which is anonymous access
 * itself -- letting it through would turn the mode off for the public while it still read as on, and
 * the server refuses it. `GET /groups` answers `manage:sites`, which is what this screen needs anyway.
 *
 * Its ID is fixed at install (`systemIds.guestsGroupId` in base.yml), as `ApiKeyCreateDialog.vue` notes.
 */
const GUESTS_GROUP_ID = '10000000-0000-4000-8000-000000000001'

async function loadGroups() {
  try {
    const groups = await API_CLIENT.get('groups').json()
    state.groups = (groups ?? []).filter((g) => g.id !== GUESTS_GROUP_ID)
  } catch (err) {
    notify({ type: 'negative', message: apiErrorMessage(err) })
  }
}

/**
 * The form holds page extensions as a comma-separated string, while the API expects an array.
 */
function parsePageExtensions(value) {
  const extensions = Array.isArray(value) ? value : String(value ?? '').split(',')
  return [
    ...new Set(extensions.map((ext) => ext.trim().toLowerCase()).filter((ext) => ext.length > 0))
  ]
}

/**
 * Apply the ToC depth shown in Site Defaults to every existing page of the site, after confirming.
 * The value on screen is sent, saved or not, so what is applied is what the confirmation named.
 */
function overrideAllPages() {
  const { min, max } = state.config.defaults.tocDepth
  confirm({
    title: t('admin.general.overrideAllPages'),
    icon: 'img:/_assets/icons/ultraviolet-depth.svg',
    message: t('admin.general.overrideAllPagesConfirm', { min, max }),
    cancel: true,
    persistent: true,
    color: 'pink'
  }).onOk(async () => {
    state.loading++
    try {
      const resp = await API_CLIENT.post(
        `sites/${adminStore.currentSiteId}/defaults/toc-depth/apply`,
        { json: { min, max } }
      ).json()
      notify({
        type: 'positive',
        message: t('admin.general.overrideAllPagesSuccess', resp.updated)
      })
      if (resp.skippedLocked > 0) {
        notify({
          type: 'warning',
          message: t('admin.general.overrideAllPagesSkippedLocked', resp.skippedLocked)
        })
      }
    } catch (err) {
      notify({
        type: 'negative',
        message: apiErrorMessage(err)
      })
    }
    state.loading--
  })
}

async function save() {
  state.loading++
  try {
    const resp = await API_CLIENT.put(`sites/${adminStore.currentSiteId}`, {
      json: {
        hostname: state.config.hostname ?? '',
        title: state.config.title ?? '',
        description: state.config.description ?? '',
        company: state.config.company ?? '',
        contentLicense: state.config.contentLicense ?? '',
        footerExtra: state.config.footerExtra ?? '',
        banner: {
          isEnabled: state.config.banner?.isEnabled ?? false,
          title: state.config.banner?.title ?? '',
          content: state.config.banner?.content ?? ''
        },
        maintenance: {
          mode: state.config.maintenance?.mode ?? 'off',
          bypassGroups: state.config.maintenance?.bypassGroups ?? []
        },
        cookieConsent: {
          isEnabled: state.config.cookieConsent?.isEnabled ?? false,
          message: state.config.cookieConsent?.message ?? ''
        },
        pageExtensions: parsePageExtensions(state.config.pageExtensions),
        colorizeBrokenLinks: state.config.colorizeBrokenLinks ?? true,
        logoText: state.config.logoText ?? false,
        sitemap: state.config.sitemap ?? false,
        uploads: {
          conflictBehavior: state.config.uploads?.conflictBehavior ?? 'overwrite',
          pastedDestination: state.config.uploads?.pastedDestination ?? ''
        },
        robots: {
          index: state.config.robots?.index ?? false,
          follow: state.config.robots?.follow ?? false
        },
        features: {
          backlinks: state.config.features?.backlinks ?? true,
          browse: state.config.features?.browse ?? false,
          // -> The site config is deep-merged on the server, so a key left out of this object keeps
          //    whatever is stored rather than being dropped. That is what made leaving this one out
          //    silent: the toggle moved, the save succeeded, and the next load put it back.
          collaborativeEditing: state.config.features?.collaborativeEditing ?? false,
          comments: state.config.features?.comments ?? true,
          dataRooms: state.config.features?.dataRooms ?? false,
          glossary: state.config.features?.glossary ?? true,
          glossaryAutoLink: state.config.features?.glossaryAutoLink ?? true,
          lastEditedBy: state.config.features?.lastEditedBy ?? true,
          listFolderChildren: state.config.features?.listFolderChildren ?? false,
          liveNotes: state.config.features?.liveNotes ?? true,
          notifications: state.config.features?.notifications ?? true,
          ratingsMode: state.config.features?.ratingsMode ?? 'off',
          reasonForChange: state.config.features?.reasonForChange ?? 'required',
          search: state.config.features?.search ?? false
        },
        dataRooms: state.config.dataRooms,
        discoverable: state.config.discoverable ?? false,
        defaults: {
          tocDepth: {
            min: state.config.defaults?.tocDepth?.min ?? 1,
            max: state.config.defaults?.tocDepth?.max ?? 2
          }
        }
      }
    }).json()
    if (!resp?.ok) {
      throw new Error(
        apiFailureMessage(resp, {
          t,
          te,
          prefix: 'admin.general',
          fallback: 'An unexpected error occured.'
        })
      )
    }
    notify({
      type: 'positive',
      message: t('admin.general.saveSuccess')
    })
    await Promise.all([adminStore.fetchSites(), adminStore.fetchAlerts()])
    if (adminStore.currentSiteId === siteStore.id) {
      siteStore.loadSite(window.location.hostname)
    }
  } catch (err) {
    notify({
      type: 'negative',
      message: 'Failed to save site configuration.',
      caption: err.message
    })
  }
  state.loading--
}

async function uploadLogo() {
  const file = await pickSiteImage()
  if (!file) {
    return
  }
  if (!isAcceptedSiteImage(file)) {
    notify({
      type: 'negative',
      message: t('admin.general.logoUploadFailed'),
      caption: t('admin.general.imageUploadInvalidType')
    })
    return
  }
  state.loading++
  try {
    await uploadSiteImage(adminStore.currentSiteId, 'logo', file)
    notify({
      type: 'positive',
      message: t('admin.general.logoUploadSuccess')
    })
    state.hasLogo = true
    state.assetTimestamp = new Date().toISOString()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.general.logoUploadFailed'),
      caption: err.message
    })
  }
  state.loading--
}

async function clearLogo() {
  state.loading++
  try {
    await clearSiteImage(adminStore.currentSiteId, 'logo')
    notify({
      type: 'positive',
      message: t('admin.general.logoClearSuccess')
    })
    state.hasLogo = false
    state.assetTimestamp = new Date().toISOString()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.general.logoClearFailed'),
      caption: err.message
    })
  }
  state.loading--
}

async function uploadFavicon() {
  const file = await pickSiteImage()
  if (!file) {
    return
  }
  if (!isAcceptedSiteImage(file)) {
    notify({
      type: 'negative',
      message: t('admin.general.faviconUploadFailed'),
      caption: t('admin.general.imageUploadInvalidType')
    })
    return
  }
  state.loading++
  try {
    await uploadSiteImage(adminStore.currentSiteId, 'favicon', file)
    notify({
      type: 'positive',
      message: t('admin.general.faviconUploadSuccess')
    })
    state.hasFavicon = true
    state.assetTimestamp = new Date().toISOString()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.general.faviconUploadFailed'),
      caption: err.message
    })
  }
  state.loading--
}

async function clearFavicon() {
  state.loading++
  try {
    await clearSiteImage(adminStore.currentSiteId, 'favicon')
    notify({
      type: 'positive',
      message: t('admin.general.faviconClearSuccess')
    })
    state.hasFavicon = false
    state.assetTimestamp = new Date().toISOString()
  } catch (err) {
    notify({
      type: 'negative',
      message: t('admin.general.faviconClearFailed'),
      caption: err.message
    })
  }
  state.loading--
}

// MOUNTED

onMounted(() => {
  loadGroups()
  if (adminStore.currentSiteId) {
    load()
  }
})
</script>

<style lang="scss">
.admin-general {
  &-favicontabs {
    overflow: hidden;
    border-radius: 5px;
    display: flex;
    padding: 5px 5px 0 12px;

    @at-root .body--light & {
      background-color: rgba(0, 0, 0, 0.1);
    }

    @at-root .body--dark & {
      background-color: rgba(255, 255, 255, 0.1);
    }

    > div {
      display: flex;
      padding: 4px 12px;
      position: relative;
      align-items: center;

      &:first-child {
        border: 1px solid #fff;
        border-bottom: none;
        border-radius: 7px 7px 0 0;
        box-shadow: 0 0 5px 0 rgba(0, 0, 0, 0.2);

        @at-root .body--light & {
          background: linear-gradient(to top, #fff, rgba(255, 255, 255, 0.75));
          border-color: #fff;
        }

        @at-root .body--dark & {
          background: linear-gradient(to top, $dark-6, $dark-5);
          border-color: $dark-6;
        }
      }
    }
  }
}
</style>
