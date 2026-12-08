import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js'

import { decodeBase64 } from './xwikiSource'

/**
 * Reading a MediaWiki XML dump in the browser, for **Import from MediaWiki**.
 *
 * The dump is what `Special:Export` or `maintenance/dumpBackup.php` writes:
 *
 * ```
 * <mediawiki version="0.11">
 *   <siteinfo> <sitename/> <base/> <case/> <namespaces> <namespace key="12" case="first-letter">Help</namespace> … </siteinfo>
 *   <page>
 *     <title>Help:Contents</title> <ns>12</ns> <id>3</id> <redirect title="…"/>
 *     <revision> <id/> <timestamp/> <contributor><username/> or <ip/></contributor> <minor/> <comment/>
 *                <model>wikitext</model> <text bytes="…" xml:space="preserve">…</text> </revision>
 *     <upload> <timestamp/> <contributor/> <filename/> <size/> <contents encoding="base64">…</contents> </upload>
 *   </page>
 * </mediawiki>
 * ```
 *
 * `--full` writes every revision, `--current` only the latest; `--uploads --include-files` puts each
 * file's bytes in the dump itself, in its description page's `<upload>`. Without them a file's bytes
 * are the wiki's `images/` directory — `images/a/ab/Name.png` with `$wgHashedUploadDirectory` on, the
 * default, `images/Name.png` with it off — which the operator hands over beside the dump, as a ZIP of
 * both or a folder holding both.
 *
 * **A dump can be larger than a tab can hold**, so it is never parsed whole. `scanDump` walks the
 * bytes a window at a time looking for `<page>` and `</page>` — which only ever appear as tags, since
 * the text inside is escaped — and keeps, for each page, where it is in the file and what its revisions
 * are, without their text. The text is read back from those offsets as each page is posted
 * (`readPageTexts`). A gzip dump is decompressed once into a `Blob`, which the browser keeps on disk
 * when it is large, since a gzip stream cannot be read from the middle. bzip2 and 7z, which Wikimedia
 * also publishes dumps in, have no decoder in a browser and are refused with a message saying so.
 */

/** Refused by the reader, since the server never sees the source. */
export class SourceError extends Error {}

/** How much of the dump is read at a time while looking for pages. */
const WINDOW_BYTES = 8 * 1024 * 1024

const OPEN_PAGE = new TextEncoder().encode('<page>')
const CLOSE_PAGE = new TextEncoder().encode('</page>')

/** Inside `images/`, what MediaWiki keeps beside the files themselves: old versions, thumbnails, scratch. */
const NOT_MEDIA =
  /(?:^|\/)(?:thumb|archive|temp|deleted|lockdir|transcoded|math|timeline)\/|(?:^|\/)\.|(?:^|\/)README$/i

/**
 * The names every MediaWiki answers to whatever its language, by namespace number. The same table as
 * `CANONICAL_NAMESPACES` in the backend's `helpers/mediawikiSyntax.ts`.
 */
const CANONICAL_NAMESPACES = {
  media: -2,
  special: -1,
  talk: 1,
  user: 2,
  'user talk': 3,
  project: 4,
  'project talk': 5,
  file: 6,
  image: 6,
  'file talk': 7,
  'image talk': 7,
  mediawiki: 8,
  'mediawiki talk': 9,
  template: 10,
  'template talk': 11,
  help: 12,
  'help talk': 13,
  category: 14,
  'category talk': 15,
  module: 828,
  'module talk': 829
}

// ================================================================================================
// OPENING
// ================================================================================================

/**
 * Open what was picked: a dump (`.xml` or `.xml.gz`), a ZIP holding one or more dumps and the
 * `images/` directory, or a folder holding the same (`FileList` from `<input webkitdirectory>`).
 *
 * @returns {Promise<{ kind: 'xml'|'zip'|'folder', dumps: Array<{ name: string, blob: Blob }>,
 *   media: Map<string, { path: string, size: number, read: () => Promise<Uint8Array> }>,
 *   close: () => Promise<void> }>} `media` is keyed by the file's name as it is on disk.
 */
