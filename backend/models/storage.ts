import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs/promises'
import path from 'node:path'
import { and, asc, desc, eq, getTableColumns, inArray, lt, ne, sql } from 'drizzle-orm'
import { isEqual } from 'es-toolkit/predicate'
import {
  CustomError,
  dataPathRoot,
  dataPathSegments,
  INTERNAL_DATA_DIRS,
  isSensitiveMask,
  modulePropApplies,
  parseModuleProps,
  readModuleDefinition,
  resolveLocalPath
} from '../helpers/common.ts'
import { gitRemoteKind, isValidBranchName } from '../helpers/git.ts'
import {
  knownHostKeysFor,
  parseKnownHosts,
  sshFingerprint,
  sshHostLabel
} from '../helpers/sshHostKeys.ts'
import { storageReach } from '../helpers/storageReach.ts'
import {
  assets as assetsTable,
  sites as sitesTable,
  storage as storageTable,
  storageHostKeys as storageHostKeysTable,
  storageOutbox as storageOutboxTable,
  storageSyncState as storageSyncStateTable
} from '../db/schema.ts'
import type { ModuleProp } from '../helpers/common.ts'
import type { SshEndpoint, SshHostKey, TrustedHostKeys } from '../helpers/sshHostKeys.ts'
import type { StorageReach } from '../helpers/storageReach.ts'
import type { AssetKind } from './assets.ts'

/** The kinds of content a target can be asked to hold. */
export const CONTENT_TYPES = ['pages', 'images', 'documents', 'others', 'large'] as const

export type ContentType = (typeof CONTENT_TYPES)[number]

/**
 * The module every site stores its content in, and the only one that is guaranteed to work: assets
 * and pages live in the wiki database. It cannot be disabled, as that would leave content nowhere.
 */
const DB_MODULE = 'db'

/** The target an import in progress is reading from. See `Storage.importingFrom`. */
const importSource = new AsyncLocalStorage<string>()

/** The batch the changes being made belong to. See `Storage.inBatch`. */
const batchScope = new AsyncLocalStorage<string>()

/** Whether absolute path `inner` is `outer` or somewhere below it. */
function isSameOrInside(inner: string, outer: string): boolean {
  const relative = path.relative(outer, inner)
  return relative.length < 1 || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * The first half of every per-target advisory lock (`exclusivelyFor`), the target's id hashed being
 * the second. The two-key form is a keyspace of its own, apart from the single-key locks elsewhere.
 */
const TARGET_LOCK_CLASS = 4210003

/** Which content type an asset falls into when it is not large enough to count as a large file. */
const CONTENT_TYPE_BY_KIND: Record<AssetKind, ContentType> = {
  image: 'images',
  document: 'documents',
  other: 'others'
}

/** What each content type is called in something an uploader reads. */
const CONTENT_TYPE_LABELS: Record<ContentType, string> = {
  pages: 'pages',
  images: 'images',
  documents: 'documents',
  others: 'other files',
  large: 'large files'
}

/**
 * What counts as a large file on a site that has never said.
 *
 * The site's own value lives in its config rather than on a target, because "large" has to mean the
 * same thing everywhere for the routing to be coherent: a file the disk target considers large and
 * the database does not would be claimed by neither, or by both.
 */
const DEFAULT_LARGE_THRESHOLD = '25MB'

/**
 * Whether a site's tree is filed under a folder named after the site.
 *
 * Off, because a target belongs to exactly one site: the folder an administrator configured IS this
 * site's folder, and a level for the site inside it would be a folder that never has a sibling. It is
 * turned on for the one case where that stops being true — two sites pointed at the same place.
 */
const DEFAULT_SITE_PREFIX = false

/**
 * Whether a site's tree is bracketed by locale.
 *
 * On, because the tree repeats itself across locales: `guides/logo.png` can exist once in each, and
 * without the folder all of them would be the same file. A single-locale wiki has no such collision
 * and can turn it off to be rid of an `en` folder that never has a sibling either.
 */
const DEFAULT_LOCALE_PREFIX = true

/**
 * Whether a markdown or AsciiDoc page's title travels as the H1 its file opens with.
 *
 * Off, because a file the wiki writes already carries the title in its front matter, and a heading
 * that appeared in every file on the day this was turned on would be a change nobody asked for. On is
 * for a tree written outside the wiki — a repository of READMEs, a static site's sources — where the
 * title IS the first heading, and taking it in as the body as well puts it on the page twice.
 */
const DEFAULT_STRIP_LEADING_H1 = false

/**
 * Whether a site's home page is filed as the README at the root of its tree.
 *
 * Off, because `home` is what the home page has always been filed as, and a target that started
 * writing it somewhere else would leave the old file behind. On is for a repository whose front page
 * is its README, which is what every git host shows first.
 */
const DEFAULT_MAP_README_TO_HOME = false

/**
 * How often a target with a remote is synced, on a site that has never said.
 *
 * Five minutes, which is what the schedule was fixed at before it was configurable. Site-wide rather
 * than per target for the same reason as everything else here: the schedule is a property of how
 * often this site's content should reach the outside, not of any one place it reaches.
 */
const DEFAULT_SYNC_INTERVAL = '5m'

/** A sync interval, as it is written: a whole number of minutes or hours. */
const SYNC_INTERVAL = /^(\d+)\s?(m|h)$/i

/** Bytes in each unit a size threshold may be written with. See `parseSize`. */
const SIZE_UNIT_BYTES: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4
}

/**
 * How long the configured targets of a site are trusted before they are read again.
 *
 * The backstop rather than the mechanism: a saved change drops the entry on every instance at once
 * (`invalidateTargets`), and this only bounds how long an instance that missed the notification — its
 * listening connection was down at the time — goes on answering from the old configuration.
 */
const TARGET_CACHE_TTL_MS = 30_000

/**
 * How stale a target's recorded state may get before an unchanged outcome is written again.
 *
 * `recordState` runs on the success path of every upload, every page copy and every read, so writing
 * each one would put a row update behind each of them. Writing none of them was worse: an outcome
 * that never changes never gets a timestamp, which is how a target that had only ever succeeded came
 * to report no activity at all. A minute is under the resolution the Status card reads the timestamp
 * back at, so the cost buys nothing observable beyond it.
 */
const STATE_REFRESH_INTERVAL_MS = 60_000

/** An action a module knows how to run on demand, as declared by its `definition.yml`. */
/**
 * How a target is behaving, as opposed to how it is configured.
 *
 * `healthy` covers both "working" and "has not been asked to do anything yet". `error` is an
 * operation that failed and was reported to whoever asked — an upload refused. `warning` is one that
 * failed and was *not*: a page copy that could not be written, a file that could not be deleted. The
 * wiki carries on in that case, which is exactly why it needs saying somewhere an administrator will
 * see it.
 */
export const STORAGE_DELIVERY_MODES = ['streaming', 'direct'] as const

export type StorageDeliveryMode = (typeof STORAGE_DELIVERY_MODES)[number]

/**
 * How long a direct-access URL lasts on a target that has never said.
 *
 * Deliberately short. The link works for whoever holds it until it expires, with none of the wiki's
 * page rules behind it, so its lifetime is the window in which a reader can pass a restricted file to
 * somebody who could not have asked for it. Long enough to load a page and its images; not long
 * enough to be worth sharing.
 */
const DEFAULT_LINK_EXPIRATION = '5m'

/**
 * The longest a direct-access URL may be asked to last.
 *
 * Seven days, which is not this wiki's opinion but every provider's limit: SigV4, a Google V4
 * signature and an Azure user delegation SAS all refuse to sign for longer.
 */
const MAX_LINK_EXPIRATION_MINUTES = 7 * 24 * 60

/** What a site does when a target that should sign a URL cannot. See `directAccessUrlFor`. */
export const STORAGE_DIRECT_ACCESS_FALLBACKS = ['stream', 'error'] as const

export type StorageDirectAccessFallback = (typeof STORAGE_DIRECT_ACCESS_FALLBACKS)[number]

/** What a site does about a failed signature when it has never said. */
const DEFAULT_DIRECT_ACCESS_FALLBACK: StorageDirectAccessFallback = 'stream'

export const STORAGE_TARGET_STATUSES = ['healthy', 'warning', 'error'] as const

export type StorageTargetStatus = (typeof STORAGE_TARGET_STATUSES)[number]

export interface StorageTargetState {
  status: StorageTargetStatus
  /** What went wrong. Empty when healthy. */
  message: string
  /**
   * When this was last written, ISO-8601 to the millisecond, or null for a target that has not done
   * anything yet.
   */
  updatedAt: string | null
}

export interface StorageAction {
  /** Key of the handler on the module implementation, i.e. what gets called. */
  handler: string
  label: string
  hint: string
  /** Shown in red, and turned into a confirmation prompt by the admin area. */
  warn?: string
  icon: string
}

/** A storage module, as declared by its `definition.yml`. */
export interface StorageDefinition {
  key: string
  title: string
  description: string
  icon: string
  banner: string
  contentTypes: {
    defaultTypesEnabled: string[]
  }
  assetDelivery: {
    /**
     * Whether this module can hand a reader a URL to fetch the file from directly.
     *
     * The object stores can — a presigned URL or a shared access signature — and nothing else does:
     * a file on this machine's disk or in a git working copy has no address of its own that a
     * browser could reach. There is no `isStreamingSupported` beside it, because every target can be
     * read through the wiki; streaming is what a target does when it does not do this.
     */
    isDirectAccessSupported: boolean
    /**
     * Whether a site may nominate this module to answer readers' requests at all.
     *
     * True for everything but SFTP, which is a place to *put* a copy of the wiki rather than a place
     * to read one from: every image on every page would be an SSH round trip. A target like that is
     * still written to, still exported to and still imported from — it is only the Content Delivery
     * tab it stays out of.
     */
    isDeliverySupported: boolean
  }
  props: Record<string, ModuleProp>
  actions: StorageAction[]
  /**
   * Whether a `storage.ts` sits next to the definition.
   *
   * Actions are gated on this, so that the admin area never offers to run something that has no
   * implementation behind it, and so is dispatching content: a target whose module is definition-only
   * cannot be asked to hold anything.
   */
  hasImplementation: boolean
}

/** A configured target: the module definition, plus how this site has it set up. */
export interface StorageTarget {
  id: string
  siteId: string
  module: string
  isEnabled: boolean
  title: string
  description: string
  icon: string
  banner: string
  contentTypes: {
    activeTypes: string[]
  }
  assetDelivery: {
    isDirectAccessSupported: boolean
    /** Whether this target may be nominated to serve content. See the definition's own field. */
    isDeliverySupported: boolean
    /**
     * How a reader's request for a file is answered from this target.
     *
     * `streaming` reads the bytes and sends them through the wiki, which every target can do.
     * `direct` answers with a redirect to a URL the store signed, so the bytes never pass through
     * this server at all — faster, and much of the reason to put content in an object store. Only
     * consulted on the target a site has nominated for the content type; see `servedTypes`.
     */
    mode: StorageDeliveryMode
    /**
     * The origin a direct-access URL is built on, in place of the store's own.
     *
     * A CDN or a custom domain in front of the bucket. The URL becomes `<baseUrl>/<key>?<signature>`
     * whichever store it is, and the signature is made *for that host* rather than translated onto
     * it afterwards — see each module's `presignAsset`, because S3 and GCS sign the host and Azure
     * does not. Empty means the store's own address.
     *
     * It stands in for the bucket, not for whatever the target's `pathPrefix` starts at: the key is
     * signed prefix and all, so a domain pointed at the prefix rather than at the root of the bucket
     * asks for a path the signature was not made over.
     */
    baseUrl: string
    /** How long a direct-access URL stays valid, as `5m` or `2h`. See `parseInterval`. */
    linkExpiration: string
    /**
     * The content types this target is the site's delivery source for, i.e. the ones a reader's
     * request for a file is answered from here.
     *
     * A subset of `contentTypes.activeTypes` — a target cannot serve what it was never asked to
     * store — and, across a site, each type names at most one target. Nothing here is about pages:
     * a page is read from its own row and never from a target.
     */
    servedTypes: string[]
  }
  props: Record<string, ModuleProp>
  config: Record<string, any>
  actions: StorageAction[]
  /**
   * The outcome of the last thing this target was asked to do — see `recordState`, which is the only
   * thing that writes it. Not part of `StorageTargetInput`: it is observed, not configured.
   */
  state: StorageTargetState
}

/** A folder on this server that one storage target is configured to use. See `Storage.localRoots`. */
export interface StorageLocalRoot {
  targetId: string
  /** Absolute */
  path: string
}

/** The shape a target is written with. Every field is optional, i.e. it doubles as a patch. */
export interface StorageTargetInput {
  id: string
  isEnabled?: boolean
  contentTypes?: {
    activeTypes?: string[]
  }
  assetDelivery?: {
    mode?: StorageDeliveryMode
    baseUrl?: string
    linkExpiration?: string
    servedTypes?: string[]
  }
  config?: Record<string, any>
}

