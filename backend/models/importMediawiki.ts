import { pageHistory as pageHistoryTable } from '../db/schema.ts'
import {
  categoryTag,
  collectMediawikiRefs,
  mediawikiToHtml,
  newMediawikiLosses,
  type MediawikiConversion,
  type MediawikiLosses,
  type MediawikiResolver,
  type MediawikiSite
} from '../helpers/mediawikiSyntax.ts'
import { htmlToMarkdown, type ConversionLosses } from '../helpers/htmlToMarkdown.ts'
import { CustomError } from '../helpers/common.ts'
import { sanitizeFileName } from './assets.ts'

import type { ImportSession, ImportSessionSite, IngestResult } from './import.ts'

/**
 * Import from MediaWiki — writing what the browser read out of a MediaWiki XML dump.
 *
 * The DokuWiki import's arrangement (`models/importDokuwiki.ts`), itself Confluence's. The dump never
 * reaches this server: the browser opens it (`frontend/src/helpers/mediawikiSource.js`) — the XML, a
 * gzip of it, or a ZIP or folder holding it beside the wiki's `images/` directory — works out where
 * every page and file will live, and posts records of the shapes documented on each stream below
 * through the import session routes. A session opened with `source: 'mediawiki'` sends every site
 * stream here; the batching, the staged blobs, the id map, the index table, folders, files and
 * finishing are `models/import.ts`'s.
 *
 * **The browser decides the paths, this decides the content.** A path needs every title in view — a
 * subpage goes in the folder of the page it is under, a redirect points where its target went, and two
 * titles that come out as the same path segment need telling apart. What a page SAYS needs wikitext
 * converted (`helpers/mediawikiSyntax.ts`) and then `htmlToMarkdown`, which is cheerio and Turndown. So
 * the browser uploads an index of everything a body may point at (`index`), then the bodies as they are.
 *
 * `dev/specs/mediawiki-import.md` is the design; `.claude/rules/mediawiki-import.md` the summary.
 */

/** How many template names a batch's line about them lists before it counts the rest. */
const NAMES_LISTED = 12

