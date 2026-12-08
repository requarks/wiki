import { inBatches } from './wkbackup'
import { LONG_REQUEST, importWrite, postBatch } from './wkbackupImport'
import { readFileBytes, readPageTexts } from './mediawikiSource'
import { isPagePath, normalizeNewPagePath, pathSegmentFromTitle } from './pagePaths'

/**
 * Driving an Import from MediaWiki, once `helpers/mediawikiSource.js` has read the dump.
 *
 * Two halves, as for DokuWiki (`helpers/dokuwikiImport.js`). `buildPlan` decides where everything goes
 * — the browser's to decide, since it holds every title: a namespace is a folder, a subpage goes in the
 * folder of the page it is under, a redirect points where its target went, and two titles that come out
 * as the same path segment need telling apart. `runMediawikiImport` then posts it through the import
 * session routes, a stream at a time, in the order the server reads them: the index of everything a
 * body may point at, the folders, the files, the pages, and then their earlier revisions.
 * `models/importMediawiki.ts` is the other end.
 */

/** Records per request for anything carrying a body. */
const BODY_BATCH_SIZE = 100

/** Records per request for rows: the index, folders. */
const ROW_BATCH_SIZE = 500

/** What a batch aims to weigh — the same budget, for the same reason, as the `.wkbackup` import's. */
const BATCH_BYTES = 4 * 1024 * 1024

/** Files are posted this many, and this many bytes, at a time — see `helpers/dokuwikiImport.js`. */
const ASSET_BATCH_SIZE = 25
const ASSET_BATCH_FILE_BYTES = 50 * 1024 * 1024

/** How many redirects in a row are followed before a chain is given up on as a loop. */
const MAX_REDIRECT_HOPS = 5

/**
 * Namespaces that hold no pages of the wiki's content: people's own pages, file descriptions, the
 * interface's messages, templates and Lua modules, and the structured-discussion extensions' storage.
 * Every odd one is a talk namespace, which is never offered either.
 */
const NOT_CONTENT = new Set([2, 6, 8, 10, 90, 92, 274, 828, 2300, 2302, 2600])

/** The pages a new MediaWiki has in its project namespace, which one holding nothing else is not ticked for. */
const STOCK_PROJECT_PAGES = new Set(['About', 'General disclaimer', 'Privacy policy'])

function joinPath(folder, segment) {
  return folder ? `${folder}/${segment}` : segment
}

function isoOf(timestamp) {
  const date = timestamp ? new Date(timestamp) : null
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null
}

/** Whether a page is one this import can write: wikitext, with its latest text in the dump. */
function isImportable(page) {
  const latest = page.revisions.at(-1)
  return page.model === 'wikitext' && Boolean(latest?.hasText)
}

/** Whether a namespace is one a wiki keeps its content in. */
function isContentNamespace(ns) {
  return ns >= 0 && ns % 2 === 0 && !NOT_CONTENT.has(ns)
}

/**
 * What the overlay lists under Namespaces: each content namespace the dump has pages in, with how many
 * pages and redirects. A project namespace holding nothing but MediaWiki's own stock pages starts
 * unticked.
 */
export function describeNamespaces(index) {
  const entries = new Map()
  for (const page of index.pages.values()) {
    if (!isContentNamespace(page.ns) || !isImportable(page)) {
      continue
    }
    const entry = entries.get(page.ns) ?? { pages: 0, redirects: 0, stockOnly: true }
    if (page.redirect) {
      entry.redirects++
    } else {
      entry.pages++
      entry.stockOnly &&= page.ns === 4 && STOCK_PROJECT_PAGES.has(page.name)
    }
    entries.set(page.ns, entry)
  }
  return [...entries]
    .sort((a, b) => a[0] - b[0])
    .map(([id, entry]) => ({
      id,
      name: index.namespaces.get(id)?.name ?? '',
      pages: entry.pages,
      redirects: entry.redirects,
      include: !(id === 4 && entry.stockOnly)
    }))
}