/**
 * Who a change is attributed to, for a target that records authorship.
 *
 * Only git has any use for this today, as the author of the commit it makes. Resolved from a user id
 * by `actorFor` rather than carried around as a name and an address, so that the models dispatching
 * content pass what they already have and only a target that actually needs the identity pays for
 * looking it up.
 */
export interface StorageActor {
  name: string
  email: string
}

/**
 * How a target lays its tree out, which is the same answer for every target of a site.
 *
 * Two settings and the locale they are read against, resolved together because neither of them means
 * anything on its own — see `pathPrefixFor`, which is the only thing that should be applying them,
 * and `parseStoredPath`, which reads a path back the same way. Site-wide rather than per target for
 * the same reason `largeThreshold` is: a file has to be at the same place in every target's tree, or
 * a target enabled later would be looking for content under a layout the one before it never wrote.
 */
export interface StoragePathLayout {
  /** Whether the tree is filed under a folder named after the site. */
  sitePrefix: boolean
  /**
   * Whether the tree is bracketed by locale.
   *
   * Off means the site stores its primary locale only, at the root: there is nowhere else to put the
   * others without a folder to tell them apart.
   */
  localePrefix: boolean
  /** The locale that is stored at the root when `localePrefix` is off. */
  primaryLocale: string
}

/** The site-wide half of the storage configuration, i.e. everything that is not on a target. */
export interface StorageSiteConfigInput {
  largeThreshold?: string
  sitePrefix?: boolean
  localePrefix?: boolean
  stripLeadingH1?: boolean
  mapReadmeToHome?: boolean
  syncInterval?: string
  directAccessFallback?: StorageDirectAccessFallback
}

/**
 * Where an asset sits, which is all a target needs in order to find its copy of one.
 *
 * Deliberately not a record of where the bytes went: an asset is written to *every* target
 * configured to hold its kind, so there is no single place to record, and each target derives its
 * own from this the same way it derives a page's. What a read then does is pick which of those
 * targets to ask — see `deliveryTargetFor`.
 */
export interface StorageAssetRef {
  id: string
  siteId: string
  /**
   * Who is making this change, for a target that records authorship — see `actorFor`.
   *
   * Absent for a change no one person made: a bulk action, or a folder rename that moved a hundred
   * files. A target that cares falls back to whatever it is configured to attribute those to.
   */
  actorId?: string
  locale: string
  /** Slash-separated, without the file name. Empty at the site root. */
  folderPath: string
  fileName: string
  kind: AssetKind
  fileSize: number
}

/** Where an asset used to sit, for a target following a rename. */
export interface StorageAssetLocation {
  locale: string
  folderPath: string
  fileName: string
}

/** Where a page sits, which is all a target needs in order to find its copy of one. */
/** Where a page's copy sits on a target, which takes a locale as well as a path to say. */
export interface StoragePageLocation {
  locale: string
  path: string
}

export interface StoragePageRef {
  id: string
  siteId: string
  /** Who is making this change. As on `StorageAssetRef`. */
  actorId?: string
  /**
   * Why, in the author's words — the reason for change given on a save. A target that keeps history
   * records it with the change; absent when nobody gave one.
   */
  reason?: string
  locale: string
  /** Slash-separated, with no leading slash and no file extension. */
  path: string
  /**
   * What its editor produces, which is what decides the extension it is filed under.
   *
   * Carried on the reference rather than on the content because a delete and a move need it too, and
   * a target that guessed would be reaching for names belonging to other content — in a folder where
   * pages and assets sit together, `readme.html` may well be somebody's attachment.
   */
  contentType: string
}

/** A page as it is handed to a target: enough to write a file that stands on its own. */
export interface StoragePageContent {
  title: string
  description: string
  /** Which editor authored it, and so what the body is written in. */
  editor: string
  tags: string[]
  isPublished: boolean
  createdAt: Date
  updatedAt: Date
  /** The source, as the author wrote it. Never the render. */
  content: string
}

/** A change as a target queues it. See `storageOutbox` in the schema. */
export interface StorageOutboxChange {
  kind: 'page' | 'asset'
  op: 'put' | 'delete' | 'move'
  path: string
  previousPath?: string | null
  label: string
  previousLabel?: string | null
  message?: string | null
  data?: Buffer | null
  actorId?: string | null
}

/** A queued change as it is read back, without its bytes. */
export interface StorageQueuedChange extends Omit<StorageOutboxChange, 'data'> {
  id: number
  previousPath: string | null
  previousLabel: string | null
  message: string | null
  actorId: string | null
  /** The batch it was made in, if any — see `Storage.inBatch`. */
  batchId: string | null
  createdAt: Date
}

/** Where a target that syncs last agreed with its remote. See `storageSyncState` in the schema. */
export interface StorageSyncState {
  remote: string
  branch: string
  commit: string
}

/**
 * What a storage module implementation exports.
 *
 * Assets and pages are stored the same way — written to every target configured to hold them, and
 * addressed by where they sit rather than by a record of where they went. What differs is how a
 * failure is treated. A **page** is always in the database, so a target that could not keep up costs
 * the wiki a stale copy and the write is allowed to fail. An **asset** may have no copy in the
 * database at all, so every target claiming it has to accept the write or the upload fails.
 */
export interface StorageModule {
  /**
   * Whether this target has anywhere to put content in that locale, as the site is laid out now.
   *
   * Only a module addressing content by path has an answer worth giving, which is why it is optional:
   * a target that stores by id — the database — holds every locale whatever the layout says. Asked
   * *before* any of the fan-out is written, so that a target with no path for a file is skipped
   * rather than failing an upload the rest of the site is perfectly able to store. Nothing has gone
   * wrong when this answers false: it is the configuration saying so, so it costs the target no
   * recorded state and the uploader no error — unless it is the last target left, which is
   * `putAsset`'s to report.
   */
  canStore?: (target: StorageTarget, ref: { locale: string }) => boolean
  /** Store this target's copy of an asset's bytes, replacing any copy it already had. */
  putAsset: (target: StorageTarget, ref: StorageAssetRef, data: Buffer) => Promise<void>
  /** Read its copy back. Null when this target does not have one. */
  getAsset: (target: StorageTarget, ref: StorageAssetRef) => Promise<Buffer | null>
  /** Drop its copy. Must not fail over bytes that are already gone. */
  deleteAsset: (target: StorageTarget, ref: StorageAssetRef) => Promise<void>
  /** Follow a rename, `ref` being where the asset now sits. */
  moveAsset: (
    target: StorageTarget,
    ref: StorageAssetRef,
    previous: StorageAssetLocation
  ) => Promise<void>
  /** Write this target's copy of a page, replacing whatever copy it already had. */
  putPage: (target: StorageTarget, ref: StoragePageRef, page: StoragePageContent) => Promise<void>
  /** Drop its copy. Must not fail over a copy that is not there. */
  deletePage: (target: StorageTarget, ref: StoragePageRef) => Promise<void>
  /**
   * Follow a move, `ref` being where the page now is.
   *
   * `previous` carries the locale as well as the path, because a page can be moved between locales
   * and the two together are what locate the old file: the locale decides the folder the tree is
   * bracketed by, the path decides the rest.
   */
  movePage: (
    target: StorageTarget,
    ref: StoragePageRef,
    previous: StoragePageLocation
  ) => Promise<void>
  /**
   * A URL a reader can fetch this asset from directly, signed by the store.
   *
   * Only the object stores implement it, and only they declare `isDirectAccessSupported`. What comes
   * back is handed to the reader as a redirect, so it has to carry everything the response needs —
   * the type to serve it as, and whether the browser should display it or save it — because after
   * the redirect the wiki is no longer in the conversation.
   *
   * @param expiresInSeconds How long the URL must stay valid. Never longer than seven days, which is
   *   as far as any of these providers will sign.
   * @returns Null when this target cannot sign for this file, which the caller treats the same way as
   *   a failure — see `directAccessUrlFor`
   */
  presignAsset?: (
    target: StorageTarget,
    ref: StorageAssetRef,
    options: {
      expiresInSeconds: number
      /** What to declare the response as, i.e. the asset's own mime type. */
      contentType: string
      /** Set when the browser should save the file rather than display it. The file name to save as. */
      downloadAs?: string
    }
  ) => Promise<string | null>
  /** Handlers named by the definition's actions. */
  [handler: string]: any
}

/**
 * A size threshold as bytes.
 *
 * @returns Infinity for anything unparseable, so that a threshold nobody can read diverts no files
 *   rather than diverting all of them
 */
export function parseSize(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s?(b|kb|mb|gb|tb)$/i.exec(String(value ?? '').trim())
  if (!match) {
    return Number.POSITIVE_INFINITY
  }
  return Number(match[1]) * SIZE_UNIT_BYTES[match[2].toLowerCase()]
}

/**
 * A sync interval as whole minutes.
 *
 * @returns 0 for anything unparseable, which the scheduled task reads as "never" — a site whose
 *   interval nobody can make sense of is left alone rather than synced every tick
 */
export function parseInterval(value: string): number {
  const match = SYNC_INTERVAL.exec(String(value ?? '').trim())
  if (!match) {
    return 0
  }
  const amount = Number(match[1])
  return match[2].toLowerCase() === 'h' ? amount * 60 : amount
}

/**
 * Storage model
 *
 * A storage target is one module configured for one site — the local disk for images, the database
 * for everything else, and so on. Each module lives in `modules/storage/<key>/definition.yml`, which
 * declares what it supports and what it needs configured, next to a `storage.ts` holding the code
 * that actually moves bytes. Every site gets a row per module (see `syncSite`), so a target always
 * has a stable ID whether or not it has ever been enabled.
 *
 * An asset's metadata — its name, its place in the tree, its size and type — stays in the database
 * whatever holds the file. What a non-database target takes off the database's hands is the one
 * column that grows without bound.
 *
 * Nothing records where a given file went, because there is no single answer: a write goes to every
 * target claiming the content (`writeTargetsFor`) and a read picks one of them (`deliveryTargetsFor`),
 * both derived from the configuration as it stands rather than from anything stored per file.
 */
class Storage {
  /** Definitions read from disk, refreshed by `refreshFromDisk()`. */
  definitions: StorageDefinition[] = []

  /**
   * Every module on disk, including those whose definition could not be read. Null when the folder
   * itself could not be, and so nothing is known.
   */
  installedKeys: string[] | null = null

  /** Implementations loaded by `ensureModule()`, keyed by module. */
  modules: Record<string, StorageModule> = {}

  /** Configured targets, keyed by site. See `TARGET_CACHE_TTL_MS` for what keeps this honest. */
  targetCache = new Map<string, { targets: StorageTarget[]; cachedAt: number }>()

  /** Resolved authors, keyed by user id. See `actorFor`. */
  actorCache = new Map<string, StorageActor>()

  /**
   * Load the storage module definitions from disk. One that cannot be read is skipped with a warning,
   * not the rest: the others are where the wiki's files are.
   */
  async refreshFromDisk(): Promise<void> {
    const storagePath = path.join(WIKI.SERVERPATH, 'modules/storage')
    const definitions: StorageDefinition[] = []
    this.installedKeys = null
    try {
      const dirs = await fs.readdir(storagePath)
      for (const dir of dirs) {
        try {
          definitions.push(await this.readDefinition(path.join(storagePath, dir)))
        } catch (err: any) {
          WIKI.logger.warn(`Skipping storage module ${dir}: ${err.message}`)
        }
      }
      this.installedKeys = dirs
      // -> The database target first, then alphabetically: it is the one every site starts with
      this.definitions = definitions.sort((a, b) =>
        a.key === DB_MODULE ? -1 : b.key === DB_MODULE ? 1 : a.title.localeCompare(b.title)
      )
      WIKI.logger.info(`Found ${this.definitions.length} storage modules [ OK ]`)
    } catch (err: any) {
      this.definitions = []
      WIKI.logger.error(
        `Could not read the storage module definitions at ${storagePath} [ FAILED ]`
      )
      WIKI.logger.error(err.message)
    }
  }

  /**
   * One module's definition, completed with what it leaves out.
   *
   * @throws When it cannot be read, or is not a definition
   */
  private async readDefinition(modulePath: string): Promise<StorageDefinition> {
    const parsed = await readModuleDefinition(modulePath)
    const defaultTypes = parsed.contentTypes?.defaultTypesEnabled ?? []
    // -> Copied into every site's row by `syncSite`, where it would outlive the mistake
    if (!Array.isArray(defaultTypes)) {
      throw new Error('contentTypes.defaultTypesEnabled in definition.yml must be a list.')
    }
    return {
      ...parsed,
      contentTypes: { defaultTypesEnabled: defaultTypes },
      // -> Props carry a display `order`, applied once here so that every consumer — the admin
      //    area included — reads them in the order the module meant them to be shown in
      props: Object.fromEntries(
        Object.entries(parseModuleProps(parsed.props)).sort(([, a], [, b]) => a.order - b.order)
      ),
      // -> Declared as a map keyed by handler, which is far more readable in YAML than a list of
      //    objects, but the handler has to travel with the action for it to be callable
      actions: Object.entries(parsed.actions ?? {}).map(([handler, action]) => ({
        handler,
        ...(action as Omit<StorageAction, 'handler'>)
      })),
      // -> Serving is the ordinary thing for a target to do, so a module has to opt *out* of it;
      //    handing out direct links is the opposite, something a module has to opt *in* to
      assetDelivery: {
        isDirectAccessSupported: parsed.assetDelivery?.isDirectAccessSupported ?? false,
        isDeliverySupported: parsed.assetDelivery?.isDeliverySupported ?? true
      },
      hasImplementation: await this.hasImplementation(parsed.key)
    } as StorageDefinition
  }