export async function openSource(input) {
  const dumps = []
  const media = new Map()
  const addMedia = (path, entry) => {
    const name = path.split('/').pop()
    if (!/(?:^|\/)images\//i.test(path) || NOT_MEDIA.test(path) || !name || media.has(name)) {
      return
    }
    media.set(name, { path, ...entry })
  }

  if (input instanceof Blob) {
    const kind = await sniff(input)
    if (kind === 'zip') {
      return openZip(input)
    }
    const blob = kind === 'gzip' ? await gunzip(input) : input
    await assertDump(blob, input.name)
    return { kind: 'xml', dumps: [{ name: input.name, blob }], media, close: async () => {} }
  }

  for (const file of input ?? []) {
    const path = (file.webkitRelativePath || file.name).replaceAll('\\', '/')
    if (/\.xml(?:\.gz)?$/i.test(path) && !/(?:^|\/)images\//i.test(path)) {
      const blob = /\.gz$/i.test(path) ? await gunzip(file) : file
      if (await isDump(blob)) {
        dumps.push({ name: path, blob })
      }
      continue
    }
    addMedia(path, {
      size: file.size,
      read: async () => new Uint8Array(await file.arrayBuffer())
    })
  }
  if (dumps.length < 1) {
    throw new SourceError(
      'No MediaWiki XML dump was found in the folder selected. Export one with Special:Export or maintenance/dumpBackup.php and put it in the folder beside the images folder.'
    )
  }
  return { kind: 'folder', dumps, media, close: async () => {} }

  async function openZip(file) {
    const reader = new ZipReader(new BlobReader(file))
    let entries
    try {
      entries = await reader.getEntries()
    } catch (err) {
      await reader.close().catch(() => {})
      throw new SourceError(`This file could not be opened as a ZIP archive. (${err.message})`)
    }
    for (const entry of entries) {
      if (entry.directory) {
        continue
      }
      const path = entry.filename.replaceAll('\\', '/')
      if (/\.xml(?:\.gz)?$/i.test(path) && !/(?:^|\/)images\//i.test(path)) {
        const raw = await entry.getData(new BlobWriter())
        const blob = /\.gz$/i.test(path) ? await gunzip(raw) : raw
        if (await isDump(blob)) {
          dumps.push({ name: path, blob })
        }
        continue
      }
      addMedia(path, {
        size: entry.uncompressedSize,
        read: async () =>
          new Uint8Array(await (await entry.getData(new BlobWriter())).arrayBuffer())
      })
    }
    if (dumps.length < 1) {
      await reader.close().catch(() => {})
      throw new SourceError(
        'No MediaWiki XML dump was found in this ZIP archive. Export one with Special:Export or maintenance/dumpBackup.php and add it to the archive beside the images folder.'
      )
    }
    return {
      kind: 'zip',
      dumps,
      media,
      close: () => reader.close().catch(() => {})
    }
  }
}

/** What a single file is, by its first bytes rather than its name. */
async function sniff(file) {
  const head = new Uint8Array(await file.slice(0, 6).arrayBuffer())
  if (head[0] === 0x50 && head[1] === 0x4b) {
    return 'zip'
  }
  if (head[0] === 0x1f && head[1] === 0x8b) {
    return 'gzip'
  }
  if (head[0] === 0x42 && head[1] === 0x5a && head[2] === 0x68) {
    throw new SourceError(
      'This dump is compressed with bzip2, which a browser cannot read. Decompress it first (bunzip2), or compress it with gzip or as a ZIP instead.'
    )
  }
  if (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc) {
    throw new SourceError(
      'This dump is a 7z archive, which a browser cannot read. Extract the XML from it first, or compress it with gzip or as a ZIP instead.'
    )
  }
  return 'xml'
}

/** A gzip file decompressed, as a `Blob` the browser may keep on disk rather than in memory. */
async function gunzip(blob) {
  try {
    const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
    return await new Response(stream).blob()
  } catch (err) {
    throw new SourceError(`This file could not be decompressed as gzip. (${err.message})`)
  }
}

async function isDump(blob) {
  const head = await blob.slice(0, 4096).text()
  return /<mediawiki[\s>]/.test(head)
}

async function assertDump(blob, name) {
  if (!(await isDump(blob))) {
    throw new SourceError(
      `${name} is not a MediaWiki XML dump: it does not start with a <mediawiki> element. Export one with Special:Export or maintenance/dumpBackup.php.`
    )
  }
}

// ================================================================================================
// TITLES
// ================================================================================================

