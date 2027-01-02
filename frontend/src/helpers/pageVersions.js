import { fileSave } from 'browser-fs-access'
import { omitBy, pick } from 'es-toolkit/object'

import { MarkdownRenderer } from '@/renderers/markdown'

/**
 * What a recorded page version is, to the two screens that show one.
 *
 * The history overlay and the version view both have to answer the same questions about a version --
 * what format was it written in, what does its source save as, what HTML does it become, and what
 * does a new page branched off it start with -- and they used to answer them separately. The format question alone is asked six times between them
 * (colouring a diff, two renders, two downloads, a restore), so it lives here once.
 *
 * Nothing here touches a store or the i18n catalogue, which is what keeps it a helper: a caller
 * supplies the renderer config it already holds, and reports failures in its own words.
 */

/** What a version's source is saved as, by the format it was written in. */
const FILE_TYPES = {
  markdown: { ext: 'md', mime: 'text/markdown' },
  adoc: { ext: 'adoc', mime: 'text/asciidoc' },
  /*
    A drawing is a JSON document, but `.excalidraw` is what names it everywhere outside this wiki --
    it is what Excalidraw itself writes and what opens one again. The same reasoning as
    `PAGE_FILE_EXTENSIONS` on the server, which is where a drawing lands when a storage target writes
    the tree out as files.
  */
  excalidraw: { ext: 'excalidraw', mime: 'application/json' },
  html: { ext: 'html', mime: 'text/html' }
}

/** For a format nothing here knows: plain text saves and reads as itself. */
const FALLBACK_TYPE = { ext: 'txt', mime: 'text/plain' }

/**
 * The format a version was written in -- which decides how it colours, how it renders and what it
 * downloads as.
 *
 * Read off the VERSION and never off the page it belongs to: a page converted from markdown to HTML
 * since is still a markdown version, and asking the page would render it as the wrong thing.
 *
 * `meta.contentType` is what `pageHistory.record` writes for every version, so the rest is belt and
 * braces for a row that somehow lacks it.
 *
 * @param {object} version A version as the API returns one.
 * @returns {string} `markdown`, `html`, or whatever the version claims.
 */
export function versionContentType(version) {
  return version?.meta?.contentType || version?.meta?.editor || 'markdown'
}

/**
 * Save a version's source to a file the reader picks.
 *
 * Named for the page and the moment -- `notes-2026-09-07-03-30-38.md` -- because a folder of
 * `page.md` files says nothing about which page or which version each one is.
 *
 * @param {object} version A version WITH its `content`; the history list alone does not carry it.
 * @returns {Promise<boolean>} True once written, false if the reader dismissed the picker. Anything
 *   that actually went wrong is thrown, for the caller to report in its own words.
 */
export async function saveVersionSource(version) {
  const type = FILE_TYPES[versionContentType(version)] ?? FALLBACK_TYPE
  const name = version.path?.split('/').at(-1) || 'page'
  const stamp = (version.versionDate ?? '').slice(0, 19).replace(/[:T]/g, '-')
  try {
    /*
      A bare MIME type, with no `;charset=` on it: the save picker uses this as an `accept` key and
      rejects a type carrying parameters outright. Nothing is lost by dropping it -- a Blob built from
      a JS string is UTF-8 already.
    */
    await fileSave(new Blob([version.content ?? ''], { type: type.mime }), {
      fileName: `${name}-${stamp}.${type.ext}`,
      extensions: [`.${type.ext}`]
    })
    return true
  } catch (err) {
    // -> Dismissing the file picker is not a failure, and nothing should be said about it
    if (err.name === 'AbortError') {
      return false
    }
    throw err
  }
}

/**
 * A version's source as the HTML a page stores. A version records the source it held and not the
 * render, so there is nothing stored to use instead.
 *
 * @param {object} version A version WITH its `content`.
 * @param {object} options See `renderPageSource`.
 * @returns {Promise<string>} See `renderPageSource`, UNSANITIZED included.
 */
export function renderVersionSource(version, options) {
  return renderPageSource(version?.content ?? '', versionContentType(version), options)
}

