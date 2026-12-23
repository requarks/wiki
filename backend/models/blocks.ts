import crypto from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { and, eq, inArray } from 'drizzle-orm'
import { blocks as blocksTable, sites as sitesTable } from '../db/schema.ts'
import {
  CustomError,
  internalDataPath,
  isValidPathSegment,
  normalizePagePath
} from '../helpers/common.ts'
import { readBlockPackage } from '../helpers/wkblock.ts'
import { readDeclaredSources, resolveDeclaredSources } from '../helpers/csp.ts'

/** A site's directory in the block cache, which is named for its id and nothing else. */
const CACHE_SITE_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Everything `materialize` can leave in a site's cache directory for one block, and the key it
 * belongs to: the unpacked directory, the checksum marker beside it, and a staging directory that a
 * process killed mid-unpack never cleaned up.
 *
 * A block key cannot contain a dot, so the three are told apart by what follows the key without any
 * ambiguity. Anything else in the directory matches nothing and is left alone — a sweep deleting
 * what it does not recognise is a worse failure than the leak it is fixing.
 */
const CACHE_ENTRY = /^block-([a-z0-9][a-z0-9-]*)(?:\.checksum|\.[0-9a-f]{12})?$/

/** One authorable attribute of a block, as its `static definition` describes it. */
export interface BlockProp {
  name: string
  /**
   * `icon` is a string holding an Iconify reference, offered with the app's icon picker.
   *
   * `file` is a string holding the address of a file -- one of the wiki's own, picked with the file
   * manager and written as its `/_files/` URL, or a web address typed in. It is an address regardless
   * of what else the prop says, so it is scheme-checked as `url` is (`isUrlProp`).
   *
   * `page` is a string holding the path of a page on this wiki, without a leading slash
   * (`guides/setup`) -- picked with the file manager, or typed. Which LOCALE's page it is, when that is
   * the block's question too, is another prop's value: see `localeProp`.
   *
   * `folder` is the same for a folder (`guides`), and empty is the site root.
   */
  type: 'string' | 'number' | 'boolean' | 'select' | 'icon' | 'file' | 'page' | 'folder'
  label?: string
  hint?: string
  required?: boolean
  /**
   * The choices a `select` offers.
   *
   * Plain strings where the value IS the wording. An object where they differ -- a tab's header level
   * is offered as "Heading 3" and written as `3`, because `anchorHeadings` accepts a digit and
   * nothing else.
   */
  options?: (string | { label: string; value: string })[]
  default?: string | number | boolean
  /**
   * Written by the wiki rather than by an author: an attribute the block reads, and the sanitiser
   * therefore has to let through, which no form should offer. A math block's `inline`, put there by
   * the markdown renderer for a formula in a line of text, is the case. Left out of every list the API
   * serves, so nothing that builds a form or a completion from `props` ever sees one.
   */
  internal?: boolean
  /**
   * Holds an address. The sanitiser scheme-checks it as it does `href` and `src`, since an attribute
   * a block turns into a frame or a link is one a `javascript:` URL would run from
   * (`helpers/sanitizeRender.ts`). Not a substitute for the block checking it too: a render stored
   * before the flag was set still carries whatever was written.
   *
   * Implied by `type: 'file'`, which is always an address. Ask `isUrlProp` rather than reading this.
   */
  url?: boolean
  /**
   * The files a `file` prop may be picked from, as HTML's `accept` attribute writes them: a
   * comma-separated list of MIME types (`application/pdf`), whole kinds (`image/*`) and extensions
   * (`.cast`, for a format no MIME type is registered for). Absent takes any file.
   *
   * Asked by the file manager when an author picks a file, and nowhere else: a typed address is not
   * held to it, since a web address need not name a file by extension, and a block still checks what
   * it loads.
   */
  accept?: string
  /**
   * A `page` or `folder` prop's partner: the name of the block's prop that says which locale the page
   * or folder is in, which
   * the picker fills in along with the path -- left empty when the page picked is in the locale of the
   * page being edited, so that the block goes on following its own page's locale. `block-include`'s
   * `locale` is the case. Absent, a pick sets the path alone.
   */
  localeProp?: string
}

/** Whether a prop holds an address, which the sanitizer scheme-checks — see `BlockProp.url`. */
export function isUrlProp(prop: BlockProp): boolean {
  return prop.url === true || prop.type === 'file'
}

/**
 * Whether a `file` prop's value is an address a block could load: a path from the site root with no
 * empty, `.` or `..` segment, or an `http(s)` URL with a host. Nothing an address may not carry
 * unescaped -- whitespace, a control character, any of `<>"`{}|\^` and the backtick -- and every `%`
 * the start of an escape.
 *
 * The rule the editor's form applies (`fileAddressProblem` in `frontend/src/helpers/blocks.js`),
 * asked again here because an administrator's default is stored and handed to every author after.
 */