  /**
   * Whether the module has any code to run, as opposed to only a definition
   */
  async hasImplementation(key: string): Promise<boolean> {
    try {
      await fs.access(path.join(WIKI.SERVERPATH, 'modules/storage', key, 'storage.ts'))
      return true
    } catch {
      return false
    }
  }

  /**
   * A single definition, or null when nothing on disk declares that key
   */
  getDefinition(key: string): StorageDefinition | null {
    return this.definitions.find((d) => d.key === key) ?? null
  }

  /**
   * Give a site a row per installed module, and drop rows for modules no longer on disk.
   *
   * Existing rows are left alone: their settings belong to the site, whereas everything the
   * definition declares is read from disk on every request rather than copied into the row.
   */
  async syncSite(siteId: string): Promise<void> {
    const existing = await WIKI.db
      .select({ module: storageTable.module })
      .from(storageTable)
      .where(eq(storageTable.siteId, siteId))
    const existingKeys = existing.map((t) => t.module)

    for (const definition of this.definitions) {
      if (existingKeys.includes(definition.key)) {
        continue
      }
      await WIKI.db.insert(storageTable).values({
        siteId,
        module: definition.key,
        // -> Content has to land somewhere from the moment a site exists
        isEnabled: definition.key === DB_MODULE,
        contentTypes: {
          activeTypes: definition.contentTypes?.defaultTypesEnabled ?? []
        },
        assetDelivery: {
          // -> Streaming whatever the module can do: reading through the wiki is the behaviour that
          //    needs no configuration and leaks no links, so direct access is opted into
          mode: 'streaming' satisfies StorageDeliveryMode,
          baseUrl: '',
          linkExpiration: DEFAULT_LINK_EXPIRATION,
          // -> A new target serves nothing until a site says so: content already uploaded is not on
          //    it, so nominating it as a source on its own would answer 404 for every existing file
          servedTypes: definition.key === DB_MODULE ? [...CONTENT_TYPES] : []
        },
        // -> Nothing has gone wrong with a target that has not been asked for anything yet
        state: { status: 'healthy', message: '', updatedAt: null } satisfies StorageTargetState,
        config: this.buildConfig(definition.key)
      })
    }

    // -> A module removed from disk should not linger in the admin list. One that is there but could
    //    not be read keeps its row: that holds the site's settings and credentials for it, which have
    //    to still be there once its definition is fixed.
    const installedKeys = this.installedKeys
    const orphaned = installedKeys ? existingKeys.filter((key) => !installedKeys.includes(key)) : []
    if (orphaned.length > 0) {
      await WIKI.db
        .delete(storageTable)
        .where(and(eq(storageTable.siteId, siteId), inArray(storageTable.module, orphaned)))
    }
    this.targetCache.delete(siteId)
  }

  /**
   * Register the installed storage modules for every site. Called at boot, after the sites cache.
   */
  async syncAllSites(): Promise<void> {
    WIKI.logger.info('Registering storage targets for all sites...')
    const sites = await WIKI.db.select({ id: sitesTable.id }).from(sitesTable)
    for (const site of sites) {
      await WIKI.models.storage.syncSite(site.id)
    }
    WIKI.logger.info(`Registered storage targets for ${sites.length} sites [ OK ]`)
  }

  /**
   * The stored target rows, without anything merged in from disk
   */
  async getTargets({
    siteId,
    enabledOnly = false
  }: { siteId?: string; enabledOnly?: boolean } = {}) {
    const conditions = [
      siteId ? eq(storageTable.siteId, siteId) : undefined,
      enabledOnly ? eq(storageTable.isEnabled, true) : undefined
    ].filter(Boolean)
    return WIKI.db
      .select()
      .from(storageTable)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
  }

  /**
   * Every target of a site, in the order the admin area lists them.
   *
   * Config values are completed from the module's declared defaults, so a prop added to a module
   * after a target was configured is returned with its default rather than as a missing key.
   *
   * **These are the real values, credentials included** — they are what the modules are handed. A
   * route answering with them owes the client `maskSensitiveProps` first; see `api/storage.ts`.
   */
  async getSiteTargets(siteId: string): Promise<StorageTarget[]> {
    const rows = await this.getTargets({ siteId })
    const targets: StorageTarget[] = []
    // -> Driven by the definitions rather than by the rows, so that the list is ordered the same way
    //    and a module dropped on disk without a restart is simply absent instead of half-present
    for (const definition of this.definitions) {
      const row = rows.find((t) => t.module === definition.key)
      if (!row) {
        continue
      }
      const contentTypes = (row.contentTypes ?? {}) as Record<string, any>
      const assetDelivery = (row.assetDelivery ?? {}) as Record<string, any>
      const state = (row.state ?? {}) as Record<string, any>
      targets.push({
        id: row.id,
        siteId,
        module: definition.key,
        isEnabled: row.isEnabled,
        title: definition.title,
        description: definition.description,
        icon: definition.icon,
        banner: definition.banner,
        contentTypes: {
          activeTypes: contentTypes.activeTypes ?? []
        },
        assetDelivery: {
          isDirectAccessSupported: definition.assetDelivery.isDirectAccessSupported,
          isDeliverySupported: definition.assetDelivery.isDeliverySupported,
          mode: (STORAGE_DELIVERY_MODES as readonly string[]).includes(assetDelivery.mode)
            ? (assetDelivery.mode as StorageDeliveryMode)
            : 'streaming',
          baseUrl: assetDelivery.baseUrl ?? '',
          linkExpiration: assetDelivery.linkExpiration || DEFAULT_LINK_EXPIRATION,
          servedTypes: assetDelivery.servedTypes ?? []
        },
        props: definition.props,
        config: this.buildConfig(definition.key, {}, row.config as Record<string, any>),
        // -> An action with nothing behind it cannot be run
        actions: definition.hasImplementation ? definition.actions : [],
        state: {
          status: (STORAGE_TARGET_STATUSES as readonly string[]).includes(state.status)
            ? (state.status as StorageTargetStatus)
            : 'healthy',
          message: typeof state.message === 'string' ? state.message : '',
          updatedAt: typeof state.updatedAt === 'string' ? state.updatedAt : null
        }
      })
    }
    return targets
  }

  /**
   * Drop a site's cached targets here and on every other instance.
   *
   * A target's configuration decides where an upload is written and whether a page save is queued for
   * git at all, so an instance answering from the old one for the length of `TARGET_CACHE_TTL_MS`
   * would write into a target that was just switched off — or, for a git target just set to Pull
   * only, queue changes nothing will ever publish. Not emitted from `syncSite`, which every instance
   * runs for itself at boot.
   */
  invalidateTargets(siteId: string): void {
    this.targetCache.delete(siteId)
    WIKI.events.outbound.emit('reloadStorageTargets', siteId)
  }

  /**
   * The same list, answered from memory where it can be.
   *
   * What every upload and every cache-missing read resolves through, hence the cache: those are hot
   * paths, and the answer changes only when an administrator saves the storage form.
   */
  async getCachedSiteTargets(siteId: string): Promise<StorageTarget[]> {
    const cached = this.targetCache.get(siteId)
    if (cached && Date.now() - cached.cachedAt < TARGET_CACHE_TTL_MS) {
      return cached.targets
    }
    const targets = await this.getSiteTargets(siteId)
    this.targetCache.set(siteId, { targets, cachedAt: Date.now() })
    return targets
  }

  /**
   * A single target of a site, or null if there is no such target
   */
  async getSiteTargetById(siteId: string, id: string): Promise<StorageTarget | null> {
    return (await this.getSiteTargets(siteId)).find((t) => t.id === id) ?? null
  }

  /**
   * Merge incoming config values onto the ones already stored, keeping only what the module declares.
   *
   * Read-only props are never taken from the client: they are declarations of something the server
   * does not support changing, so the stored value (or the module default) always wins.
   *
   * A sensitive prop that comes back as the mask is left alone for the same reason — that is the
   * value the client was handed in place of the secret, so sending it back says "unchanged" and
   * storing it would overwrite the credential with a row of dots. An empty string is not the mask
   * and does clear it.
   *
   * **Except where the target is being pointed somewhere else.** A stored secret is kept only for the
   * destination it was entered for: when the patch changes a `credentialScope` prop (git's
   * Repository URI, an SFTP host or port, an S3 endpoint), every sensitive prop it does not
   * set again — sent back as the mask or left out — is dropped rather than kept. Otherwise whoever
   * holds `manage:storage` could re-point a target an administrator set up at a server of their own,
   * leave the password as the mask, and have the next sync hand it over: a git remote asks for basic
   * auth and is sent the token, an SSH server is sent the password. `validateConfig` refuses such a
   * patch while the secret is in use, so in practice what is dropped here is a secret the target's
   * other settings no longer show (a password left behind on a target switched to SSH keys), which
   * would otherwise be carried to the new destination and switched back on there.
   */
  buildConfig(
    moduleKey: string,
    incoming: Record<string, any> = {},
    existing: Record<string, any> = {}
  ): Record<string, any> {
    const props = this.getDefinition(moduleKey)?.props ?? {}
    const rescoped = this.changedCredentialScope(props, incoming, existing).length > 0
    const config: Record<string, any> = {}
    for (const [key, prop] of Object.entries(props)) {
      const current = existing[key] !== undefined ? existing[key] : prop.default
      if (prop.readOnly) {
        config[key] = current
      } else if (incoming[key] === undefined || isSensitiveMask(prop, incoming[key])) {
        config[key] = prop.sensitive && rescoped ? prop.default : current
      } else {
        config[key] = incoming[key]
      }
    }
    return config
  }

  /**
   * The `credentialScope` props a patch changes: those that say what the target's credentials are
   * presented to. Compared with the stored value as written, so a URL respelled counts as changed —
   * the cost of that is a password typed again, and the cost of a lenient comparison would be
   * deciding which two spellings reach the same server.
   */
  changedCredentialScope(
    props: Record<string, ModuleProp>,
    incoming: Record<string, any>,
    existing: Record<string, any>
  ): ModuleProp[] {
    return Object.entries(props)
      .filter(([key, prop]) => {
        if (!prop.credentialScope || prop.readOnly || incoming[key] === undefined) {
          return false
        }
        const current = existing[key] !== undefined ? existing[key] : prop.default
        return incoming[key] !== current
      })
      .map(([, prop]) => prop)
  }

  /**
   * Why a folder a target writes into (a `data` path prop) may not be this one, or null when it may.
   * The rules that hold regardless of what any other target is configured with, so they are what the
   * modules check again before they use a folder (`resolveRoot`): the setting allowing a folder
   * outside the data directory can be turned off after one was saved.
   *
   * - **Inside the data directory, a folder of its own.** Not the data directory itself, which
   *   contains everything below; not inside one of `INTERNAL_DATA_DIRS` — `secure` holds other
   *   targets' SSH keys, `cache` the files and blocks served to readers.
   * - **Outside it, only while `security.storageAllowExternalPaths` is on**, and then never around the
   *   data directory, nor the wiki's installation folder, inside it or around it: a disk target reads
   *   every file in its folder in and writes uploads out into it, and a git target runs
   *   `git clean -ffdx` over its own, so either one at the installation folder reads the wiki's
   *   config and replaces its code.
   * - **Never under a folder named with a leading dot**, which is how `.git` is kept out: a disk target
   *   writing into a repository's `.git` can put a `core.fsmonitor` in its `config`, which git runs as
   *   a command. Nothing a storage target writes for itself starts with a dot (`isIgnoredPath`).
   *
   * Compared without case, since a case-insensitive file system makes `Secure` the same folder.
   *
   * @param title What the folder is called in the refusal — the prop's title
   */
  localPathRefusal(title: string, value: string): string | null {
    const resolved = resolveLocalPath(value)
    if (
      path
        .relative(path.parse(resolved).root, resolved)
        .split(path.sep)
        .some((segment) => segment.startsWith('.'))
    ) {
      return `${title} cannot be a folder whose name starts with a dot, or inside one.`
    }
    const segments = dataPathSegments(value)?.map((segment) => segment.toLowerCase())
    if (segments) {
      if (segments.length < 1) {
        return `${title} has to be a folder of its own inside the wiki's data directory, not the data directory itself.`
      }
      if ((INTERNAL_DATA_DIRS as readonly string[]).includes(segments[0])) {
        return `${title} cannot be the "${segments[0]}" folder of the data directory, or inside it: the wiki keeps that folder for itself.`
      }
      return null
    }
    if (!WIKI.models.security.storagePolicy().allowExternalPaths) {
      return `${title} has to be a folder inside the wiki's data directory (${dataPathRoot()}). A folder elsewhere on this server can be used only while "Allow Local Paths Outside the Data Directory" is on under Admin → Security → Outbound Access.`
    }
    const lower = resolved.toLowerCase()
    const dataRoot = dataPathRoot().toLowerCase()
    const installRoot = path.resolve(WIKI.ROOTPATH).toLowerCase()
    if (isSameOrInside(dataRoot, lower)) {
      return `${title} cannot contain the wiki's data directory (${dataPathRoot()}).`
    }
    if (isSameOrInside(lower, installRoot) || isSameOrInside(installRoot, lower)) {
      return `${title} cannot be the wiki's installation folder (${path.resolve(WIKI.ROOTPATH)}), a folder inside it other than the data directory, or a folder containing it.`
    }
    return null
  }

