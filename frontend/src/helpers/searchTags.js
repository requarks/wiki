/**
 * How a tag is written in a search: `#api`, or `#"Getting Started"` for one holding a space.
 *
 * Shared by the search page, which reads the tags back out of the query, and the header field, which
 * writes the popular ones into it -- a tag written one way and read another is a search for something
 * else, and `#Getting Started` was the tag `Getting` beside the word `Started`.
 */

/** The characters a tag may hold (`helpers/tags.js`) less the space, which ends an unquoted tag. */
const BARE_TAG = String.raw`[\p{L}\p{M}\p{N}._-]+`

const BARE_TAG_RGX = new RegExp(`^${BARE_TAG}$`, 'u')

/**
 * A quoted tag, a bare one, or a quoted phrase. The phrase is matched so that it is stepped over: a
 * `#` inside one is text to look for.
 */
const TOKEN_RGX = new RegExp(`#"([^"]+)"|#(${BARE_TAG})|"[^"]*"`, 'gu')

/** A tag as it is written in a query. */
export function searchTagToken(tag) {
  return BARE_TAG_RGX.test(tag) ? `#${tag}` : `#"${tag}"`
}

/** The tags named in a query, in the order they appear. */
export function tagsInQuery(query) {
  const tags = Array.from((query ?? '').matchAll(TOKEN_RGX))
    .map(([, quoted, bare]) => quoted ?? bare)
    .filter(Boolean)
  return [...new Set(tags)]
}

/**
 * The query without the tags `drop` says to take out.
 *
 * Token by token rather than `replaceAll('#' + tag)`, which also took the front off every longer tag
 * starting with the same letters -- removing `#api` turned `#api-v2` into the search term `-v2`.
 */
export function withoutTags(query, drop = () => true) {
  return (query ?? '')
    .replace(TOKEN_RGX, (token, quoted, bare) => {
      const tag = quoted ?? bare
      return tag && drop(tag) ? '' : token
    })
    .replaceAll(/\s\s+/g, ' ')
    .trim()
}
