<template>
  <w-card class="pb-2">
    <w-card-header>
      {{ t('admin.theme.preview') }}
      <template #action>
        <w-btn-toggle
          v-model="mode"
          no-caps
          size="sm"
          toggle-color="primary"
          :aria-label="t(`admin.theme.preview`)"
          :options="modes" />
      </template>
    </w-card-header>
    <w-card-section>
      <!-- -> A drawing of the site rather than a working piece of it, so it is read out as one image -->
      <div
        class="theme-preview"
        :class="{ 'is-dark': isDark, 'is-underlined': theme.underlineLinks }"
        role="img"
        :aria-label="t(`admin.theme.previewLabel`)"
        :style="colors">
        <!-- HEADER -->
        <div class="theme-preview-header">
          <span class="theme-preview-logo" />
          <strong class="theme-preview-site">{{ t('admin.theme.previewSite') }}</strong>
          <span class="theme-preview-search" :class="{ 'is-dark-ink': isHeaderInkDark }">
            <w-icon name="la:search" size="13px" />{{ t('common.header.search') }}
          </span>
          <span v-for="icon of headerIcons" :key="icon.name" class="theme-preview-header-icon">
            <w-icon :name="icon.name" size="18px" :style="{ color: icon.color }" />
            <span v-if="icon.count" class="theme-preview-count">{{ icon.count }}</span>
          </span>
        </div>
        <div class="theme-preview-body">
          <!-- SIDEBAR -->
          <div
            v-if="theme.sidebarPosition !== `off`"
            class="theme-preview-sidebar"
            :class="{ 'is-right': theme.sidebarPosition === `right` }">
            <div class="theme-preview-sidebar-bar">
              <span><w-icon name="la:globe" size="12px" />EN</span>
              <span>
                <w-icon name="la:sitemap" size="12px" />{{ t('common.sidebar.browse') }}
              </span>
            </div>
            <div class="theme-preview-item">
              <w-icon name="la:home" size="16px" />{{ t('admin.theme.previewNavHome') }}
            </div>
            <div class="theme-preview-item">
              <w-icon name="la:book" size="16px" />{{ t('admin.theme.previewNavGuides') }}
              <w-icon class="theme-preview-item-arrow" name="la:angle-up" size="12px" />
            </div>
            <div class="theme-preview-group">
              <div class="theme-preview-item is-active">
                <w-icon name="la:file-alt" size="16px" />{{ t('admin.theme.previewTitle') }}
              </div>
              <div class="theme-preview-item">
                <w-icon name="la:download" size="16px" />{{ t('admin.theme.previewNavInstall') }}
              </div>
            </div>
            <div class="theme-preview-rule" />
            <div class="theme-preview-section">{{ t('admin.theme.previewNavSection') }}</div>
            <div class="theme-preview-item">
              <w-icon name="la:users" size="16px" />{{ t('admin.theme.previewNavPeople') }}
            </div>
            <div class="theme-preview-item">
              <w-icon name="la:cog" size="16px" />{{ t('admin.theme.previewNavSettings') }}
            </div>
          </div>
          <div class="theme-preview-main">
            <!-- BREADCRUMBS + PAGE HEADER -->
            <div class="theme-preview-crumbs">
              <w-icon name="la:home" size="12px" />
              <w-icon name="la:angle-right" size="10px" />{{ t('admin.theme.previewNavGuides') }}
              <w-icon name="la:angle-right" size="10px" />
              <span>{{ t('admin.theme.previewTitle') }}</span>
            </div>
            <div class="theme-preview-page-header">
              <w-icon class="theme-preview-page-icon" name="la:file-alt" size="30px" />
              <div class="theme-preview-page-text">
                <div class="theme-preview-page-title">{{ t('admin.theme.previewTitle') }}</div>
                <div class="theme-preview-page-description">
                  {{ t('admin.theme.previewDescription') }}
                </div>
              </div>
              <w-icon class="theme-preview-action" name="la:bell" size="16px" />
              <w-icon
                v-if="theme.showPrintBtn"
                class="theme-preview-action"
                name="la:print"
                size="16px" />
              <span class="theme-preview-edit">
                <w-icon name="la:edit" size="14px" />{{ t('common.actions.edit') }}
              </span>
            </div>
            <div class="theme-preview-columns">
              <div class="theme-preview-article">
                <!-- VIEWS -->
                <div class="theme-preview-tabs">
                  <span class="is-active">
                    <w-icon name="la:file-alt" size="13px" />{{ t('common.comments.tabArticle') }}
                  </span>
                  <span>
                    <w-icon name="la:comments" size="13px" />{{ t('common.comments.tabTalk') }}
                  </span>
                </div>
                <!-- CONTENT -->
                <div class="theme-preview-page">
                  <div class="theme-preview-h1">{{ t('admin.theme.previewTitle') }}</div>
                  <i18n-t tag="p" keypath="admin.theme.previewIntro" scope="global">
                    <template #link>
                      <span class="theme-preview-link">{{
                        t('admin.theme.previewIntroLink')
                      }}</span>
                    </template>
                    <template #code><code>onboarding</code></template>
                  </i18n-t>
                  <div class="theme-preview-h2">{{ t('admin.theme.previewPrepare') }}</div>
                  <p>{{ t('admin.theme.previewPrepareText') }}</p>
                  <ul>
                    <li>{{ t('admin.theme.previewPrepareItem1') }}</li>
                    <li>{{ t('admin.theme.previewPrepareItem2') }}</li>
                    <li>
                      <span class="theme-preview-link">{{
                        t('admin.theme.previewPrepareItem3')
                      }}</span>
                    </li>
                  </ul>
                  <div class="theme-preview-note">
                    <w-icon name="mdi:information" size="16px" />{{ t('admin.theme.previewNote') }}
                  </div>
                  <div class="theme-preview-h2">{{ t('admin.theme.previewContacts') }}</div>
                  <div class="theme-preview-table">
                    <div class="theme-preview-table-head">
                      <span>{{ t('admin.theme.previewContactsTeam') }}</span>
                      <span>{{ t('admin.theme.previewContactsTopic') }}</span>
                    </div>
                    <div v-for="row of contacts" :key="row.team" class="theme-preview-table-row">
                      <span class="theme-preview-link">{{ row.team }}</span>
                      <span>{{ row.topic }}</span>
                    </div>
                  </div>
                  <div class="theme-preview-h3">{{ t('admin.theme.previewScript') }}</div>
                  <p>{{ t('admin.theme.previewScriptText') }}</p>
                  <!-- -> The code scales with the rest of the drawing, not with the reader's text size -->
                  <theme-code-preview
                    compact
                    :mode="mode"
                    :theme="isDark ? theme.codeBlocksThemeDark : theme.codeBlocksTheme"
                    style="--content-scale: 0.85" />
                </div>
              </div>
              <!-- TABLE OF CONTENTS -->
              <div
                v-if="theme.tocPosition !== `off`"
                class="theme-preview-toc"
                :class="{ 'is-left': theme.tocPosition === `left` }">
                <div class="theme-preview-toc-title">{{ t('common.page.contents') }}</div>
                <div class="is-active">{{ t('admin.theme.previewPrepare') }}</div>
                <div>{{ t('admin.theme.previewContacts') }}</div>
                <div class="is-nested">{{ t('admin.theme.previewScript') }}</div>
              </div>
            </div>
            <div class="theme-preview-footer">{{ t('admin.theme.previewFooter') }}</div>
          </div>
        </div>
        <!--
          What the rest of the interface is drawn with, under the page rather than on it: these colors
          belong to buttons, switches and messages, and a page of text shows few of them.
        -->
        <div class="theme-preview-controls">
          <div class="theme-preview-row">
            <span v-for="button of buttons" :key="button.label" :style="button.style">{{
              button.label
            }}</span>
          </div>
          <div class="theme-preview-row theme-preview-switches">
            <span class="theme-preview-switch is-on" />{{ t('admin.theme.previewSwitchOn') }}
            <span class="theme-preview-switch" />{{ t('admin.theme.previewSwitchOff') }}
          </div>
          <div class="theme-preview-message is-positive">
            <w-icon name="mdi:check-circle" size="16px" />{{ t('admin.theme.previewSuccess') }}
          </div>
          <div class="theme-preview-message is-negative">
            <w-icon name="mdi:alert" size="16px" />{{ t('admin.theme.previewError') }}
          </div>
        </div>
      </div>
    </w-card-section>
  </w-card>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ThemeCodePreview from './ThemeCodePreview.vue'

