<template>
  <!-- -> The dent marking the current page is cut out of the edge FACING the content, which is the
          right one only while the sidebar is on the left; see the stylesheet -->
  <w-scroll-area
    class="sidebar-nav"
    :class="{
      'sidebar-nav--flipped': siteStore.sidebarSide(commonStore.locale) === `right`,
      'sidebar-nav--truncate': siteStore.navigation.truncateItems
    }"
    :thumb-style="thumbStyle"
    :bar-style="barStyle">
    <!--
      The pages in the folder sharing this page's path, when there is one: a reader on `/foo/bar` sees
      what is under `/foo/bar/`. Not part of the menu and not editable -- like the Browse menu, it is
      the tree as this reader may see it, so it has nothing to show where they may open nothing there.
    -->
    <nav
      v-if="isFolderSectionOn && folderPages.length > 0"
      class="sidebar-nav-folder"
      :aria-label="t(`common.sidebar.inThisFolder`)">
      <w-list clickable dense dark>
        <w-item-label class="sidebar-nav-header sidebar-nav-folder__header text-caption" header>{{
          t('common.sidebar.inThisFolder')
        }}</w-item-label>
        <w-item v-for="page of folderPages" :key="page.id" :to="pageHref(page.path)">
          <w-item-section side
            ><w-icon :name="page.icon || `la:file-alt`" color="on-sidebar"
          /></w-item-section>
          <w-item-section class="wrap-anywhere text-on-sidebar" :title="fullLabel(page.title)">{{
            page.title
          }}</w-item-section>
        </w-item>
      </w-list>
    </nav>
    <w-list class="sidebar-nav-list" clickable dense dark>
      <!-- -> Only in a menu opened from a `menu` item: back to the one it was opened from -->
      <template v-if="siteStore.nav.stack.length > 0">
        <w-item clickable @click="siteStore.closeNavigationMenu">
          <w-item-section side><w-icon name="la:arrow-left" color="on-sidebar" /></w-item-section>
          <w-item-section class="text-on-sidebar">{{ t('navEdit.goBack') }}</w-item-section>
        </w-item>
        <w-separator dark />
      </template>
      <!--
        Otherwise, where the site has it on: up to the page or folder above the one owning the menu.
        Never on a locale's root menu, which has nothing above it -- the server answers no parent.
      -->
      <template v-else-if="parentHref">
        <w-item :to="parentHref">
          <w-item-section side><w-icon name="la:arrow-up" color="on-sidebar" /></w-item-section>
          <w-item-section class="text-on-sidebar">{{ t('navEdit.goUp') }}</w-item-section>
        </w-item>
        <w-separator dark />
      </template>
      <template v-for="item of siteStore.nav.items" :key="item.id">
        <w-item-label
          class="sidebar-nav-header text-caption wrap-anywhere"
          v-if="item.type === `header`"
          :title="fullLabel(item.label)"
          header
          >{{ item.label }}</w-item-label
        >
        <!-- -> Open from the start when the page being read is one of its children, so a reader arriving
                by URL sees where they are in the tree -- or when the menu says this group opens that way
                whatever is being read. Not `v-model`: after that first render the group is the reader's
                to open and close, and a bound value would fight them -->
        <w-expansion-item
          v-else-if="item.type === `link` && item.children?.length > 0"
          dense
          :default-opened="item.expandByDefault || containsCurrent(item)">
          <!-- The icon goes through a header slot rather than the `icon` prop, so that an Iconify -->
          <!-- reference is drawn by w-icon like everywhere else -->
          <template #header>
            <w-item-section side><w-icon :name="item.icon" color="on-sidebar" /></w-item-section>
            <w-item-section class="wrap-anywhere text-on-sidebar" :title="fullLabel(item.label)">{{
              item.label
            }}</w-item-section>
          </template>
          <w-list clickable dense dark>
            <w-item
              v-for="itemChild of item.children"
              v-bind="destination(itemChild)"
              :key="itemChild.id">
              <w-item-section side
                ><w-icon :name="itemChild.icon" color="on-sidebar"
              /></w-item-section>
              <w-item-section
                class="wrap-anywhere text-on-sidebar"
                :title="fullLabel(itemChild.label)"
                >{{ itemChild.label }}</w-item-section
              >
            </w-item>
          </w-list>
        </w-expansion-item>
        <w-item v-else-if="item.type === `link`" v-bind="destination(item)">
          <w-item-section side><w-icon :name="item.icon" color="on-sidebar" /></w-item-section>
          <w-item-section class="wrap-anywhere text-on-sidebar" :title="fullLabel(item.label)">{{
            item.label
          }}</w-item-section>
        </w-item>
        <!--
          Two ways in on one row, where the item links to the page at the target menu's location too:
          the row goes to the page and the chevron, a control of its own, opens the menu. Two siblings
          rather than a button inside the link -- an interactive element inside an anchor is not one
          either a browser or a screen reader can be trusted with.
        -->
        <div v-else-if="item.type === `menu` && item.targetPage != null" class="sidebar-nav-split">
          <!-- -> `dense` on each: the list's own density reaches its direct rows only, and these two
                  sit in the split row's box -->
          <w-item class="sidebar-nav-split__link" dense :to="pageHref(item.targetPage)">
            <w-item-section side><w-icon :name="item.icon" color="on-sidebar" /></w-item-section>
            <w-item-section class="wrap-anywhere text-on-sidebar" :title="fullLabel(item.label)">{{
              item.label
            }}</w-item-section>
          </w-item>
          <w-item
            class="sidebar-nav-split__menu"
            dense
            clickable
            :aria-label="t('navEdit.showMenu', { label: item.label })"
            @click="siteStore.openNavigationMenu(item.targetNavId)">
            <w-item-section side
              ><w-icon name="mdi:chevron-right" color="on-sidebar"
            /></w-item-section>
          </w-item>
        </div>
        <!-- -> Drawn as a link, with a chevron for what it does instead: open a menu, not a page -->
        <w-item
          v-else-if="item.type === `menu`"
          clickable
          @click="siteStore.openNavigationMenu(item.targetNavId)">
          <w-item-section side><w-icon :name="item.icon" color="on-sidebar" /></w-item-section>
          <w-item-section class="wrap-anywhere text-on-sidebar" :title="fullLabel(item.label)">{{
            item.label
          }}</w-item-section>
          <w-item-section side
            ><w-icon name="mdi:chevron-right" color="on-sidebar"
          /></w-item-section>
        </w-item>
        <w-separator v-else-if="item.type === `separator`" dark />
      </template>
    </w-list>
  </w-scroll-area>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { debounce } from 'es-toolkit/function'

