/**
 * The colors a page icon may be drawn in, keyed by the Tailwind palette name stored on the page
 * (`iconColor`, mirrored by `PAGE_ICON_COLORS` in `backend/models/pages.ts`). Of the greys only
 * `slate` and `gray` are offered.
 *
 * The class names are written out in full rather than assembled from the key, because Tailwind only
 * emits a utility it can find as literal text in a source file — `text-${color}-500` would build and
 * then draw nothing. `text` is for the icon itself, a step lighter on a dark surface; `swatch` is the
 * dot the picker shows beside each name; `banner` is a banner's text and faint background, the
 * text dark enough in the light theme (and light enough in the dark one) to be read over that tint.
 */
export const PAGE_ICON_COLORS = {
  red: {
    text: 'text-red-500 dark:text-red-400',
    swatch: 'bg-red-500',
    banner: 'bg-red-500/10 text-red-800 dark:text-red-300'
  },
  orange: {
    text: 'text-orange-500 dark:text-orange-400',
    swatch: 'bg-orange-500',
    banner: 'bg-orange-500/10 text-orange-800 dark:text-orange-300'
  },
  amber: {
    text: 'text-amber-500 dark:text-amber-400',
    swatch: 'bg-amber-500',
    banner: 'bg-amber-500/10 text-amber-800 dark:text-amber-300'
  },
  yellow: {
    text: 'text-yellow-500 dark:text-yellow-400',
    swatch: 'bg-yellow-500',
    banner: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-300'
  },
  lime: {
    text: 'text-lime-500 dark:text-lime-400',
    swatch: 'bg-lime-500',
    banner: 'bg-lime-500/10 text-lime-800 dark:text-lime-300'
  },
  green: {
    text: 'text-green-500 dark:text-green-400',
    swatch: 'bg-green-500',
    banner: 'bg-green-500/10 text-green-800 dark:text-green-300'
  },
  emerald: {
    text: 'text-emerald-500 dark:text-emerald-400',
    swatch: 'bg-emerald-500',
    banner: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
  },
  teal: {
    text: 'text-teal-500 dark:text-teal-400',
    swatch: 'bg-teal-500',
    banner: 'bg-teal-500/10 text-teal-800 dark:text-teal-300'
  },
  cyan: {
    text: 'text-cyan-500 dark:text-cyan-400',
    swatch: 'bg-cyan-500',
    banner: 'bg-cyan-500/10 text-cyan-800 dark:text-cyan-300'
  },
  sky: {
    text: 'text-sky-500 dark:text-sky-400',
    swatch: 'bg-sky-500',
    banner: 'bg-sky-500/10 text-sky-800 dark:text-sky-300'
  },
  blue: {
    text: 'text-blue-500 dark:text-blue-400',
    swatch: 'bg-blue-500',
    banner: 'bg-blue-500/10 text-blue-800 dark:text-blue-300'
  },
  indigo: {
    text: 'text-indigo-500 dark:text-indigo-400',
    swatch: 'bg-indigo-500',
    banner: 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-300'
  },
  violet: {
    text: 'text-violet-500 dark:text-violet-400',
    swatch: 'bg-violet-500',
    banner: 'bg-violet-500/10 text-violet-800 dark:text-violet-300'
  },
  purple: {
    text: 'text-purple-500 dark:text-purple-400',
    swatch: 'bg-purple-500',
    banner: 'bg-purple-500/10 text-purple-800 dark:text-purple-300'
  },
  fuchsia: {
    text: 'text-fuchsia-500 dark:text-fuchsia-400',
    swatch: 'bg-fuchsia-500',
    banner: 'bg-fuchsia-500/10 text-fuchsia-800 dark:text-fuchsia-300'
  },
  pink: {
    text: 'text-pink-500 dark:text-pink-400',
    swatch: 'bg-pink-500',
    banner: 'bg-pink-500/10 text-pink-800 dark:text-pink-300'
  },
  rose: {
    text: 'text-rose-500 dark:text-rose-400',
    swatch: 'bg-rose-500',
    banner: 'bg-rose-500/10 text-rose-800 dark:text-rose-300'
  },
  slate: {
    text: 'text-slate-500 dark:text-slate-400',
    swatch: 'bg-slate-500',
    banner: 'bg-slate-500/10 text-slate-800 dark:text-slate-300'
  },
  gray: {
    text: 'text-gray-500 dark:text-gray-400',
    swatch: 'bg-gray-500',
    banner: 'bg-gray-500/10 text-gray-800 dark:text-gray-300'
  }
}

/**
 * The class a page icon is drawn with: its own color, or the site's primary color when it has none.
 *
 * Only an icon that paints with `currentColor` takes it — a multicolor Iconify icon keeps its own
 * colors, and an `img:` icon is a picture.
 *
 * @param {string} color The page's `iconColor`.
 * @returns {string}
 */
export function pageIconColorClass(color) {
  return PAGE_ICON_COLORS[color]?.text ?? 'text-primary'
}

/**
 * The page's color as a CSS value, for what is drawn in it other than through a class — the tint in
 * the page header (`--page-header-tint` in `css/_page-chrome.scss`). Null for a page with none.
 *
 * A variable reference may be assembled where a class name may not: Tailwind emits the theme variable
 * `--color-<name>-500` because the `text-<name>-500` utility above uses it.
 *
 * @param {string} color The page's `iconColor`.
 * @returns {string|null}
 */
export function pageIconColorValue(color) {
  return PAGE_ICON_COLORS[color] ? `var(--color-${color}-500)` : null
}

/**
 * The page's color as a palette token, for a component that fills a surface with it through its
 * `color` prop (`w-avatar` behind a white icon): its own color, or the site's primary color when it
 * has none. The 500 step in both themes, since it is a background under white rather than ink on the
 * page.
 *
 * @param {string} color The page's `iconColor`.
 * @returns {string}
 */
export function pageIconColorToken(color) {
  return PAGE_ICON_COLORS[color] ? `${color}-500` : 'primary'
}

/**
 * The classes a banner is drawn with, or anything else in a banner's color.
 *
 * @param {string} color The banner's `color`.
 * @returns {string}
 */
export function bannerColorClass(color) {
  return (PAGE_ICON_COLORS[color] ?? PAGE_ICON_COLORS.blue).banner
}