import {
  contentColors,
  hasColoredHeaderIcons,
  headerInk,
  isLightInk,
  PAGE_BACKGROUND,
  shownChrome,
  sidebarInk,
  sidebarNotch,
  sidebarShades,
  STATUS_COLORS,
  tableHeaderShades
} from '@/helpers/themeColors'

/**
 * The site in miniature, in the colors currently selected on Admin → Theme, saved or not.
 *
 * Its own drawing rather than the real components: the admin area pins its brand colors, and content
 * takes its dark palette from a class on `<body>`, so neither can be shown in another theme here. What it
 * copies is where the site's colors land, and the greys around them; a few of the layout settings that
 * decide what is on the page are followed too.
 */
const props = defineProps({
  /** The theme being edited. */
  theme: {
    type: Object,
    required: true
  }
})

// I18N

const { t } = useI18n()

// DATA

const mode = ref('light')

// COMPUTED

const isDark = computed(() => mode.value === 'dark')

const modes = computed(() => [
  { label: t('admin.theme.lightMode'), value: 'light' },
  { label: t('admin.theme.darkMode'), value: 'dark' }
])

/** Whether a page header color was picked for the theme shown. */
const hasOwnPageHeader = computed(() =>
  Boolean(isDark.value ? props.theme.colorPageHeaderDark : props.theme.colorPageHeader)
)