import { decodeUrlPath } from '@/helpers/pagePaths'
import { routableHref } from '@/helpers/renderedContent'

import { useCommonStore } from '@/stores/common'
import { usePageStore } from '@/stores/page'
import { useSiteStore } from '@/stores/site'

// STORES

const commonStore = useCommonStore()
const pageStore = usePageStore()
const siteStore = useSiteStore()

// ROUTER

const router = useRouter()
const route = useRoute()

// I18N

const { t } = useI18n()

// DATA

const thumbStyle = {
  right: '2px',
  borderRadius: '5px',
  backgroundColor: 'var(--color-on-sidebar)',
  width: '5px',
  opacity: 0.5
}
const barStyle = {
  backgroundColor: '#000',
  width: '9px',
  opacity: 0.1
}

/**
 * How many of a folder's pages are listed above the menu. A sidebar is not a file browser: past this
 * many the list would push the menu out of reach, and the Browse menu is there for the rest.
 */
const FOLDER_PAGES_LIMIT = 50

/**
 * Whether this page gets an "In this folder" section at all: where the site has it on, and on a page
 * that is not a blog or a feedback board. Those two are folders of pages drawn as the page itself --
 * the blog's posts, the board's ideas -- so listing the same pages again beside it would only repeat
 * what the reader is already looking at.
 */
const isFolderSectionOn = computed(
  () => siteStore.navigation.showFolderPages && !['blog', 'feedback'].includes(pageStore.editor)
)

/** The pages directly in the folder at the current page's path, as `tree/pages` lists them. */
const folderPages = ref([])

// METHODS

/*
  Which fetch is the current one: the reader can move on before an answer lands, and a late answer
  for the page they left must not replace the list for the page they are on.
*/
let latestFolderRequest = 0