function normalizeSpaces(text) {
  return text.replaceAll('_', ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Read titles as MediaWiki does, for this wiki's namespaces.
 *
 * Mirrors `TitleReader` in the backend's `helpers/mediawikiSyntax.ts`, which reads the links in the
 * bodies by the same rules: the index is keyed here by what the converter asks there
 * (`<namespace number>:<name>`). A change to one is a change to both.
 *
 * @param {Map<number, { key: number, name: string, case: string }>} namespaces
 */
export function titleReader(namespaces) {
  const byName = new Map(Object.entries(CANONICAL_NAMESPACES))
  for (const ns of namespaces.values()) {
    if (ns.name) {
      byName.set(normalizeSpaces(ns.name).toLowerCase(), ns.key)
    }
  }
  const normalizeName = (ns, name) => {
    const spaced = normalizeSpaces(name)
    if ((namespaces.get(ns)?.case ?? 'first-letter') !== 'first-letter' || !spaced) {
      return spaced
    }
    const [first, ...rest] = spaced
    return first.toUpperCase() + rest.join('')
  }
  return {
    normalizeName,
    /** `{ ns, name, key }` for a title as written — a link's target, a redirect's. */
    read(raw) {
      let rest = normalizeSpaces(raw.split('#')[0]).replace(/^:\s*/, '')
      let ns = 0
      const colon = rest.indexOf(':')
      if (colon > 0) {
        const found = byName.get(normalizeSpaces(rest.slice(0, colon)).toLowerCase())
        if (found !== undefined) {
          ns = found
          rest = rest.slice(colon + 1).trim()
        }
      }
      const name = normalizeName(ns, rest)
      return { ns, name, key: `${ns}:${name}` }
    },
    /** A page's key from the dump's own `<title>` and `<ns>`, which MediaWiki has already normalised. */
    keyOf(title, ns) {
      const name = ns === 0 ? title : title.slice(title.indexOf(':') + 1)
      return `${ns}:${normalizeName(ns, name)}`
    }
  }
}

// ================================================================================================
// THE DUMP
// ================================================================================================

const XML_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decodeXml(text) {
  return text.replace(/&(#\d+|#x[0-9a-f]+|lt|gt|amp|quot|apos);/gi, (match, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return XML_ENTITIES[body.toLowerCase()] ?? match
  })
}

/** The text of the first `<name>` element, decoded, or null. An empty `<name/>` is `''`. */
function element(xml, name) {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${name}>)`).exec(xml)
  return match ? decodeXml(match[1] ?? '') : null
}

function indexOfBytes(haystack, needle, from) {
  const first = needle[0]
  for (let at = haystack.indexOf(first, from); at >= 0; at = haystack.indexOf(first, at + 1)) {
    if (at + needle.length > haystack.length) {
      return -1
    }
    let found = true
    for (let i = 1; i < needle.length; i++) {
      if (haystack[at + i] !== needle[i]) {
        found = false
        break
      }
    }
    if (found) {
      return at
    }
  }
  return -1
}

/**
 * Every `<page>` of a dump, with where it is in the file, a window of bytes at a time. A page lying
 * across two windows is read again from the file once its end is found.
 *
 * @param {(xml: string, slice: { start: number, end: number }) => void} onPage
 * @param {(bytesRead: number) => void} [onProgress]
 */
async function scanDump(blob, onPage, onProgress) {
  const decoder = new TextDecoder()
  const overlap = CLOSE_PAGE.length - 1
  let pos = 0
  let pageStart = -1
  while (pos < blob.size) {
    const end = Math.min(blob.size, pos + WINDOW_BYTES)
    const bytes = new Uint8Array(await blob.slice(pos, end).arrayBuffer())
    let i = 0
    for (;;) {
      if (pageStart < 0) {
        const at = indexOfBytes(bytes, OPEN_PAGE, i)
        if (at < 0) {
          break
        }
        pageStart = pos + at
        i = at + OPEN_PAGE.length
      }
      const at = indexOfBytes(bytes, CLOSE_PAGE, i)
      if (at < 0) {
        break
      }
      const pageEnd = pos + at + CLOSE_PAGE.length
      const xml =
        pageStart >= pos
          ? decoder.decode(bytes.subarray(pageStart - pos, at + CLOSE_PAGE.length))
          : await blob.slice(pageStart, pageEnd).text()
      onPage(xml, { start: pageStart, end: pageEnd })
      pageStart = -1
      i = at + CLOSE_PAGE.length
    }
    onProgress?.(end)
    // -> Back a few bytes, so that a tag cut in two by the window's edge is found whole in the next
    pos = end >= blob.size ? end : Math.max(pos + i, end - overlap)
  }
}

/** `<siteinfo>`: the wiki's name, its main page and its namespaces. */
function parseSiteinfo(xml) {
  const info = /<siteinfo>([\s\S]*?)<\/siteinfo>/.exec(xml)?.[1] ?? ''
  const namespaces = new Map()
  for (const match of info.matchAll(/<namespace\b([^>]*?)(?:\/>|>([\s\S]*?)<\/namespace>)/g)) {
    const key = Number.parseInt(/\bkey="(-?\d+)"/.exec(match[1])?.[1] ?? '', 10)
    if (Number.isInteger(key)) {
      namespaces.set(key, {
        key,
        name: decodeXml(match[2] ?? '').trim(),
        case: /\bcase="([^"]*)"/.exec(match[1])?.[1] ?? 'first-letter'
      })
    }
  }
  if (!namespaces.has(0)) {
    namespaces.set(0, { key: 0, name: '', case: 'first-letter' })
  }
  const base = element(info, 'base') ?? ''
  let mainPage = 'Main Page'
  try {
    const url = new URL(base)
    const fromQuery = url.searchParams.get('title')
    const fromPath = decodeURIComponent(url.pathname.split('/').pop() ?? '')
    mainPage = normalizeSpaces(fromQuery || fromPath || mainPage) || mainPage
  } catch {
    // -> No usable <base>: MediaWiki's own default
  }
  return {
    sitename: element(info, 'sitename') ?? '',
    dbname: element(info, 'dbname') ?? '',
    mainPage,
    namespaces
  }
}

/** A `<contributor>`'s user name, or null for an IP address or a hidden one. */
function contributorOf(xml) {
  const contributor = /<contributor\b[^>]*>([\s\S]*?)<\/contributor>/.exec(xml)?.[1]
  return contributor ? element(contributor, 'username')?.trim() || null : null
}

/**
 * One `<page>` without the text of its revisions: who wrote each and when, which is all the overlay and
 * the plan need. The text is read again when the page is posted.
 */
function parsePageMeta(xml) {
  const headEnd = xml.search(/<(?:revision|upload)>/)
  const head = headEnd < 0 ? xml : xml.slice(0, headEnd)
  const redirect = /<redirect\s+title="([^"]*)"/.exec(head)
  const revisions = []
  for (const match of xml.matchAll(/<revision>([\s\S]*?)<\/revision>/g)) {
    const body = match[1]
    const textAt = body.search(/<text\b/)
    const meta = textAt < 0 ? body : body.slice(0, textAt)
    const textTag = textAt < 0 ? '' : (/<text\b[^>]*>/.exec(body.slice(textAt))?.[0] ?? '')
    revisions.push({
      id: element(meta, 'id') ?? '',
      timestamp: element(meta, 'timestamp') ?? '',
      user: contributorOf(meta),
      comment: element(meta, 'comment') ?? '',
      minor: /<minor\s*\/>/.test(meta),
      model: element(meta, 'model') ?? 'wikitext',
      hasText: textAt >= 0 && !/\bdeleted=/.test(textTag)
    })
  }
  revisions.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || Number(a.id) - Number(b.id))
  const uploads = []
  for (const match of xml.matchAll(/<upload>([\s\S]*?)<\/upload>/g)) {
    const body = match[1].replace(/<contents\b[^>]*>[\s\S]*?<\/contents>/, '<contents/>')
    uploads.push({
      timestamp: element(body, 'timestamp') ?? '',
      user: contributorOf(body),
      filename: element(body, 'filename') ?? '',
      size: Number.parseInt(element(body, 'size') ?? '0', 10) || 0,
      hasContents: /<contents\b[^>]*encoding="base64"/.test(match[1])
    })
  }
  uploads.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  return {
    title: element(head, 'title') ?? '',
    ns: Number.parseInt(element(head, 'ns') ?? '0', 10) || 0,
    redirect: redirect ? decodeXml(redirect[1]) : null,
    revisions,
    uploads
  }
}

/**
 * Everything but the text: the wiki, its pages and their revisions, and its files.
 *
 * @returns {Promise<{
 *   sitename: string, dbname: string, mainPage: string, generator: string,
 *   namespaces: Map<number, { key, name, case }>,
 *   pages: Map<string, { key, ns, title, name, redirect: string|null, model: string,
 *     revisions: Array<{ id, timestamp, user, comment, minor, model, hasText }>,
 *     uploads: Array<{ timestamp, user, filename, size, hasContents }>,
 *     slices: Array<{ blob: Blob, start: number, end: number }> }>,
 *   files: Map<string, { key, name, authorId, timestamp, page, media }>,
 *   titles: ReturnType<typeof titleReader>
 * }>} Pages and files are keyed `<ns>:<name>`; a file's key is its description page's.
 */
export async function readIndex(source, { onProgress } = {}) {
  const head = await source.dumps[0].blob.slice(0, 1024 * 1024).text()
  const site = parseSiteinfo(head)
  // -> A dump split in parts carries the same <siteinfo> in each; the first one's namespaces are enough
  const titles = titleReader(site.namespaces)

  const pages = new Map()
  const total = source.dumps.reduce((sum, dump) => sum + dump.blob.size, 0)
  let before = 0
  for (const dump of source.dumps) {
    await scanDump(
      dump.blob,
      (xml, slice) => {
        const meta = parsePageMeta(xml)
        if (!meta.title) {
          return
        }
        const key = titles.keyOf(meta.title, meta.ns)
        const found = pages.get(key)
        if (found) {
          // -> The same page in a second dump: its revisions are added, the ones already known kept once
          const known = new Set(found.revisions.map((revision) => revision.id))
          found.revisions.push(...meta.revisions.filter((revision) => !known.has(revision.id)))
          found.revisions.sort(
            (a, b) => a.timestamp.localeCompare(b.timestamp) || Number(a.id) - Number(b.id)
          )
          found.uploads.push(...meta.uploads)
          found.redirect = meta.redirect
          found.slices.push({ blob: dump.blob, ...slice })
          found.model = found.revisions.at(-1)?.model ?? found.model
          return
        }
        pages.set(key, {
          key,
          ns: meta.ns,
          title: meta.title,
          name: key.slice(key.indexOf(':') + 1),
          redirect: meta.redirect,
          model: meta.revisions.at(-1)?.model ?? 'wikitext',
          revisions: meta.revisions,
          uploads: meta.uploads,
          slices: [{ blob: dump.blob, ...slice }]
        })
      },
      (bytes) => onProgress?.(Math.min(1, (before + bytes) / Math.max(total, 1)))
    )
    before += dump.blob.size
  }

  // -> Files: a description page with its bytes in the dump, or a file in `images/`, or both
  const files = new Map()
  for (const page of pages.values()) {
    if (page.ns !== 6) {
      continue
    }
    const upload = page.uploads.at(-1)
    files.set(page.key, {
      key: page.key,
      name: page.name,
      authorId: upload?.user ?? page.revisions[0]?.user ?? null,
      timestamp: upload?.timestamp ?? page.revisions[0]?.timestamp ?? '',
      page: page.uploads.some((entry) => entry.hasContents) ? page : null,
      media: null
    })
  }
  for (const [diskName, entry] of source.media) {
    const name = titles.normalizeName(6, diskName)
    const key = `6:${name}`
    const found = files.get(key)
    if (found) {
      found.media = entry
    } else {
      files.set(key, { key, name, authorId: null, timestamp: '', page: null, media: entry })
    }
  }

  onProgress?.(1)
  return {
    sitename: site.sitename,
    dbname: site.dbname,
    mainPage: site.mainPage,
    generator: element(head, 'generator') ?? '',
    namespaces: site.namespaces,
    pages,
    files,
    titles
  }
}

/** A page's XML, from every dump it was in. */
async function pageXml(page) {
  const parts = await Promise.all(
    page.slices.map((slice) => slice.blob.slice(slice.start, slice.end).text())
  )
  return parts.join('\n')
}

/**
 * The text of every revision of a page, by revision id. Read back from the dump at the offsets the
 * index found it at, all of a page's at once: its history is posted together, so one read serves it.
 */
export async function readPageTexts(page) {
  const texts = new Map()
  const xml = await pageXml(page)
  for (const match of xml.matchAll(/<revision>([\s\S]*?)<\/revision>/g)) {
    const id = element(match[1], 'id')
    const text = /<text\b[^>]*>([\s\S]*?)<\/text>/.exec(match[1])
    if (id && text && !texts.has(id)) {
      texts.set(id, decodeXml(text[1]))
    }
  }
  return texts
}

/** A file's bytes: from `images/` when it came along, from the dump's `<upload>` otherwise, or null. */
export async function readFileBytes(file) {
  if (file.media) {
    return file.media.read()
  }
  if (!file.page) {
    return null
  }
  const xml = await pageXml(file.page)
  let base64 = null
  for (const match of xml.matchAll(
    /<contents\b[^>]*encoding="base64"[^>]*>([\s\S]*?)<\/contents>/g
  )) {
    base64 = match[1]
  }
  return base64 ? decodeBase64(base64) : null
}