  /**
   * Whether a path prop may be set to this value.
   *
   * - **An unchanged value is always allowed.** The admin area sends every target's whole
   *   configuration back on any save, and the storage settings can be narrowed after a value was
   *   saved, so treating a value nobody touched as a change would lock the whole form. What enforces
   *   the settings on such a value is the module, which checks again before it uses one. The
   *   comparison is between RESOLVED paths, so re-spelling `./data/content` as `data/content` is
   *   correctly not a change.
   * - **An empty value is a path being removed**, which falls back on the prop's default for a
   *   folder and on no key at all for a key file.
   * - **A `data` path** is held to `localPathRefusal`, and may not be the same folder as another
   *   target's, or inside it, or around it — on any site, enabled or not, since enabling a target later
   *   is not a path change and is never checked again.
   * - **A `credential` path**, a key file on this server, can be set only while local credentials are
   *   allowed (`security.storageAllowLocalCredentials`).
   *
   * @param stored The value as it currently stands, absent on a target being created
   * @param otherRoots The folders every OTHER target uses, as they will stand once this request is
   *   applied — see `localRoots`
   * @returns The reason it is refused, or null when it is allowed
   */
  checkLocalPath(
    prop: ModuleProp,
    value: unknown,
    stored: unknown,
    otherRoots: StorageLocalRoot[]
  ): string | null {
    if (typeof value !== 'string') {
      // -> Left to the type check below, which words it for the prop rather than for the path
      return null
    }
    const unchanged =
      typeof stored === 'string' &&
      (value === stored ||
        // -> Both empty, both meaning "not set": neither resolves to a path to compare
        (value.length > 0 &&
          stored.length > 0 &&
          resolveLocalPath(value) === resolveLocalPath(stored)))
    if (unchanged || value.length < 1) {
      return null
    }
    if (prop.localPath === 'credential') {
      return WIKI.models.security.storagePolicy().allowLocalCredentials
        ? null
        : `${prop.title} is a file on this server, which a storage target can read only while "Allow Use of Local Credentials / Environment Variables" is on under Admin → Security → Outbound Access.`
    }
    const refusal = this.localPathRefusal(prop.title, value)
    if (refusal) {
      return refusal
    }
    const resolved = resolveLocalPath(value).toLowerCase()
    const overlapping = otherRoots.find((root) => {
      const other = root.path.toLowerCase()
      return isSameOrInside(resolved, other) || isSameOrInside(other, resolved)
    })
    if (overlapping) {
      return `${prop.title} overlaps ${overlapping.path}, which another storage target uses. Each target needs a folder of its own, neither inside another target's nor around it.`
    }
    return null
  }

  /**
   * Whether a git remote prop may be set to this value: a repository on another machine, for every
   * caller and regardless of what the storage settings say.
   *
   * A remote on this machine — a path, relative or absolute, or a `file://` URL — reads any
   * repository the wiki can read, and pushing to one runs `receive-pack` in that folder under ITS
   * `config`, which can name a command (`core.alternateRefsCommand`, for one). Another target's working
   * copy holds whatever its remote holds, a repository's layout included, so that is command execution
   * for whoever can point one target at a folder inside another. A remote helper (`ext::`, `fd::`) or
   * an unknown scheme is refused with it, as git's own reach rather than the network's.
   *
   * Checked even when unchanged: the `storage-reach-cleanup` migration cleared every stored remote this
   * refuses. An empty value is a repository kept in the target's own folder and never pushed.
   *
   * @returns The reason it is refused, or null when it is allowed
   */
  checkGitRemote(prop: ModuleProp, value: unknown): string | null {
    if (typeof value !== 'string' || value.length < 1) {
      return null
    }
    switch (gitRemoteKind(value)) {
      case 'network':
        return null
      case 'local':
        return `${prop.title} has to be a repository on another server, never a path or a file:// URL on this one.`
      default:
        return `${prop.title} has to be an https://, http://, ssh:// or git:// URL, or user@host:path.`
    }
  }

  /**
   * Every folder on this server that a storage target is configured to use: one entry per `data`
   * path prop of every target of every site, enabled or not, with these pending patches applied —
   * so that two targets moved onto the same folder in one request are each refused.
   *
   * An empty value counts as the prop's default, which is the folder the module falls back on.
   */
  async localRoots(
    patches: Array<{ target: StorageTarget; patch: StorageTargetInput }>
  ): Promise<StorageLocalRoot[]> {
    const roots: StorageLocalRoot[] = []
    for (const row of await this.getTargets()) {
      const definition = this.getDefinition(row.module)
      if (!definition) {
        continue
      }
      const pending = patches.find(({ target }) => target.id === row.id)?.patch.config
      const config = this.buildConfig(
        row.module,
        pending ?? {},
        (row.config ?? {}) as Record<string, any>
      )
      for (const [key, prop] of Object.entries(definition.props)) {
        if (prop.localPath !== 'data') {
          continue
        }
        const value = config[key] || prop.default
        if (typeof value === 'string' && value.length > 0) {
          roots.push({ targetId: row.id, path: resolveLocalPath(value) })
        }
      }
    }
    return roots
  }

  /**
   * Check incoming config values against what the module declares.
   *
   * The props are a runtime declaration read from a YAML file, so no JSON Schema can cover them —
   * without this, a boolean prop would happily store the string `"maybe"`.
   *
   * The same rules for every caller: `manage:system` is not a way round them. What a target may reach
   * beyond its own configuration is the storage settings' to say (`security.storagePolicy`).
   *
   * @param options.stored The config as it currently stands, which is what a path prop is compared
   *   against to decide whether this request is CHANGING it. Omit on a create, where there is none.
   * @param options.otherRoots What every other target's folders will be — see `localRoots`
   * @returns The reason it is invalid, or null when it is fine
   */
  validateConfig(
    moduleKey: string,
    incoming: Record<string, any> = {},
    options: {
      stored?: Record<string, any>
      otherRoots: StorageLocalRoot[]
    }
  ): string | null {
    const props = this.getDefinition(moduleKey)?.props ?? {}
    for (const [key, value] of Object.entries(incoming)) {
      const prop = props[key]
      // -> Unknown keys are dropped by buildConfig rather than refused: a module losing a prop must
      //    not make the admin area unable to save, and the mask is the value a client is given for a
      //    secret rather than one it is setting — `buildConfig` keeps what is stored for both
      if (!prop || prop.readOnly || value === undefined || isSensitiveMask(prop, value)) {
        continue
      }
      if (prop.localPath) {
        const refusal = this.checkLocalPath(prop, value, options.stored?.[key], options.otherRoots)
        if (refusal) {
          return refusal
        }
      }
      if (prop.git === 'remote') {
        const refusal = this.checkGitRemote(prop, value)
        if (refusal) {
          return refusal
        }
      }
      // -> For everybody, and even when unchanged: a name git refuses cannot sync, and one starting
      //    with a dash is an option to the commands it is handed to. Empty means the default
      if (
        prop.git === 'branch' &&
        typeof value === 'string' &&
        value.length > 0 &&
        !isValidBranchName(value)
      ) {
        return `"${value}" is not a valid ${prop.title}. A branch name cannot start with a dash or contain spaces, "..", or any of ~ ^ : ? * [ \\.`
      }
      // -> Left alone when it is on already, so that the rest of the form stays saveable once the setting
      //    is turned off; `trustedHostKeys` is what refuses to connect then
      if (
        prop.ssh === 'any-host-key' &&
        value === true &&
        options.stored?.[key] !== true &&
        !WIKI.models.security.storagePolicy().allowAnyHostKey
      ) {
        return `${prop.title} can be enabled only while "Allow Accepting Any SSH Host Key" is on under Admin → Security → Outbound Access.`
      }
      if (prop.ssh === 'known-hosts' && typeof value === 'string') {
        try {
          parseKnownHosts(value)
        } catch (err: any) {
          return `${prop.title} cannot be read: ${err.message}.`
        }
      }
      if (prop.enum) {
        // -> Enum entries are declared as `value` or `value|label`
        const allowed = prop.enum.map((entry) => entry.split('|')[0])
        if (!allowed.includes(`${value}`)) {
          return `"${value}" is not a valid value for ${prop.title}.`
        }
        continue
      }
      switch (prop.type) {
        case 'boolean':
          if (typeof value !== 'boolean') {
            return `${prop.title} must be true or false.`
          }
          break
        case 'number':
          if (typeof value !== 'number' || !Number.isFinite(value)) {
            return `${prop.title} must be a number.`
          }
          if (prop.min !== null && value < prop.min) {
            return `${prop.title} cannot be less than ${prop.min}.`
          }
          break
        default:
          if (typeof value !== 'string') {
            return `${prop.title} must be a string.`
          }
          // -> For everybody, and even when unchanged: an Azure account name is interpolated into
          //    the host the module connects to, so anything but the name itself can move that host
          if (prop.pattern && !new RegExp(`^(?:${prop.pattern})$`).test(value)) {
            return `"${value}" is not a valid ${prop.title}. ${prop.hint}`.trim()
          }
      }
    }
    // -> A secret in use on a target being pointed elsewhere has to be entered again, or emptied:
    //    `buildConfig` would drop it, and a save that answers OK and then fails every sync is no way
    //    to find that out. One the target's settings no longer show is dropped without asking, since
    //    nobody could see the field to empty it
    const stored = options.stored
    const moved = stored ? this.changedCredentialScope(props, incoming, stored) : []
    if (stored && moved.length > 0) {
      const config = this.buildConfig(moduleKey, incoming, stored)
      for (const [key, prop] of Object.entries(props)) {
        const value = incoming[key]
        const kept = value === undefined || isSensitiveMask(prop, value)
        if (
          prop.sensitive &&
          !prop.readOnly &&
          kept &&
          typeof stored[key] === 'string' &&
          stored[key].length > 0 &&
          modulePropApplies(prop, config)
        ) {
          const titles = moved.map((p) => p.title).join(' and ')
          return `${prop.title} has to be entered again, because the ${titles} changed: a stored credential is only kept for the destination it was entered for. Enter it again, or empty the field to remove it.`
        }
      }
    }
    return null
  }

  /**
   * Check a target patch against what its module supports.
   *
   * @param options.roots Every target's folders once this request is applied — see `localRoots`
   * @returns The reason it is invalid, or null when it is fine
   */
  validateTarget(
    target: StorageTarget,
    patch: StorageTargetInput,
    options: { roots: StorageLocalRoot[] }
  ): string | null {
    const definition = this.getDefinition(target.module)!
    if (patch.isEnabled === false && target.module === DB_MODULE) {
      return 'The database storage target cannot be disabled, as content would have nowhere to live.'
    }
    if (patch.isEnabled === true && !definition.hasImplementation) {
      return `${definition.title} cannot be enabled: this module has no implementation installed.`
    }
    const activeTypes = patch.contentTypes?.activeTypes
    if (activeTypes) {
      const unknown = activeTypes.find(
        (type) => !(CONTENT_TYPES as readonly string[]).includes(type)
      )
      if (unknown) {
        return `"${unknown}" is not a valid content type.`
      }
      if (target.module === DB_MODULE && !activeTypes.includes('pages')) {
        return 'The database storage target must keep holding pages.'
      }
    }
    const servedTypes = patch.assetDelivery?.servedTypes
    if (servedTypes) {
      const stored = activeTypes ?? target.contentTypes.activeTypes
      const unknown = servedTypes.find(
        (type) => !(CONTENT_TYPES as readonly string[]).includes(type)
      )
      if (unknown) {
        return `"${unknown}" is not a valid content type.`
      }
      // -> Serving is reading back what was written here, so a target can only be nominated for what
      //    it is also configured to store. The admin area only offers the types that qualify.
      const unstored = servedTypes.find((type) => !stored.includes(type))
      if (unstored) {
        return `${definition.title} cannot serve ${unstored}, as it is not configured to store them.`
      }
    }
    if (servedTypes && servedTypes.length > 0 && !definition.assetDelivery.isDeliverySupported) {
      return `${definition.title} cannot be a delivery source: it is a place to keep a copy of this site's content, not one to serve it from.`
    }
    const delivery = patch.assetDelivery
    if (delivery?.mode && !(STORAGE_DELIVERY_MODES as readonly string[]).includes(delivery.mode)) {
      return `"${delivery.mode}" is not a valid delivery mode.`
    }
    if (delivery?.mode === 'direct' && !definition.assetDelivery.isDirectAccessSupported) {
      return `${definition.title} cannot hand out direct links, so its content has to be streamed.`
    }
    if (delivery?.linkExpiration !== undefined) {
      const minutes = parseInterval(delivery.linkExpiration)
      if (minutes < 1) {
        return `"${delivery.linkExpiration}" is not a valid link expiration. Use a whole number of minutes or hours, such as "5m" or "1h".`
      }
      if (minutes > MAX_LINK_EXPIRATION_MINUTES) {
        return 'A direct link cannot be valid for more than 7 days, which is the longest any of these providers will sign for.'
      }
    }
    if (delivery?.baseUrl) {
      let parsed: URL
      try {
        parsed = new URL(delivery.baseUrl)
      } catch {
        return `"${delivery.baseUrl}" is not a valid Custom Base URL. Give the full origin, such as "https://files.example.com".`
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return 'The Custom Base URL must be an http or https address.'
      }
    }
    return this.validateConfig(target.module, patch.config, {
      stored: target.config,
      otherRoots: options.roots.filter((root) => root.targetId !== target.id)
    })
  }