/**
 * Who wrote what in the namespaces chosen, for the overlay to map onto accounts here: each user name,
 * and how much is theirs. Most first. An edit made from an IP address is nobody to map, and becomes
 * the importer's. A dump carries no addresses, so nobody can be matched automatically.
 */
export function describeAuthors(index, namespaceIds, { assets = true } = {}) {
  const chosen = new Set(namespaceIds)
  const counts = new Map()
  const add = (user, kind) => {
    if (!user) {
      return
    }
    const entry = counts.get(user) ?? { pages: 0, versions: 0, files: 0 }
    entry[kind]++
    counts.set(user, entry)
  }
  for (const page of index.pages.values()) {
    if (!chosen.has(page.ns) || page.redirect || !isImportable(page)) {
      continue
    }
    page.revisions.forEach((revision, i) => {
      add(revision.user, i === page.revisions.length - 1 ? 'pages' : 'versions')
    })
  }
  if (assets) {
    for (const file of index.files.values()) {
      add(file.authorId, 'files')
    }
  }
  return [...counts]
    .map(([id, entry]) => ({
      id,
      name: id,
      email: '',
      ...entry,
      total: entry.pages + entry.versions + entry.files
    }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id))
}

/**
 * Where everything goes.
 *
 * - The whole wiki goes under `prefix` (empty is the site root). The **main namespace** is the prefix
 *   itself; every other namespace chosen is a folder under it, named after the namespace. The **main
 *   page** (`<base>` in the dump's `<siteinfo>`) is the site's home page, or the page at the prefix.
 * - A **subpage** — `A/B`, when the page `A` exists — goes in a folder at `A`'s own path, so `A` is the
 *   page AT that folder. A title with a slash and no page above it (`AC/DC`) is one name.
 * - Every page is named after its title (`pathSegmentFromTitle`), told apart from a sibling with `-2`,
 *   `-3`… At the site root, a name the app itself owns (`isPagePath`) counts as taken.
 * - A **redirect** points where its target went, following a chain of them; with `redirects` on it is
 *   also a redirection page at its own path, so that old links and bookmarks keep working.
 * - **Files** all go in one folder, named after the file namespace, under their own names.
 *
 * @param {{ namespaces: number[], prefix: string, redirects: boolean, assets: boolean }} choice
 */
