<template>
  <!-- -> No site answers to this hostname, so there is no screen of the app that could be drawn -->
  <unknown-site-page v-if="siteStore.isUnknownHost" />
  <!-- -> A site closed for maintenance shows its maintenance page in place of every screen but the login -->
  <maintenance-page v-else-if="isClosed" />
  <router-view v-else />
  <!-- Mounted once for the whole app; driven by composables/{notify,loading,dialog,pageProgress}.js -->
  <w-notifications />
  <w-loading-overlay />
  <page-progress-bar />
  <!-- -> Not in the admin area or a data room, which are never served an analytics tag to consent to -->
  <cookie-consent-banner
    v-if="siteStore.cookieConsent.isEnabled && !isAdminArea() && !isDataRoomPath(route.path)" />
  <w-dialog-host />
  <component :is="DevQuickMenu" v-if="DevQuickMenu" />
</template>

<script setup>
import { computed, defineAsyncComponent, reactive, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'

import { loadCodeBlocksTheme } from '@/helpers/codeBlocksTheme'
import { setCssVar } from '@/helpers/cssVars'
import {
  chromeColors,
  PAGE_BACKGROUND,
  sidebarNotch,
  sidebarShades,
  STATUS_COLORS,
  tableHeaderShades
} from '@/helpers/themeColors'
import { destinationOf, loginLocation, redirectTargetOr } from '@/helpers/loginRedirect'
import {
  isDataRoomPath,
  isPagePath,
  splitLocalePath,
  stripPageExtension
} from '@/helpers/pagePaths'
import { useDark } from '@/composables/dark'
import { notify, queue as notificationQueue } from '@/composables/notify'
import { pageProgress } from '@/composables/pageProgress'

import MaintenancePage from '@/components/MaintenancePage.vue'
import PageProgressBar from '@/components/PageProgressBar.vue'
import UnknownSitePage from '@/components/UnknownSitePage.vue'

import WDialogHost from '@/components/shared/WDialogHost.vue'
import WLoadingOverlay from '@/components/shared/WLoadingOverlay.vue'
import WNotifications from '@/components/shared/WNotifications.vue'

import { useAuthConfigStore } from '@/stores/authConfig'
import { useCommonStore } from './stores/common'
import { useFlagsStore } from '@/stores/flags'
import { useSiteStore } from '@/stores/site'
import { useUserStore } from '@/stores/user'

/* global siteConfig */

// DEV TOOLS

/*
  The dev quick menu, and nothing of it in a release.

  `import.meta.env.DEV` is substituted at build time, so a production build sees `false ? … : null`,
  drops the branch, and with it the only reference to the dynamic import -- the component is never
  emitted as a chunk, not merely never rendered. Keep the import inside this expression for that
  reason: a top-level `import` of it would be bundled however it was guarded afterwards.
*/
const DevQuickMenu = import.meta.env.DEV
  ? defineAsyncComponent(() => import('@/components/DevQuickMenu.vue'))
  : null

// COOKIE CONSENT

/*
  The cookie consent banner, loaded only on a site that has it turned on, and never on the main
  bundle's static import graph: cookie-notice filter lists block requests by file name, and a blocked
  static import leaves the whole app on its loading screen (#8297). A blocked load here costs the
  banner and nothing else — the loader settles on an empty component rather than an error.
*/
const CookieConsentBanner = defineAsyncComponent(() =>
  import('@/components/CookieConsentBanner.vue').catch((err) => {
    console.warn('Cookie consent banner could not be loaded:', err)
    return { render: () => null }
  })
)

// DARK MODE

const dark = useDark()

// STORES

const authConfigStore = useAuthConfigStore()
const commonStore = useCommonStore()
const flagsStore = useFlagsStore()
const siteStore = useSiteStore()
const userStore = useUserStore()

// I18N

const i18n = useI18n({ useScope: 'global' })

// ROUTER

const router = useRouter()
const route = useRoute()

// STATE

const state = reactive({
  isInitialized: false
})

/** Set by a logout on its way out, for the document it lands on to report. */
const LOGOUT_NOTICE_KEY = 'wiki.logoutNotice'

/** The router guard's latest `applyLocale`, which it does not wait on -- see `showLogoutNotice`. */
let localeApplied = Promise.resolve()

// COMPUTED

/**
 * Whether the site is closed to this reader (`restricted` maintenance, and not in a bypass group).
 *
 * The login screen stays reachable, since signing in is how a member of a bypass group gets let
 * through -- the server keeps those routes open too (`config.maintenance` in `backend/types/fastify.d.ts`).
 * Not until the bootstrap has answered, which is when the site's mode is first known.
 */
const isClosed = computed(
  () => siteStore.effectiveMaintenance === 'restricted' && route.path !== '/login'
)

// WATCHERS

watch(
  () => [userStore.appearance, route.meta.forceDark === true, isClosed.value],
  () => {
    dark.set(wantsDark())
  }
)

// -> The page chrome is colored for the theme on screen alone, which can change without the rest
watch(() => dark.isActive, applyChromeColors)

watch(
  () => userStore.cvd,
  () => {
    applyTheme()
  }
)

watch(() => commonStore.locale, applyLocale)

watch(isAdminArea, () => {
  applyTheme()
})

watch(
  () => [
    userStore.reduceMotion,
    userStore.underlineLinks,
    siteStore.theme.underlineLinks,
    userStore.contentTextSize
  ],
  applyAccessibility,
  { immediate: true }
)

// LOCALE

async function applyLocale(locale) {
  if (!i18n.availableLocales.includes(locale)) {
    try {
      i18n.setLocaleMessage(locale, await commonStore.fetchLocaleStrings(locale))
    } catch (err) {
      notify({
        type: 'negative',
        message: `Failed to load ${locale} locale strings.`,
        caption: err.message
      })
    }
  }
  i18n.locale.value = locale
  /*
    The document says what language it is in too, not just the strings in it. `index.html` ships
    `lang="en"` because that is all a static shell can say, and it stayed that way however the
    interface was switched -- so a French page announced itself as English to a screen reader, and to
    anything else reading the document for its language.
  */
  document.documentElement.lang = locale
}

// ACCESSIBILITY

/*
  The reader's own accessibility settings (Profile -> Info), as classes on <body> -- the same element
  `body--dark` is on, and for the same reason: it is above everything, teleported dialogs and menus
  included. Underlined links can also be turned on for every reader by the site's theme (Admin ->
  Theme), which the reader's own setting cannot turn back off. What each class does is next to the
  styles it changes: `css/_animation.scss` for motion, `css/_page-contents.scss` for links and text
  size.
*/
function applyAccessibility() {
  const classes = document.body.classList
  classes.toggle('body--reduce-motion', userStore.reduceMotion)
  classes.toggle(
    'body--underline-links',
    userStore.underlineLinks || siteStore.theme.underlineLinks
  )
  classes.toggle('body--text-large', userStore.contentTextSize === 'large')
  classes.toggle('body--text-larger', userStore.contentTextSize === 'larger')
}

// THEME

/*
  The admin area is drawn in the wiki's own colours, not the site's. Its header and sidebar already
  are, and a site theme was only ever chosen for reading that site -- a pale or clashing primary made
  the admin controls hard to read, including on the very Theme screen that set it. These are the
  defaults a new site starts with (`backend/models/sites.ts`). The colour vision setting still applies
  on top, since that is the reader's need rather than the site's.
*/
const ADMIN_COLORS = {
  primary: '#1976D2',
  secondary: '#02C39A',
  accent: '#FF9800'
}

function isAdminArea() {
  return isAdminPath(route.path)
}

function isAdminPath(path) {
  return path === '/_admin' || path.startsWith('/_admin/')
}

/**
 * A route can pin the app dark whatever the reader or the site chose (`meta.forceDark`, the login
 * page) — and only for as long as it is open, since leaving it lands back here with the preference.
 * The maintenance and unknown site pages pin it too: they are drawn over the login background like
 * the login screen.
 */
function wantsDark() {
  if (route.meta.forceDark === true || isClosed.value || siteStore.isUnknownHost) {
    return true
  }
  if (userStore.appearance === 'site') {
    return siteStore.theme.dark
  }
  return userStore.appearance === 'dark'
}

async function applyTheme() {
  // -> Dark Mode
  dark.set(wantsDark())

  // -> CSS Vars
  const brand = isAdminArea()
    ? ADMIN_COLORS
    : {
        primary: siteStore.theme.colorPrimary,
        secondary: siteStore.theme.colorSecondary,
        accent: siteStore.theme.colorAccent
      }
  setCssVar('primary', userStore.getAccessibleColor('primary', brand.primary))
  setCssVar('secondary', userStore.getAccessibleColor('secondary', brand.secondary))
  setCssVar('accent', userStore.getAccessibleColor('accent', brand.accent))
  setCssVar('header', userStore.getAccessibleColor('header', siteStore.theme.colorHeader))
  setCssVar('sidebar', userStore.getAccessibleColor('sidebar', siteStore.theme.colorSidebar))
  setCssVar('on-header', siteStore.headerInk)
  setCssVar('on-sidebar', siteStore.sidebarInk)
  const { shade, lift } = sidebarShades(siteStore.theme, 'var(--q-sidebar)')
  setCssVar('sidebar-shade', shade)
  setCssVar('sidebar-lift', lift)
  setCssVar('sidebar-notch', sidebarNotch(siteStore.theme, PAGE_BACKGROUND.light))
  setCssVar('sidebar-notch-dark', sidebarNotch(siteStore.theme, PAGE_BACKGROUND.dark))
  applyContentColors()
  applyChromeColors()
  // -> The site's own only for a reader with no color vision setting: these two are told apart by color,
  //    and a pair somebody else picked may not be one this reader can
  const hasOwnStatus = userStore.cvd === 'none' && !isAdminArea()
  for (const [name, own] of [
    ['positive', siteStore.theme.colorPositive],
    ['negative', siteStore.theme.colorNegative]
  ]) {
    setCssVar(
      name,
      userStore.getAccessibleColor(name, (hasOwnStatus && own) || STATUS_COLORS[name])
    )
  }

  // -> Highlight.js Theme
  await applyCodeBlocksTheme()

  // -> CSS Override. Last, so that it is the last stylesheet in the document
  applyCssOverride()
}

/**
 * The colors picked for page content, each with a value for the light theme and one for the dark. One
 * left on automatic is unset, and `css/_page-contents.scss` falls back to its own.
 */
function applyContentColors() {
  const { theme } = siteStore
  // -> A link is told from the text by its color, so a reader's color vision setting comes first: left
  //    unset, it follows the primary color that setting has already replaced
  const hasOwnLinks = userStore.cvd === 'none'
  setCssVar('link', hasOwnLinks ? theme.colorLink : null)
  setCssVar('link-dark', hasOwnLinks ? theme.colorLinkDark : null)
  setCssVar('heading', theme.colorHeading)
  setCssVar('heading-dark', theme.colorHeadingDark)
  for (const [name, color] of [
    ['table-header', theme.colorTableHeader],
    ['table-header-dark', theme.colorTableHeaderDark]
  ]) {
    const shades = color ? tableHeaderShades(color) : null
    setCssVar(name, color)
    setCssVar(`${name}-ink`, shades?.ink)
    setCssVar(`${name}-grade`, shades?.grade)
  }
}

/**
 * The colors picked for the page header, the breadcrumbs and the footer, for the theme on screen. The
 * admin area has the footer too, and keeps the wiki's own.
 *
 * The page header's is a class as well as a color, since everything written on it changes with it: the
 * rules are under `.body--own-page-header` in `css/_page-chrome.scss`.
 */
function applyChromeColors() {
  const chrome = chromeColors(isAdminArea() ? {} : siteStore.theme, dark.isActive)
  document.body.classList.toggle('body--own-page-header', chrome.pageHeader !== null)
  setCssVar('page-header', chrome.pageHeader)
  setCssVar('page-header-ink', chrome.pageHeaderInk)
  setCssVar('footer', chrome.footer)
  setCssVar('footer-ink', chrome.footerInk)
  // -> For a footer drawn on a ground of its own, which takes the ink only along with the background
  setCssVar('on-footer', chrome.footer && chrome.footerInk)
}

/**
 * The CSS override from Admin → Theme, as its own element at the end of the head.
 *
 * The server already puts this element into the document it serves, so a reader never sees the wiki
 * unstyled while the bundle loads — see `themeInjections` in `backend/helpers/appShell.ts`, and note
 * that the id is shared with it. This is the same element written again from the site store, which is
 * what makes the field take effect the moment it is saved rather than on the next hard navigation; the
 * server's copy is removed first, so there is never more than one of it.
 *
 * Applied after the code blocks theme for the reason the admin area states: an override goes after the
 * wiki's own styles. Both are appended to the head, so the last one appended is the one that wins.
 *
 * The head and body HTML injections have no counterpart here, on purpose. They are usually a `<script>`
 * — an analytics snippet, a tag manager — and a copy of one the document has already run would run it a
 * second time. Those two belong to the document and apply when it is next loaded.
 *
 * Never in a data room, whose document the server leaves it out of as well: a stylesheet can load from
 * anywhere, and nothing in a room does.
 */
function applyCssOverride() {
  document.querySelector('#theme-css-override')?.remove()
  if (isDataRoomPath(window.location.pathname)) {
    return
  }

  const css = siteStore.theme.injectCSS?.trim()
  if (!css) {
    return
  }

  const styleEl = document.createElement('style')
  styleEl.id = 'theme-css-override'
  styleEl.textContent = css
  document.head.appendChild(styleEl)
}

/**
 * Paint code blocks in the themes chosen under Admin → Theme, one for light mode and one for dark.
 *
 * The stylesheet is wrapped in `.page-contents { ... }` and applied through CSS nesting, for two
 * reasons: a highlight.js theme is written as bare `.hljs*` rules that would otherwise reach every
 * code sample in the interface, and nesting lifts its selectors to the same weight as the fallback
 * palette in `_page-contents.scss` -- so this one wins on being applied later, which is exactly the
 * relationship wanted. With no theme chosen, that fallback is what shows.
 *
 * Both are applied at once, so that switching modes has nothing to fetch. The mode is asked in a
 * `:where()`, which weighs nothing and leaves the weight as above. Paper takes the light one regardless
 * of the mode on screen, as the rest of a printed page does (`css/_print.scss`).
 */
async function applyCodeBlocksTheme() {
  // -> A colour-vision-deficient palette cannot be honoured per theme, so it takes a neutral one
  const [lightCss, darkCss] = await Promise.all(
    userStore.cvd !== 'none'
      ? [codeBlocksCss('github'), codeBlocksCss('github')]
      : [
          codeBlocksCss(siteStore.theme.codeBlocksTheme),
          codeBlocksCss(siteStore.theme.codeBlocksThemeDark)
        ]
  )

  // -> A preview of a theme under Admin → Theme is painted in that theme alone
  const contents = '.page-contents:where(:not([data-code-preview]))'
  const styleEl = document.createElement('style')
  styleEl.id = 'hljs-theme'
  styleEl.textContent = `
@media screen {
:where(.body--light) ${contents} {\n${lightCss}\n}
:where(.body--dark) ${contents} {\n${darkCss}\n}
}
@media print {
${contents} {\n${lightCss}\n}
}`
  // -> Only now, so that a page being read keeps its colors while the new ones are fetched
  document.querySelector('#hljs-theme')?.remove()
  document.head.appendChild(styleEl)
}

/** The stylesheet of a code blocks theme, empty for none: the fallback palette then stands in. */
async function codeBlocksCss(name) {
  if (!name) {
    return ''
  }
  const css = await loadCodeBlocksTheme(name)
  if (css === null) {
    // -> A name the admin area offers that highlight.js does not ship
    console.warn(`Unknown code blocks theme: ${name}`)
  }
  return css ?? ''
}

// INIT SITE STORE

if (typeof siteConfig !== 'undefined') {
  siteStore.$patch({
    id: siteConfig.id,
    title: siteConfig.title
  })
  applyTheme()
}

/**
 * Everything the app has to know before it can draw: which site it is on, which system flags are set,
 * and who is asking.
 *
 * The three have endpoints of their own, and are still asked separately where they change on their
 * own — the admin area saves flags, a login changes who is asking. This is the load, where all three
 * are wanted at once and none of them is known yet.
 *
 * A 404 is the one failure with an answer of its own: no site answers to this hostname, and the app
 * shows `UnknownSitePage.vue` in place of every screen. Any other failure leaves the stores at their
 * defaults and says so in the console, which is what the three calls did before: there is no
 * interface yet to put an error in front of.
 */
async function loadBootstrap() {
  try {
    const data = await API_CLIENT.get('bootstrap', {
      searchParams: { hostname: window.location.hostname },
      cache: 'no-store'
    }).json()
    // -> Before the site: `applySiteInfo` resolves the site's active locale codes against this
    siteStore.installedLocales = data.locales ?? []
    siteStore.applySiteInfo(data.site)
    flagsStore.apply(data.flags)
    authConfigStore.apply(data.auth)
    userStore.applyProfile(data.user)
  } catch (err) {
    if (err.response?.status === 404) {
      siteStore.isUnknownHost = true
      return
    }
    console.warn(`Could not load the site configuration: ${err.message}`)
  }
}

// ROUTE GUARDS

/*
  The router's hold on the progress bar, from the first guard to the end of the navigation. One hold
  however many navigations pass through on the way: a redirect starts a navigation of its own without
  the one it replaced ever reaching `afterEach`, so a hold per navigation would never all be released.
*/
let endRouterProgress = null

router.beforeEach(async (to, from) => {
  /*
    -> Into and out of a data room
    A full page load rather than a navigation: see `isDataRoomPath`. Not the first navigation of a
    document, which is the page load.
  */
  if (from.matched.length > 0 && isDataRoomPath(to.path) !== isDataRoomPath(from.path)) {
    window.location.assign(router.resolve(to).href)
    return false
  }

  commonStore.routerLoading = true
  endRouterProgress ??= pageProgress.start()

  /*
    -> Site info, system flags and the session
    One request for the three of them: none touches the database, so what they cost is the round trip,
    and a full load paid it three times over before it could draw anything. Asked once — a guest is an
    answer like any other, so this does not run again on the way to the next page.
  */
  if (
    !siteStore.isUnknownHost &&
    (!siteStore.id || !flagsStore.loaded || !userStore.profileLoaded)
  ) {
    await loadBootstrap()
  }

  /*
    -> Unknown hostname
    Nothing below has a site to work from, and the screen it would lead to is never drawn: the
    template shows the unknown site page in its place. Settled here so that no navigation redirects
    anywhere -- the login redirect for an unauthorized page is what used to leave an endlessly
    loading login screen at such a hostname -- and above, so that none asks the bootstrap again.
    English, the one locale every installation has, since there is no site to say which of the
    others it offers.
  */
  if (siteStore.isUnknownHost) {
    localeApplied = applyLocale('en')
    return true
  }

  /*
    -> Bypass Unauthorized Screen
    A site can skip the unauthorized screen for a visitor who is not logged in, sending them to sign
    in instead -- for a wiki closed to the public that screen is a dead end with a login button on it.
    Here rather than in the error page, so the screen is never drawn on the way past it. Below the
    bootstrap above, since that is where both the setting and the session come from.

    Only when nobody is logged in: somebody who IS signed in and still refused has nothing to gain
    from the login screen, and gets the error page as usual.

    Where they were refused is what the login sends them back to afterwards, in place of the site's
    and the groups' login redirects -- see `helpers/loginRedirect.js`.
  */
  if (to.path === '/_error/unauthorized') {
    // -> Only a page the reader actually reached: a direct load of the error URL has none
    const refused =
      from.matched.length > 0 && !from.path.startsWith('/_error') ? from.fullPath : null
    if (siteStore.auth.bypassUnauthorized && !userStore.authenticated) {
      return { ...loginLocation(refused), replace: true }
    }
    // -> Kept for the screen's own Login button, which is a login by choice -- see `ErrorGeneric`
    commonStore.refusedPath = refused
  }

  /*
    -> Signed in already, on the way somewhere
    A login screen given a destination, reached by somebody the server already counts as signed in,
    has nothing to ask them: they go straight on. This is how the Sign In of a lapsed-session notice
    (`sessionLost` below) ends when it was an authenticating proxy that refused, not this wiki: the
    navigation takes the reader through the identity provider and back here, still holding a good
    session. Only with a destination -- the login screen opened on purpose stays where it is.
  */
  if (to.path === '/login' && userStore.authenticated) {
    const destination = destinationOf(to.query.redirect)
    if (destination) {
      const { path, query, hash } = router.resolve(destination)
      return { path, query, hash, replace: true }
    }
  }

  /*
    -> Page extensions
    A path ending in one of the extensions the site's content is written in addresses the page
    underneath it, so `/foo/bar.md` is `/foo/bar`. The server redirects a request that reaches it, but
    a link inside a page is followed by the router alone -- which is what this is for. Below the
    bootstrap above, since that is where the site's extensions come from. A `/_` route is the app
    itself rather than a page, and is left alone as it is by the server.

    No `replace` on this redirect or the locale one below. The address being corrected never reaches
    the history anyway -- the router writes only where a navigation ends up -- and a `replace` here is
    not about that address: vue-router lets a redirect's `replace` overrule the navigation it
    redirects, so every click on a link that needed correcting overwrote the entry for the page the
    reader was on. The logo is one such link (it goes to `/` on a site whose pages all sit under a
    locale prefix), and Back then skipped the home page altogether. Left out, the redirect is a push
    or a replace according to whatever it redirects.
  */
  const isPage = isPagePath(to.path)
  const withoutExtension = isPage ? stripPageExtension(to.path, siteStore.pageExtensions) : null
  if (withoutExtension) {
    return { path: withoutExtension, query: to.query, hash: to.hash }
  }

  /*
    -> Locale prefix
    A site that brackets its URLs by locale sends a path arriving without one to its primary locale, so
    that every page has a single address. The server does this for a request that reaches it; this is
    the same rule for a link inside a page, which the router follows on its own. The prefix is the
    locale's short code -- `/fr` for `fr-FR` -- the same segment its content is filed under.
  */
  if (
    isPage &&
    siteStore.locales.forcePrefix &&
    !splitLocalePath(to.path, siteStore.localePrefixes)
  ) {
    const primary = siteStore.localeAlias(siteStore.locales.primary)
    return {
      path: `/${primary}${to.path === '/' ? '' : to.path}`,
      query: to.query,
      hash: to.hash
    }
  }

  /*
    -> Locale
    On a page, the interface speaks whatever the page is written in -- the prefix in the URL when
    there is one, and the site's PRIMARY locale when there is not, because that is what an unprefixed
    path resolves to. Falling back to the stored choice instead is what left `/` showing the English
    home page with a French interface and French in the picker, after a detour through `/fr/...`.

    It replaces the stored choice rather than shadowing it, which is what carries the switch on to a
    screen with no locale in its path: the admin area and the profile are not pages, and keep it. The
    site's primary is also the fallback for a first visit, and for a stored locale the site no longer
    offers.

    The admin area offers more than the site does: its language menu lists every INSTALLED locale,
    since what an administrator reads the admin screens in is no business of the site being
    administered -- and a locale has to be readable there to check a translation before switching it
    on anywhere. So inside it the stored choice stands as long as the locale is installed at all.
    `installedLocales` rather than the admin store's own copy, because this guard runs before the
    admin layout has mounted to fetch that one, on a reload of an admin screen above all.
  */
  const pageLocale = isPage
    ? (splitLocalePath(to.path, siteStore.localePrefixes)?.locale ?? siteStore.locales.primary)
    : null
  if (pageLocale) {
    if (pageLocale !== commonStore.desiredLocale) {
      commonStore.setLocale(pageLocale)
    }
  } else if (
    !commonStore.desiredLocale ||
    !(isAdminPath(to.path) ? siteStore.installedLocales : siteStore.locales.active).some(
      (l) => l.code === commonStore.desiredLocale
    )
  ) {
    commonStore.setLocale(siteStore.locales.primary)
  }
  localeApplied = applyLocale(commonStore.desiredLocale)

  /*
    -> Page Permissions
    Not fetched here any more: what this reader may do at a path comes back with the page itself, so
    a page view is one request rather than two. What is left is the routes that are not a page —
    dropping the last page's permissions on the way out of the page view, which takes no request at
    all. A path with no page behind it has nothing to carry them, and asks in `pages/Index.vue`.
  */
  if (!isPagePath(to.path)) {
    userStore.$patch({ pagePermissions: [] })
  }
})

// GLOBAL EVENTS HANDLERS

/*
  Where a logout goes: the provider's own logout when the strategy has one, otherwise the first group's
  logout redirect, otherwise the site's -- the server's answer, see the logout route.

  Always a full load, never a router push. Everything the app holds was fetched as the user who just
  left: the page on screen, which a guest may not be allowed to read, and every store that caches what
  this session may do. A push to the path already showing is no navigation at all, which is what left
  a reader logging out from the home page looking at the same page, still drawn for an account.
*/
EVENT_BUS.on('logout', ({ redirect } = {}) => {
  const target = redirectTargetOr(redirect)
  // -> Said once the next document has booted, since this one is about to be discarded. Not for a
  //    target that leaves the wiki, where there is nobody to say it to; a lost notice is harmless
  if (target.startsWith('/')) {
    try {
      sessionStorage.setItem(LOGOUT_NOTICE_KEY, '1')
    } catch {}
  }
  window.location.assign(target)
})

/*
  A request refused for want of a session (`boot/api.js`) while the app thinks somebody is signed in:
  the session lapsed or was revoked here, or an authenticating proxy in front of the wiki wants the
  reader to sign in again. Either way only a full navigation recovers it, and what it leads to is the
  login screen with this page as its destination -- see the guard above for the proxy's case.

  Offered rather than done. The request that failed may have been a save, and sending the editor
  away unasked would take the work in it with them; the notice stays until it is acted on or closed,
  and is not raised a second time while it is on screen, however many requests fail behind it.
  Nothing for a guest, to whom a 401 is an ordinary answer the caller already reports.
*/
EVENT_BUS.on('sessionLost', () => {
  if (!userStore.authenticated || route.path === '/login') {
    return
  }
  const message = i18n.t('auth.sessionLost')
  if (notificationQueue.some((n) => n.message === message)) {
    return
  }
  notify({
    type: 'warning',
    icon: 'mdi:account-clock',
    message,
    caption: i18n.t('auth.sessionLostHint'),
    timeout: 0,
    action: {
      label: i18n.t('auth.sessionLostSignIn'),
      handler: () => {
        window.location.assign(router.resolve(loginLocation(route.fullPath)).href)
      }
    }
  })
})

EVENT_BUS.on('applyTheme', () => {
  applyTheme()
})

/*
  A request the server refused because of the site's maintenance mode (`boot/api.js` reads its
  header). The mode was switched on while this reader had the app open, or was changed: what it is
  now is what the refusal named, so the app follows it -- the maintenance page for a closed site, the
  banner for a read-only one -- without asking again. The page permissions already loaded still say
  what they said, which is harmless: anything they offer is refused the same way.
*/
EVENT_BUS.on('maintenanceRefusal', (mode) => {
  siteStore.$patch({ maintenance: { mode, isBypassed: false } })
})

/**
 * Report a logout the previous document made, if it made one.
 *
 * Runs on the first navigation of a fresh document, which is before the locale strings have arrived:
 * the guard starts that fetch and does not wait for it. A notice takes its message as a plain string,
 * so one translated any earlier would show the bare key for as long as it is on screen.
 */
async function showLogoutNotice() {
  let pending = false
  try {
    pending = sessionStorage.getItem(LOGOUT_NOTICE_KEY) === '1'
    sessionStorage.removeItem(LOGOUT_NOTICE_KEY)
  } catch {}
  if (pending) {
    await localeApplied
    notify({
      type: 'positive',
      icon: 'mdi:logout',
      message: i18n.t('auth.logoutSuccess')
    })
  }
}

// LOADER

router.afterEach(() => {
  if (!state.isInitialized) {
    state.isInitialized = true
    applyTheme()
    document.querySelector('.init-loading').remove()
    showLogoutNotice()
  }
  commonStore.routerLoading = false
  endRouterProgress?.()
  endRouterProgress = null
})

// -> A guard that threw, or a route component that failed to load, never reaches `afterEach`
router.onError(() => {
  endRouterProgress?.()
  endRouterProgress = null
})
</script>
