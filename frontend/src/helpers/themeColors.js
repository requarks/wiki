/**
 * What the theme's colors come to: the ink that reads on a color, how well a pair reads, and what each
 * color an administrator left on automatic is drawn as. Shared by what applies the theme (`App.vue`,
 * `stores/site.js`) and by the theme screen, whose swatches and preview have to say the same thing.
 */

import { mapValues } from 'es-toolkit/object'

const BLACK = '#000000'
const WHITE = '#ffffff'

/** The contrast WCAG AA asks of text of ordinary size. */
export const MIN_TEXT_CONTRAST = 4.5

/** What a page is drawn on in each theme: white, and `$dark-6` (`css/_theme.scss`). */
export const PAGE_BACKGROUND = { light: '#ffffff', dark: '#070a0d' }

/** Below this, a shape in the page's own color cannot be told from the sidebar it is cut out of. */
const MIN_NOTCH_CONTRAST = 1.5

/**
 * The red, green and blue of a color, 0 to 255.
 *
 * Any form the API's `hexcolor` format accepts -- `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. Alpha is
 * ignored, since what shows through is not known here.
 */
function channelsOf(hex) {
  const digits = hex.slice(1)
  const pairs = digits.length < 6 ? [...digits].map((digit) => digit + digit) : digits.match(/../g)
  return pairs.slice(0, 3).map((pair) => Number.parseInt(pair, 16))
}

/** The relative luminance of a color, as WCAG defines it: 0 for black, 1 for white. */
function luminance(hex) {
  const [r, g, b] = channelsOf(hex).map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The contrast ratio between two colors, from 1 (the same) to 21 (black on white). */
export function contrastRatio(a, b) {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (light + 0.05) / (dark + 0.05)
}

/** Black or white, whichever contrasts better with `surface`. Always at least 4.5:1. */
export function readableInk(surface) {
  return contrastRatio(surface, WHITE) >= contrastRatio(surface, BLACK) ? WHITE : BLACK
}

/** Whether `ink` is the lighter of the two, which is what decides how the surface may be shaded. */
export function isLightInk(ink, surface) {
  return luminance(ink) >= luminance(surface)
}

/** `amount` (0 to 1) of `color`, the rest `other`: CSS's `color-mix(in srgb, …)`, as a hex color. */
function mix(color, amount, other) {
  const others = channelsOf(other)
  return (
    '#' +
    channelsOf(color)
      .map((value, i) => Math.round(value * amount + others[i] * (1 - amount)))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
  )
}

/** What the header's text and icons are drawn in. */
export function headerInk(theme) {
  return theme.colorHeaderText ?? readableInk(theme.colorHeader)
}

/** What the sidebar's text and icons are drawn in. */
export function sidebarInk(theme) {
  return theme.colorSidebarText ?? readableInk(theme.colorSidebar)
}

/**
 * What the sidebar's bands are shaded towards. Under light ink, black, and white for what is raised out
 * of it. Under dark ink every step darkens, since there is nothing lighter than a white sidebar, and by
 * half as much, since each one takes contrast away from the text.
 *
 * @param {string} sidebar The sidebar's color as CSS, for where it is not the theme's own.
 */
export function sidebarShades(theme, sidebar = theme.colorSidebar) {
  if (isLightInk(sidebarInk(theme), theme.colorSidebar)) {
    return { shade: 'black', lift: 'white' }
  }
  const soft = `color-mix(in srgb, ${sidebar} 50%, black)`
  return { shade: soft, lift: soft }
}

/**
 * Whether the header's action icons keep colors of their own. Only on the white-inked header those were
 * picked for: amber on a white bar can hardly be seen, and a site that chose a text color chose it for
 * the icons too.
 */
export function hasColoredHeaderIcons(theme) {
  return !theme.colorHeaderText && headerInk(theme) === WHITE
}

/**
 * The color of the notch marking the current page in the sidebar, where it cannot be the page's own:
 * the sidebar's ink, on a sidebar too close to `page` for a piece missing from it to show. Null
 * otherwise.
 */
export function sidebarNotch(theme, page) {
  return contrastRatio(theme.colorSidebar, page) < MIN_NOTCH_CONTRAST ? sidebarInk(theme) : null
}

/**
 * The colors page content is drawn in, in the light or the dark theme. What is automatic follows
 * `css/_page-contents.scss`, where the same defaults are what a color left unset falls back to.
 */
export function contentColors(theme, isDark) {
  // -> `--color-primary-light`, which the dark theme draws the brand color as
  const brand = isDark ? mix(theme.colorPrimary, 0.6, WHITE) : theme.colorPrimary
  const [link, heading, tableHeader] = isDark
    ? [theme.colorLinkDark, theme.colorHeadingDark, theme.colorTableHeaderDark]
    : [theme.colorLink, theme.colorHeading, theme.colorTableHeader]
  return {
    link: link ?? brand,
    heading: heading ?? brand,
    tableHeader: tableHeader ?? (isDark ? '#1e232a' : '#292f39')
  }
}

/**
 * What goes with a table header color somebody picked: the ink on it, and the far end of the grade
 * across it, which runs away from the ink so that the text reads at least as well there.
 */
export function tableHeaderShades(color) {
  const ink = readableInk(color)
  return { ink, grade: mix(color, 0.8, ink === WHITE ? BLACK : WHITE) }
}

/** The status colors of a site that picked none, which are the admin area's on every site. */
export const STATUS_COLORS = { positive: '#02c39a', negative: '#f03a47' }

/**
 * The colors picked for what frames a page -- its header, the breadcrumbs over it and the footer -- in
 * the light or the dark theme, with the ink that goes on each. Null where the site picked none, and the
 * stylesheets' own apply.
 */
export function chromeColors(theme, isDark) {
  const [pageHeader, footer, footerText] = isDark
    ? [theme.colorPageHeaderDark, theme.colorFooterDark, theme.colorFooterTextDark]
    : [theme.colorPageHeader, theme.colorFooter, theme.colorFooterText]
  return {
    pageHeader: pageHeader ?? null,
    pageHeaderInk: pageHeader ? readableInk(pageHeader) : null,
    footer: footer ?? null,
    footerInk: footerText ?? (footer ? readableInk(footer) : null)
  }
}

/*
  What those come to on a site that picked none, as opaque colors: the middle of the page header's
  gradient in `css/_page-chrome.scss`, and the footer as `FooterNav.vue` draws it.
*/
const CHROME_DEFAULTS = {
  light: {
    pageHeader: '#f7f7f7',
    pageHeaderInk: '#424242',
    footer: '#eeeeee',
    footerInk: '#616161'
  },
  dark: { pageHeader: '#1a1f26', pageHeaderInk: '#ffffff', footer: '#161b22', footerInk: '#73767a' }
}

/** The colors a page is framed in, picked or not: `chromeColors` with the defaults filled in. */
export function shownChrome(theme, isDark) {
  const defaults = CHROME_DEFAULTS[isDark ? 'dark' : 'light']
  return mapValues(chromeColors(theme, isDark), (color, name) => color ?? defaults[name])
}