function stringOf(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function dateOf(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value) {
    return undefined
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** Whether a converted page says anything — a word, a picture, a block. */
function hasSubstance(content: string): boolean {
  return /[\p{L}\p{N}]/u.test(content) || /!\[|<img|block-/.test(content)
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

/** A page as `#adopt` writes it: the record it came from, and what to write. */
interface PageToWrite {
  record: any
  title: string
  editor: string
  tags: string[]
  content: string
  overwrite: boolean
}

interface Converted {
  content: string
  tags: string[]
  displayTitle: string | null
}

class MediawikiImport {
  /**
   * Write one batch of a MediaWiki session.
   *
   * Called by `importer.ingest` once the session, the stream's tick and the target site are checked;
   * what it returns is counted against the session there.
   */
  async ingest(
    session: ImportSession,
    stream: string,
    target: ImportSessionSite,
    records: any[]
  ): Promise<IngestResult> {
    switch (stream) {
      case 'index':
        return this.#indexStream(session, records)
      case 'tree':
        return WIKI.models.importer.folderStream(target, records)
      case 'assets':
        return WIKI.models.importer.fileStream(session, target, records)
      case 'pages':
        return this.#pagesStream(session, target, records)
      case 'page-history':
        return this.#historyStream(session, target, records)
      default:
        throw new CustomError(
          'importUnknownStream',
          `A MediaWiki import has no "${stream}" stream.`,
          400
        )
    }
  }

  // ==============================================================================================
  // INDEX
  // ==============================================================================================

  /**
   * What the bodies may point at, ahead of the bodies, keyed as `titleKey` keys a title
   * (`<namespace number>:<name>`).
   *
   * `{ kind: 'page', id, path, title }` — a page, at the path it went to; a redirect is filed under its
   * own title with its target's path, so a link to it goes straight there. `{ kind: 'file', id, folder,
   * fileName }` — a file. `{ kind: 'site', sitename, prefix, namespaces }` — the wiki as a whole: its
   * name, where it went, and its namespaces (`{ key, name, case, folder }`), which is what reading a
   * title takes. Sent once, keyed `site`.
   */
  async #indexStream(session: ImportSession, records: any[]): Promise<IngestResult> {
    const rows: Array<{ kind: string; key: string; value: unknown }> = []
    let skipped = 0
    for (const record of records) {
      const kind = stringOf(record?.kind)
      const id = stringOf(record?.id)
      if (kind === 'page' && id && typeof record.path === 'string') {
        rows.push({ kind, key: id, value: { path: record.path, title: stringOf(record.title) } })
      } else if (kind === 'file' && id && record.fileName) {
        rows.push({
          kind,
          key: id,
          value: { folder: stringOf(record.folder), fileName: stringOf(record.fileName) }
        })
      } else if (kind === 'site' && Array.isArray(record.namespaces)) {
        rows.push({
          kind,
          key: 'site',
          value: {
            sitename: stringOf(record.sitename),
            prefix: stringOf(record.prefix),
            namespaces: record.namespaces
              .filter((ns: any) => Number.isInteger(ns?.key))
              .map((ns: any) => ({
                key: ns.key,
                name: stringOf(ns.name),
                case: stringOf(ns.case, 'first-letter'),
                folder: typeof ns.folder === 'string' ? ns.folder : null
              }))
          }
        })
      } else {
        skipped++
      }
    }
    await WIKI.models.importer.putRefs(session.id, rows)
    return { imported: records.length - skipped, skipped, warnings: [] }
  }

  /** The `site` row, which every batch after the index needs to read a title. */
  async #siteOf(session: ImportSession): Promise<MediawikiSite> {
    const rows = await WIKI.models.importer.getRefs(session.id, 'site', ['site'])
    const site = rows.get('site')
    if (!site) {
      throw new CustomError(
        'importMissingIndex',
        'The index of this MediaWiki import has not been sent yet.',
        400
      )
    }
    return site as MediawikiSite
  }

  /** Everything a batch of bodies points at, looked up once per kind, as the resolver the converter asks. */
  async #resolverFor(
    session: ImportSession,
    refs: { pages: string[]; files: string[] }
  ): Promise<MediawikiResolver> {
    const importer = WIKI.models.importer
    const pages = await importer.getRefs(session.id, 'page', refs.pages)
    const files = await importer.getRefs(session.id, 'file', refs.files)
    return {
      page: (key) => {
        const found = pages.get(key)
        return found ? { path: stringOf(found.path), title: stringOf(found.title) } : null
      },
      file: (key) => {
        const found = files.get(key)
        if (!found) {
          return null
        }
        const name = sanitizeFileName(found.fileName)
        return found.folder ? `/${found.folder}/${name}` : `/${name}`
      }
    }
  }

  // ==============================================================================================
  // PAGES
  // ==============================================================================================

  /**
   * Convert a batch of bodies, looking up everything they point at in one go. `titleOf` is the
   * MediaWiki title a record's relative links and `{{PAGENAME}}` are read against.
   *
   * Each body is converted twice: once against a resolver that only writes down what it is asked
   * (`collectMediawikiRefs`), so that the batch is looked up in one query per kind, and once for real.
   *
   * A body the converter falls over on comes back as the error instead, for the stream to skip that
   * one record and say why: the rest of the batch is no less importable for it.
   */
  async #convertBatch(
    session: ImportSession,
    site: MediawikiSite,
    records: any[],
    titleOf: (record: any) => string,
    losses: MediawikiLosses,
    codeLosses: Map<string, Set<string>>,
    { markdown }: { markdown: boolean }
  ): Promise<Array<Converted | Error>> {
    const refs = { pages: [] as string[], files: [] as string[] }
    for (const record of records) {
      try {
        const found = collectMediawikiRefs(stringOf(record?.body), { title: titleOf(record), site })
        refs.pages.push(...found.pages)
        refs.files.push(...found.files)
      } catch {
        // -> Reported by the real conversion below, which falls over the same way
      }
    }
    const resolve = await this.#resolverFor(session, refs)

    const finish = (record: any, conversion: MediawikiConversion, extra: string): Converted => {
      const html = conversion.html + extra
      if (!markdown) {
        return { content: html, tags: conversion.tags, displayTitle: conversion.displayTitle }
      }
      const report: ConversionLosses = { codeFormatting: new Set() }
      const content = htmlToMarkdown(html, report)
      if (report.codeFormatting.size > 0) {
        codeLosses.set(stringOf(record?.path, titleOf(record)), report.codeFormatting)
      }
      return { content, tags: conversion.tags, displayTitle: conversion.displayTitle }
    }

    return records.map((record) => {
      const title = titleOf(record)
      try {
        const conversion = mediawikiToHtml(stringOf(record?.body), { title, site, resolve }, losses)
        return finish(record, conversion, this.#categoryListing(record, site))
      } catch (err: any) {
        WIKI.logger.warn(`Import: MediaWiki page "${title}" could not be converted:`)
        WIKI.logger.warn(err)
        return err instanceof Error ? err : new Error(String(err))
      }
    })
  }

  /**
   * What a category page lists, which MediaWiki works out when it is viewed: here, an index of the
   * pages carrying the category as a tag, everywhere the wiki went.
   */
  #categoryListing(record: any, site: MediawikiSite): string {
    const category = stringOf(record?.category)
    const tag = category ? categoryTag(category) : ''
    if (!tag) {
      return ''
    }
    return `\n<block-index path="${escapeAttribute(site.prefix)}" tags="${escapeAttribute(tag)}" depth="10" limit="100" columns="1"></block-index>\n`
  }

  /**
   * `{ id, mwTitle, path, title, body, authorId, createdAt, updatedAt, hasChildren, category, redirect }`
   * — the current revision of a page, at the path the browser worked out, `id` being its key and
   * `mwTitle` its title as MediaWiki wrote it. A category page (`category` is its name) is followed by
   * an index of what is in it. Its tags are its categories.
   *
   * A redirect (`redirect` is the path its target went to, with a section when it named one) becomes a
   * redirection page here, with no body; one is never written over an existing page, since that page's
   * content would become the redirection's.
   *
   * Converted to markdown, or kept as HTML — the session's `htmlConversion` — and filed under the
   * session's `editor`, which `createSession` holds to `markdown` for HTML.
   */
  async #pagesStream(
    session: ImportSession,
    target: ImportSessionSite,
    records: any[]
  ): Promise<IngestResult> {
    const warnings: string[] = []
    const losses = newMediawikiLosses()
    const codeLosses = new Map<string, Set<string>>()
    const markdown = session.htmlConversion !== 'html'
    const locale = WIKI.models.importer.primaryLocaleOf(target.siteId)
    const site = await this.#siteOf(session)
    const redirects = records.filter((record) => typeof record?.redirect === 'string')
    const bodies = records.filter((record) => typeof record?.redirect !== 'string')
    const converted = await this.#convertBatch(
      session,
      site,
      bodies,
      (record) => stringOf(record?.mwTitle),
      losses,
      codeLosses,
      { markdown }
    )
    let imported = 0
    let skipped = 0

    const write = async (record: any, page: PageToWrite) => {
      const pagePath = stringOf(record?.path).replace(/^\/+|\/+$/g, '')
      try {
        const written = await this.#adopt(session, target, page, pagePath, locale)
        if (written) {
          imported++
        } else {
          skipped++
        }
      } catch (err: any) {
        warnings.push(`"${pagePath}" could not be imported: ${err.message}`)
        WIKI.logger.warn(`Import: page "${pagePath}" could not be imported: ${err.message}`)
        skipped++
      }
    }

    for (const [index, record] of bodies.entries()) {
      const pagePath = stringOf(record?.path).replace(/^\/+|\/+$/g, '')
      if (!pagePath) {
        warnings.push(`The page "${stringOf(record?.mwTitle)}" has no path and was not imported.`)
        skipped++
        continue
      }
      const result = converted[index]
      if (result instanceof Error) {
        warnings.push(
          `"${pagePath}" could not be converted and was not imported: ${result.message}`
        )
        skipped++
        continue
      }
      await write(record, {
        record,
        title: result.displayTitle || stringOf(record?.title) || pagePath,
        editor: session.editor,
        tags: result.tags,
        content: hasSubstance(result.content) ? result.content : this.#emptyPage(record, markdown),
        overwrite: session.overwrite
      })
    }

    for (const record of redirects) {
      const redirect = stringOf(record?.redirect)
      if (!record?.path || !redirect.startsWith('/')) {
        skipped++
        continue
      }
      await write(record, {
        record,
        title: stringOf(record?.title) || stringOf(record?.path),
        editor: 'redirect',
        tags: [],
        content: JSON.stringify({ kind: 'page', target: redirect, showInterstitial: false }),
        // -> Written over an existing page, the page's content would become the redirection's
        overwrite: false
      })
    }

    warnings.push(...this.#describeLosses(losses, codeLosses))
    return { imported, skipped, warnings }
  }

  /**
   * Write one page, remembering it under its key either way, for its history: a page already here
   * with overwrite off is still what this MediaWiki page means. Null when it was not written.
   */
  async #adopt(
    session: ImportSession,
    target: ImportSessionSite,
    page: PageToWrite,
    pagePath: string,
    locale: string
  ): Promise<{ id: string } | null> {
    const { record } = page
    const authorId = await WIKI.models.importer.authorFor(session, record?.authorId)
    const written = await WIKI.models.notifications.withOrigin('import', () =>
      WIKI.models.pages.adoptStoredPage({
        siteId: target.siteId,
        locale,
        path: pagePath,
        title: page.title,
        editor: page.editor,
        tags: page.tags,
        isPublished: true,
        content: page.content,
        createdAt: dateOf(record?.createdAt),
        updatedAt: dateOf(record?.updatedAt),
        authorId,
        overwrite: page.overwrite
      })
    )
    const pageId =
      written?.id ?? (await WIKI.models.importer.pageIdAt(target.siteId, locale, pagePath))
    if (pageId) {
      await WIKI.models.importer.remember(session.id, 'page', [
        { sourceId: record?.id, targetId: pageId }
      ])
    }
    if (!written) {
      return null
    }
    await WIKI.models.importer.markPendingRender(target.siteId, written.id, page.editor)
    return written
  }

  /**
   * What a page says when nothing is left of it — one that held nothing but templates or a listing
   * MediaWiki computed. A page here cannot be empty, so it lists its subpages if it has any, and says
   * it was empty otherwise.
   */
  #emptyPage(record: any, markdown: boolean): string {
    if (record?.hasChildren) {
      const path = stringOf(record?.path) === 'home' ? '' : stringOf(record?.path)
      return markdown
        ? `::block-index{path="${path}" depth="0" limit="100" columns="1"}\n::\n`
        : `<block-index path="${path}" depth="0" limit="100" columns="1"></block-index>\n`
    }
    return markdown
      ? '*This page had no content that could be imported from MediaWiki.*\n'
      : '<p><em>This page had no content that could be imported from MediaWiki.</em></p>\n'
  }

  /** One line per kind of loss in a batch, for the log. */
  #describeLosses(losses: MediawikiLosses, codeLosses: Map<string, Set<string>>): string[] {
    const lines: string[] = []
    const list = (map: Map<string, number>) => {
      const entries = [...map].sort((a, b) => b[1] - a[1])
      const named = entries
        .slice(0, NAMES_LISTED)
        .map(([name, n]) => (n > 1 ? `${name} (x${n})` : name))
      const more = entries.length - named.length
      return `${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
    }
    if (losses.templates.size > 0) {
      lines.push(
        `MediaWiki templates are not imported, and these were left out (with a note where one stood on a line of its own): ${list(losses.templates)}.`
      )
    }
    if (losses.unsupported.size > 0) {
      lines.push(
        `MediaWiki extensions with no equivalent here were kept as code or left as a note: ${list(losses.unsupported)}.`
      )
    }
    if (losses.dynamic.size > 0) {
      lines.push(
        `Magic words, parser functions and extensions that MediaWiki worked out when the page was viewed were dropped: ${list(losses.dynamic)}.`
      )
    }
    if (losses.unresolvedLinks > 0) {
      lines.push(
        `${losses.unresolvedLinks} links and images pointed at files or special pages that are not part of this import; their text was kept.`
      )
    }
    if (losses.missingPages > 0) {
      lines.push(
        `${losses.missingPages} links pointed at pages that are not part of this import; they point at where such a page would be here.`
      )
    }
    if (codeLosses.size > 0) {
      const named = [...codeLosses].slice(0, NAMES_LISTED).map(([path, kinds]) => {
        return `"${path}" (${[...kinds].join(', ')})`
      })
      const more = codeLosses.size - named.length
      lines.push(
        `${codeLosses.size} pages had formatting inside code, which markdown cannot hold there; the text was kept and the formatting dropped: ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`
      )
    }
    return lines
  }

  // ==============================================================================================
  // HISTORY
  // ==============================================================================================

  /**
   * `{ id, pageId, mwTitle, path, title, body, authorId, date, comment, created }` — an earlier revision
   * of a page that was imported, converted the same way the page was so that restoring one does not
   * quietly convert the page back. `id` is the page's key and the revision's id, and the row is keyed by
   * an id derived from it, so a re-run upserts. The path is the page's current one.
   */
  async #historyStream(
    session: ImportSession,
    target: ImportSessionSite,
    records: any[]
  ): Promise<IngestResult> {
    const warnings: string[] = []
    const markdown = session.htmlConversion !== 'html'
    const editor = session.editor
    const locale = WIKI.models.importer.primaryLocaleOf(target.siteId)
    const site = await this.#siteOf(session)
    const pageMap = await WIKI.models.importer.resolveIds(
      session.id,
      'page',
      records.map((record) => record?.pageId)
    )
    // -> Losses in an old revision are not worth a second report: the page itself reported them
    const converted = await this.#convertBatch(
      session,
      site,
      records,
      (record) => stringOf(record?.mwTitle),
      newMediawikiLosses(),
      new Map(),
      { markdown }
    )
    let imported = 0
    let skipped = 0
    let failed = 0

    for (const [index, record] of records.entries()) {
      const pageId = pageMap.get(String(record?.pageId))
      if (!pageId) {
        skipped++
        continue
      }
      const result = converted[index]
      if (result instanceof Error) {
        warnings.push(
          `The revision "${stringOf(record?.id)}" could not be converted and was not imported: ${result.message}`
        )
        failed++
        continue
      }
      const pagePath = stringOf(record?.path)
      const values = {
        id: WIKI.models.importer.derive(session, target.sourceId, 'pageHistory', record?.id),
        pageId,
        action: record?.created === true ? 'created' : 'updated',
        locale,
        path: pagePath,
        title: result.displayTitle || stringOf(record?.title) || pagePath,
        content: result.content,
        meta: { editor, publishState: 'published', tags: result.tags },
        reason: stringOf(record?.comment).trim().slice(0, 255) || null,
        versionDate: dateOf(record?.date) ?? new Date(),
        authorId: await WIKI.models.importer.authorFor(session, record?.authorId),
        siteId: target.siteId
      }
      await WIKI.db
        .insert(pageHistoryTable)
        .values(values)
        .onConflictDoUpdate({ target: pageHistoryTable.id, set: values })
      imported++
    }
    if (skipped > 0) {
      warnings.push(`${skipped} earlier revisions belong to pages that were not imported.`)
    }
    return { imported, skipped: skipped + failed, warnings }
  }
}

export const mediawikiImporter = new MediawikiImport()
