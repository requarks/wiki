/**
 * What an `<iconify-icon>` may say: the reference it names, and the size it is drawn at.
 *
 * Shared by the sanitizer (`helpers/sanitizeRender.ts`), the icons model and the renderer, so that
 * the reference a page is allowed to keep is exactly the one the server knows how to resolve. Like the
 * sanitizer, which the frontend imports straight out of the backend, this imports nothing.
 */

/** Iconify prefixes and icon names are lowercase, dash-separated words. */
export const ICON_PREFIX_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const ICON_NAME_PATTERN = /^[a-z0-9]+(?:[-.][a-z0-9]+)*$/

/**
 * Split a `prefix:name` reference, or null when it is not one.
 *
 * Read leniently -- surrounding whitespace and capitals are not what make a reference wrong -- and
 * handed back in its one spelling, lowercase.
 */
export function parseIconRef(ref: string): { prefix: string; name: string } | null {
  const [prefix, name, ...rest] = `${ref}`.trim().toLowerCase().split(':')
  if (!prefix || !name || rest.length > 0) {
    return null
  }
  return ICON_PREFIX_PATTERN.test(prefix) && ICON_NAME_PATTERN.test(name) ? { prefix, name } : null
}

/**
 * An `<iconify-icon>` size as the author wrote it, or `undefined` when it is not one.
 *
 * A number with an optional unit, or one of the keywords Iconify's `iconToSVG` understands. Anything
 * else is dropped rather than passed on: it could not size an icon anyway, and it ends up in markup at
 * both ends -- the `<svg>` the server inlines, and the element's shadow root, which joins it in
 * unescaped.
 */
export function iconSize(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return /^(?:\d*\.?\d+(?:[a-z]{1,4}|%)?|auto|unset|none)$/i.test(trimmed) ? trimmed : undefined
}