/** Dark text on the header, where the search field is shaded the other way; see `HeaderSearch`. */
const isHeaderInkDark = computed(() => !isLightInk(headerInk(props.theme), props.theme.colorHeader))

const colors = computed(() => {
  const { theme } = props
  const page = PAGE_BACKGROUND[mode.value]
  const content = contentColors(theme, isDark.value)
  const chrome = shownChrome(theme, isDark.value)
  const pickedHeading = isDark.value ? theme.colorHeadingDark : theme.colorHeading
  const pickedTableHeader = isDark.value ? theme.colorTableHeaderDark : theme.colorTableHeader
  const shades = pickedTableHeader
    ? tableHeaderShades(pickedTableHeader)
    : { ink: 'rgb(255 255 255 / 0.82)', grade: '#0d1117' }
  return {
    '--preview-page': page,
    '--preview-header': theme.colorHeader,
    '--preview-on-header': headerInk(theme),
    '--preview-sidebar': theme.colorSidebar,
    '--preview-on-sidebar': sidebarInk(theme),
    '--preview-sidebar-shade': sidebarShades(theme).shade,
    '--preview-notch': sidebarNotch(theme, page) ?? page,
    '--preview-page-header': chrome.pageHeader,
    '--preview-on-page-header': chrome.pageHeaderInk,
    // -> On the page header's own background the actions keep their colors, and lose them on a picked one
    '--preview-edit': hasOwnPageHeader.value ? chrome.pageHeaderInk : 'var(--color-deep-orange-9)',
    '--preview-action': hasOwnPageHeader.value ? chrome.pageHeaderInk : 'var(--color-grey)',
    '--preview-page-icon': hasOwnPageHeader.value ? chrome.pageHeaderInk : theme.colorPrimary,
    '--preview-footer': chrome.footer,
    '--preview-on-footer': chrome.footerInk,
    '--preview-link': content.link,
    '--preview-heading': content.heading,
    // -> The rule under the title keeps the brand color itself where the text's is lightened
    '--preview-heading-line': pickedHeading ?? theme.colorPrimary,
    // -> The active entry of the contents, the same way: lightened in the dark theme
    '--preview-toc-active': contentColors(
      { ...theme, colorLink: null, colorLinkDark: null },
      isDark.value
    ).link,
    // -> Automatic colors the page's title alone: the headings under it stay in the text's own ink
    '--preview-subheading': pickedHeading ?? 'currentcolor',
    '--preview-primary': theme.colorPrimary,
    '--preview-positive': theme.colorPositive ?? STATUS_COLORS.positive,
    '--preview-negative': theme.colorNegative ?? STATUS_COLORS.negative,
    '--preview-table-head': content.tableHeader,
    '--preview-table-head-grade': shades.grade,
    '--preview-table-head-ink': shades.ink
  }
})