export function buildPlan(index, { namespaces, prefix, redirects, assets }) {
  const chosen = new Set(namespaces)
  const prefixPath = normalizeNewPagePath(prefix ?? '')
  const titles = index.titles
  const nsName = (ns) => index.namespaces.get(ns)?.name ?? ''
  const mainKey = titles.read(index.mainPage).key

  const inScope = [...index.pages.values()].filter(
    (page) => chosen.has(page.ns) && isImportable(page)
  )
  const content = inScope.filter((page) => !page.redirect)
  const redirectPages = inScope.filter((page) => page.redirect)
  const placed = redirects ? [...content, ...redirectPages] : content
  const placedKeys = new Set(placed.map((page) => page.key))

  const taken = new Map()
  const isTaken = (folder, segment) =>
    taken.get(folder)?.has(segment) || (folder === '' && !isPagePath(`/${segment}`))
  const unique = (folder, base) => {
    let segment = base
    for (let n = 2; isTaken(folder, segment); n++) {
      segment = `${base}-${n}`
    }
    const set = taken.get(folder) ?? new Set()
    set.add(segment)
    taken.set(folder, set)
    return segment
  }
  if (!prefixPath) {
    unique('', 'home')
  }

  // -> The namespaces' folders, then the files', ahead of the pages beside them
  const nsFolders = new Map([[0, prefixPath]])
  const folderRecords = []
  for (const ns of [...chosen].filter((id) => id !== 0).sort((a, b) => a - b)) {
    const name = nsName(ns) || `Namespace ${ns}`
    const folder = joinPath(
      prefixPath,
      unique(prefixPath, pathSegmentFromTitle(name) || 'namespace')
    )
    nsFolders.set(ns, folder)
    folderRecords.push({ path: folder, title: name })
  }
  const files = assets ? [...index.files.values()] : []
  let fileFolder = null
  if (files.length > 0) {
    const name = nsName(6) || 'File'
    fileFolder = joinPath(prefixPath, unique(prefixPath, pathSegmentFromTitle(name) || 'file'))
    folderRecords.push({ path: fileFolder, title: name })
  }

  // -> Which page each subpage is under: the nearest title above it that is a page of its own
  const parentOf = new Map()
  const children = new Map()
  for (const page of placed) {
    const parts = page.name.split('/')
    for (let n = parts.length - 1; n > 0; n--) {
      const key = `${page.ns}:${parts.slice(0, n).join('/')}`
      if (placedKeys.has(key) && key !== page.key) {
        parentOf.set(page.key, key)
        const list = children.get(key) ?? []
        list.push(page)
        children.set(key, list)
        break
      }
    }
  }

  const paths = new Map()
  const pageTitles = new Map()
  const childFolders = new Map()
  const place = (folder, pages, parentName) => {
    const ordered = [...pages].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    for (const page of ordered) {
      const relative = parentName ? page.name.slice(parentName.length + 1) : page.name
      pageTitles.set(page.key, relative)
      const base = pathSegmentFromTitle(relative) || 'page'
      const below = children.get(page.key) ?? []
      if (page.key === mainKey) {
        paths.set(page.key, prefixPath || 'home')
        if (below.length > 0) {
          childFolders.set(page.key, joinPath(folder, unique(folder, base)))
        }
      } else {
        const path = joinPath(folder, unique(folder, base))
        paths.set(page.key, path)
        childFolders.set(page.key, path)
      }
      if (below.length > 0) {
        folderRecords.push({ path: childFolders.get(page.key), title: relative })
        place(childFolders.get(page.key), below, page.name)
      }
    }
  }
  for (const ns of nsFolders.keys()) {
    place(
      nsFolders.get(ns),
      placed.filter((page) => page.ns === ns && !parentOf.has(page.key)),
      ''
    )
  }
  folderRecords.sort((a, b) => a.path.split('/').length - b.path.split('/').length)

  // -> Where each redirect leads, through any chain of them, to a page that is part of the import
  const byKey = index.pages
  const contentKeys = new Set(content.map((page) => page.key))
  const targetOf = (page) => {
    let current = page
    for (let hop = 0; hop < MAX_REDIRECT_HOPS && current?.redirect; hop++) {
      current = byKey.get(titles.read(current.redirect).key)
    }
    return current && contentKeys.has(current.key) ? current : null
  }

  const hrefOf = (path) => (path === 'home' ? '/' : `/${path}`)
  const pageRecords = content.map((page) => {
    const first = page.revisions[0]
    const latest = page.revisions.at(-1)
    return {
      id: page.key,
      mwTitle: page.title,
      path: paths.get(page.key),
      title: pageTitles.get(page.key) ?? page.name,
      hasChildren: (children.get(page.key) ?? []).length > 0,
      category: page.ns === 14 ? page.name : null,
      authorId: latest?.user || null,
      createdAt: isoOf(first?.timestamp),
      updatedAt: isoOf(latest?.timestamp),
      page,
      revisionId: latest?.id
    }
  })

  const redirectRecords = []
  const redirectIndex = []
  let brokenRedirects = 0
  for (const page of redirectPages) {
    const target = targetOf(page)
    if (!target) {
      brokenRedirects++
      continue
    }
    redirectIndex.push({
      kind: 'page',
      id: page.key,
      path: paths.get(target.key),
      title: pageTitles.get(target.key) ?? target.name
    })
    if (redirects) {
      const latest = page.revisions.at(-1)
      redirectRecords.push({
        id: page.key,
        mwTitle: page.title,
        path: paths.get(page.key),
        title: pageTitles.get(page.key) ?? page.name,
        redirect: hrefOf(paths.get(target.key)),
        authorId: latest?.user || null,
        createdAt: isoOf(page.revisions[0]?.timestamp),
        updatedAt: isoOf(latest?.timestamp)
      })
    }
  }

  // -> Every revision but the current one, a page's together and oldest first, which is the order
  //    they are read back from the dump in
  const history = []
  for (const record of pageRecords) {
    const revisions = record.page.revisions
    revisions.slice(0, -1).forEach((revision, i) => {
      if (!revision.hasText || revision.model !== 'wikitext') {
        return
      }
      history.push({
        id: `${record.id}@${revision.id}`,
        pageId: record.id,
        mwTitle: record.mwTitle,
        path: record.path,
        title: record.title,
        authorId: revision.user || null,
        date: isoOf(revision.timestamp),
        comment: revision.comment,
        created: i === 0,
        page: record.page,
        revisionId: revision.id
      })
    })
  }

  const fileRecords = []
  let missingFiles = 0
  for (const file of files) {
    if (!file.media && !file.page) {
      missingFiles++
      continue
    }
    fileRecords.push({
      id: file.key,
      folder: fileFolder,
      fileName: file.name,
      authorId: file.authorId,
      file
    })
  }

  const indexRecords = [
    {
      kind: 'site',
      sitename: index.sitename,
      prefix: prefixPath,
      namespaces: [...index.namespaces.values()].map((ns) => ({
        key: ns.key,
        name: ns.name,
        case: ns.case,
        folder: nsFolders.has(ns.key) ? nsFolders.get(ns.key) : null
      }))
    },
    ...pageRecords.map((page) => ({
      kind: 'page',
      id: page.id,
      path: page.path,
      title: page.title
    })),
    ...redirectIndex,
    ...fileRecords.map((file) => ({
      kind: 'file',
      id: file.id,
      folder: file.folder,
      fileName: file.fileName
    }))
  ]

  // -> What was in the dump and is not coming over, for the log
  const skipped = new Map()
  const tally = (kind) => skipped.set(kind, (skipped.get(kind) ?? 0) + 1)
  for (const page of index.pages.values()) {
    if (page.ns % 2 === 1) {
      tally('talk')
    } else if (page.ns === 2) {
      tally('user')
    } else if (page.ns === 10 || page.ns === 828) {
      tally('templates')
    } else if (page.ns === 6) {
      tally('fileDescriptions')
    } else if (chosen.has(page.ns) && !isImportable(page)) {
      tally(page.model === 'wikitext' ? 'deletedText' : 'otherModels')
    } else if (isContentNamespace(page.ns) || page.ns < 0) {
      continue
    } else {
      tally('system')
    }
  }
  if (brokenRedirects > 0) {
    skipped.set('brokenRedirects', brokenRedirects)
  }
  if (!redirects && redirectPages.length > 0) {
    skipped.set('redirects', redirectPages.length - brokenRedirects)
  }
  if (missingFiles > 0) {
    skipped.set('missingFiles', missingFiles)
  }

  return {
    prefix: prefixPath,
    pages: pageRecords,
    redirects: redirectRecords,
    history,
    files: fileRecords,
    tree: folderRecords,
    index: indexRecords,
    skipped
  }
}