  /**
   * Apply a patch to a target.
   *
   * Capabilities the module does not have are stored as off whatever was asked for — the admin area
   * disables those controls, but the values are the module's to decide, not the client's.
   *
   * @param target The target as it currently stands, which the caller already has from validating
   * @returns Whether the target was written
   */
  async updateTarget(
    siteId: string,
    target: StorageTarget,
    patch: StorageTargetInput
  ): Promise<boolean> {
    const definition = this.getDefinition(target.module)!

    const values: Partial<typeof storageTable.$inferInsert> = {}
    if (patch.isEnabled !== undefined) {
      values.isEnabled = patch.isEnabled
    }
    if (patch.contentTypes) {
      values.contentTypes = {
        activeTypes: patch.contentTypes.activeTypes ?? target.contentTypes.activeTypes
      }
    }
    /*
      A target that is off is nominated for nothing.

      Serving already falls back to the database while a target is off, so clearing this changes
      nothing today — what it prevents is later. A nomination left lying on a disabled target takes
      its content type back the moment somebody turns the target on again, and that is the one thing
      neither this method nor the admin area may do on its own: enabling a target is a statement about
      where content is *written*, and where it is *served from* is a separate answer the administrator
      gives separately.

      Worked out before the write rather than inside the branch below, because `isEnabled` and
      `assetDelivery` arrive independently — a patch that only turns the target off has to clear the
      nomination too, and a patch that nominates types while turning it off must not win.
    */
    const willBeEnabled = patch.isEnabled ?? target.isEnabled
    const servedTypes =
      willBeEnabled && definition.assetDelivery.isDeliverySupported
        ? (patch.assetDelivery?.servedTypes ?? target.assetDelivery.servedTypes)
        : []
    if (patch.assetDelivery || (!willBeEnabled && target.assetDelivery.servedTypes.length > 0)) {
      const mode = patch.assetDelivery?.mode ?? target.assetDelivery.mode
      values.assetDelivery = {
        // -> A module that cannot sign a URL is stored as streaming whatever was asked for, the same
        //    way an unsupported capability has always been handled here: it is the module's answer
        //    to give, not the client's
        mode: definition.assetDelivery.isDirectAccessSupported ? mode : 'streaming',
        baseUrl: patch.assetDelivery?.baseUrl ?? target.assetDelivery.baseUrl,
        linkExpiration: patch.assetDelivery?.linkExpiration ?? target.assetDelivery.linkExpiration,
        servedTypes
      }
    }
    if (patch.config !== undefined) {
      values.config = this.buildConfig(target.module, patch.config, target.config)
      // -> The recorded state is how the OLD configuration behaved, and says nothing about the new
      //    one — a bucket that did not exist goes on reading as an error after it has been fixed. So a
      //    changed configuration starts over as a new target does, with nothing asked of it yet.
      //    Compared because the whole form is sent back on any save, configuration changed or not.
      if (!isEqual(values.config, target.config)) {
        values.state = {
          status: 'healthy',
          message: '',
          updatedAt: null
        } satisfies StorageTargetState
      }
    }
    if (Object.keys(values).length < 1) {
      return false
    }

    const result = await WIKI.db
      .update(storageTable)
      .set(values)
      .where(and(eq(storageTable.siteId, siteId), eq(storageTable.id, target.id)))
    this.invalidateTargets(siteId)
    return (result.rowCount ?? 0) > 0
  }

  // == SITE CONFIGURATION =============

  /**
   * The size at which this site starts calling a file large.
   *
   * Stored with the rest of the site's configuration, since it decides what every target is offered
   * rather than what any one of them accepts. See `DEFAULT_LARGE_THRESHOLD`.
   */
  largeThresholdFor(siteId: string): string {
    return WIKI.sites[siteId]?.config?.storage?.largeThreshold ?? DEFAULT_LARGE_THRESHOLD
  }

  /**
   * How this site's targets lay their tree out. See `StoragePathLayout`.
   */
  pathLayoutFor(siteId: string): StoragePathLayout {
    const config = WIKI.sites[siteId]?.config
    return {
      sitePrefix: config?.storage?.sitePrefix ?? DEFAULT_SITE_PREFIX,
      localePrefix: config?.storage?.localePrefix ?? DEFAULT_LOCALE_PREFIX,
      primaryLocale: config?.locales?.primary ?? 'en'
    }
  }

  /**
   * Whether this site's markdown and AsciiDoc pages are stored with their title as a leading H1.
   *
   * Read by `serializePage` and `importTree`, which are the two halves of it and have to agree: a
   * heading written out on the way to a target is taken back off on the way in, so a page survives
   * the round trip with the body it had. See `DEFAULT_STRIP_LEADING_H1`.
   */
  stripLeadingH1For(siteId: string): boolean {
    return WIKI.sites[siteId]?.config?.storage?.stripLeadingH1 ?? DEFAULT_STRIP_LEADING_H1
  }

  /**
   * Whether this site's home page is filed as the README at the root of its tree.
   *
   * `pageRelPath` and `importTree` read it, and a module writing to a tree it can see asks
   * `matchStoredReadme` which of the README's names is already there. See `DEFAULT_MAP_README_TO_HOME`.
   */
  mapReadmeToHomeFor(siteId: string): boolean {
    return WIKI.sites[siteId]?.config?.storage?.mapReadmeToHome ?? DEFAULT_MAP_README_TO_HOME
  }

  /**
   * What this site does when a direct link cannot be signed. See `directAccessFailed`.
   */
  directAccessFallbackFor(siteId: string): StorageDirectAccessFallback {
    const configured = WIKI.sites[siteId]?.config?.storage?.directAccessFallback
    return (STORAGE_DIRECT_ACCESS_FALLBACKS as readonly string[]).includes(configured)
      ? (configured as StorageDirectAccessFallback)
      : DEFAULT_DIRECT_ACCESS_FALLBACK
  }

  /**
   * How often this site's targets are synced, in whole minutes.
   *
   * Read by the scheduled task rather than by any module: a module is asked to sync and does, and how
   * often that happens is not its business.
   */
  syncIntervalFor(siteId: string): number {
    return parseInterval(WIKI.sites[siteId]?.config?.storage?.syncInterval ?? DEFAULT_SYNC_INTERVAL)
  }

  /**
   * The leading segments of every path a target writes for this site.
   *
   * The one place the layout is applied, so that a page and an asset of the same folder land beside
   * each other whatever it is set to, and so that a module reading a file back looks where the module
   * that wrote it put it. What follows is the target's own business: the folders of the tree, and then
   * a file name each kind of content decides for itself.
   *
   * The locale segment is the locale's SHORT code — `fr` rather than `fr-FR`, or whatever an
   * administrator aliased it to. It is what the wiki calls that locale, and a folder tree read by
   * people is where that matters most.
   *
   * @returns Null for content the layout has no place for — a secondary locale on a site storing only
   *   its primary one. Not an error: it is what the site asked for, and each operation decides what
   *   that means for it. A write is the one that cannot shrug (`putAsset` in the disk module).
   */
  pathPrefixFor(siteId: string, locale: string): string[] | null {
    const layout = this.pathLayoutFor(siteId)
    const prefix = layout.sitePrefix ? [siteId] : []
    if (layout.localePrefix) {
      const segment = WIKI.models.locales.shortCodeFor(locale)
      /*
        Exactly one segment, and the locale's own. A locale is chosen from the ones a site offers
        (`sites.localeToWrite`) and nothing here should ever see another, but the key is the one
        place a bad one stops being a harmless string: `en/secret` would make a file in it the file
        `secret/…` in `en`, and `fr` stored for a locale whose code is `fr-FR` would be that locale's
        folder. Answered as content the layout has no place for, so the target neither writes it nor
        reads another file in its place.
      */
      if (
        !segment ||
        segment === '.' ||
        segment === '..' ||
        /[/\\\0]/.test(segment) ||
        WIKI.models.locales.localeForShortCode(locale) !== locale
      ) {
        return null
      }
      return [...prefix, segment]
    }
    return locale === layout.primaryLocale ? prefix : null
  }

  /**
   * Read a stored path back: which locale it belongs to, and where it sits under the prefix.
   *
   * The exact inverse of `pathPrefixFor`, and here rather than in the module that walks a folder
   * because the two have to agree — an import that reads a path differently from the way it was
   * written takes content in under the wrong name.
   *
   * @param segments The path relative to the target's root, already split, file name included
   * @returns The remaining segments and the locale they are in, or null for a path that is not part
   *   of this site's tree: another site's folder, or a file sitting where no locale can be read off it
   */
  parseStoredPath(
    siteId: string,
    segments: string[]
  ): { locale: string; segments: string[] } | null {
    const layout = this.pathLayoutFor(siteId)
    let rest = segments
    if (layout.sitePrefix) {
      // -> Which is what makes two sites able to share a folder: each ignores the other's half of it
      if (rest[0] !== siteId) {
        return null
      }
      rest = rest.slice(1)
    }
    let locale = layout.primaryLocale
    if (layout.localePrefix) {
      // -> A file straight in the root is outside the layout and belongs to no locale
      if (rest.length < 2) {
        return null
      }
      // -> The segment is normally the locale's short code, but a folder written before an alias was
      //    set still holds the plain one, so either is read back to the locale it names
      locale = WIKI.models.locales.localeForShortCode(rest[0])
      rest = rest.slice(1)
    }
    return rest.length > 0 ? { locale, segments: rest } : null
  }

  /**
   * Check the site-wide storage settings.
   *
   * @returns The reason they are invalid, or null when they are fine
   */
  validateSiteConfig(patch: StorageSiteConfigInput): string | null {
    if (
      patch.largeThreshold !== undefined &&
      !/^\d+(\.\d+)?\s?(B|KB|MB|GB|TB)$/i.test(patch.largeThreshold)
    ) {
      return `"${patch.largeThreshold}" is not a valid size threshold. Use a size such as "5MB".`
    }
    if (patch.syncInterval !== undefined && parseInterval(patch.syncInterval) < 1) {
      return `"${patch.syncInterval}" is not a valid sync interval. Use a whole number of minutes or hours, such as "5m" or "1h".`
    }
    if (
      patch.directAccessFallback !== undefined &&
      !(STORAGE_DIRECT_ACCESS_FALLBACKS as readonly string[]).includes(patch.directAccessFallback)
    ) {
      return `"${patch.directAccessFallback}" is not a valid answer for a failed direct link.`
    }
    return null
  }

  /**
   * Write the site-wide storage settings.
   *
   * Goes through the sites model rather than the table, so that the sites cache — which is where
   * `largeThresholdFor` and `pathLayoutFor` read them back from — is reloaded with them.
   *
   * Nothing is moved. The layout settings decide where content is written and looked for from now on,
   * and every file already stored stays where the previous layout put it — which is what the disk
   * target's export and import actions are for.
   *
   * @returns Whether anything was written
   */
  async updateSiteConfig(siteId: string, patch: StorageSiteConfigInput): Promise<boolean> {
    const config: Record<string, any> = {}
    for (const key of [
      'largeThreshold',
      'sitePrefix',
      'localePrefix',
      'stripLeadingH1',
      'mapReadmeToHome',
      'syncInterval',
      'directAccessFallback'
    ] as const) {
      if (patch[key] !== undefined) {
        config[key] = patch[key]
      }
    }
    if (Object.keys(config).length < 1) {
      return false
    }
    const updated = await WIKI.models.sites.updateSite(siteId, { config: { storage: config } })
    // -> A target's content type depends on the threshold, so the resolved list is now stale
    this.invalidateTargets(siteId)
    return updated
  }