/** The header's action icons, in the colors `HeaderNav` gives them. */
const headerIcons = computed(() => {
  const isColored = hasColoredHeaderIcons(props.theme)
  return [
    { name: 'la:plus-circle', color: isColored ? 'var(--color-blue-4)' : undefined },
    { name: 'mdi:museum-outline', color: isColored ? 'var(--color-browse)' : undefined },
    { name: 'mdi:inbox-full', color: isColored ? 'var(--color-amber)' : undefined, count: 3 },
    { name: 'la:tools', color: isColored ? 'var(--color-pink)' : undefined },
    { name: 'la:user-circle' }
  ]
})

/** The brand colors, each filled as a solid button is: white on it, regardless of what it is. */
const buttons = computed(() => [
  { label: t('admin.theme.previewPrimary'), style: { backgroundColor: props.theme.colorPrimary } },
  {
    label: t('admin.theme.previewSecondary'),
    style: { backgroundColor: props.theme.colorSecondary }
  },
  { label: t('admin.theme.previewAccent'), style: { backgroundColor: props.theme.colorAccent } }
])

const contacts = computed(() => [
  { team: t('admin.theme.previewContacts1Team'), topic: t('admin.theme.previewContacts1Topic') },
  { team: t('admin.theme.previewContacts2Team'), topic: t('admin.theme.previewContacts2Topic') },
  { team: t('admin.theme.previewContacts3Team'), topic: t('admin.theme.previewContacts3Topic') }
])

// WATCHERS

// -> Opens on the theme the site itself opens on, and follows it when that is switched
watch(
  () => props.theme.dark,
  (value) => {
    mode.value = value ? 'dark' : 'light'
  },
  { immediate: true }
)
</script>