const SKIPPED_LABELS = {
  talk: 'talk pages',
  user: 'user pages',
  templates: 'templates and modules, whose content is not imported where they are used either',
  fileDescriptions: 'file description pages',
  system: 'pages of the interface (MediaWiki:) and of other namespaces that hold no content',
  deletedText: 'pages whose latest text is hidden or missing from the dump',
  otherModels: 'pages that are not wikitext (CSS, JavaScript, JSON…)',
  brokenRedirects: 'redirects to pages that are not part of the import',
  redirects: 'redirects, which were not selected; links to them go to where they pointed',
  missingFiles:
    'files described in the dump whose contents are neither in it nor in an images folder beside it'
}

/**
 * Run the import.
 *
 * @param source     What `openSource` returned, still open
 * @param index      What `readIndex` returned
 * @param namespaces The namespace numbers chosen
 * @param prefix     Where the wiki goes; empty is the site root
 * @param redirects  Whether redirects become redirection pages
 * @param siteId     The site everything lands in
 * @param includes   Of `pages`, `history`, `assets`
 * @param users      `[{ sourceId, userId }]` — user names mapped onto accounts; the rest are the importer
 * @param log        `(level, message)`
 * @param onProgress `(fraction)`
 */
export async function runMediawikiImport({
  source,
  index,
  namespaces,
  prefix,
  redirects,
  siteId,
  includes,
  overwrite,
  htmlConversion,
  editor,
  users,
  log,
  onProgress
}) {
  const wants = (kind) => includes.includes(kind)
  const plan = buildPlan(index, { namespaces, prefix, redirects, assets: wants('assets') })
  log(
    'info',
    `Found ${plan.pages.length} pages in ${plan.tree.length} folders` +
      (redirects ? `, ${plan.redirects.length} redirects` : '') +
      (wants('history') ? `, ${plan.history.length} earlier revisions` : '') +
      (wants('assets') ? `, ${plan.files.length} files` : '') +
      '.'
  )
  for (const [kind, count] of plan.skipped) {
    log('info', `Left out ${count} ${SKIPPED_LABELS[kind] ?? kind}.`)
  }
  log(
    'warn',
    "MediaWiki's user rights and page protection are not imported: every page is readable by whoever this site's own rules allow. Review the group rules over the imported paths before opening them up."
  )

  const session = await API_CLIENT.post('import/sessions', {
    json: {
      source: 'mediawiki',
      /*
        Part of the namespace the history's ids are derived in. A revision id is the source wiki's
        own, so the wiki is named — by its database, which two wikis on one farm do not share — and
        the prefix keeps the same wiki imported twice into one site under two paths apart.
      */
      sourceInstanceId: `${index.dbname || index.sitename}|prefix:${plan.prefix}`,
      sites: [{ sourceId: 'mediawiki', siteId }],
      includes,
      overwrite,
      htmlConversion,
      editor,
      users
    }
  }).json()
  log('info', 'Import session opened.')

  const total =
    plan.pages.length +
    plan.redirects.length +
    (wants('history') ? plan.history.length : 0) +
    (wants('assets') ? plan.files.length : 0)
  let done = 0
  const advance = (n) => {
    done += n
    onProgress(Math.min(1, done / Math.max(total, 1)))
  }
  onProgress(0)

  // -> A page's revisions are read from the dump together, and its history follows it
  let cached = { page: null, texts: null }
  const textOf = async (page, revisionId) => {
    if (cached.page !== page) {
      cached = { page, texts: await readPageTexts(page) }
    }
    return cached.texts.get(revisionId) ?? null
  }

  try {
    const url = (stream) => `import/sessions/${session.id}/sites/${siteId}/streams/${stream}`

    await postAll(url('index'), plan.index, 'Index', log, ROW_BATCH_SIZE)
    await postAll(url('tree'), plan.tree, 'Folders', log, ROW_BATCH_SIZE)

    if (wants('assets')) {
      await importFiles({ plan, session, url: url('assets'), log, advance })
    }

    await postBodies({
      records: [...plan.pages, ...plan.redirects],
      label: 'Pages',
      url: url('pages'),
      log,
      advance,
      read: async ({ page, revisionId, ...record }) => {
        if (!page) {
          return record
        }
        const body = await textOf(page, revisionId)
        return body === null ? null : { ...record, body }
      }
    })

    if (wants('history')) {
      await postBodies({
        records: plan.history,
        label: 'Page history',
        url: url('page-history'),
        log,
        advance,
        read: async ({ page, revisionId, ...record }) => {
          const body = await textOf(page, revisionId)
          return body === null ? null : { ...record, body }
        }
      })
    }
  } catch (err) {
    try {
      await API_CLIENT.post(`import/sessions/${session.id}/abandon`)
    } catch {
      // -> Swept with the other stale sessions after two days
    }
    throw err
  }

  const summary = await API_CLIENT.post(`import/sessions/${session.id}/finish`, LONG_REQUEST).json()
  const written = Object.entries(summary.progress ?? {})
    .filter(([stream]) => stream !== 'index')
    .map(([stream, count]) => `${count} ${LABELS[stream] ?? stream}`)
    .join(', ')
  log('success', `Import finished. ${written || 'Nothing was written.'}`)
  if (summary.pendingRenders > 0) {
    log(
      'info',
      `${summary.pendingRenders} pages are waiting to be rendered. They will fill in as the renderer works through them.`
    )
  }
  onProgress(1)
  return summary
}