/**
 * A page's source as the HTML the page stores, for a screen that has the source and no editor open on
 * it: a version being shown or restored, a suggested edit being approved.
 *
 * Produced on this side for the same reason every save produces it here: the markdown pipeline is a
 * frontend one, and the server would otherwise have to drive a headless browser.
 *
 * The config is passed IN rather than read from `stores/editor` here, because no other helper in this
 * directory reaches for a store and this is not the file to start in. The caller has it already, and
 * has to make sure it is loaded (`editorStore.fetchConfigs()`) before asking.
 *
 * Asynchronous because all but one of the pipelines is: Asciidoctor's `convert` returns a promise and
 * so does drawing an Excalidraw scene, and both are reached through a dynamic import so that a reader
 * looking at the history of a markdown page downloads neither.
 *
 * @param {string} content The source.
 * @param {string} contentType The format it is written in, as the page's `contentType` column says.
 * @param {object} options
 * @param {object} options.markdownConfig `editorStore.editors.markdown` — per-site renderer settings
 *   (line breaks, typographer, …).
 * @param {object} [options.asciidocConfig] `editorStore.editors.asciidoc`, for a version written in
 *   that syntax.
 * @param {string} options.pagePath The page this HTML is FOR, which is what a relative image in it
 *   resolves against. Not always the version's own `path`: content being restored onto a page that
 *   has since moved belongs to where that page is now.
 * @param {string[]} options.pageExtensions The site's page extensions, which tell a link to a page from
 *   one to a file -- see `fileHref`.
 * @returns {Promise<string>} The HTML, or the source unchanged for a format this does not render.
 *   UNSANITIZED either way: a version's source is whatever its author typed, so anything putting this
 *   on screen runs it through `sanitizeRender` first (`PageVersion.vue`). Sending it to the server to
 *   save, as a restore does, needs nothing more -- the server sanitizes every render it stores.
 */
export async function renderPageSource(
  content,
  contentType,
  { markdownConfig, asciidocConfig, pagePath, pageExtensions }
) {
  switch (contentType) {
    case 'markdown':
      return new MarkdownRenderer(markdownConfig ?? {}).render(content, {
        pagePath,
        pageExtensions
      })
    case 'adoc': {
      const { AsciidocRenderer } = await import('@/renderers/asciidoc')
      return new AsciidocRenderer(asciidocConfig ?? {}).render(content, {
        pagePath,
        pageExtensions
      })
    }
    case 'excalidraw': {
      /*
        The drawing as it was, rather than the JSON that describes it -- which is what the default
        below would show, and is unreadable. Excalidraw is a large thing to fetch for a history
        screen, so it is dynamically imported like the AsciiDoc pipeline above: a reader looking
        through the history of a page that is not a drawing never downloads it.
      */
      const { exportSceneSvg, parseScene } = await import('@/editor/excalidraw')
      return exportSceneSvg(parseScene(content))
    }
    default:
      return content
  }
}

/**
 * A version's page properties, in the shape `POST /pages` takes them.
 *
 * What branching from a version needs, and the reason it needs a translation: a version's `meta` is
 * the stored ROW minus the columns it has of its own (`pageHistory.record`), so the display options
 * are inside a `config` blob and the per-page scripts inside a `scripts` one, under the names the
 * columns use. `PageInput` is flat and spells the scripts differently. Both screens that branch were
 * carrying four fields by hand and dropping the rest.
 *
 * Two page properties are deliberately not among them. `alias` is unique across the site, so a
 * branch carrying the source's would be refused with a 409 nobody asked for; and a version records
 * `localeGroupId` -- the translation set the page was in -- which is not something a new page joins
 * by stating it, and whose set already holds a page for this locale anyway. Both are left for the
 * author to fill in on the new page.
 *
 * A key the version has no answer for is left out rather than defaulted here, so that `createPage`
 * applies its own default -- which is what a version recorded before a field existed should get.
 *
 * @param {object} version A version as the API returns one; `content` is not needed.
 * @returns {object} Page properties, ready to spread into a create payload.
 */