/**
 * Fetch the pages in the folder at the current page's path.
 *
 * `tree/pages` rather than `tree/browse`: this lists pages and never folders, and it is not gated on
 * the site's `browse` feature, which is about the Browse menu. It answers only what the reader may
 * open -- `read:pages` on each page, and a page that is not live only for whoever may edit it -- so
 * nothing here filters. A path with no folder under it lists nothing, which hides the section.
 */
async function loadFolderPages() {
  const request = ++latestFolderRequest
  // -> Nothing to fetch where the section is off for this page, or where there is no page here (the
  //    missing-page screen) and so no folder of its to list
  if (!isFolderSectionOn.value || !siteStore.id || !pageStore.id || !pageStore.path) {
    folderPages.value = []
    return
  }
  try {
    const pages = await API_CLIENT.get(`sites/${siteStore.id}/tree/pages`, {
      searchParams: {
        path: pageStore.path,
        locale: pageStore.locale,
        limit: FOLDER_PAGES_LIMIT
      }
    }).json()
    if (request === latestFolderRequest) {
      folderPages.value = pages ?? []
    }
  } catch {
    // -> A list beside the menu, not the page: failing to fetch it is not worth interrupting a read
    if (request === latestFolderRequest) {
      folderPages.value = []
    }
  }
}

/**
 * Where a nav item points, as the props that take a reader there.
 *
 * An administrator types this address by hand and it can be anything: a path in this wiki, a URL on
 * another site, a `mailto:`. Only the first of those is the router's, and handing it the others is what
 * made an external link land on "This page does not exist yet" -- vue-router matched
 * `https://example.com/x` as a PATH, found nothing, and fell through to the catch-all page view.
 *
 * The question is the one `routableHref` already answers for the links inside a rendered page, so it is
 * the same function that answers it here rather than a second opinion that can drift from it. Which also
 * settles two cases beyond the reported one: an item pointing into `/_files/` now downloads the file
 * instead of 404ing, and one pointing at `#a-heading` on this page jumps to it.
 *
 * `openInNewWindow`, set per link in the navigation editor, is fed into the same question rather than
 * added on afterwards: a link asking for a new tab is one `routableHref` declines whatever it points at,
 * on the grounds that a new context is the browser's to open and not the router's to swap in. So such an
 * item goes out as a plain anchor -- which loads this app fresh in the new tab, which is what a new tab
 * does in any case.
 *
 * Mind the two meanings of "target" in here: a nav item's is the address to go to, an anchor's is the
 * window to open it in.
 */
function destination(item) {
  const address = item.target ?? '/'
  const target = item.openInNewWindow ? '_blank' : undefined
  let url
  try {
    url = new URL(address, globalThis.location.href)
  } catch {
    // -> Not a URL at all: nothing a reader could be taken to
    return {}
  }
  // -> The server refuses any other scheme on save (`isNavLinkTarget`), and this is the same line
  //    drawn where it matters: a `javascript:` href is script run in this origin by whoever clicks it
  if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) {
    return {}
  }
  const routable = routableHref({ href: url.href, target }, globalThis.location)
  return routable ? { to: routable } : { href: address, target }
}

/**
 * Where "Go up" leads: the parent the server named for the menu on screen, while it is that menu's
 * and the site shows the link. The locale's root, for a menu owned at its top level.
 */
const parentHref = computed(() => {
  const { navId, parent } = siteStore.navParent
  if (!siteStore.navigation.showParentLink || !parent || navId !== siteStore.nav.currentId) {
    return null
  }
  const prefix = siteStore.localeUrlPrefix(parent.locale)
  return parent.path ? `${prefix}/${parent.path}` : prefix || '/'
})

/**
 * The label again, as a native tooltip, while the site draws every item on one line: a label cut short
 * by its ellipsis can still be read in full by hovering it. Nothing otherwise -- a wrapped label is
 * already all there.
 */
function fullLabel(label) {
  return siteStore.navigation.truncateItems ? label : undefined
}

/**
 * Where a `menu` item's link goes: the page at its target's location, in the locale being read. The
 * server sends the page's own path, which for a locale's home page is `home` -- served at the root.
 */