const LABELS = {
  tree: 'folders',
  pages: 'pages',
  'page-history': 'earlier revisions',
  assets: 'files'
}

/** Post records in batches, reporting the totals and passing on the server's warnings. */
async function postAll(url, records, label, log, maxRecords) {
  if (records.length < 1) {
    return
  }
  const totals = { imported: 0, skipped: 0 }
  for await (const batch of inBatches(records, { maxRecords, maxBytes: BATCH_BYTES })) {
    tally(totals, await postBatch(url, batch, label, log), log)
  }
  log('info', `${label}: ${totals.imported} imported, ${totals.skipped} skipped.`)
}

function tally(totals, result, log) {
  totals.imported += result.imported ?? 0
  totals.skipped += result.skipped ?? 0
  for (const warning of result.warnings ?? []) {
    log('warn', warning)
  }
}

/**
 * Post records that each carry a body, reading each body only as its batch fills — a wiki's worth of
 * text is never held at once. `read` returns null for a record whose body cannot be read, which is
 * counted as skipped and not sent.
 */
async function postBodies({ records, label, url, log, advance, read }) {
  if (records.length < 1) {
    return
  }
  log('info', `${label}: starting (${records.length} records)...`)
  const totals = { imported: 0, skipped: 0 }

  async function* withBodies() {
    for (const record of records) {
      const next = await read(record)
      if (next) {
        yield next
      } else {
        totals.skipped++
        advance(1)
      }
    }
  }

  for await (const batch of inBatches(withBodies(), {
    maxRecords: BODY_BATCH_SIZE,
    maxBytes: BATCH_BYTES
  })) {
    tally(totals, await postBatch(url, batch, label, log), log)
    advance(batch.length)
  }
  log('info', `${label}: ${totals.imported} imported, ${totals.skipped} skipped.`)
}