function isFileAddress(value: string): boolean {
  if (/[\s\p{Cc}<>"`{}|\\^]/u.test(value) || /%(?![0-9a-f]{2})/i.test(value)) {
    return false
  }
  if (value.startsWith('/') && !value.startsWith('//')) {
    return !value
      .split(/[?#]/)[0]
      .slice(1)
      .split('/')
      .some((segment) => segment === '' || segment === '.' || segment === '..')
  }
  const url = URL.parse(value)
  return Boolean(url && (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname)
}

/**
 * Whether a `page` or `folder` prop's value is a path: segments that are each a valid path segment once
 * looked up (`normalizePagePath`), with an underscore let through, since a page written before
 * underscores became hyphens keeps its own. The editor's form asks the same (`pagePathProblem` in
 * `frontend/src/helpers/blocks.js`).
 */
function isPagePath(value: string): boolean {
  const path = normalizePagePath(value)
  return (
    path.length > 0 &&
    path.split('/').every((segment) => isValidPathSegment(segment.replaceAll('_', '-')))
  )
}

/** What a block's body is to the page source: drawn and folded away, or read in place. */
export type ContentBody = 'canvas' | 'text'

/**
 * What a block's body is, for the API: the definition's own `contentBody` when it says, otherwise
 * `text` for the wiki's code editor and `canvas` for any other — a body somebody wrote an editor of
 * its own for is, as a rule, not one anybody reads. Empty for a block with no body editor.
 */
export function contentBodyOf(definition: BlockDefinition | undefined): ContentBody | '' {
  if (!definition?.contentEditor) {
    return ''
  }
  return definition.contentBody ?? (definition.contentEditor === 'code' ? 'text' : 'canvas')
}

/** A block as declared by its component's `static definition`. */
export interface BlockDefinition {
  block: string
  /**
   * The block's version, `MAJOR.MINOR.PATCH` (semantic versioning). Shown beside the block under
   * Admin → Content Blocks, which is how an administrator tells whether an imported block is the
   * latest release of it. Every built-in block says `1.0.0`: it ships with the wiki and changes with
   * the wiki's own version, never on its own.
   */
  version: string
  name: string
  description: string
  icon: string
  props?: BlockProp[]
  /**
   * A block that only ever appears inside another one, such as a single tab of a set of tabs.
   *
   * It is never registered for a site: not something to insert on its own, and not something to
   * switch off separately from its parent. It is still declared here, because that is what lets its
   * tag and attributes survive a page being saved.
   */
  isChild?: boolean
  /**
   * A block that sits in a line of text rather than on a line of its own: a timestamp, a colour.
   *
   * Written `:block-color[#ff6600]{…}` in markdown and `block-color:[#ff6600, …]` in AsciiDoc, and
   * rendered as `<block-color …>#ff6600</block-color>`. What is between the brackets is the block's
   * VALUE and stays the element's text, so a reader with no script, a search index or a block an
   * administrator switched off (whose tag the sanitiser drops and whose text it keeps) still shows
   * what the author wrote. An inline block has no body, so its `template` is the value an editor
   * starts it with rather than lines between two fences.
   *
   * Absent means a block on its own line, which is every block that does not say otherwise.
   */
  inline?: boolean
  /**
   * A block whose body is page content -- paragraphs, lists, other blocks -- edited in place, rather
   * than a source the block reads: a tab, a spoiler, a list of steps.
   *
   * The Visual editor needs to be told, because the body cannot always say: an empty one, or one that
   * is nothing but a code block, looks exactly like the body of a block that carries a source. Without
   * this, an emptied tab came back from a save as an atom with nowhere to type.
   *
   * Absent leaves the editor to infer it from the body, which is right for a block whose body may be
   * either kind -- a gallery holds a list of images or one fenced source.
   */
  container?: boolean
  /** Body the editor writes between the opening and closing lines when inserting the block. */
  template?: string
  /**
   * The same starter body in AsciiDoc, for a block whose template cannot be derived from the markdown
   * one.
   *
   * Absent for almost every block, and absent is a complete answer: a body that is one fenced source
   * is rewritten mechanically, and a body that is plain prose reads identically in both syntaxes.
   * What needs this is a template that spells STRUCTURE — nested blocks, or a list with paragraphs
   * attached to its items — since AsciiDoc writes both differently. See `asciidocTemplate` in
   * `frontend/src/helpers/blocks.js`.
   */
  asciidocTemplate?: string
  /**
   * Names an editor for the block's BODY, which the markdown editor then offers as a second lens
   * above the block — "Edit Content", beside "Edit Block Parameters".
   *
   * For a block whose body is a fenced source the props form has nothing to say about: a diagram, a
   * drawing. The value is a key the frontend resolves to a component, not a component or a URL, so
   * that what a block declares stays a plain literal the manifest can be read out of.
   *
   * Absent for every other block, and absent is the answer: a body nobody named an editor for is
   * edited in the page like any other content.
   */
  contentEditor?: string
  /**
   * Whether the body `contentEditor` edits is drawn (`canvas`) or read (`text`) — which decides
   * whether the source editors fold it away and whether inserting the block opens its editor at once.
   * Absent is the usual answer, and `contentBodyOf` says what it means.
   */
  contentBody?: ContentBody
  /**
   * The sources outside the wiki the block loads from, by CSP directive — a public diagram server, a
   * video host, map tiles — added to the Content-Security-Policy of every site that has it switched
   * on. `{{origin:prop}}` is the origin of the URL in that prop as the site configured it, or as the
   * prop defaults to (see `cspSourcesFor`). Only `https:` / `wss:` origins and placeholders are kept
   * (`readDeclaredSources`): a package may widen the policy by a named host and by nothing broader.
   *
   * Absent for a block that loads nothing from elsewhere, which is most of them. An address an
   * author types into one page (an image in a gallery) is not declarable, and is what the policy's
   * own image and media settings are for.
   */
  csp?: Record<string, string[]>
}

/** What a site's administrator set for one prop of a block. */
export interface BlockPropSetting {
  /**
   * What the editor starts the prop on when the block is inserted — or, when `locked`, the only value
   * it may have. Empty means the block's own default, which is how a prop is locked to the value the
   * block would take anyway.
   */
  value: string | number | boolean
  /**
   * Whether authors may change it. A lock is enforced where the render is sanitized, not only by the
   * editor's form: the content is markdown, and an attribute is a thing anybody can type.
   */
  locked: boolean
}

/**
 * A block row's `config`: the admin's settings for its props, by prop name.
 *
 * Only the props the administrator changed or locked have an entry, so `{}` — what every row is
 * created with — is a block that is used exactly as its component declares it.
 */
export type BlockConfig = Record<string, BlockPropSetting>

/** A block row as exposed by the API, with what its component says it can be given. */
export interface SiteBlock {
  id: string
  block: string
  /** What the installed code declares — the manifest for a built-in, the stored package for a custom one. */
  version: string
  name: string
  description: string
  icon: string
  isEnabled: boolean
  isCustom: boolean
  config: BlockConfig
  props: BlockProp[]
  /**
   * Every attribute the component reads, `internal` props included — what the sanitizer lets through
   * on the element. The browser sanitizes its previews with the same list (`helpers/sanitizeRender.ts`).
   */
  attributes: string[]
  /** Those of `attributes` that hold an address, which the sanitizer scheme-checks — see `BlockProp.url`. */
  urlAttributes: string[]
  template: string
  /** Empty for a block whose starter body needs no AsciiDoc spelling of its own — see the definition. */
  asciidocTemplate: string
  /** Empty for a block that names no body editor, which is most of them. */
  contentEditor: string
  /** What that editor's body is, resolved — `contentBodyOf`. Empty with no `contentEditor`. */
  contentBody: ContentBody | ''
  /**
   * Whether this block only ever appears inside another one — `block-tab` inside `block-tabs`.
   *
   * Such a block has no row of its own and nothing to switch on or off: it is available wherever its
   * parent is. It is still listed, because an editor has to be able to build a form for the props it
   * declares, and a caller offering blocks to INSERT is expected to skip it.
   */
  isChild: boolean
  /** Whether this block sits in a line of text rather than on its own line — see the definition. */
  inline: boolean
  /** Whether this block's body is always page content, edited in place — see the definition. */
  container: boolean
}

/**
 * What a block is imported from, and what came of it. The reply to an import.
 */
export interface BlockImportResult {
  id: string
  block: string
  name: string
  /** False when the package replaced a block this site already had — an upgrade rather than a new one. */
  isNew: boolean
  /** The version the package declares. */
  version: string
  /** The version of the block it replaced, or empty when it is new. */
  previousVersion: string
  fileCount: number
  /** When the package was built, and by which version of the wiki. Empty if it did not say. */
  packagedAt: string
  packagedWith: string
}

/** Everything `postProcess` needs from this model to decide which block tags survive a save. */
export interface RenderableBlocks {
  /** The keys of the blocks this site has switched on. */
  enabled: Set<string>
  /**
   * The definitions of this site's CUSTOM blocks, which are on nobody's disk to be read from.
   *
   * Read in the same query as the keys above rather than from a cache, for the same reason that
   * query is not cached: a definition this misses is a block stripped out of somebody's page.
   */
  custom: BlockDefinition[]
  /**
   * What the administrator set on each enabled block's props, by block key — the locks among them
   * are forced onto every element of that block (`sanitizeRender`). Same query, same reason.
   */
  config: Map<string, BlockConfig>
}

/** What `setBlocksState` is asked to write for one block. */
export interface BlockState {
  id: string
  isEnabled: boolean
  /** Replaces the block's settings whole. Absent leaves them as they are. */
  config?: BlockConfig
}

const blockSelection = {
  id: blocksTable.id,
  block: blocksTable.block,
  name: blocksTable.name,
  description: blocksTable.description,
  icon: blocksTable.icon,
  isEnabled: blocksTable.isEnabled,
  isCustom: blocksTable.isCustom,
  config: blocksTable.config,
  definition: blocksTable.definition
}

/** The props an author may set, which is every prop but the `internal` ones. */
function authorableProps(props: BlockProp[] | undefined): BlockProp[] {
  return (props ?? []).filter((prop) => !prop.internal)
}

/** The value a `select` option is written as. */
function optionValue(option: string | { label: string; value: string }): string {
  return typeof option === 'string' ? option : option.value
}

/**
 * An administrator's settings for a block, checked against what the block declares and stripped of
 * entries that would change nothing.
 *
 * Refused outright for a prop the block does not offer an author (an `internal` one included) or a
 * value that prop could never hold: either is a mistake to report rather than something to store and
 * have every editor quietly ignore. An empty value stands for the block's own default, for any type
 * but a boolean, whose default is one of its two values.
 *
 * Kept only where it says something: a prop left unlocked on the value the block would start on
 * anyway has no entry, which is what lets `{}` mean "used as the component declares it".
 */
function normalizeConfig(block: SiteBlock, config: BlockConfig): BlockConfig {
  const normalized: BlockConfig = {}
  for (const [name, setting] of Object.entries(config)) {
    const prop = block.props.find((entry) => entry.name === name)
    if (!prop) {
      throw new CustomError(
        'blockConfigInvalid',
        `${block.name} has no property called "${name}".`,
        400
      )
    }
    const { value, locked } = setting
    const valid =
      prop.type === 'boolean'
        ? typeof value === 'boolean'
        : value === '' ||
          (prop.type === 'number'
            ? typeof value === 'number' && Number.isFinite(value)
            : typeof value === 'string' &&
              (prop.type === 'select'
                ? (prop.options ?? []).some((o) => optionValue(o) === value)
                : prop.type === 'file'
                  ? isFileAddress(value)
                  : (prop.type !== 'page' && prop.type !== 'folder') || isPagePath(value)))
    if (!valid) {
      throw new CustomError(
        'blockConfigInvalid',
        `"${String(value)}" is not a value the ${prop.label ?? prop.name} property of ${block.name} can take.`,
        400
      )
    }
    // -> A boolean that declares no default is off, since an absent attribute reads as false
    const blockDefault = prop.default ?? (prop.type === 'boolean' ? false : '')
    if (!locked && (value === '' || String(value) === String(blockDefault))) {
      continue
    }
    normalized[name] = { value, locked: locked === true }
  }
  return normalized
}

/**
 * Blocks model
 *
 * Built-in blocks live in the `blocks/` workspace, one directory per block. Their metadata is
 * declared as a `static definition` on each Lit component and collected into
 * `blocks/compiled/blocks.manifest.json` by the rollup build, which is what this model reads —
 * the components themselves cannot be imported outside a browser.
 *
 * A CUSTOM block is the same thing built outside this tree: one block compiled on its own by
 * `blocks/package.mjs` into a `.wkblock` file, uploaded here, and kept in the database. It has no
 * manifest entry and never gets one — its definition is stored on its row, and its compiled files are
 * unpacked into `<dataPath>/cache/blocks` the first time a browser asks for one. See `importPackage`.
 */
class Blocks {
  /** Definitions read from the compiled manifest, refreshed by `refreshFromDisk()`. */
  definitions: BlockDefinition[] = []

  /**
   * Which blocks are custom, per site, and at what version — `siteId` → `block` → checksum.
   *
   * This is what `controllers/blocks.ts` answers a request from, so it has to be reachable without a
   * query: every file of every block on every page goes through it. Filled by `refreshCustomIndex()`
   * at boot and after an import or a delete, and re-read on the `reloadBlocks` event so that the
   * other instances of an HA set find out.
   */
  private customIndex = new Map<string, Map<string, string>>()

  /**
   * The checksum this instance has already unpacked into the cache, keyed `siteId:block`.
   *
   * Just so a warm instance does not stat the cache on every request. The disk is still the authority
   * — this only ever says "no need to look".
   */
  private materialized = new Map<string, string>()

  /** In-flight unpacks, so that a burst of requests for a cold block does not unpack it many times. */
  private materializing = new Map<string, Promise<void>>()

  /**
   * Whether the last read of the manifest succeeded.
   *
   * Told apart from "the manifest lists nothing", because the two mean opposite things to a sync: an
   * empty manifest says every built-in block has been removed, a missing one says nothing at all.
   */
  private manifestLoaded = false

  /**
   * Load the built-in block definitions from the compiled manifest.
   *
   * Read on every boot, so a block whose name, description or icon changed on disk is picked up by
   * restarting the server — `syncAllSites` is what writes the difference to each site.
   *
   * A missing manifest is not fatal: `blocks/compiled` is a build output and is not in the
   * repository, so a fresh checkout has none until `npm run build` has been run in `blocks/`.
   */
  async refreshFromDisk(): Promise<void> {
    const manifestPath = path.join(WIKI.ROOTPATH, 'blocks/compiled/blocks.manifest.json')
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      if (!Array.isArray(manifest)) {
        throw new TypeError('Manifest is not an array.')
      }
      this.definitions = manifest
      this.manifestLoaded = true
      WIKI.logger.info(`Found ${this.definitions.length} blocks [ OK ]`)
      await this.warnIfStale(manifestPath)
    } catch (err: any) {
      this.definitions = []
      this.manifestLoaded = false
      WIKI.logger.warn(
        `Could not read the blocks manifest at ${manifestPath} — run "npm run build" in blocks/. [ SKIPPED ]`
      )
      WIKI.logger.warn(err.message)
    }
  }

  /**
   * Say so when the manifest is older than the components it was built from.
   *
   * The manifest is a build output, and nothing rebuilds it on the way in here — so editing a block
   * and restarting the server looks like the change was ignored, when what happened is that the
   * server read a manifest describing the previous version of the block.
   *
   * Only in a source tree: a packaged instance ships `blocks/compiled` without the sources beside it,
   * where there is nothing to compare against and nothing anybody could rebuild.
   */
  private async warnIfStale(manifestPath: string): Promise<void> {
    try {
      const sourcePath = path.join(WIKI.ROOTPATH, 'blocks')
      const builtAt = (await stat(manifestPath)).mtimeMs
      const entries = await readdir(sourcePath, { withFileTypes: true })
      const stale: string[] = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith('block-')) {
          continue
        }
        const component = path.join(sourcePath, entry.name, 'component.js')
        const changedAt = await stat(component).then(
          (info) => info.mtimeMs,
          () => 0
        )
        if (changedAt > builtAt) {
          stale.push(entry.name)
        }
      }
      if (stale.length > 0) {
        WIKI.logger.warn(
          `${stale.join(', ')} changed since the blocks manifest was built — run "npm run build" in blocks/ and restart to pick that up.`
        )
      }
    } catch {
      // -> No sources to compare against, which is the normal state of a packaged instance
    }
  }

  /**
   * Bring a site's block rows in line with what is installed on disk.
   *
   * Registers what is missing, writes back a name, description or icon that changed, and drops rows
   * for built-ins that are no longer there. `isEnabled` and `config` are the site's own and are never
   * touched — which is why an existing row is updated rather than replaced.
   *
   * Custom blocks are left alone entirely: they have no on-disk counterpart to compare against.
   *
   * @returns How many rows were added, changed and removed
   */
  async syncSite(siteId: string): Promise<{ added: number; updated: number; removed: number }> {
    const existing = await WIKI.db
      .select({
        block: blocksTable.block,
        name: blocksTable.name,
        description: blocksTable.description,
        icon: blocksTable.icon
      })
      .from(blocksTable)
      .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.isCustom, false)))
    // -> Child blocks are part of their parent, so they get no row of their own — and a block that
    //    becomes one is cleaned up by the orphan pass below, since it is no longer a defined key
    const registrable = this.definitions.filter((d) => !d.isChild)
    const definedKeys = registrable.map((d) => d.block)
    let added = 0
    let updated = 0

    for (const definition of registrable) {
      const row = existing.find((entry: any) => entry.block === definition.block)
      if (!row) {
        await WIKI.db.insert(blocksTable).values({
          siteId,
          block: definition.block,
          name: definition.name,
          description: definition.description,
          icon: definition.icon,
          isEnabled: true,
          isCustom: false,
          config: {}
        })
        added++
        continue
      }
      // -> Written only when it would change something, so that a boot that found nothing new is a
      //    boot that wrote nothing — and the count below means what it says
      if (
        row.name !== definition.name ||
        row.description !== definition.description ||
        row.icon !== definition.icon
      ) {
        await WIKI.db
          .update(blocksTable)
          .set({
            name: definition.name,
            description: definition.description,
            icon: definition.icon
          })
          .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.block, definition.block)))
        updated++
      }
    }

    // -> A built-in that has been removed from disk should not linger in the admin list
    const orphaned = existing
      .map((entry: any) => entry.block)
      .filter((key: string) => !definedKeys.includes(key))
    if (orphaned.length > 0) {
      await WIKI.db
        .delete(blocksTable)
        .where(
          and(
            eq(blocksTable.siteId, siteId),
            eq(blocksTable.isCustom, false),
            inArray(blocksTable.block, orphaned)
          )
        )
    }

    return { added, updated, removed: orphaned.length }
  }

  /**
   * Register the built-in blocks for every site. Called at boot, after the sites cache is loaded.
   *
   * Skipped outright when the manifest could not be read, rather than run against an empty list of
   * definitions: that would read as "every built-in block has been uninstalled" and delete each
   * site's rows, taking which blocks it had switched on with them.
   */
  async syncAllSites(): Promise<void> {
    if (!this.manifestLoaded) {
      WIKI.logger.warn('Skipping block registration: the manifest could not be read. [ SKIPPED ]')
      return
    }
    WIKI.logger.info('Registering blocks for all sites...')
    const sites = await WIKI.db.select({ id: sitesTable.id }).from(sitesTable)
    const total = { added: 0, updated: 0, removed: 0 }
    for (const site of sites) {
      const counts = await WIKI.models.blocks.syncSite(site.id)
      total.added += counts.added
      total.updated += counts.updated
      total.removed += counts.removed
    }
    WIKI.logger.info(`Registered blocks for ${sites.length} sites [ OK ]`)
    if (total.added || total.updated || total.removed) {
      WIKI.logger.info(
        `Blocks changed on disk: ${total.added} added, ${total.updated} updated, ${total.removed} removed.`
      )
    }
  }

  /**
   * Fetch the blocks available to a site, by name.
   *
   * By name ALONE, rather than built-in blocks and then imported ones: both screens that show this
   * list — the admin area's and the editor's picker — are read to find one block in it, and a reader
   * looking for "Greeter" should not have to know where it came from first. Which of the two a block is
   * is on its own row either way.
   *
   * The child blocks follow at the end, since they are appended below rather than selected. Nothing
   * displays one, so they have no order to be in.
   */
  async getSiteBlocks(siteId: string): Promise<SiteBlock[]> {
    const results = await WIKI.db
      .select(blockSelection)
      .from(blocksTable)
      .where(eq(blocksTable.siteId, siteId))
      .orderBy(blocksTable.name)
    /*
      For a built-in, `props` come from the manifest rather than the row: they describe the component's
      own attributes, so they belong to the installed code and not to a site's copy of it. Reading them
      here means an updated block's props are correct the moment it is deployed, with nothing to
      migrate.

      A custom block has no manifest entry, and its row is where the installed code IS — the definition
      was stored from its package at import, and is replaced whole whenever a newer package is
      uploaded. Same rule, therefore, read from the other place.
    */
    const listed = (results as (SiteBlock & { definition: BlockDefinition })[]).map((stored) => {
      const { definition: storedDefinition, ...row } = stored
      const definition = row.isCustom
        ? storedDefinition
        : this.definitions.find((d) => d.block === row.block)
      return {
        ...row,
        version: definition?.version ?? '',
        props: authorableProps(definition?.props),
        attributes: (definition?.props ?? []).map((prop) => prop.name),
        urlAttributes: (definition?.props ?? []).filter(isUrlProp).map((prop) => prop.name),
        template: definition?.template ?? '',
        asciidocTemplate: definition?.asciidocTemplate ?? '',
        contentEditor: definition?.contentEditor ?? '',
        contentBody: contentBodyOf(definition),
        isChild: false,
        inline: definition?.inline === true,
        container: definition?.container === true
      }
    })

    /*
      And the child blocks, which have no row to have been read above — `registerForSite` skips them,
      because there is nothing about `block-tab` for a site to turn on or off independently of the
      tabset it lives in.
      
      They are listed all the same, because the props they declare are what an editor builds its
      parameters form from: without them, the form for a tab's label, icon and header level cannot be
      built at all, and the button that opens it does nothing. `isChild` is how a caller offering
      blocks to insert knows to leave them out of the list.
    */
    const children = this.definitions
      .filter((definition) => definition.isChild)
      .map((definition) => ({
        id: `child:${definition.block}`,
        block: definition.block,
        name: definition.name,
        description: definition.description,
        icon: definition.icon,
        // -> Available exactly when whatever holds it is, which is not a question this row can answer
        isEnabled: true,
        isCustom: false,
        config: {},
        props: authorableProps(definition.props),
        attributes: (definition.props ?? []).map((prop) => prop.name),
        urlAttributes: (definition.props ?? []).filter(isUrlProp).map((prop) => prop.name),
        template: definition.template ?? '',
        asciidocTemplate: definition.asciidocTemplate ?? '',
        contentEditor: definition.contentEditor ?? '',
        contentBody: contentBodyOf(definition),
        isChild: true,
        inline: definition.inline === true,
        container: definition.container === true,
        version: definition.version
      }))

    return [...listed, ...children]
  }

  /**
   * What the blocks a site has switched on need from the Content-Security-Policy, block by block —
   * see `BlockDefinition.csp`. Child blocks have no row and declare nothing a parent does not.
   *
   * Read from the database like `getEnabledForRender`; `models/security.ts` is what holds the answer
   * for a few seconds, since every document a site serves asks.
   */
  async cspSourcesFor(
    siteId: string
  ): Promise<Array<{ key: string; title: string; sources: Record<string, string[]> }>> {
    const rows = await WIKI.db
      .select({
        block: blocksTable.block,
        name: blocksTable.name,
        isCustom: blocksTable.isCustom,
        definition: blocksTable.definition,
        config: blocksTable.config
      })
      .from(blocksTable)
      .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.isEnabled, true)))
    const found: Array<{ key: string; title: string; sources: Record<string, string[]> }> = []
    for (const row of rows) {
      const definition = row.isCustom
        ? (row.definition as BlockDefinition)
        : this.definitions.find((d) => d.block === row.block)
      const declared = readDeclaredSources(definition?.csp)
      if (Object.keys(declared).length < 1) {
        continue
      }
      // -> What the block runs with unless a page says otherwise: the site's setting where there is
      //    one, the prop's own default where there is not. A server an author typed into one page is
      //    not knowable here
      const values: Record<string, unknown> = {}
      for (const prop of definition?.props ?? []) {
        const setting = (row.config as BlockConfig | null)?.[prop.name]
        values[prop.name] = setting && setting.value !== '' ? setting.value : (prop.default ?? '')
      }
      const sources = resolveDeclaredSources(declared, values)
      if (Object.keys(sources).length > 0) {
        found.push({ key: row.block, title: row.name, sources })
      }
    }
    return found
  }

  /**
   * The blocks a site has switched on, and what the custom ones among them declare.
   *
   * Read from the database on every call rather than kept in a cache like this model's definitions.
   * What this answer gates is which blocks survive a page being saved, and a stale `false` silently
   * strips an author's block out of their page — a wrong answer here destroys content rather than
   * merely showing the wrong list. One indexed read of a handful of rows, on a path that has just
   * sanitised a whole document, is not worth that risk. The custom definitions ride along in the same
   * query for exactly the same reason: a block imported a minute ago on another instance of an HA set
   * must not be stripped out of the first page saved after it.
   *
   * Child blocks never appear: they have no row of their own, and follow the block they sit in.
   */
  async getEnabledForRender(siteId: string): Promise<RenderableBlocks> {
    const rows = await WIKI.db
      .select({
        block: blocksTable.block,
        isCustom: blocksTable.isCustom,
        definition: blocksTable.definition,
        config: blocksTable.config
      })
      .from(blocksTable)
      .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.isEnabled, true)))
    return {
      enabled: new Set(rows.map((row) => row.block)),
      custom: rows
        .filter((row) => row.isCustom)
        .map((row) => row.definition as BlockDefinition)
        .filter((definition) => definition?.block),
      config: new Map(rows.map((row) => [row.block, row.config as BlockConfig]))
    }
  }

  /**
   * Enable or disable blocks in bulk, and replace the prop settings of those that are given some.
   *
   * Every config is checked against its block before anything is written, so a request that names a
   * prop a block does not have changes nothing at all rather than half of what it asked for.
   *
   * @param states Block IDs with their desired state
   * @returns The number of block rows written — a block already in the requested state still counts
   */
  async setBlocksState(siteId: string, states: BlockState[]): Promise<number> {
    const configured = states.filter((s) => s.config !== undefined)
    const configs = new Map<string, BlockConfig>()
    if (configured.length > 0) {
      const siteBlocks = await this.getSiteBlocks(siteId)
      for (const state of configured) {
        const block = siteBlocks.find((entry) => entry.id === state.id && !entry.isChild)
        if (!block) {
          throw new CustomError('blockNotFound', 'Block does not exist.', 404)
        }
        configs.set(state.id, normalizeConfig(block, state.config!))
      }
    }

    let changed = 0
    for (const isEnabled of [true, false]) {
      const ids = states.filter((s) => s.isEnabled === isEnabled).map((s) => s.id)
      if (ids.length < 1) {
        continue
      }
      const result = await WIKI.db
        .update(blocksTable)
        .set({ isEnabled })
        .where(and(eq(blocksTable.siteId, siteId), inArray(blocksTable.id, ids)))
      changed += result.rowCount ?? 0
    }
    for (const [id, config] of configs) {
      await WIKI.db
        .update(blocksTable)
        .set({ config })
        .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.id, id)))
    }
    return changed
  }

  /**
   * Delete a custom block. Built-in blocks are rejected, since the next sync would recreate them.
   *
   * @returns Whether a block was deleted
   */
  async deleteCustomBlock(siteId: string, id: string): Promise<boolean> {
    const [deleted] = await WIKI.db
      .delete(blocksTable)
      .where(
        and(eq(blocksTable.siteId, siteId), eq(blocksTable.id, id), eq(blocksTable.isCustom, true))
      )
      .returning({ block: blocksTable.block })
    if (!deleted) {
      return false
    }
    await this.discardCached(siteId, deleted.block)
    await this.refreshCustomIndex()
    WIKI.events.outbound.emit('reloadBlocks')
    return true
  }

  // == CUSTOM BLOCKS ==================

  /** Where unpacked custom blocks live. Derived and disposable — the packages are in the database. */
  get cachePath(): string {
    return internalDataPath('cache', 'blocks')
  }

  /**
   * Install a packaged block on a site, or replace the one already there.
   *
   * Replacing is how a block is upgraded, and is why the row is updated rather than swapped: whether
   * the site has the block switched on, and whatever it has configured on it, are the site's own
   * answers and survive a new package. What the package brings is the code, the definition and the
   * name — the three things that describe the block itself.
   *
   * The key is the identity. A package whose key is that of a built-in block is refused rather than
   * shadowing it: the two would be served from the same URL, and one of them would silently win.
   */
  async importPackage(siteId: string, data: Buffer): Promise<BlockImportResult> {
    const pkg = readBlockPackage(data)

    if (this.definitions.some((definition) => definition.block === pkg.block)) {
      throw new CustomError(
        'blockPackageConflict',
        `This wiki already has a built-in block called "${pkg.block}", and both would be served from the same address. Rename the block and package it again.`,
        409
      )
    }

    const [existing] = await WIKI.db
      .select({
        id: blocksTable.id,
        isCustom: blocksTable.isCustom,
        definition: blocksTable.definition
      })
      .from(blocksTable)
      .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.block, pkg.block)))
    if (existing && !existing.isCustom) {
      throw new CustomError(
        'blockPackageConflict',
        `This site already has a built-in block called "${pkg.block}".`,
        409
      )
    }

    const checksum = crypto.createHash('sha256').update(data).digest('hex')
    const values = {
      name: pkg.definition.name,
      description: pkg.definition.description,
      icon: pkg.definition.icon,
      definition: pkg.definition,
      packageData: data,
      checksum
    }

    let id: string
    if (existing) {
      await WIKI.db.update(blocksTable).set(values).where(eq(blocksTable.id, existing.id))
      id = existing.id
    } else {
      const [inserted] = await WIKI.db
        .insert(blocksTable)
        .values({
          ...values,
          siteId,
          block: pkg.block,
          isEnabled: true,
          isCustom: true,
          config: {}
        })
        .returning({ id: blocksTable.id })
      id = inserted.id
    }

    /*
      The files are not written here. `materialize` unpacks them from the row on the first request, so
      an upgrade lands on every instance of an HA set on its own — including one that was not running
      when the upload happened. All this has to do is make sure nothing stale is left behind on THIS
      instance, and tell the others to re-read the index.
    */
    await this.discardCached(siteId, pkg.block)
    await this.refreshCustomIndex()
    WIKI.events.outbound.emit('reloadBlocks')

    WIKI.logger.info(`Imported block ${pkg.block} (${pkg.files.size} file(s)) into site ${siteId}.`)
    return {
      id,
      block: pkg.block,
      name: pkg.definition.name,
      isNew: !existing,
      version: pkg.definition.version,
      previousVersion: existing ? (existing.definition as BlockDefinition).version : '',
      fileCount: pkg.files.size,
      packagedAt: pkg.packagedAt,
      packagedWith: pkg.packagedWith
    }
  }

  /**
   * Re-read which blocks are custom, on every site.
   *
   * Cheap — three small columns and no package bytes — and it is the only thing the serving route
   * consults per request.
   */
  async refreshCustomIndex(): Promise<void> {
    const rows = await WIKI.db
      .select({
        siteId: blocksTable.siteId,
        block: blocksTable.block,
        checksum: blocksTable.checksum
      })
      .from(blocksTable)
      .where(eq(blocksTable.isCustom, true))
    const index = new Map<string, Map<string, string>>()
    for (const row of rows) {
      const forSite = index.get(row.siteId) ?? new Map<string, string>()
      forSite.set(row.block, row.checksum)
      index.set(row.siteId, forSite)
    }
    this.customIndex = index
  }

  /**
   * The directory a custom block's files are served from, unpacking them first if need be.
   *
   * Null when this site has no custom block by that key, which is the ordinary answer — every request
   * for a built-in block asks this first.
   */
  async servingPathFor(siteId: string, block: string): Promise<string | null> {
    const checksum = this.customIndex.get(siteId)?.get(block)
    if (!checksum) {
      return null
    }
    const key = `${siteId}:${block}`
    if (this.materialized.get(key) !== checksum) {
      let pending = this.materializing.get(key)
      if (!pending) {
        pending = this.materialize(siteId, block, checksum).finally(() => {
          this.materializing.delete(key)
        })
        this.materializing.set(key, pending)
      }
      await pending
    }
    return path.join(this.cachePath, siteId, `block-${block}`)
  }

  /**
   * Unpack a custom block's package into the cache, unless it is already there at this version.
   *
   * The marker file beside the directory is what says which version that is, and it is written last —
   * so an unpack that died halfway leaves no marker, and the next request does it again rather than
   * serving half a block. The directory is built under a temporary name and moved into place for the
   * same reason: a request arriving mid-unpack sees the previous version or nothing, never a mixture.
   */
  private async materialize(siteId: string, block: string, checksum: string): Promise<void> {
    const siteDir = path.join(this.cachePath, siteId)
    const blockDir = path.join(siteDir, `block-${block}`)
    const markerPath = `${blockDir}.checksum`
    const key = `${siteId}:${block}`

    if (
      await readFile(markerPath, 'utf8').then(
        (value) => value === checksum,
        () => false
      )
    ) {
      this.materialized.set(key, checksum)
      return
    }

    const [row] = await WIKI.db
      .select({ packageData: blocksTable.packageData })
      .from(blocksTable)
      .where(and(eq(blocksTable.siteId, siteId), eq(blocksTable.block, block)))
    if (!row?.packageData) {
      throw new Error(`Block ${block} has no stored package to unpack.`)
    }
    const pkg = readBlockPackage(Buffer.from(row.packageData))

    const stagingDir = `${blockDir}.${crypto.randomBytes(6).toString('hex')}`
    try {
      for (const [filePath, bytes] of pkg.files) {
        const target = path.join(stagingDir, filePath)
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, bytes)
      }
      await rm(blockDir, { recursive: true, force: true })
      await rename(stagingDir, blockDir)
      await writeFile(markerPath, checksum, 'utf8')
    } catch (err) {
      await rm(stagingDir, { recursive: true, force: true })
      throw err
    }
    this.materialized.set(key, checksum)
    WIKI.logger.debug(`Unpacked block ${block} for site ${siteId} into the block cache.`)
  }

  /** Throw away one block's unpacked files, so that the next request writes them again. */
  private async discardCached(siteId: string, block: string): Promise<void> {
    const blockDir = path.join(this.cachePath, siteId, `block-${block}`)
    this.materialized.delete(`${siteId}:${block}`)
    await rm(`${blockDir}.checksum`, { force: true })
    await rm(blockDir, { recursive: true, force: true })
  }

  /**
   * Delete cached files for every block this instance has no business serving, and report how many
   * entries went.
   *
   * `discardCached` covers the instance that handled the delete and only that one. The `reloadBlocks`
   * event carries no payload, so the others learn that a block is gone but not which files to drop —
   * and an instance that was down when it happened hears nothing at all. So this reconciles the cache
   * against the index rather than being told what changed, which is the same bargain `materialize`
   * already makes: every instance works out for itself whether the files it holds are the right ones.
   *
   * Whole site directories go too. `customIndex` holds only the sites that have a custom block, so a
   * directory for any other site is stale by definition — which is what eventually clears up after a
   * site that was deleted.
   *
   * Removing a block's files while a request is mid-`materialize` for that same block is possible and
   * harmless: it only happens for a block already gone from the index, so the request is going to 404
   * whichever of the two lands last, and anything left behind goes on the next sweep.
   */
  async sweepCache(): Promise<number> {
    // -> No cache directory at all is the normal state of an instance that has never served a custom
    //    block, not an error
    const siteDirs = await readdir(this.cachePath, { withFileTypes: true }).catch(() => [])
    let removed = 0
    for (const siteDir of siteDirs) {
      if (!siteDir.isDirectory() || !CACHE_SITE_DIR.test(siteDir.name)) {
        continue
      }
      const sitePath = path.join(this.cachePath, siteDir.name)
      const forSite = this.customIndex.get(siteDir.name)
      if (!forSite || forSite.size < 1) {
        await rm(sitePath, { recursive: true, force: true })
        removed++
        continue
      }
      for (const entry of await readdir(sitePath)) {
        const key = CACHE_ENTRY.exec(entry)?.[1]
        if (!key || forSite.has(key)) {
          continue
        }
        this.materialized.delete(`${siteDir.name}:${key}`)
        await rm(path.join(sitePath, entry), { recursive: true, force: true })
        removed++
      }
    }
    if (removed > 0) {
      WIKI.logger.info(
        `Swept ${removed} stale ${removed === 1 ? 'entry' : 'entries'} from the block cache.`
      )
    }
    return removed
  }

  /**
   * Throw away every unpacked block, for `flushCaches`.
   *
   * Nothing is lost: the packages are rows, and the next request for each block writes its files back.
   */
  async purgeCache(): Promise<void> {
    this.materialized.clear()
    await rm(this.cachePath, { recursive: true, force: true })
  }
}

export const blocks = new Blocks()