<style scoped lang="scss">
.theme-preview {
  /* -> The greys of a page, as `_page-contents.scss` and the page chrome have them in each theme */
  --preview-ink-muted: #5b616b;
  --preview-rule: rgb(0 0 0 / 0.12);
  --preview-heading-rule: rgb(0 0 0 / 0.42);
  --preview-code: rgb(0 0 0 / 0.04);
  --preview-table-row: rgb(0 0 0 / 0.03);
  --preview-table-row-alt: rgb(0 0 0 / 0.06);
  --preview-info: #1867c0;
  --preview-info-wash: rgb(24 103 192 / 0.08);
  --preview-strip: var(--color-grey-2);
  --preview-switch: #dfe3ea;

  container-type: inline-size;
  overflow: hidden;
  border: 1px solid rgb(128 128 128 / 0.35);
  border-radius: 6px;
  background-color: var(--preview-page);
  --preview-ink: #26292e;
  color: var(--preview-ink);
  font-size: 0.75rem;
  line-height: 1.5;
  user-select: none;

  &.is-dark {
    --preview-ink-muted: rgb(255 255 255 / 0.62);
    --preview-rule: rgb(255 255 255 / 0.16);
    --preview-heading-rule: rgb(255 255 255 / 0.45);
    --preview-code: rgb(255 255 255 / 0.07);
    --preview-table-row: rgb(255 255 255 / 0.02);
    --preview-table-row-alt: rgb(255 255 255 / 0.055);
    --preview-info: #6ab0ff;
    --preview-info-wash: rgb(106 176 255 / 0.12);
    --preview-strip: #{$dark-5};
    --preview-switch: #262c38;

    --preview-ink: rgb(255 255 255 / 0.87);
  }

  /* -- Header -- */

  &-header {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background-color: var(--preview-header);
    color: var(--preview-on-header);
  }

  &-logo {
    flex: none;
    width: 18px;
    height: 18px;
    border-radius: 5px;
    background-color: currentcolor;
    opacity: 0.35;
  }

  &-site {
    overflow: hidden;
    font-size: 0.8125rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* -> The shade of the header's own color that `HeaderSearch` gives the real field */
  &-search {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 180px;
    margin-inline: auto;
    padding: 3px 10px;
    overflow: hidden;
    border-radius: 9999px;
    background-color: oklch(
      from var(--preview-header)
        calc(l - 0.1 + clamp(0, (0.3 - l) * 1000, 1) * (max(0.25 - l, 0.1) + 0.1)) c h
    );
    color: color-mix(in srgb, var(--preview-on-header) 60%, transparent);
    font-size: 0.6875rem;
    white-space: nowrap;

    &.is-dark-ink {
      background-color: oklch(
        from var(--preview-header) calc(l + 0.1 - clamp(0, (l - 0.88) * 1000, 1) * 0.2) c h
      );
    }
  }

  &-header-icon {
    position: relative;
    display: flex;
    flex: none;
  }

  &-count {
    position: absolute;
    top: -5px;
    right: -6px;
    min-width: 13px;
    padding: 0 3px;
    border-radius: 9999px;
    background-color: var(--preview-negative);
    color: #fff;
    font-size: 0.5625rem;
    font-weight: 600;
    line-height: 13px;
    text-align: center;
  }

  &-body {
    display: flex;
  }

  /* -- Sidebar -- */

  &-sidebar {
    flex: none;
    width: 27%;
    background-color: var(--preview-sidebar);
    color: var(--preview-on-sidebar);

    &.is-right {
      order: 1;
    }

    &-bar {
      display: flex;
      margin-bottom: 6px;
      border-bottom: 1px solid color-mix(in srgb, var(--preview-sidebar-shade) 20%, transparent);
      background: linear-gradient(to bottom, rgb(255 255 255 / 0.1) 0%, rgb(0 0 0 / 0.05) 100%);
      font-size: 0.5625rem;
      font-weight: 500;
      text-transform: uppercase;

      > span {
        display: flex;
        flex: 1;
        align-items: center;
        justify-content: center;
        gap: 4px;
        min-width: 0;
        padding: 6px 4px;

        + span {
          border-inline-start: 1px solid
            color-mix(in srgb, var(--preview-sidebar-shade) 20%, transparent);
        }
      }
    }
  }

  &-item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 12px;
    overflow-wrap: anywhere;

    > .w-icon {
      flex: none;
    }

    &-arrow {
      margin-inline-start: auto;
    }

    /* -> The notch `NavSidebar` marks the current page with, on the edge facing the page */
    &.is-active::after {
      content: '';
      position: absolute;
      top: 50%;
      right: 0;
      transform: translateY(-50%);
      border-style: solid;
      border-width: 6px 6px 6px 0;
      border-color: transparent var(--preview-notch) transparent transparent;
    }
  }

  &-sidebar.is-right &-item.is-active::after {
    right: auto;
    /* -> Out over the bar down the open group's edge, to the edge of the sidebar */
    left: -5px;
    border-width: 6px 0 6px 6px;
    border-color: transparent transparent transparent var(--preview-notch);
  }

  &-group {
    border-left: 5px solid color-mix(in srgb, var(--preview-on-sidebar) 25%, transparent);
    background-color: color-mix(in srgb, var(--preview-sidebar-shade) 12%, transparent);
    background-clip: padding-box;
  }

  &-rule {
    height: 1px;
    margin: 6px 0;
    background-color: color-mix(in srgb, var(--preview-on-sidebar) 25%, transparent);
  }

  &-section {
    padding: 4px 12px;
    font-size: 0.6875rem;
    opacity: 0.7;
  }

  &-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  /* -- Breadcrumbs and page header -- */

  &-crumbs {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 14px;
    border-bottom: 1px solid color-mix(in srgb, var(--preview-on-page-header) 14%, transparent);
    background-color: var(--preview-page-header);
    color: color-mix(in srgb, var(--preview-on-page-header) 80%, transparent);
    font-size: 0.6875rem;

    > span {
      color: var(--preview-on-page-header);
    }
  }

  &-page-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    border-bottom: 1px solid color-mix(in srgb, var(--preview-on-page-header) 14%, transparent);
    background-color: var(--preview-page-header);
    color: var(--preview-on-page-header);
  }

  &-page-icon {
    flex: none;
    color: var(--preview-page-icon);
  }

  &-page-text {
    flex: 1;
    min-width: 0;
  }

  &-page-title {
    font-size: 1.125rem;
    line-height: 1.3;
  }

  &-page-description {
    color: color-mix(in srgb, var(--preview-on-page-header) 80%, transparent);
    font-size: 0.6875rem;
  }

  &-action {
    flex: none;
    color: var(--preview-action);
  }

  &-edit {
    display: flex;
    flex: none;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 4px;
    background-color: color-mix(in srgb, var(--preview-edit) 10%, transparent);
    color: var(--preview-edit);
    font-weight: 500;
  }

  /* -- Article -- */

  &-columns {
    display: flex;
    flex: 1;
  }

  &-article {
    flex: 1;
    min-width: 0;
  }

  &-tabs {
    display: flex;
    justify-content: flex-end;
    padding: 5px 10px 0;
    border-bottom: 1px solid var(--preview-rule);
    background-color: var(--preview-strip);
    color: var(--preview-ink-muted);
    font-size: 0.6875rem;
    font-weight: 500;

    > span {
      display: flex;
      align-items: center;
      gap: 4px;
      margin-bottom: -1px;
      padding: 4px 9px;
      border: 1px solid transparent;
      border-bottom: 0;
      border-radius: 4px 4px 0 0;

      &.is-active {
        border-color: var(--preview-rule);
        background-color: var(--preview-page);
        color: var(--preview-ink);
      }
    }
  }

  &-page {
    padding: 12px 14px 16px;

    p,
    ul {
      margin: 0 0 8px;
    }

    ul {
      padding-inline-start: 18px;
      list-style: disc;
    }

    code {
      padding: 1px 4px;
      border-radius: 3px;
      background-color: var(--preview-code);
      font-family: var(--font-mono);
      font-size: 0.6875rem;
    }
  }

  &-h1,
  &-h2 {
    position: relative;
    padding-bottom: 2px;
    font-weight: 600;
    line-height: 1.3;

    /* -> The rule fading out under the top two levels, the title's in the heading color */
    &::after {
      content: '';
      position: absolute;
      inset: auto 0 0;
      height: 1px;
      background-image: linear-gradient(to right, var(--preview-heading-rule), transparent);
    }
  }

  &-h1 {
    margin-bottom: 8px;
    color: var(--preview-heading);
    font-size: 1.25rem;

    &::after {
      left: -14px;
      height: 2px;
      background-image: linear-gradient(to right, var(--preview-heading-line), transparent);
    }
  }

  &-h2 {
    margin: 14px 0 6px;
    color: var(--preview-subheading);
    font-size: 1rem;
  }

  &-h3 {
    margin: 14px 0 4px;
    color: var(--preview-subheading);
    font-size: 0.875rem;
    font-weight: 600;
  }

  &-link {
    color: var(--preview-link);
    font-weight: 500;
  }

  &.is-underlined &-link {
    text-decoration: underline;
  }

  &-note {
    display: flex;
    gap: 8px;
    padding: 7px 10px;
    border-inline-start: 3px solid var(--preview-info);
    border-start-end-radius: 5px;
    border-end-end-radius: 5px;
    background-color: var(--preview-info-wash);

    > .w-icon {
      flex: none;
      color: var(--preview-info);
    }
  }

  &-table {
    overflow: hidden;
    border: 1px solid var(--preview-rule);
    border-radius: 6px;

    &-head,
    &-row {
      display: grid;
      grid-template-columns: 2fr 3fr;
      gap: 10px;
      padding: 4px 10px;
    }

    &-head {
      background: radial-gradient(
        at bottom right,
        var(--preview-table-head),
        var(--preview-table-head-grade)
      );
      color: var(--preview-table-head-ink);
      font-weight: 600;
    }

    &-row {
      background-color: var(--preview-table-row);

      &:nth-child(odd) {
        background-color: var(--preview-table-row-alt);
      }

      + .theme-preview-table-row {
        border-top: 1px solid var(--preview-rule);
      }
    }
  }

  /* -- Table of contents -- */

  &-toc {
    flex: none;
    width: 23%;
    padding: 10px 10px 10px 14px;
    border-inline-start: 1px solid var(--preview-rule);
    background-color: var(--preview-strip);
    color: var(--preview-ink-muted);
    font-size: 0.6875rem;

    &.is-left {
      order: -1;
      border-inline: 0 1px solid var(--preview-rule);
    }

    > div:not(.theme-preview-toc-title) {
      padding: 2px 0 2px 8px;
      border-left: 1px solid var(--preview-rule);
    }

    /* -> Twice the class of the rule above, which it takes the edge from */
    > .is-active.is-active:not(.theme-preview-toc-title) {
      padding-left: 6px;
      border-left: 3px solid var(--preview-primary);
      color: var(--preview-toc-active);
      font-weight: 500;
    }

    > .is-nested.is-nested:not(.theme-preview-toc-title) {
      padding-left: 18px;
    }

    &-title {
      margin-bottom: 6px;
    }
  }

  &-footer {
    padding: 3px 14px;
    background-color: var(--preview-footer);
    color: var(--preview-on-footer);
    font-size: 0.6875rem;
    text-align: center;
  }

  /* -- Controls and messages -- */

  &-controls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-top: 1px solid var(--preview-rule);
    background-color: var(--preview-strip);
  }

  &-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;

    &:not(.theme-preview-switches) > span {
      padding: 3px 10px;
      border-radius: 4px;
      color: #fff;
      font-weight: 500;
    }
  }

  &-switch {
    position: relative;
    width: 28px;
    height: 15px;
    border-radius: 9999px;
    background-color: var(--preview-switch);
    box-shadow: inset 0 1px 3px rgb(0 0 0 / 0.25);

    &::after {
      content: '';
      position: absolute;
      top: 1px;
      left: 1px;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background-color: var(--preview-negative);
    }

    &.is-on::after {
      left: 14px;
      background-color: var(--preview-positive);
    }

    &:not(:first-child) {
      margin-inline-start: 8px;
    }
  }

  &-message {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 4px;
    color: #fff;
    font-weight: 500;

    > .w-icon {
      flex: none;
    }

    &.is-positive {
      background-color: var(--preview-positive);
    }
    &.is-negative {
      background-color: var(--preview-negative);
    }
  }

  /* -- Where there is little room -- */

  @container (max-width: 520px) {
    &-toc {
      display: none;
    }
  }

  @container (max-width: 400px) {
    &-search,
    &-action,
    &-page-description {
      display: none;
    }
    &-site {
      flex: 1;
    }
    &-sidebar {
      width: 36%;
    }
    &-controls {
      grid-template-columns: 1fr;
    }
  }
}
</style>