export function versionPageProps(version) {
  const meta = version?.meta ?? {}
  const config = meta.config ?? {}
  const scripts = meta.scripts ?? {}
  return omitBy(
    {
      description: meta.description,
      icon: meta.icon,
      iconColor: config.iconColor,
      tags: meta.tags,
      /*
        Narrowed to a relation's own fields, as `pageLoad` does with the live page's: `relations` is
        stored as JSON, so anything an older shape left in one would otherwise be written back out.
      */
      relations: (meta.relations ?? []).map((r) =>
        pick(r, ['id', 'position', 'label', 'caption', 'icon', 'target'])
      ),
      /*
        The state and its dates travel together or not at all -- a `scheduled` page with neither date
        is refused, which is why this used to be downgraded to a draft rather than carried.
      */
      publishState: meta.publishState,
      publishStartDate: meta.publishStartDate,
      publishEndDate: meta.publishEndDate,
      isBrowsable: meta.isBrowsable,
      isSearchable: meta.isSearchable,
      // -> A branch off a protected page is protected too, rather than being an unlocked copy of a
      //    body somebody chose to put a password on
      password: meta.password,
      allowComments: config.allowComments,
      allowContributions: config.allowContributions,
      allowGlossaryLinks: config.allowGlossaryLinks,
      allowRatings: config.allowRatings,
      showLastEditedBy: config.showLastEditedBy,
      showSidebar: config.showSidebar,
      showTags: config.showTags,
      showToc: config.showToc,
      tocDepth: config.tocDepth,
      /*
        Writing either one needs a permission (`write:scripts`, `write:styles`), and `buildScripts`
        drops what the author may not write rather than refusing the page -- so a branch made by
        somebody without them simply arrives without them.
      */
      scriptJsLoad: scripts.jsLoad,
      scriptJsUnload: scripts.jsUnload,
      scriptCss: scripts.css
    },
    (v) => v === undefined || v === null
  )
}

/**
 * What a restore can put back from a version, keyed as the live page's API answer keys them, so the
 * two compare directly and `PageVersionRestoreDialog` can tell which parts a version would change.
 *
 * The source, the scripts and the CSS, and nothing else. The title, tags and other settings stay as
 * the page has them now: restoring those would quietly undo everything done since, and a reader
 * asking for an old version back is asking for what the page SAID and DID. The scripts and the CSS
 * are part of that, since a script change that broke the page is exactly the kind of thing somebody
 * reaches for the history to undo.
 *
 * The keys inside `meta.scripts` may be absent, since the page's column defaults to `{}`, and read as
 * empty. `meta.scripts` itself may be absent too: the importers write a version's `meta` with only
 * what the source had to say (`models/import*.ts`), and no source records per-page scripts. Such a
 * version does not know what the scripts were, which is not the same as knowing there were none, so
 * the three script parts come back `null` and are not offered -- restoring them as empty would delete
 * whatever the page has gained since.
 *
 * @param {object} version A version WITH its `content` and `meta`.
 * @returns {{ content: string, scriptJsLoad: ?string, scriptJsUnload: ?string, scriptCss: ?string }}
 */
export function versionParts(version) {
  const scripts = version.meta?.scripts
  return {
    content: version.content ?? '',
    scriptJsLoad: scripts ? (scripts.jsLoad ?? '') : null,
    scriptJsUnload: scripts ? (scripts.jsUnload ?? '') : null,
    scriptCss: scripts ? (scripts.css ?? '') : null
  }
}

/**
 * The PATCH body that puts the chosen parts of a version back on its page.
 *
 * The scripts and the CSS go up as the editor sends them. The server keeps the page's own value for
 * either one the caller may not write (`buildScripts`), which is why the dialog does not offer them to
 * such a caller in the first place: the save would answer success and change nothing.
 *
 * @param {object} version A version WITH its `content` and `meta`.
 * @param {{ content?: boolean, scripts?: boolean, styles?: boolean }} parts What to restore.
 * @param {() => Promise<string>} renderContent Produces the HTML for the version's source, for where
 *   it is going. Only called when the content is being restored.
 * @returns {Promise<object>} The fields to send, without `reasonForChange`.
 */
export async function versionRestorePatch(version, parts, renderContent) {
  const was = versionParts(version)
  return {
    ...(parts.content && { content: was.content, render: await renderContent() }),
    ...(parts.scripts && { scriptJsLoad: was.scriptJsLoad, scriptJsUnload: was.scriptJsUnload }),
    ...(parts.styles && { scriptCss: was.scriptCss })
  }
}