  /**
   * How many files of a site a change to its storage configuration would put out of reach.
   *
   * Reads only, and answers about `isEnabled`, the content types and the threshold alone: those decide
   * which targets a file is looked for on. See `helpers/storageReach.ts` for what is counted.
   *
   * @param patch What the change would be saved with, already through `validateSiteConfig`
   */
  async reachAfter(
    siteId: string,
    patch: StorageSiteConfigInput & { targets?: StorageTargetInput[] }
  ): Promise<StorageReach> {
    const targets = (await this.getSiteTargets(siteId)).filter(
      (target) => this.getDefinition(target.module)?.hasImplementation
    )
    const before = targets.map((target) => ({
      id: target.id,
      isDatabase: target.module === DB_MODULE,
      isEnabled: target.isEnabled,
      activeTypes: target.contentTypes.activeTypes
    }))
    const after = before.map((target) => {
      const change = patch.targets?.find((t) => t.id === target.id)
      return {
        ...target,
        isEnabled: change?.isEnabled ?? target.isEnabled,
        activeTypes: change?.contentTypes?.activeTypes ?? target.activeTypes
      }
    })

    const current = this.largeThresholdFor(siteId)
    const isLarge = (threshold: string) =>
      sql<boolean>`coalesce(${assetsTable.fileSize}, 0) >= ${parseSize(threshold)}::float8`
    const rows = await WIKI.db
      .select({
        kind: assetsTable.kind,
        largeBefore: isLarge(current),
        largeAfter: isLarge(patch.largeThreshold ?? current),
        inDatabase: sql<boolean>`${assetsTable.data} is not null`,
        count: sql<number>`count(*)::int`
      })
      .from(assetsTable)
      .where(eq(assetsTable.siteId, siteId))
      // -> By position: a threshold is a parameter, and Postgres does not take the same expression
      //    with another parameter number for the one that was selected
      .groupBy(sql`1, 2, 3, 4`)

    return storageReach(
      rows.map((row) => ({
        typeBefore: row.largeBefore ? 'large' : CONTENT_TYPE_BY_KIND[row.kind],
        typeAfter: row.largeAfter ? 'large' : CONTENT_TYPE_BY_KIND[row.kind],
        inDatabase: row.inDatabase,
        count: row.count
      })),
      before,
      after
    )
  }

  // == ASSETS =========================

  /**
   * Which content type an asset falls into on this site.
   *
   * Large is a category of its own rather than a modifier on the others, which is what makes a
   * target able to take the 40 MB video without also taking every thumbnail. It is one answer for
   * the whole site: a file has to be the same kind of thing to every target, or one of them would
   * store the video as an image while another declined it as a large file.
   */
  contentTypeFor(siteId: string, kind: AssetKind, fileSize: number): ContentType {
    return fileSize >= parseSize(this.largeThresholdFor(siteId))
      ? 'large'
      : CONTENT_TYPE_BY_KIND[kind]
  }

  /**
   * Every target an asset of this kind and size is written to.
   *
   * **Not a choice between them.** A target's content types say what is stored there, and a site may
   * have the same kind stored in several places at once — the database and the local disk both
   * holding images is an ordinary configuration, not a mistake. Which of them a *read* goes to is a
   * separate question with a separate answer; see `deliveryTargetFor`.
   *
   * Ordered with the database last, so that the slowest and least interesting copy is written after
   * the others and read from only as a last resort.
   */
  async writeTargetsFor(
    siteId: string,
    kind: AssetKind,
    fileSize: number
  ): Promise<StorageTarget[]> {
    const targets = await this.getCachedSiteTargets(siteId)
    const contentType = this.contentTypeFor(siteId, kind, fileSize)
    return targets
      .filter(
        (t) =>
          t.isEnabled &&
          this.getDefinition(t.module)?.hasImplementation &&
          t.contentTypes.activeTypes.includes(contentType)
      )
      .sort((a, b) => (a.module === DB_MODULE ? 1 : b.module === DB_MODULE ? -1 : 0))
  }

  /**
   * The target an asset of this kind and size is served from, and the ones to fall back on.
   *
   * The first is whichever target the site nominated as the delivery source for that content type —
   * what `assetDelivery.servedTypes` records, and what the admin area's Content Delivery form sets.
   * The rest are every other target holding the same content, database last.
   *
   * **A type nobody has been nominated for is served from the database**, not from whichever other
   * target happens to be enabled. Enabling a target says where content is *written*; letting it
   * become the delivery source by the same act would move every reader's request onto a target that
   * was never chosen for it, and onto one that holds none of the files uploaded before it was turned
   * on. It is also what makes disabling a target put delivery back: the nomination stops applying,
   * and this is what it falls back to.
   *
   * The database gives that role up only by not holding the type at all — an administrator who
   * unticked large files there — in which case the first target that does hold them answers.
   *
   * There is a fallback list at all because a nominated source is not a promise that the file is
   * there: a target enabled after an upload never received it, and only the target's own export
   * action puts that right. Serving the file from somewhere slower beats answering that it is gone.
   */
  async deliveryTargetsFor(
    siteId: string,
    kind: AssetKind,
    fileSize: number
  ): Promise<StorageTarget[]> {
    const contentType = this.contentTypeFor(siteId, kind, fileSize)
    /*
      A target that may not be nominated goes to the very back, behind even the database.

      It is still in the list, and deliberately: `offloadUnchecked` can leave a file whose only copy
      is on one of these, and answering a reader that their image is gone when it is sitting on the
      other end of an SSH connection would be worse than the round trip. Last resort is the whole of
      the role — reached only once every target that is allowed to serve has been asked and had
      nothing.
    */
    const targets = (await this.writeTargetsFor(siteId, kind, fileSize)).sort((a, b) =>
      a.assetDelivery.isDeliverySupported === b.assetDelivery.isDeliverySupported
        ? 0
        : a.assetDelivery.isDeliverySupported
          ? -1
          : 1
    )
    const source =
      targets.find((t) => (t.assetDelivery.servedTypes ?? []).includes(contentType)) ??
      targets.find((t) => t.module === DB_MODULE)
    return source ? [source, ...targets.filter((t) => t.id !== source.id)] : targets
  }

  /**
   * Run an import from this target without writing what it takes in back to it.
   *
   * Everything an import adopts is saved the way an editor saves it, and a save is copied to every
   * target holding that kind of content — the one it was read from included. That copy is worse than
   * redundant: the git and SFTP modules serialize every operation on a target, and an import runs as
   * one of those operations, so a write back to the same target waits for the import to finish while
   * the import waits for the write. The file is already there, which is where it was read from.
   *
   * Carried by `AsyncLocalStorage` rather than a parameter because the save that dispatches is several
   * models away from the import that caused it, through `createPage`, `updatePage`, `deletePage` and
   * the asset model, none of which should have to know an import is happening.
   */
  importingFrom<T>(target: StorageTarget, work: () => Promise<T>): Promise<T> {
    return importSource.run(target.id, work)
  }

  /**
   * Whether anything at all is being imported in the current call chain — which is how a page saved by
   * an import is told apart from one somebody saved, for the notifications that should not fire for
   * the former. See `notifications.originNow`.
   */
  isImporting(): boolean {
    return importSource.getStore() !== undefined
  }

  /**
   * Run work whose changes belong together, so that a target with history records them as one.
   *
   * A run of Check and Fix Content edits a page at a time, each through an ordinary save, and each
   * save queues a change of its own — so retagging a hundred pages would otherwise be a hundred
   * commits saying the same thing. Every change queued inside this scope carries `batchId`, and the
   * git target's sync commits a batch as one (see `replay` there). The batch may span many requests:
   * the same id handed to each of them is what makes them one.
   *
   * A scope rather than a parameter, for the reason `importingFrom` is one: the queueing happens
   * several models away, under `updatePage`, which has no reason to know.
   */
  inBatch<T>(batchId: string, work: () => Promise<T>): Promise<T> {
    return batchScope.run(batchId, work)
  }

  /** Whether this target is the one an import in progress is reading from. */
  private isImportSource(target: StorageTarget): boolean {
    return importSource.getStore() === target.id
  }

  /**
   * Write an asset's bytes to every target that holds its kind, and that has somewhere to put them.
   *
   * Two different things can go wrong here and they are not the same failure. A target that
   * **cannot** hold this file — the site's layout gives it no path for the locale, per `canStore` —
   * is simply not asked: nothing is broken, and as long as one other target takes the bytes the
   * upload succeeds and the asset is stored. A target that **refuses** the write it was given is a
   * fault, and it fails the upload.
   *
   * @throws A `CustomError` when nothing can hold the file, which is a configuration the uploader
   *   cannot be expected to work out from a failure — see `unstorableAssetError`. Also whatever a
   *   target throws on a write: unlike a page, an asset may have no copy in the database to fall
   *   back on, so a half-stored asset is not something to report as success and the caller undoes
   *   the rest of the upload.
   */
  async putAsset(ref: StorageAssetRef, data: Buffer): Promise<void> {
    const contentType = this.contentTypeFor(ref.siteId, ref.kind, ref.fileSize)
    const targets = await this.writeTargetsFor(ref.siteId, ref.kind, ref.fileSize)
    if (targets.length < 1) {
      throw new CustomError(
        'assetNoStorageTarget',
        `This site has no storage target configured to hold ${CONTENT_TYPE_LABELS[contentType]}. Enable one under Storage > Targets.`,
        409
      )
    }

    const accepting: { target: StorageTarget; mod: StorageModule }[] = []
    const declining: StorageTarget[] = []
    for (const target of targets) {
      const mod = await this.ensureModule(target.module)
      if (!mod) {
        throw new Error(`The ${target.title} storage module has no implementation installed.`)
      }
      if (mod.canStore && !mod.canStore(target, ref)) {
        declining.push(target)
        continue
      }
      accepting.push({ target, mod })
    }
    if (accepting.length < 1) {
      throw this.unstorableAssetError(ref, contentType, declining)
    }
    // -> Counted above as somewhere the file can be held, which it is: it was read from there. It
    //    is only not written to again — see `importingFrom`.
    const writing = accepting.filter(({ target }) => !this.isImportSource(target))
    if (declining.length > 0) {
      // -> Not a warning on the target: it did what the site configured it to do
      WIKI.logger.debug(
        `No path for ${ref.locale} content in ${declining.map((t) => t.title).join(', ')}, so ${ref.fileName} was not written there.`
      )
    }

    for (const { target, mod } of writing) {
      try {
        await mod.putAsset(target, ref, data)
      } catch (err: any) {
        // -> `error` rather than `warning`: this rethrows, so the upload itself failed
        await this.recordState(target, 'error', `Could not store ${ref.fileName}: ${err.message}`)
        throw err
      }
      await this.recordState(target, 'healthy')
    }
  }

  /**
   * Why an asset has nowhere to go, as something the person uploading it can act on.
   *
   * Worth this much prose because nothing has failed: every target is healthy, the file is a
   * perfectly ordinary one, and the site is simply configured so that no target will hold it. A
   * generic "upload failed" leaves an administrator with nothing to look at, and the state cards
   * with nothing to show — so the message has to name the setting that closed the door and the two
   * ways of opening it.
   *
   * The locale is the reason today and `canStore` is only implemented for it, but the fallback is
   * not decoration: a later module declining for a reason of its own would otherwise be reported as
   * a locale problem it has nothing to do with.
   */
  private unstorableAssetError(
    ref: StorageAssetRef,
    contentType: ContentType,
    declining: StorageTarget[]
  ): CustomError {
    const label = CONTENT_TYPE_LABELS[contentType]
    const names = declining.map((t) => t.title).join(', ')
    const them = declining.length > 1 ? 'those targets hold' : 'that target holds'
    if (this.pathPrefixFor(ref.siteId, ref.locale) === null) {
      const { primaryLocale } = this.pathLayoutFor(ref.siteId)
      return new CustomError(
        'assetLocaleNotStored',
        `This site stores ${label} in ${names} only, and with "Add Locale Prefix" turned off ${them} the ${primaryLocale} locale and no other - so there is nowhere to put a file in ${ref.locale}. Turn "Add Locale Prefix" back on under Storage > Configuration, or have the database store ${label} as well.`,
        409
      )
    }
    return new CustomError(
      'assetNoStorageTarget',
      `No storage target on this site can hold ${ref.fileName}: ${names} store ${label} but declined it.`,
      409
    )
  }

