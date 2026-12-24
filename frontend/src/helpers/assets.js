import { splitLocalePath } from './pagePaths'

/**
 * How a page's source points at an uploaded file.
 *
 * From the site root, so that the path says where the file is rather than where it is being written
 * about: a page that later moves to another folder keeps pointing at the same picture, which a path
 * relative to the page's own folder would not.
 *
 * The renderer resolves it to the `/_files/` URL this server answers, at render time -- see `fileSrc`
 * and, for a file inserted as a link, `fileHref` in `renderers/shared.js` -- so what is stored is a
 * path anybody can read rather than the shape
 * this instance happens to serve files under. That resolution also accepts a path relative to the
 * page, which is what markdown written for a repository uses, so imported content keeps working; this
 * is only about what the wiki's own editors write.
 *
 * A path exists once per locale, so a file outside the site's primary locale is written with its
 * locale in front, as a link to a page is. Without it the path reaches the primary locale's file of
 * that name, wherever there is one.
 *
 * @param {string} localePrefix `siteStore.assetLocalePrefix(locale)`, for the locale the file is in.
 * @param {string} folderPath Folder the asset sits in, slash-separated, empty at the site root.
 * @param {string} fileName The asset's stored file name.
 * @returns {string} A path from the site root, e.g. `/media/photo.png` or `/ja/media/photo.png`.
 */
export function assetPath(localePrefix, folderPath, fileName) {
  return `${localePrefix}${folderPath ? `/${folderPath}` : ''}/${fileName}`
}

/**
 * Which folder a file pasted or dropped into the editor is filed in.
 *
 * The site's `uploads.pastedDestination` decides, and it has three forms — see the setting in the admin
 * area's General section:
 *
 * - **empty**: the page's own folder, so a screenshot sits beside the page that shows it.
 * - **relative** (`assets`): a folder under the page's own, per page.
 * - **absolute** (`/media/uploads`): from the site root, so every page's pasted files land together.
 *
 * The leading slash is the whole of what separates the last two, which is why the setting keeps one.
 * `/` alone is therefore the site root, and is a different answer from empty.
 *
 * Nothing here checks that the folder exists: the upload creates what it needs. `.` and `..` segments
 * are dropped rather than followed — in a wiki tree they name a literal folder, never a parent — which
 * matches what the upload route does with whatever it is sent.
 *
 * @param {string} destination The site's `uploads.pastedDestination`.
 * @param {string} pageFolderPath The folder the page being edited is in, empty at the site root.
 * @returns {string} A folder path from the site root, empty for the root itself.
 */
export function pastedAssetFolder(destination, pageFolderPath) {
  const configured = (destination ?? '').trim()
  const base = configured.startsWith('/') ? '' : (pageFolderPath ?? '')
  return [base, configured]
    .join('/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('/')
}

/** Where uploaded files are served from — `backend/controllers/files.ts`. */
export const FILES_PREFIX = '/_files/'

/**
 * Where an uploaded file actually loads from.
 *
 * The other half of the pair: `assetPath` is what a page's source stores and this is what it resolves
 * to, so anything handing a file straight to a browser -- a link to copy, an `<img>` built outside the
 * renderer -- uses this one. Writing it into a page instead would nail the content to the shape this
 * server happens to serve files under.
 *
 * @param {string} localePrefix `siteStore.assetLocalePrefix(locale)`, for the locale the file is in.
 * @param {string} folderPath Folder the asset sits in, slash-separated, empty at the site root.
 * @param {string} fileName The asset's stored file name.
 * @returns {string} A root-relative URL, e.g. `/_files/media/photo.png`.
 */
export function assetUrl(localePrefix, folderPath, fileName) {
  return `${FILES_PREFIX}${assetPath(localePrefix, folderPath, fileName).slice(1)}`
}

/**
 * The folder a file's URL points into, for the file manager to open on -- so that picking another
 * file starts beside the one being replaced.
 *
 * @param {?string} url As `assetUrl` writes one.
 * @param {Map<string, string>} localePrefixes `siteStore.localePrefixes`.
 * @returns {{ folderPath: ?string, locale: ?string }} A null folder for anything that is not one of
 *   this wiki's files, and empty for the site root. A null locale where the URL names none, which
 *   leaves the manager on its own default.
 */
export function assetFolderOf(url, localePrefixes) {
  const text = String(url ?? '').trim()
  if (!text.startsWith(FILES_PREFIX)) {
    return { folderPath: null, locale: null }
  }
  let path
  try {
    path = decodeURIComponent(text.slice(FILES_PREFIX.length).split(/[?#]/)[0])
  } catch {
    // -> A stray `%` that is not an escape: not a path this can say anything about
    return { folderPath: null, locale: null }
  }
  const split = splitLocalePath(`/${path}`, localePrefixes)
  return {
    folderPath: (split ? split.path.slice(1) : path).split('/').slice(0, -1).join('/'),
    locale: split?.locale ?? null
  }
}

/**
 * Where an uploaded file's bytes come from when it is addressed by ID rather than by path.
 *
 * The API's own download route, which `/_api` fronts and the session cookie authenticates -- so it
 * can be handed straight to an `<img>`. Preferred over `assetUrl` wherever the ID is in hand: it goes
 * on naming the same file when that is renamed or moved.
 *
 * @param {string} siteId UUID of the site the asset belongs to.
 * @param {string} assetId UUID of the asset.
 * @returns {string} A root-relative URL.
 */
export function assetContentUrl(siteId, assetId) {
  return `/_api/sites/${siteId}/assets/${assetId}/content`
}

/**
 * Whether a file is one a `file` block prop's `accept` list lets an author pick.
 *
 * The list is written as HTML's `accept` attribute is: comma-separated MIME types
 * (`application/pdf`), whole kinds (`image/*`) and extensions (`.cast`). An extension is matched
 * against the file's name rather than its type, which is what it is for -- a format with no registered
 * MIME type is stored as whatever the uploading browser called it. An empty or absent list takes
 * any file.
 *
 * @param {?string} accept The prop's `accept`.
 * @param {{ mimeType?: string, fileName?: string }} file An asset as the file manager lists it.
 * @returns {boolean}
 */
export function fileAccepted(accept, { mimeType, fileName }) {
  const tokens = String(accept ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
  if (tokens.length < 1) {
    return true
  }
  const type = String(mimeType ?? '').toLowerCase()
  const name = String(fileName ?? '').toLowerCase()
  return tokens.some((token) => {
    if (token.startsWith('.')) {
      return name.endsWith(token)
    }
    return token.endsWith('/*') ? type.startsWith(token.slice(0, -1)) : type === token
  })
}