function pageHref(path) {
  const prefix = siteStore.localeUrlPrefix(pageStore.locale)
  return path === 'home' ? prefix || '/' : `${prefix}/${path}`
}

/**
 * Whether a nav item points at the page being read.
 *
 * Only a routed item can be: an address that leaves the wiki is never where the reader already is, and
 * one that opens in a new tab is not asking to be here either. Asked of the router rather than compared
 * as strings, so a trailing slash, an escape or a redirect is settled the same way the router settles it
 * when the reader actually clicks.
 *
 * This is only used to decide which groups open on arrival. The dent itself is drawn off
 * `router-link-exact-active`, the class `RouterLink` puts on the row it has taken the reader to -- the
 * same question, answered by the same router, but kept up to date by the link itself as the reader moves
 * around rather than recomputed here.
 */
function isCurrent(item) {
  const { to } = destination(item)
  // -> Decoded on both sides: either may be percent-encoded, depending on how it was arrived at
  return Boolean(to) && decodeUrlPath(router.resolve(to).path) === decodeUrlPath(route.path)
}

/** ...and whether one of a group's children is, which is what opens the group. */
function containsCurrent(item) {
  return (item.children ?? []).some((child) => isCurrent(child))
}

// WATCHERS

/*
  On every page load and not only when the page's menu changes: a menu opened from a `menu` item is put
  away by following a link out of it, even to a page that resolves to the very menu that was open.
*/
watch(
  () => [pageStore.id, pageStore.navigationId],
  ([, navigationId]) => {
    if (navigationId) {
      siteStore.showPageNavigation(navigationId)
    }
  },
  { immediate: true }
)

/*
  A write this browser made to pages or the tree may have changed the menu on screen, through one of
  the site's navigation automations -- see `contentChanged` in `boot/api.js`. Debounced, because one
  action is often several writes: a move with its links updated, a folder rename with its title.
*/
const onContentChanged = debounce(() => {
  siteStore.refreshNavigation()
  // -> A page created, moved, retitled or deleted under this one changes the folder list too
  loadFolderPages()
}, 300)

/*
  Per page and per locale: the path alone is not enough, since the same path names a different page,
  and so a different folder, in each locale. And when the site's setting changes, so that turning it on
  in the admin area fills the section in without a reload.
*/
watch(
  () => [isFolderSectionOn.value, siteStore.id, pageStore.id, pageStore.path, pageStore.locale],
  () => loadFolderPages(),
  { immediate: true }
)

onMounted(() => {
  EVENT_BUS.on('contentChanged', onContentChanged)
})

onBeforeUnmount(() => {
  EVENT_BUS.off('contentChanged', onContentChanged)
  onContentChanged.cancel()
})
</script>

<style lang="scss">
/*
  Just under the width `MainLayout` gives this sidebar's drawer as `overlayBelow` (1200), which is where it
  stops being a column beside the content and starts overlaying it. Not one of the app's shared breakpoints
  -- it belongs to this sidebar -- so it is stated here and cross-referenced there.
*/
$sidebar-overlay-max: 1199.98px;