/**
 * Upload each file's bytes, then post its metadata naming them by the digest the server answered with
 * — through `POST …/uploads`, which hashes on the server, since a browser cannot outside a secure
 * context. One file at a time: only the one in flight is held.
 */
async function importFiles({ plan, session, url, log, advance }) {
  if (plan.files.length < 1) {
    return
  }
  log('info', `Files: starting (${plan.files.length} files)...`)
  const totals = { imported: 0, skipped: 0 }
  let missing = 0
  let batch = []
  let batchBytes = 0
  const flush = async () => {
    if (batch.length > 0) {
      tally(totals, await postBatch(url, batch, 'Files', log), log)
      advance(batch.length)
      batch = []
      batchBytes = 0
    }
  }
  for (const file of plan.files) {
    const bytes = await readFileBytes(file.file)
    if (!bytes || bytes.length < 1) {
      missing++
      advance(1)
      continue
    }
    const { digest } = await API_CLIENT.post(`import/sessions/${session.id}/uploads`, {
      ...importWrite(log),
      body: bytes,
      headers: { 'content-type': 'application/octet-stream' }
    }).json()
    batch.push({
      id: file.id,
      folder: file.folder,
      fileName: file.fileName,
      blob: digest,
      authorId: file.authorId
    })
    batchBytes += bytes.length
    if (batch.length >= ASSET_BATCH_SIZE || batchBytes >= ASSET_BATCH_FILE_BYTES) {
      await flush()
    }
  }
  await flush()
  if (missing > 0) {
    log('warn', `Files: ${missing} files were empty or could not be read.`)
  }
  log('info', `Files: ${totals.imported} imported, ${totals.skipped + missing} skipped.`)
}