  /**
   * Read an asset's bytes, from the target the site serves that content type from.
   *
   * @returns Null when no target holding it still has it, which a caller should treat as a missing
   *   file rather than as a failure
   */
  async getAsset(ref: StorageAssetRef): Promise<Buffer | null> {
    const targets = await this.deliveryTargetsFor(ref.siteId, ref.kind, ref.fileSize)
    for (const [index, target] of targets.entries()) {
      const mod = await this.ensureModule(target.module)
      if (!mod) {
        continue
      }
      try {
        const data = await mod.getAsset(target, ref)
        if (data) {
          // -> Only bytes coming back count as a success, never a null answer: the object stores
          //    read any 404 as a missing file, and a bucket that does not exist answers 404 too
          await this.recordState(target, 'healthy')
          if (index > 0) {
            WIKI.logger.debug(
              `Asset ${ref.id} was not on the delivery source and was read from ${target.title}.`
            )
          }
          return data
        }
      } catch (err: any) {
        // -> A target that is down is a reason to try the next one, not to answer that the file is
        //    gone. Only once every one of them has been asked is it actually missing.
        WIKI.logger.warn(`${target.title} could not serve asset ${ref.id} [ SKIPPED ]`)
        WIKI.logger.warn(err.message)
        await this.recordState(target, 'warning', `Could not read ${ref.fileName}: ${err.message}`)
      }
    }
    return null
  }

  /**
   * A URL to send the reader to instead of the bytes, or null to stream them as usual.
   *
   * The whole of the direct-access decision, in one place because two routes need exactly the same
   * answer — the public `/_files/` path every page image goes through, and the file manager's
   * download button.
   *
   * **Only the nominated delivery source counts.** `deliveryTargetsFor` answers with a fallback list
   * whose head may be the database standing in for a type nobody nominated, and standing in is not
   * the same as being chosen: a target only hands out links for a content type the site explicitly
   * pointed at it, which is what the Content Delivery tab sets.
   *
   * A link works for whoever holds it until it expires, with none of the wiki's page rules behind it.
   * That is inherent to the feature rather than an oversight — it is what makes the store able to
   * serve the file without asking the wiki — and it is why the expiry defaults to minutes.
   *
   * @returns The URL and how long it lasts — the caller needs the second to keep a cached redirect
   *   from outliving it — or null when the caller should stream the file itself
   * @throws When signing failed and the site is configured to fail rather than fall back
   */
  async directAccessUrlFor(
    ref: StorageAssetRef,
    options: { contentType: string; downloadAs?: string }
  ): Promise<{ url: string; expiresInSeconds: number } | null> {
    const [source] = await this.deliveryTargetsFor(ref.siteId, ref.kind, ref.fileSize)
    if (!source || source.assetDelivery.mode !== 'direct') {
      return null
    }
    const contentType = this.contentTypeFor(ref.siteId, ref.kind, ref.fileSize)
    if (!source.assetDelivery.servedTypes.includes(contentType)) {
      return null
    }
    const mod = await this.ensureModule(source.module)
    if (typeof mod?.presignAsset !== 'function') {
      return this.directAccessFailed(
        source,
        ref,
        `${source.title} is set to hand out direct links but cannot sign one.`
      )
    }

    // -> Clamped rather than trusted: the stored value is validated on the way in, but a provider
    //    refusing the whole request over an out-of-range expiry is a poor way to find that out
    const minutes = Math.min(
      Math.max(parseInterval(source.assetDelivery.linkExpiration), 1),
      MAX_LINK_EXPIRATION_MINUTES
    )
    const expiresInSeconds = minutes * 60
    try {
      const url = await mod.presignAsset(source, ref, { expiresInSeconds, ...options })
      if (!url) {
        return this.directAccessFailed(
          source,
          ref,
          `${source.title} could not sign a link for ${ref.fileName}.`
        )
      }
      await this.recordState(source, 'healthy')
      return { url, expiresInSeconds }
    } catch (err: any) {
      return this.directAccessFailed(
        source,
        ref,
        `Could not sign a link for ${ref.fileName}: ${err.message}`
      )
    }
  }

  /**
   * What a site does when the target that should have signed a link did not.
   *
   * Either answer is defensible, which is why it is a setting rather than a decision made here.
   * Falling back keeps every image on every page loading while somebody fixes the credentials, at
   * the cost of quietly serving everything the slow way; failing makes the misconfiguration
   * impossible to miss, at the cost of a visibly broken wiki. The target records a warning
   * regardless, so the Status card says so under either.
   *
   * @returns Null, meaning stream it
   * @throws When the site asked to be told
   */
  private async directAccessFailed(
    target: StorageTarget,
    ref: StorageAssetRef,
    message: string
  ): Promise<null> {
    WIKI.logger.warn(`${message} [ ${this.directAccessFallbackFor(ref.siteId).toUpperCase()} ]`)
    await this.recordState(target, 'warning', message)
    if (this.directAccessFallbackFor(ref.siteId) === 'error') {
      throw new Error(message)
    }
    return null
  }

  /**
   * Drop every target's copy of an asset. Never throws over bytes that are already gone.
   */
  async removeAsset(ref: StorageAssetRef): Promise<void> {
    await this.eachAssetTarget(ref, `delete the asset ${ref.fileName}`, (mod, target) =>
      mod.deleteAsset(target, ref)
    )
  }

  /**
   * Move every target's copy of an asset, `ref` being where it now sits.
   */
  async relocateAsset(ref: StorageAssetRef, previous: StorageAssetLocation): Promise<void> {
    if (
      previous.locale === ref.locale &&
      previous.folderPath === ref.folderPath &&
      previous.fileName === ref.fileName
    ) {
      return
    }
    await this.eachAssetTarget(ref, `move the asset ${previous.fileName}`, (mod, target) =>
      mod.moveAsset(target, ref, previous)
    )
  }

  /**
   * Run something against every target holding an asset, surviving any of them failing.
   *
   * For the operations where failing is not worth refusing the request over: the metadata is going
   * either way, and a copy left behind on one target is untidy rather than wrong. A *write* is not
   * one of these — see `putAsset`.
   *
   * @param operationDescription What is being attempted, as an infinitive phrase that completes
   *   "could not …" — `delete the asset logo.png`. It reaches an administrator as well as the log,
   *   in the target's recorded state, so it names the thing rather than the method.
   */
  private async eachAssetTarget(
    ref: StorageAssetRef,
    operationDescription: string,
    run: (mod: StorageModule, target: StorageTarget) => Promise<void>
  ): Promise<void> {
    for (const target of await this.writeTargetsFor(ref.siteId, ref.kind, ref.fileSize)) {
      if (this.isImportSource(target)) {
        continue
      }
      const mod = await this.ensureModule(target.module)
      if (!mod) {
        continue
      }
      try {
        await run(mod, target)
        await this.recordState(target, 'healthy')
      } catch (err: any) {
        WIKI.logger.warn(`${target.title} could not ${operationDescription} [ SKIPPED ]`)
        WIKI.logger.warn(err.message)
        // -> `warning`, not `error`: nothing was refused over this. The metadata went either way and
        //    the request the administrator or author made succeeded — what is wrong is that this
        //    target's copy is now out of step, which nothing else would ever tell them.
        await this.recordState(
          target,
          'warning',
          `Could not ${operationDescription}: ${err.message}`
        )
      }
    }
  }

  // == PAGES ==========================

  /**
   * The targets currently keeping a copy of every page.
   *
   * The database is among them and is not a backup: it is where a page *is*, written by the pages
   * model as a column, which is why its module implements the page handlers as no-ops. Every other
   * target in this list is a copy — an administrator ticking `pages` on the local disk is asking for
   * the wiki's pages to exist as files as well, not instead.
   */
  async pageTargets(siteId: string): Promise<StorageTarget[]> {
    const targets = await this.getCachedSiteTargets(siteId)
    return targets.filter(
      (t) =>
        t.isEnabled &&
        t.contentTypes.activeTypes.includes('pages') &&
        this.getDefinition(t.module)?.hasImplementation
    )
  }

  /**
   * Run something against every target keeping pages, surviving any of them failing.
   *
   * The reason page dispatch has no equivalent of the asset path's error handling: a page is already
   * saved in the database by the time any of this runs, so a full disk or a revoked credential costs
   * the wiki a backup, not an edit. Each failure is logged and the next target still gets its copy.
   *
   * @param operationDescription As in `eachAssetTarget` — an infinitive phrase completing
   *   "could not …", e.g. `store the page at guides/setup`.
   */
  private async eachPageTarget(
    siteId: string,
    operationDescription: string,
    run: (mod: StorageModule, target: StorageTarget) => Promise<void>
  ): Promise<void> {
    for (const target of await this.pageTargets(siteId)) {
      if (this.isImportSource(target)) {
        continue
      }
      const mod = await this.ensureModule(target.module)
      if (!mod) {
        continue
      }
      try {
        await run(mod, target)
        await this.recordState(target, 'healthy')
      } catch (err: any) {
        WIKI.logger.warn(`${target.title} could not ${operationDescription} [ SKIPPED ]`)
        WIKI.logger.warn(err.message)
        // -> See `eachAssetTarget`: the page is saved in the database whatever happened here, so this
        //    is a copy that has fallen behind rather than an edit that was lost
        await this.recordState(
          target,
          'warning',
          `Could not ${operationDescription}: ${err.message}`
        )
      }
    }
  }

  /**
   * Write every page-keeping target's copy of a page.
   */
  async mirrorPage(ref: StoragePageRef, page: StoragePageContent): Promise<void> {
    /*
      A base's page holds no content of its own -- its tables are kept beside it (`models/bases.ts`) --
      so whichever save of the page this is, a target gets the base's document in its place. The base's
      own export passes the document it already built.
    */
    if (ref.contentType === 'base' && page.content === '{}') {
      page = { ...page, content: await WIKI.models.bases.exportDocumentForPage(ref.id) }
    }
    await this.eachPageTarget(ref.siteId, `store the page at ${ref.path}`, (mod, target) =>
      mod.putPage(target, ref, page)
    )
  }

  /**
   * Drop every page-keeping target's copy of a page.
   */
  async removePage(ref: StoragePageRef): Promise<void> {
    await this.eachPageTarget(ref.siteId, `delete the page at ${ref.path}`, (mod, target) =>
      mod.deletePage(target, ref)
    )
  }

  /**
   * Move every page-keeping target's copy of a page, `ref` being where it now is.
   */
  async relocatePage(ref: StoragePageRef, previous: StoragePageLocation): Promise<void> {
    if (previous.path === ref.path && previous.locale === ref.locale) {
      return
    }
    const label = (loc: StoragePageLocation) => `${loc.locale}/${loc.path}`
    await this.eachPageTarget(
      ref.siteId,
      `move the page from ${label(previous)} to ${label(ref)}`,
      (mod, target) => mod.movePage(target, ref, previous)
    )
  }

  /**
   * Who to attribute a change to, for the one kind of target that records it.
   *
   * Held indefinitely once looked up, which is the whole reason this is a method and not a join: a
   * page save is a hot path, a name and an address change about never, and the cost of being a day
   * out of date on a commit author is nothing at all.
   *
   * @returns Null for a change nothing attributed, or a user who has since been deleted. The caller
   *   decides what to put in its place — for git, the target's configured default author.
   */
  async actorFor(actorId?: string | null): Promise<StorageActor | null> {
    if (!actorId) {
      return null
    }
    const cached = this.actorCache.get(actorId)
    if (cached) {
      return cached
    }
    const user = await WIKI.models.users.getById(actorId)
    if (!user) {
      return null
    }
    const actor: StorageActor = { name: user.name, email: user.email }
    this.actorCache.set(actorId, actor)
    return actor
  }

  /**
   * Record a change a target has accepted, for its sync to publish.
   *
   * What a target does instead of writing to its own copy when that copy is not somewhere every
   * instance can see. See `storageOutbox` in the schema.
   */
  async queueChange(target: StorageTarget, change: StorageOutboxChange): Promise<void> {
    await WIKI.db
      .insert(storageOutboxTable)
      .values({ ...change, targetId: target.id, batchId: batchScope.getStore() ?? null })
  }

  /**
   * Every change queued for a target, oldest first — without the bytes, which `queuedData` reads one
   * at a time. An offload can queue every file a site has, and holding all of them at once would be
   * the whole asset table in memory.
   */
  async queuedChanges(target: StorageTarget): Promise<StorageQueuedChange[]> {
    const { data: _data, ...columns } = getTableColumns(storageOutboxTable)
    return WIKI.db
      .select(columns)
      .from(storageOutboxTable)
      .where(eq(storageOutboxTable.targetId, target.id))
      .orderBy(asc(storageOutboxTable.id))
  }

  /** The file a queued `put` wrote. */
  async queuedData(id: number): Promise<Buffer | null> {
    const [row] = await WIKI.db
      .select({ data: storageOutboxTable.data })
      .from(storageOutboxTable)
      .where(eq(storageOutboxTable.id, id))
    return row?.data ?? null
  }

  /**
   * The latest queued change that left something at this path, or took it away.
   *
   * @param beforeId Only changes queued before this one — for following a move back to where the
   *   file was before it
   */
  async latestQueuedAt(
    target: StorageTarget,
    relPath: string,
    beforeId?: number
  ): Promise<StorageQueuedChange | null> {
    const { data: _data, ...columns } = getTableColumns(storageOutboxTable)
    const [row] = await WIKI.db
      .select(columns)
      .from(storageOutboxTable)
      .where(
        and(
          eq(storageOutboxTable.targetId, target.id),
          eq(storageOutboxTable.path, relPath),
          beforeId === undefined ? undefined : lt(storageOutboxTable.id, beforeId)
        )
      )
      .orderBy(desc(storageOutboxTable.id))
      .limit(1)
    return row ?? null
  }