.sidebar-nav {
  border-top: 1px solid color-mix(in srgb, var(--color-on-sidebar) 15%, transparent);
  /* -> Fills whatever the drawer's flex column has left over, rather than subtracting the action bar
     and footer bar by hand: both are conditional, so a fixed `calc()` left dead space at the bottom
     for an anonymous reader (no footer bar) and for a site with no action bar at all. `min-height: 0`
     is what lets it shrink below its content so the scroll area actually scrolls. */
  flex: 1 1 0;
  min-height: 0;

  &-list > .w-separator {
    margin-top: 10px;
    margin-bottom: 10px;
  }

  /*
    The site's "Truncate Menu Items to Fit on Single Line": every label on one line, cut short with an
    ellipsis, in place of the `wrap-anywhere` it otherwise wraps by. The main section is a flex column,
    and an ellipsis is drawn only by a block box around its own text -- a text node in a flex container
    is wrapped in an anonymous item that `text-overflow` never reaches -- so it is made a block here.
    The section already has `min-width: 0` and the rest of the row, which is the width it is cut to.
    Unlayered, so it beats the Tailwind `flex` class on the section.
  */
  &--truncate .w-item-section--main,
  &--truncate .sidebar-nav-header {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /*
    The "In this folder" band above the menu: the sidebar's own colour a shade darker, so it reads as a
    panel of its own without bringing a second colour into the column. `--color-sidebar-dark` is mixed
    from the site's sidebar colour, so a re-themed site gets its own darker shade.
  */
  &-folder {
    /* -> The radius of both turns in the edge below the band */
    --sidebar-folder-curve: 20px;

    position: relative;
    background-color: var(--color-sidebar-dark);
    /* -> Half the radius keeps the last row's hover tint inside the rounded corner, give or take a
       pixel or so, rather than poking out past the curve */
    padding-bottom: calc(var(--sidebar-folder-curve) / 2);
    /* -> Room for the second turn, which hangs below the band rather than over the menu's first row */
    margin-bottom: var(--sidebar-folder-curve);

    /*
      The band ends in an S rather than a straight rule: its edge turns UP into the sidebar's outer
      side, runs across, and turns DOWN into the side facing the page. The colour change IS the
      divider, so there is no line drawn along it.

      The first turn is the band's own corner, rounded off.
    */
    border-bottom-left-radius: var(--sidebar-folder-curve);

    /*
      The second is the menu's corner rounded off instead, with the band's colour filling in behind it:
      a square hung under the band, dark everywhere except a quarter circle centred on its far bottom
      corner. Transparent there rather than painted, so the sidebar's own colour shows through and a
      re-themed site needs nothing here. Half a pixel of blend at the stop keeps the arc from stepping.
    */
    &::after {
      content: '';
      position: absolute;
      top: 100%;
      right: 0;
      width: var(--sidebar-folder-curve);
      height: var(--sidebar-folder-curve);
      background: radial-gradient(
        circle at 0 100%,
        transparent calc(var(--sidebar-folder-curve) - 0.5px),
        var(--color-sidebar-dark) var(--sidebar-folder-curve)
      );
      pointer-events: none;
    }

    /* -> A small header: WItemLabel's 16px top is for a heading between groups, and this one opens
       the band */
    &__header {
      padding-top: 10px;
    }

    /* -> A step below the menu's 14px, the size the Browse menu lists the same pages at: this is a
       listing beside the menu rather than the menu itself */
    .w-item {
      font-size: 13px;
    }
  }

  /*
    With the sidebar on the right the page is on its left, so the S mirrors: up into the window's edge,
    now the right, and down into the side facing the page. Physical sides throughout, like the notch --
    which side faces the page is the theme's to say, and `--flipped` already accounts for a
    right-to-left interface.
  */
  &--flipped &-folder {
    border-bottom-left-radius: 0;
    border-bottom-right-radius: var(--sidebar-folder-curve);

    &::after {
      right: auto;
      left: 0;
      background: radial-gradient(
        circle at 100% 100%,
        transparent calc(var(--sidebar-folder-curve) - 0.5px),
        var(--color-sidebar-dark) var(--sidebar-folder-curve)
      );
    }
  }

  /*
    A first item that is a link -- on its own or as a group with children -- needs the space a first
    header brings with it. A dense row's padding is 2px, so its label started hard against the rule under
    the site header; a header's own `p-4` already stands it 16px clear, which is why this is only for the
    two link shapes and not for every first child.
  */
  &-list > .w-item:first-child,
  &-list > .w-expansion-item:first-child,
  &-list > .sidebar-nav-split:first-child {
    margin-top: 10px;
  }

  /*
    A `menu` item that is a link as well: the link takes the row, the chevron its own square at the end,
    set off by a hairline so that it reads as a second target rather than a decoration on the first.
  */
  &-split {
    display: flex;
    align-items: stretch;
    /* -> The notch of the page being read is the ROW's, not the link's: positioned off this box, it
       stays at the sidebar's edge instead of being cut in front of the chevron */
    position: relative;

    &__link {
      flex: 1 1 auto;
      min-width: 0;
    }

    &__menu {
      flex: 0 0 auto;
      border-inline-start: 1px solid color-mix(in srgb, var(--color-on-sidebar) 15%, transparent);
    }

    /* -> The chevron's section is the row's only one, so it reads as LEADING and keeps the gap a leading
       icon leaves before its label -- 16px on top of the row's own, with no label after it. Without
       it the chevron sits square in its box. Three classes, to beat WItemSection's scoped two. */
    > .sidebar-nav-split__menu > .w-item-section--side {
      padding-inline-end: 0;
    }
  }

  .w-list {
    .w-separator + .w-item-label {
      padding-top: 10px;
    }

    /* -> The full ink, like the icons and labels this sidebar sets by hand: the chevron is what says the
       row opens, so it is not the secondary content a trailing section is dimmed for. Set on the icon
       rather than on its section, which is what makes it beat the inherited dimmed colour. */
    .w-expansion-item__arrow {
      color: var(--color-on-sidebar);
    }

    .w-item-section--avatar {
      min-width: auto;
    }

    /*
      The row holding the page being read, marked by a notch bitten out of the sidebar's inner edge.

      Painted in the colour of what is on the other side of that edge -- the page itself, which is the
      body's own background, since nothing between here and the article column paints one. So it is not a
      marker drawn ON the sidebar but a piece of the sidebar missing, with the content showing through.
      But for a sidebar as good as the page's own colour, where a missing piece cannot be seen: there it
      is drawn in the sidebar's ink instead (`sidebarNotch` in `helpers/themeColors.js`).

      `router-link-exact-active` is `RouterLink`'s own, so the mark follows the reader without this
      component tracking anything: a row rendered as a plain `<a>` -- an address that leaves the wiki or
      opens in a new tab -- never carries it, which is right, because a reader is never already there.
    */
    .w-item.router-link-exact-active {
      position: relative;

      /*
        A triangle out of one border: the right border is the only one with a colour, and the left has no
        width, so the shape tapers to a point on the left. Flush to the edge and centred on the row.
      */
      &::after {
        content: '';
        position: absolute;
        top: 50%;
        right: 0;
        width: 0;
        height: 0;
        transform: translateY(-50%);
        border-style: solid;
        border-width: 7px 7px 7px 0;
        border-color: transparent var(--q-sidebar-notch, #fff) transparent transparent;

        @at-root .body--dark & {
          border-color: transparent var(--q-sidebar-notch-dark, #{$dark-6}) transparent transparent;
        }
      }
    }

    /* -> Inside a split row the notch is placed off the row, as said at `.sidebar-nav-split` */
    .sidebar-nav-split > .w-item.router-link-exact-active {
      position: static;
    }

    /*
      An open group's children, marked the way `NavEditOverlay` marks a nested nav item: a 10px rule down
      the side of the run, with an elbow at each end turning it out of the row above and closing it under
      the last child. The same three pieces and the same 10px, so the two views of one navigation tree
      look like the same tree.

      The rules this replaces addressed `.q-expansion-item__container` and `.q-expansion-item--expanded`,
      which is markup `WExpansionItem` has never emitted -- it renders `__header` and `__content` and
      keeps its state in `aria-expanded`. So none of them matched, and an open group had no line at all.

      No expanded/collapsed state needed here: the content is `v-show`n, so when the group is closed this
      box is `display: none` and takes its border and both elbows with it.
    */
    .w-expansion-item__content {
      position: relative;
      border-inline-start: 10px solid color-mix(in srgb, var(--color-on-sidebar) 25%, transparent);
      /*
        And a step DOWN from the sidebar rather than up, which is the one place this parts company with
        `NavEditOverlay`: there the nested rows lift off a near-black panel, here they sit in a coloured
        one, and a lighter wash on a mid-tone blue reads as a highlight -- as if the whole group were
        selected.

        A translucent shade, not a colour: the sidebar's own is the site's to choose (`--q-sidebar`,
        rewritten at runtime for per-site theming), so anything fixed would be right for the default blue
        and wrong for every other site.

        `padding-box` keeps that wash off the border area. The rule there is 25% white, and with the
        default `border-box` clip the darkened wash behind it would leave the rule a different colour
        along the children than at the two elbows, which have nothing behind them.
      */
      background-color: color-mix(in srgb, var(--q-sidebar-shade) 12%, transparent);
      background-clip: padding-box;

      /*
        Each elbow is one 10px box showing two of its borders: the mitre between them is the angle. Set
        10px outside the content on the appropriate side, so the vertical stroke lines up with the rule
        and continues it. `-10px` from the starting edge is the rule's own outer edge -- an absolute
        offset here is measured from the padding box, which starts where the border ends.

        Every side is logical, so on a right-to-left interface the rule, the elbows and the turns all
        mirror together.
      */
      &::before,
      &::after {
        content: '';
        display: block;
        position: absolute;
        inset-inline-start: -10px;
        width: 10px;
        height: 10px;
        border-style: solid;
        border-color: transparent;
      }

      /* -> Out of the parent row: the rule's top end, turning inwards into the row above it */
      &::before {
        top: -10px;
        border-width: 0;
        border-block-end-width: 10px;
        border-inline-end-width: 10px;
        border-block-end-color: color-mix(in srgb, var(--color-on-sidebar) 25%, transparent);
        border-inline-start-color: color-mix(in srgb, var(--color-on-sidebar) 25%, transparent);
      }

      /* -> And closed under the last child, turning inwards again */
      &::after {
        top: 100%;
        border-width: 10px;
        border-inline-start-width: 0;
        border-block-start-color: color-mix(in srgb, var(--color-on-sidebar) 25%, transparent);
        border-inline-start-color: color-mix(in srgb, var(--color-on-sidebar) 25%, transparent);
      }
    }
  }

  /*
    A site can put this sidebar on the right instead, which puts the page on the other side of it: the
    notch has to be bitten out of the left edge then, and point the other way, or it is a white arrow at
    the window's edge pointing at nothing.

    Same specificity as the rule it overrides and stated after it, so the sides swap cleanly.
  */
  &--flipped .w-list .w-item.router-link-exact-active::after {
    right: auto;
    left: 0;
    border-width: 7px 0 7px 7px;
    border-color: transparent transparent transparent var(--q-sidebar-notch, #fff);

    @at-root .body--dark & {
      border-color: transparent transparent transparent var(--q-sidebar-notch-dark, #{$dark-6});
    }
  }

  /*
    A child row starts 10px in, past the rule that marks the group -- and where that is the edge the
    notch is cut from, it would be bitten out of the middle of the sidebar with a strip of colour still
    outside it. Pushed back out to where the sidebar itself ends.

    The notch is on the side facing the page, which is the theme's to say; the indent is on the side the
    text starts from, which is the interface language's. So the two meet in two of the four cases: a
    sidebar on the right read left to right, and one on the left read right to left. `dir` is always set,
    by `MainLayout`, on the drawer this sits in.
  */
  [dir='ltr']
    &--flipped
    .w-list
    .w-expansion-item__content
    .w-item.router-link-exact-active::after {
    left: -10px;
  }
  [dir='rtl']
    &:not(&--flipped)
    .w-list
    .w-expansion-item__content
    .w-item.router-link-exact-active::after {
    right: -10px;
  }

  /*
    No notch at all once the drawer overlays the page instead of taking a column beside it.

    The mark is not drawn ON the sidebar -- it is a piece of the sidebar MISSING, painted in the colour
    of whatever is on the other side of that edge, which is the page. Overlaying, there is nothing on
    the other side to show through: the panel floats over the article with a scrim behind it, so the
    notch stops being an absence and becomes what it is made of -- a white arrow on a coloured panel,
    pointing at the middle of a page it is covering. Which is also why hiding it is a matter of the
    layout rather than of the screen being a phone: the same arrow is just as wrong on a tablet.

    `content: none` rather than `display: none`, so the box is never generated. Stated after both
    `--flipped` rules and at their specificity, so it takes the notch away whichever edge it was cut
    from -- and `$sidebar-overlay-max` is the width MainLayout hands the drawer as `overlayBelow`, which
    the two have to agree on.
  */
  @media (max-width: $sidebar-overlay-max) {
    .w-list .w-item.router-link-exact-active::after {
      content: none;
    }
  }

  &-header {
    color: color-mix(in srgb, var(--color-on-sidebar) 75%, transparent) !important;
    /* -> WItemLabel's uniform `p-4` leaves the heading floating between its own group and the one
       above it; tightening the bottom side ties it to the links it labels */
    padding-bottom: 4px;
  }
}
</style>