  /** Where a target that syncs last agreed with its remote, if it has. See `storageSyncState`. */
  async syncStateFor(target: StorageTarget): Promise<StorageSyncState | null> {
    const [row] = await WIKI.db
      .select({
        remote: storageSyncStateTable.remote,
        branch: storageSyncStateTable.branch,
        commit: storageSyncStateTable.commit
      })
      .from(storageSyncStateTable)
      .where(eq(storageSyncStateTable.targetId, target.id))
    return row ?? null
  }

  /**
   * Finish a sync: drop the changes it published and record where it left off, both or neither.
   *
   * By id rather than by "everything up to the last one": ids are handed out when a row is inserted
   * and become visible when it commits, which is not the same order, so a change saved on another
   * instance while the sync ran can carry a lower id than one the sync already read.
   */
  async settleSync(
    target: StorageTarget,
    { published, state }: { published: number[]; state: StorageSyncState | null }
  ): Promise<void> {
    await WIKI.db.transaction(async (trx) => {
      if (published.length > 0) {
        await trx.delete(storageOutboxTable).where(inArray(storageOutboxTable.id, published))
      }
      if (state) {
        await trx
          .insert(storageSyncStateTable)
          .values({ targetId: target.id, ...state })
          .onConflictDoUpdate({
            target: storageSyncStateTable.targetId,
            set: { ...state, updatedAt: new Date() }
          })
      }
    })
  }

  /**
   * The host keys a target trusts its SSH server by, or null when it has yet to connect to it.
   *
   * The Known Host Keys an administrator entered (the `knownHosts` prop) when there are any, and those
   * alone; otherwise the key the server presented on the first connection (`learnHostKey`). Null means
   * the caller accepts the key it is shown and records it.
   *
   * A target set to accept any host key (the `acceptAnyHostKey` prop) answers `any` before either is
   * looked at, while `security.storageAllowAnyHostKey` is on: the caller checks nothing and records
   * nothing. What was recorded earlier stays, and is held to again once the target's setting is off.
   *
   * Asked on every connection rather than cached, so that a key learned or forgotten on one instance
   * counts on all of them.
   *
   * @throws When Known Host Keys is set and has nothing for this server, which is a target pointed
   *   elsewhere since: falling back on trusting the first key shown is what filling it in rules out.
   *   And when the target accepts any host key and the operator does not allow that
   */
  async trustedHostKeys(
    target: StorageTarget,
    endpoint: SshEndpoint
  ): Promise<TrustedHostKeys | null> {
    if (target.config.acceptAnyHostKey === true) {
      if (!WIKI.models.security.storagePolicy().allowAnyHostKey) {
        throw new Error(
          'This target is set to accept any host key, which is allowed only while "Allow Accepting Any SSH Host Key" is on under Admin → Security → Outbound Access. Turn off Accept Any Host Key on the target to have the server checked instead.'
        )
      }
      return { source: 'any', keys: [] }
    }
    const label = sshHostLabel(endpoint)
    const configured: string = target.config.knownHosts ?? ''
    if (configured.trim().length > 0) {
      const keys = knownHostKeysFor(configured, endpoint)
      if (keys.length < 1) {
        throw new Error(
          `Known Host Keys has no key for ${label}, so the server cannot be verified. Add its key, or empty the field to trust the one it presents.`
        )
      }
      return { source: 'configured', keys }
    }
    const [row] = await WIKI.db
      .select({ type: storageHostKeysTable.type, key: storageHostKeysTable.key })
      .from(storageHostKeysTable)
      .where(
        and(eq(storageHostKeysTable.targetId, target.id), eq(storageHostKeysTable.host, label))
      )
    return row ? { source: 'learned', keys: [row] } : null
  }

  /**
   * Record the host key a target's SSH server presented on the first connection to it.
   *
   * Never over a key already recorded for the same server: two instances connecting for the first time
   * together each bring one, and the first stands. A key recorded for another server is replaced, the
   * target having been pointed away from it.
   */
  async learnHostKey(target: StorageTarget, endpoint: SshEndpoint, key: SshHostKey): Promise<void> {
    const host = sshHostLabel(endpoint)
    const recorded = await WIKI.db
      .insert(storageHostKeysTable)
      .values({ targetId: target.id, host, ...key })
      .onConflictDoUpdate({
        target: storageHostKeysTable.targetId,
        set: { host, ...key, createdAt: new Date() },
        setWhere: ne(storageHostKeysTable.host, host)
      })
      .returning({ targetId: storageHostKeysTable.targetId })
    if (recorded.length > 0) {
      WIKI.logger.info(
        `(STORAGE/${target.module.toUpperCase()}) First connection to ${host}: trusting its host key ${sshFingerprint(key)} (${key.type}) from now on.`
      )
    }
  }

  /**
   * Forget the host key recorded for a target, so that the next connection trusts the one it is shown.
   * What a module's Forget Host Key action does.
   *
   * @returns What was done, for whoever ran it
   */
  async forgetHostKey(target: StorageTarget): Promise<string> {
    const [row] = await WIKI.db
      .delete(storageHostKeysTable)
      .where(eq(storageHostKeysTable.targetId, target.id))
      .returning()
    const parts = [
      row
        ? `Forgot the host key of ${row.host}, ${sshFingerprint(row)} (${row.type}).`
        : 'There was no recorded host key to forget.'
    ]
    parts.push(
      target.config.acceptAnyHostKey === true
        ? 'This target accepts any host key.'
        : target.config.knownHosts?.trim()
          ? 'This target only trusts the keys in Known Host Keys, which were not changed.'
          : 'The key presented on the next connection will be trusted.'
    )
    return parts.join(' ')
  }

  /**
   * Run something no other instance is running for this target at the same time.
   *
   * A session-level advisory lock on a connection held for the length of the work, rather than a
   * transaction-level one, because the work is a sync — minutes of network and git — and a
   * transaction held open across it would pin rows as well as a connection. Postgres drops the lock
   * with the connection, so an instance that dies mid-sync does not leave it held.
   *
   * @returns `{ busy: true }` without running anything when another instance holds it. A sync is
   *   periodic: the instance that has it is doing the job, and waiting to do it again straight after is
   *   no use to anybody.
   */
  async exclusivelyFor<T>(
    target: StorageTarget,
    work: () => Promise<T>
  ): Promise<{ busy: true } | { busy: false; result: T }> {
    const client = await WIKI.dbManager.pool!.connect()
    let broken = false
    try {
      const { rows } = await client.query(
        'SELECT pg_try_advisory_lock($1, hashtext($2)) AS locked',
        [TARGET_LOCK_CLASS, target.id]
      )
      if (!rows[0]?.locked) {
        return { busy: true }
      }
      try {
        return { busy: false, result: await work() }
      } finally {
        await client
          .query('SELECT pg_advisory_unlock($1, hashtext($2))', [TARGET_LOCK_CLASS, target.id])
          .catch(() => {
            // -> A connection that cannot unlock is thrown away, which unlocks it
            broken = true
          })
      }
    } finally {
      client.release(broken)
    }
  }

  /**
   * Ensure a module's implementation is loaded
   *
   * @returns The implementation, or null when the module has none or it failed to load
   */
  async ensureModule(key: string): Promise<StorageModule | null> {
    if (this.modules[key]) {
      return this.modules[key]
    }
    if (!this.getDefinition(key)?.hasImplementation) {
      return null
    }
    try {
      // -> Extension-sensitive dynamic import, invisible to the type checker
      this.modules[key] = (await import(`../modules/storage/${key}/storage.ts`)).default
      WIKI.logger.debug(`Activated storage module ${key} [ OK ]`)
      return this.modules[key]
    } catch (err: any) {
      WIKI.logger.warn(`Failed to load storage module ${key} [ FAILED ]`)
      WIKI.logger.warn(err)
      return null
    }
  }

  /**
   * Record how a target is behaving, having just asked it to do something.
   *
   * The counterpart to everything else on this model: the rest of it writes what an administrator
   * configured, and this writes what happened when the wiki tried to use it. A target that cannot be
   * written to is otherwise invisible — the upload that failed says so to whoever was uploading, and
   * a page copy that could not be written says so only to the server log, which nobody is watching.
   *
   * **The last operation wins.** This is not an incident log: the target reports its most recent
   * outcome, and a successful write clears an earlier failure. That is what makes it self-correcting —
   * a full disk that gets emptied stops being reported without anybody dismissing anything — and it
   * is why the timestamp travels with it, so that "healthy" can be read as of when.
   *
   * So `updatedAt` is when the target was last *used*, not when its status last *changed* — the two
   * only differ for an outcome that repeats, and the first is the more useful of them: a target
   * reading healthy as of last March is a target nothing is reaching, which the other reading cannot
   * tell apart from one that is working. A repeating failure likewise reads as still failing rather
   * than as having failed once.
   *
   * A new outcome is always written. An unchanged one is written at most once every
   * `STATE_REFRESH_INTERVAL_MS`, because the success path runs on every upload and every page save
   * and each write is a row update. The cached target is patched in step, so both checks hold within
   * the cache's lifetime rather than costing a read.
   */
  async recordState(
    target: StorageTarget,
    status: StorageTargetStatus,
    message = ''
  ): Promise<void> {
    if (
      target.state.status === status &&
      target.state.message === message &&
      !this.isStateStale(target.state)
    ) {
      return
    }
    const state: StorageTargetState = {
      status,
      message,
      updatedAt: Temporal.Now.instant().toString({ smallestUnit: 'millisecond' })
    }
    // -> In place, so that every holder of this object — the cache above all — agrees with the row
    target.state = state
    await WIKI.db.update(storageTable).set({ state }).where(eq(storageTable.id, target.id))
  }

  /**
   * Whether a target's recorded state is old enough to be worth writing again unchanged.
   *
   * A state with no timestamp counts as stale: that is a target whose outcome has never been written
   * at all, which is precisely the one that most needs recording.
   */
  isStateStale(state: StorageTargetState): boolean {
    if (!state.updatedAt) {
      return true
    }
    return (
      Temporal.Now.instant().since(Temporal.Instant.from(state.updatedAt)).total('milliseconds') >=
      STATE_REFRESH_INTERVAL_MS
    )
  }

  /**
   * How this site's storage is behaving, as little as a status indicator needs to know.
   *
   * Answered from the target cache rather than the table on purpose: `recordState` patches the cached
   * object in place as it writes the row, so the cache is current for exactly the field this reads,
   * and this is the one storage call something outside the storage page makes.
   *
   * **Only enabled targets count.** A target that is off is not being asked to do anything, so what
   * it last recorded is history — and disabling a target is a perfectly ordinary way to deal with one
   * that is broken, which must not leave the wiki reporting itself as degraded forever.
   */
  async healthFor(
    siteId: string
  ): Promise<{ id: string; title: string; isEnabled: boolean; state: { status: string } }[]> {
    return (await this.getCachedSiteTargets(siteId))
      .filter((t) => t.isEnabled)
      .map((t) => ({
        id: t.id,
        title: t.title,
        isEnabled: t.isEnabled,
        state: { status: t.state.status }
      }))
  }

  /**
   * Every target across every site that has a `sync` to run, for the scheduled sync task.
   *
   * Driven off the sites cache rather than a query over the table, so that a site removed from this
   * instance's view is not synced by it. A target whose module declares no `sync` handler — the
   * database, the local disk — is not a target with a remote to fall out of step with, and is simply
   * not in the list.
   */
  async syncableTargets(): Promise<StorageTarget[]> {
    const syncable: StorageTarget[] = []
    for (const siteId of Object.keys(WIKI.sites ?? {})) {
      for (const target of await this.getCachedSiteTargets(siteId)) {
        if (!target.isEnabled) {
          continue
        }
        const mod = await this.ensureModule(target.module)
        if (typeof mod?.sync === 'function') {
          syncable.push(target)
        }
      }
    }
    return syncable
  }

  /**
   * Run one of the actions a module declares.
   *
   * @param actorId Who asked for it, so that an action creating content can say who authored it
   * @returns What the module wants reported back, if anything
   * @throws When the module cannot be loaded or does not implement the handler
   */
  async executeAction(
    target: StorageTarget,
    handler: string,
    actorId: string
  ): Promise<string | undefined> {
    const mod = await this.ensureModule(target.module)
    if (!mod) {
      throw new Error(`The ${target.title} storage module has no implementation installed.`)
    }
    if (typeof mod[handler] !== 'function') {
      throw new Error(`The ${target.title} storage module does not implement "${handler}".`)
    }
    // -> An action is the heaviest thing a target is ever asked to do — an export writes every file
    //    the site has — so its outcome is the most informative one there is about the target's health
    try {
      const result = await mod[handler](target, actorId)
      await this.recordState(target, 'healthy')
      return result
    } catch (err: any) {
      await this.recordState(target, 'error', `${handler} failed: ${err.message}`)
      throw err
    }
  }
}

export const storage = new Storage()
