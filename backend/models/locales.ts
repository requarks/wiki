import { readdir, stat, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  glossaryTerms as glossaryTermsTable,
  groups as groupsTable,
  locales as localesTable,
  pages as pagesTable,
  sites as sitesTable,
  tree as treeTable
} from '../db/schema.ts'
import { and, count, eq, ne, sql } from 'drizzle-orm'
import { CustomError } from '../helpers/common.ts'
import { baseCompile } from '@intlify/message-compiler'

/** Where the locale packages published for this major version live. */
const REMOTE_BASE_URL = 'https://github.com/requarks/wiki-locales/raw/main'

/**
 * The locale this wiki's strings are WRITTEN in, as opposed to translated into.
 *
 * `locales/en.json` is the source: every string in the interface is added there first, and every
 * other locale is a translation of it. That makes it the one locale the copy on disk is more
 * authoritative than anything else — so it is loaded on every boot rather than only when the file
 * looks newer, and it is never fetched from upstream, where it would be whatever was published for
 * the last release rather than what this build actually says.
 *
 * The practical failure this avoids: a string added to `en.json` in a build was invisible to a wiki
 * whose `en` row had been touched more recently — by an earlier update run, or by an administrator
 * naming it — leaving the interface showing raw keys for anything new.
 */
const SOURCE_LOCALE = 'en'

/**
 * A `{name}` placeholder in a locale string, as vue-i18n writes them.
 *
 * A name with nothing to put in it is left as it stands rather than emptied: the string is then
 * visibly wrong in the place the mistake actually is, instead of quietly missing a word.
 */
const INTERPOLATION = /\{([A-Za-z0-9_]+)\}/g

/*
  The node types of vue-i18n's message AST, from `NodeTypes` in `@intlify/message-compiler`. That is
  an ambient const enum, which `isolatedModules` will not let this file read, so the four used below
  are restated. They are not internal: they are the serialized form a precompiled message bundle
  ships, so they cannot change without breaking every one of those.
*/
const AST_PLURAL = 1
const AST_NAMED = 4
const AST_LIST = 5
const AST_LINKED = 6

/** What a string asks vue-i18n to do besides showing text. See `syntaxOf`. */
interface MessageSyntax {
  /** Every compile error, as vue-i18n would throw the first of them. */
  errors: string[]
  /** `{name}`, `{0}` and `@:key` references, written out the way the source would spell them. */
  references: Set<string>
  /** Whether `|` splits it into plural forms. */
  isPlural: boolean
}

/**
 * Parse a locale string the way the interface will, and say what it references.
 *
 * It is vue-i18n's own compiler rather than a pattern for what a placeholder looks like, because the
 * question is exactly "will the browser throw on this", and the grammar has more in it than braces:
 * a bare `@` starts a linked message, so `a@b.com` throws as surely as `{дата}` does.
 */
function syntaxOf(message: string): MessageSyntax {
  const errors: string[] = []
  const { ast } = baseCompile(message, {
    location: false,
    jit: true,
    onError: (err) => errors.push(err.message)
  })
  const references = new Set<string>()
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') {
      return
    }
    if (node.type === AST_NAMED) {
      references.add(`{${node.key}}`)
    } else if (node.type === AST_LIST) {
      references.add(`{${node.index}}`)
    } else if (node.type === AST_LINKED) {
      const modifier = node.modifier?.value ? `.${node.modifier.value}` : ''
      references.add(`@${modifier}:${node.key?.value ?? node.key?.key ?? node.key?.index}`)
    }
    for (const child of [node.body, ...(node.cases ?? []), ...(node.items ?? [])]) {
      visit(child)
    }
  }
  visit(ast)
  return { errors, references, isPlural: ast.body?.type === AST_PLURAL }
}

/**
 * Why a translated string cannot be shown in place of its English source, or `null` when it can.
 *
 * A translation is free to reword, reorder and repeat, but not to ask for anything its source does
 * not: vue-i18n throws on a message it cannot parse, and a throw inside a component's render takes
 * the whole component with it rather than the one label — which is how a placeholder renamed into
 * Russian (`{дата}`) took away a feedback idea's entire header. A reference the source does not
 * have is refused even when it parses, since nothing will ever be passed for it: the caller
 * supplies the source's names. And `|` only where the source is plural, because anywhere else it
 * quietly cuts the string down to whatever comes before it.
 *
 * Literal escapes (`{'@'}`) are not references and need no counterpart: they are how a translator
 * writes a character the grammar would otherwise read as syntax.
 */
function translationProblem(translated: string, source: string): string | null {
  const translation = syntaxOf(translated)
  if (translation.errors.length > 0) {
    return translation.errors[0]
  }
  const expected = syntaxOf(source)
  const unknown = [...translation.references].filter((ref) => !expected.references.has(ref))
  if (unknown.length > 0) {
    return `references ${unknown.join(', ')}, which the English string does not have`
  }
  if (translation.isPlural && !expected.isPlural) {
    return 'has plural forms, which the English string does not'
  }
  return null
}

/**
 * The strings of a translation that can be shown, judged against the source locale.
 *
 * A string that cannot is left out rather than repaired, which is what makes the reader see the
 * English for that one key: vue-i18n's `fallbackLocale` and `translator` both fall back per key. A
 * key the source no longer has is left out too — nothing asks for it, and there is nothing to judge
 * it against.
 */
function usableTranslations(
  code: string,
  strings: Record<string, string>,
  source: Record<string, string>
): Record<string, string> {
  const usable: Record<string, string> = {}
  const refused: string[] = []
  for (const [key, translated] of Object.entries(strings)) {
    if (!(key in source)) {
      continue
    }
    const problem = translationProblem(translated, source[key])
    if (problem) {
      refused.push(`${key} (${problem})`)
    } else {
      usable[key] = translated
    }
  }
  if (refused.length > 0) {
    WIKI.logger.warn(
      `Locale ${code}: ${refused.length} translated ${refused.length === 1 ? 'string is' : 'strings are'} not valid for vue-i18n and will be shown in English: ${refused.join('; ')}`
    )
  }
  return usable
}

/**
 * Report every source string vue-i18n cannot parse.
 *
 * Nothing can be done about one at runtime — it is the fallback, and it has none of its own — so
 * this is for whoever added it: `locales/en.json` is loaded on every boot, which makes the log the
 * first place a string written with a bare `{` or `@` shows up, rather than a page that throws.
 */
function reportUnparsableSource(strings: Record<string, string>): void {
  for (const [key, message] of Object.entries(strings)) {
    const { errors } = syntaxOf(message)
    if (errors.length > 0) {
      WIKI.logger.warn(
        `Locale ${SOURCE_LOCALE}: ${key} is not valid vue-i18n syntax and will throw in the browser: ${errors[0]}`
      )
    }
  }
}

/** One locale's strings, bound and ready to render with. See `translator`. */
export interface Translator {
  /** The locale these strings are actually for, which need not be the one that was asked for. */
  locale: string
  /** Whether it is written right to left, which is what a document rendered in it has to declare. */
  isRTL: boolean
  /** One string, with its `{name}` placeholders filled in. */
  t(key: string, params?: Record<string, string | number>): string
}

/**
 * One entry of the remote `metadata.json`: a strings file, the hash of its contents, and how much of
 * it is translated — see `completenessOf`.
 */
interface RemoteLocale {
  file: string
  hash: string
  completeness?: number | null
}

/**
 * The translated share of a published locale, as the whole percentage the column holds.
 *
 * The figure is Crowdin's, written into the metadata by the workflow that downloads the files; the
 * files cannot answer it themselves, because an untranslated string is exported as its English
 * source. Anything that is not a number from 0 to 100 is read as unknown rather than clamped — it is
 * one file on github that every wiki reads, and a wrong figure in an admin list is worse than none.
 */
function completenessOf(entry: RemoteLocale): number | null {
  const value = entry.completeness
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? Math.floor(value)
    : null
}

/** What an update run did, for the admin area to report. */
export interface LocaleUpdateResult {
  added: number
  updated: number
  unchanged: number
  failed: number
}

/**
 * How every locale name in the wiki is built.
 *
 * `languageDisplay: 'standard'` is what puts the language first — "Portuguese (Brazil)" rather than
 * Intl's default "Brazilian Portuguese" — so that every variant of a language sorts together in an
 * alphabetical list instead of hiding under whatever adjective happens to name it. It changes only
 * the handful of tags Intl has a dialect name for: `pt-BR`, `pt-PT` and `en-US`. `zh-TW` was already
 * "Chinese (Taiwan)".
 */
const NAME_OPTIONS = { type: 'language', languageDisplay: 'standard' } as const

/**
 * A native locale name as it reads on its own in a list or a menu, rather than inside a sentence.
 *
 * `Intl` gives the in-sentence form, and many languages write their own name in lowercase there —
 * "français", "español", "русский". CLDR's context transforms say to capitalize the first word in a
 * menu (`uiListOrMenu: titlecase-firstword`), but `Intl.DisplayNames` applies none, so it is done
 * here, in the locale's own casing rules (`tr` dotted İ). A script without case is unchanged.
 */
function capitalizeName(name: string, code: string) {
  const [first = ''] = name
  return first.toLocaleUpperCase(code) + name.slice(first.length)
}

/**
 * Everything a locale row needs but its strings, derived from the language tag it is named for.
 *
 * The file name IS the identity — `en`, `en-US`, `zh-Hant` — and is used verbatim as the row's
 * `code`, so that it round-trips to the remote file the strings came from. Deliberately not
 * canonicalized through `Intl.Locale.baseName`: upstream ships `sr-CS.json`, which canonicalizes to
 * `sr-RS`, and a code that no longer names a file cannot be fetched again.
 *
 * Throws `RangeError` for a name that is not a structurally valid language tag.
 */
function localeInfoFor(code: string) {
  const locale = new Intl.Locale(code)
  return {
    name: new Intl.DisplayNames(['en'], NAME_OPTIONS).of(code) ?? code,
    nativeName: new Intl.DisplayNames([code], NAME_OPTIONS).of(code) ?? code,
    language: locale.language,
    region: locale.region ?? '',
    script: locale.script ?? '',
    isRTL: locale.getTextInfo().direction === 'rtl'
  }
}

/**
 * Whether a parsed document is a locale string set.
 *
 * Every locale package is one flat object of key to string — `locales/en.json` is the shape, and the
 * published packages are translations of it. Anything else is a JSON file that is not a locale, and
 * the two that would otherwise get this far are worth naming: the repository's own `metadata.json`
 * is an array, and a nested object is a namespaced format this wiki does not read.
 */
function isStringsDocument(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const entries = Object.entries(value)
  return entries.length > 0 && entries.every(([, str]) => typeof str === 'string')
}

/** A locale row, as far as naming it for a list is concerned. */
interface NameableLocale {
  code: string
  language: string
  name: string
  nativeName: string
  customCode?: string | null
  customName?: string | null
  derivedCode?: string
  displayCode?: string
  displayName?: string
}

/**
 * Describe each locale of a list as precisely as that list requires, in place.
 *
 * `Intl` names a tag as precisely as the tag itself is, so `de-DE` is "German (Germany)" — a
 * qualifier that is pure noise on a list where German appears once. It stops being noise the moment
 * a second locale shares the base language: `zh-CN` beside `zh-TW`, `pt-BR` beside `pt-PT`. So a
 * language that appears once is described by its language subtag alone — "German", `de` — and one
 * that appears more than once by the whole tag.
 *
 * That covers the code shown beside the name as well, which is why `displayCode` is resolved here
 * rather than stored: `code` is the identity — the primary key, what a site's active locales name,
 * what a page's `locale` holds, and what round-trips to the remote strings file — and it cannot
 * shorten, because installing `fr-CA` next to `fr-FR` would have to rename it and take every page
 * and URL with it. An administrator's `customCode` overrides the derived form and nothing else: the
 * names still come from the tag, so calling `zh-CN` "cn" does not make it Cantonese.
 *
 * `displayName` is the single line to show wherever a locale is offered rather than described — a
 * selector, as opposed to the admin list that names it three ways. It is the native name, because a
 * reader picking their own language should meet it spelled the way they spell it, unless an
 * administrator named it something else.
 */
function resolveDisplayNames(locales: NameableLocale[]) {
  const perLanguage = new Map<string, number>()
  for (const lc of locales) {
    perLanguage.set(lc.language, (perLanguage.get(lc.language) ?? 0) + 1)
  }
  const englishNames = new Intl.DisplayNames(['en'], NAME_OPTIONS)
  for (const lc of locales) {
    const subject = perLanguage.get(lc.language) === 1 ? lc.language : lc.code
    // -> Both, because the admin area has to be able to say what clearing the override would leave
    lc.derivedCode = subject
    lc.displayCode = lc.customCode || subject
    lc.name = englishNames.of(subject) ?? lc.name
    lc.nativeName = capitalizeName(
      new Intl.DisplayNames([lc.code], NAME_OPTIONS).of(subject) ?? lc.nativeName,
      lc.code
    )
    lc.displayName = lc.customName || lc.nativeName
  }
}

/**
 * Locales model
 *
 * A locale row is either **installed** — it holds a string set and can be served — or merely
 * **available**, which is a row the update task created from the remote metadata so that the locale
 * can be offered without its strings having been downloaded. `isInstalled` is the difference, and
 * only an installed locale may be activated on a site.
 *
 * Two sources fill those rows, and they do not overlap: `locales/en.json` on disk, which is where the
 * interface's strings are written, and the published packages every translation comes from. See
 * `SOURCE_LOCALE` for why the first is never asked of the second.
 */
class Locales {
  /**
   * Load every locale strings file shipped in `locales/` into the db.
   *
   * The directory is the list: a `<tag>.json` in it is a locale the wiki has, and there is no
   * manifest to keep in step with it. Everything the row needs but the strings comes off the file
   * name through `Intl` — see `localeInfoFor`. A file whose name is not a valid language tag is
   * skipped rather than failing the run.
   *
   * A file is only loaded when it is newer than the row, unless `force` is set: a locale that was
   * updated in the db — by the update task, or by an administrator — must not be overwritten by the
   * copy that shipped with the release. The `hash` is left empty either way, since these strings did
   * not come from the remote metadata; that is what makes the first update run consider them stale.
   *
   * **`en` is exempt and always loaded**, because it is not a translation of anything — see
   * `SOURCE_LOCALE`. Only the strings are written, so an administrator's `customName` or `customCode`
   * survives the reload.
   */
  async refreshFromDisk({ force = false }: { force?: boolean } = {}): Promise<false | void> {
    try {
      const localesPath = path.join(WIKI.SERVERPATH, 'locales')
      const localeFiles = (await readdir(localesPath)).filter((fl) => fl.endsWith('.json'))
      WIKI.logger.info(`Found ${localeFiles.length} locales [ OK ]`)

      const dbLocales = await WIKI.db
        .select({
          code: localesTable.code,
          updatedAt: localesTable.updatedAt
        })
        .from(localesTable)
        .orderBy(localesTable.code)

      for (const localeFile of localeFiles) {
        const code = path.basename(localeFile, '.json')

        // -> Read the tag off the file name
        let localeInfo: ReturnType<typeof localeInfoFor>
        try {
          localeInfo = localeInfoFor(code)
        } catch {
          WIKI.logger.warn(`Locale file ${localeFile} is not a valid language tag. [ SKIPPED ]`)
          continue
        }

        /*
          Skip a locale that was updated in the DB after the file was last written -- except the
          source locale, whose file is the authority on what the interface says and is therefore
          loaded every time. Its mtime is not even read: a checkout, a container build or a copy can
          leave the shipped file older than a row it must still replace.
        */
        const flPath = path.join(localesPath, localeFile)
        const flUpdatedAt = (await stat(flPath)).mtime.toTemporalInstant()
        const dbLang = dbLocales.find((l) => l.code === code)
        if (
          dbLang &&
          !force &&
          code !== SOURCE_LOCALE &&
          Temporal.Instant.compare(dbLang.updatedAt.toTemporalInstant(), flUpdatedAt) >= 0
        ) {
          WIKI.logger.info(`Locale ${code} is newer in the DB. Skipping disk version. [ OK ]`)
          continue
        }

        // -> Load strings
        WIKI.logger.info(`Loading locale ${code} into DB...`)
        const flStrings = JSON.parse(await readFile(flPath, 'utf8'))
        // -> The source locale is complete by definition: it is what everything else translates
        const completeness = code === SOURCE_LOCALE ? 100 : null
        await WIKI.db
          .insert(localesTable)
          .values({
            code,
            ...localeInfo,
            isInstalled: true,
            strings: flStrings,
            completeness
          })
          .onConflictDoUpdate({
            target: localesTable.code,
            /*
              The hash is cleared, not kept: these strings did not come from the remote file it was
              recorded for, so leaving it would tell the next update run that a locale it has never
              actually delivered is already up to date. The completeness goes with it, for the same
              reason.
            */
            set: {
              strings: flStrings,
              isInstalled: true,
              hash: '',
              completeness,
              updatedAt: sql`now()`
            }
          })
        WIKI.logger.info(`Locale ${code} loaded successfully. [ OK ]`)
      }
    } catch (err: any) {
      WIKI.logger.warn('Failed to load locales from disk: [ FAILED ]')
      WIKI.logger.warn(err)
      return false
    }
  }

  /**
   * Read the list of locale packages published upstream.
   *
   * Everything that downloads a locale goes through here first, so this is the one place offline
   * mode has to refuse it. A `CustomError` so that the admin area is told why, rather than a bare 500.
   *
   * @throws When offline mode is on, the request fails, or the response is not the expected list
   */
  async fetchRemoteMetadata(): Promise<RemoteLocale[]> {
    if (WIKI.config.offline) {
      throw new CustomError(
        'localesOffline',
        'Wiki.js is in offline mode and cannot reach the locale repository. Upload a locale file instead.'
      )
    }
    const resp = await fetch(`${REMOTE_BASE_URL}/metadata.json`)
    if (!resp.ok) {
      throw new Error(`Remote locale metadata could not be fetched (HTTP ${resp.status}).`)
    }
    const metadata = (await resp.json()) as RemoteLocale[]
    if (!Array.isArray(metadata)) {
      throw new Error('Remote locale metadata is not in the expected format.')
    }
    return metadata
  }

  /**
   * Download one locale's strings and store them against its remote hash.
   */
  async #installRemote(entry: RemoteLocale, code: string): Promise<void> {
    const resp = await fetch(`${REMOTE_BASE_URL}/${entry.file}`)
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`)
    }
    const strings = await resp.json()
    await WIKI.db
      .insert(localesTable)
      .values({
        code,
        ...localeInfoFor(code),
        isInstalled: true,
        hash: entry.hash,
        completeness: completenessOf(entry),
        strings
      })
      .onConflictDoUpdate({
        target: localesTable.code,
        set: {
          strings,
          isInstalled: true,
          hash: entry.hash,
          completeness: completenessOf(entry),
          updatedAt: sql`now()`
        }
      })
  }

  /**
   * Bring the locale list in step with what is published upstream.
   *
   * Two different things happen, and the split is what keeps this cheap: a locale nobody has
   * installed gets a **row only**, so that it can be offered in the admin area, while an installed
   * one has its strings re-downloaded — but only when the remote hash differs from the one stored,
   * which is the whole point of keeping it. A locale that came off disk has an empty hash, so its
   * first update run fetches it and records the hash from then on.
   *
   * A locale that fails is counted and logged rather than taking the rest of the run down with it:
   * one unreachable file should not leave the other fifty stale.
   *
   * **The source locale is left alone entirely** — see `SOURCE_LOCALE`. Upstream publishes an `en`
   * package like any other, and it holds the strings of whatever release it was built from; taking it
   * would overwrite the ones this build ships with, which is how an interface ends up missing the
   * strings for its own features. It is counted as unchanged, because from the run's point of view
   * there was nothing to do.
   */
  async updateFromRemote(): Promise<LocaleUpdateResult> {
    WIKI.logger.info('Fetching latest localization data...')
    const metadata = await this.fetchRemoteMetadata()

    const dbLocales = await WIKI.db
      .select({
        code: localesTable.code,
        hash: localesTable.hash,
        isInstalled: localesTable.isInstalled,
        completeness: localesTable.completeness
      })
      .from(localesTable)

    // -> Not a count of its own: the figure moving says nothing about the strings this wiki holds
    let progressChanged = false
    const result: LocaleUpdateResult = { added: 0, updated: 0, unchanged: 0, failed: 0 }
    for (const entry of metadata) {
      const code = path.basename(entry.file, '.json')
      if (code === SOURCE_LOCALE) {
        result.unchanged++
        continue
      }
      try {
        const localeInfo = localeInfoFor(code)
        const dbLang = dbLocales.find((l) => l.code === code)
        const completeness = completenessOf(entry)

        // -> Not seen before: record it as available, without paying for strings nobody asked for
        if (!dbLang) {
          await WIKI.db.insert(localesTable).values({ code, ...localeInfo, completeness })
          result.added++
          continue
        }

        /*
          Kept current for every locale, installed or not, and whether or not its strings are about to
          be downloaded: the figure is most useful on a locale nobody has installed yet, which is where
          an administrator is deciding whether it is worth offering. `updatedAt` is left alone, since
          it says when the STRINGS last changed and `refreshFromDisk` compares against it.
        */
        if (dbLang.completeness !== completeness) {
          await WIKI.db
            .update(localesTable)
            .set({ completeness })
            .where(eq(localesTable.code, code))
          progressChanged = true
        }

        // -> Available but not installed, or installed and already holding this exact file
        if (!dbLang.isInstalled || dbLang.hash === entry.hash) {
          result.unchanged++
          continue
        }

        WIKI.logger.info(`Updating locale ${code}...`)
        await this.#installRemote(entry, code)
        result.updated++
      } catch (err: any) {
        WIKI.logger.warn(`Failed to update locale ${code}: ${err.message} [ FAILED ]`)
        result.failed++
      }
    }

    if (result.added > 0 || result.updated > 0 || progressChanged) {
      await this.reloadCache()
      WIKI.events.outbound.emit('reloadLocales')
    }
    WIKI.logger.info(
      `Fetched latest localization data: ${result.added} added, ${result.updated} updated, ${result.unchanged} unchanged, ${result.failed} failed. [ COMPLETED ]`
    )
    return result
  }

  /**
   * Download the strings of an available locale, making it installable on a site.
   *
   * The remote metadata is read again rather than trusted from the last update run, so that the
   * hash recorded is the one the downloaded file was published with.
   */
  async install(code: string): Promise<void> {
    // -> There is nothing to install: it ships with the wiki and is loaded from disk on every boot,
    //    and downloading over it would replace this build's strings with an older release's
    if (code === SOURCE_LOCALE) {
      throw new Error(`Locale ${code} ships with the wiki and cannot be downloaded.`)
    }
    const metadata = await this.fetchRemoteMetadata()
    const entry = metadata.find((e) => path.basename(e.file, '.json') === code)
    if (!entry) {
      throw new Error(`Locale ${code} is not published upstream.`)
    }
    WIKI.logger.info(`Installing locale ${code}...`)
    await this.#installRemote(entry, code)
    await this.reloadCache()
    WIKI.events.outbound.emit('reloadLocales')
    WIKI.logger.info(`Locale ${code} installed successfully. [ OK ]`)
  }

  /**
   * Install a locale from a strings file an administrator uploaded, rather than from upstream.
   *
   * The whole point is the wiki that cannot reach github: an air-gapped instance has no metadata to
   * read and therefore not even a row to install from, so this creates the row as well as filling
   * it — it is `install` and the `added` half of `updateFromRemote` at once. The file is one of the
   * packages published at `requarks/wiki-locales`, carried in by hand.
   *
   * **The file name is the identity**, exactly as it is for the remote packages and the files in
   * `locales/`: `fr-FR.json` is the locale `fr-FR`, and nothing else in the upload says which locale
   * it is. So a file somebody renamed installs the wrong locale, which is why the name is held to
   * being a structurally valid language tag rather than just non-empty.
   *
   * It is read verbatim, case and all — `refreshFromDisk` reads the files in `locales/` the same way,
   * and `localeInfoFor` says why neither canonicalizes. The extension is therefore matched exactly
   * too: taking `FR-FR.JSON` would file the strings under a code that names no published package and
   * sits beside the `fr-FR` a later fetch would create, so it is refused as the renamed file it is.
   *
   * **The hash is left empty**, as it is for a locale that came off disk: no upstream file was
   * downloaded, so there is nothing a later update run could compare against. That makes the first
   * run that does reach upstream re-download it, which is the right answer for strings of unknown
   * provenance — and costs an air-gapped wiki nothing, since it never has such a run. The completeness
   * is cleared for the same reason: the file says nothing about how much of it is translated.
   *
   * @returns The code the file was installed as.
   */
  async installFromFile(fileName: string, strings: unknown): Promise<string> {
    const name = (fileName ?? '').trim()
    if (!name.endsWith('.json')) {
      throw new Error(
        `"${name}" is not a locale package: it must be a .json file named for its locale, e.g. "fr-FR.json".`
      )
    }
    const code = name.slice(0, -'.json'.length)

    // -> Same reasoning as `install`: it ships with the wiki and this build's strings are the
    //    authority on what the interface says
    if (code === SOURCE_LOCALE) {
      throw new Error(`Locale ${code} ships with the wiki and cannot be uploaded.`)
    }

    let localeInfo: ReturnType<typeof localeInfoFor> | null = null
    try {
      localeInfo = localeInfoFor(code)
    } catch {
      // -> Not a structurally valid tag. Reported with the rest of what the name can be wrong about
    }
    /*
      Parsing is not enough on its own. BCP 47 allows a primary language subtag of five to eight
      letters, for subtags nobody ever registered, so `Intl.Locale` happily accepts `french` and
      `passwd` -- and an upload named either would install a locale called that, sitting in the
      admin list for ever with nothing to say what it is. Every language strings are published for is
      ISO 639, which is two or three letters, and that is what makes a name a language tag here.

      A path rather than a bare name fails the same check, which is why nothing is stripped off the
      front of it: `../../etc/passwd` does not parse as a tag, and a name that is not just a name is
      not a locale package whatever it ends in.
    */
    if (!localeInfo || localeInfo.language.length > 3) {
      throw new Error(`"${name}" is not named for a valid language tag.`)
    }

    if (!isStringsDocument(strings)) {
      throw new Error(`"${name}" does not hold a locale string set.`)
    }

    WIKI.logger.info(`Installing locale ${code} from an uploaded file...`)
    await WIKI.db
      .insert(localesTable)
      .values({
        code,
        ...localeInfo,
        isInstalled: true,
        hash: '',
        completeness: null,
        strings
      })
      .onConflictDoUpdate({
        target: localesTable.code,
        set: { strings, isInstalled: true, hash: '', completeness: null, updatedAt: sql`now()` }
      })
    await this.reloadCache()
    WIKI.events.outbound.emit('reloadLocales')
    WIKI.logger.info(`Locale ${code} installed successfully. [ OK ]`)
    return code
  }

  /**
   * Everything that still refers to a locale, described for the administrator who has to clear it.
   *
   * What counts is what would be left pointing at nothing: a site that offers the locale (its primary
   * is always among its active ones, but both are asked, since nothing in the column enforces that),
   * content filed under it — pages, and the folders and files of the tree beside them — glossary
   * terms written in it, and group page rules scoped to it. Each of those is something an
   * administrator can see and change, which is what makes refusing over it fair.
   *
   * And what does not count, on purpose:
   * - **A site-wide navigation menu for the locale.** Sites keep one per locale and nothing outside a
   *   page of that locale can edit it, so counting it would refuse for ever over a row nobody can
   *   reach. It is left where it is, harmless, and is there again if the locale is reinstalled.
   * - **Page history**, the recycle bin included. A restore chooses where the page goes back to.
   * - **A user's `prefs.locale`.** A preference rather than content: `translator` already treats a
   *   locale that is not installed as no preference at all, and so does the frontend's router.
   *
   * @returns One line per kind of use, empty when the locale is free to go.
   */
  async usesOf(code: string): Promise<string[]> {
    const [sites, groups, [pages], [otherTree], [terms]] = await Promise.all([
      WIKI.db
        .select({
          hostname: sitesTable.hostname,
          title: sql<string>`${sitesTable.config} ->> 'title'`
        })
        .from(sitesTable)
        .where(
          sql`${sitesTable.config} -> 'locales' -> 'active' @> ${JSON.stringify([code])}::jsonb
            OR ${sitesTable.config} -> 'locales' ->> 'primary' = ${code}`
        ),
      WIKI.db
        .select({ name: groupsTable.name })
        .from(groupsTable)
        .where(sql`${groupsTable.rules} @> ${JSON.stringify([{ locales: [code] }])}::jsonb`),
      WIKI.db.select({ total: count() }).from(pagesTable).where(eq(pagesTable.locale, code)),
      // -> Pages have a tree entry too, and are already counted above
      WIKI.db
        .select({ total: count() })
        .from(treeTable)
        .where(and(eq(treeTable.locale, code), ne(treeTable.type, 'page'))),
      WIKI.db
        .select({ total: count() })
        .from(glossaryTermsTable)
        .where(eq(glossaryTermsTable.locale, code))
    ])

    const uses: string[] = []
    if (sites.length > 0) {
      const names = sites.map((st) => `"${st.title || st.hostname}"`).join(', ')
      uses.push(`it is enabled on ${sites.length === 1 ? 'the site' : 'the sites'} ${names}`)
    }
    if (pages.total > 0) {
      uses.push(`${pages.total} ${pages.total === 1 ? 'page is' : 'pages are'} written in it`)
    }
    if (otherTree.total > 0) {
      uses.push(
        `${otherTree.total} ${otherTree.total === 1 ? 'folder or file is' : 'folders and files are'} filed under it`
      )
    }
    if (terms.total > 0) {
      uses.push(
        `${terms.total} glossary ${terms.total === 1 ? 'term is' : 'terms are'} written in it`
      )
    }
    if (groups.length > 0) {
      const names = groups.map((gr) => `"${gr.name}"`).join(', ')
      uses.push(
        `the page rules of ${groups.length === 1 ? 'the group' : 'the groups'} ${names} refer to it`
      )
    }
    return uses
  }

  /**
   * Remove an installed locale from the instance, as long as nothing still refers to it — see
   * `usesOf`, whose answer is what a refusal says.
   *
   * **A locale upstream publishes goes back to being available rather than disappearing**: its row
   * stays, without strings, so that it is still listed with its Install button and its completeness,
   * exactly as it was before anybody installed it. One that upstream has never described — which is
   * what a null `completeness` means, a locale that only ever came from an uploaded file — has no
   * such state to return to, and its row is deleted; a later fetch adds it back as available if
   * upstream does publish it after all. Either way its aliases go with it: an alias that outlived
   * its locale would go on holding a short code another locale may want.
   *
   * **`en` is refused**, like installing it is: it is the locale the interface is written in, ships
   * with the wiki and is loaded from disk on every boot.
   *
   * @throws 400 for `en`, 404 for a locale that is not installed, 409 while anything still uses it
   */
  async uninstall(code: string): Promise<void> {
    if (code === SOURCE_LOCALE) {
      throw new CustomError(
        'localeIsSource',
        `Locale ${code} ships with the wiki and cannot be deleted.`,
        400
      )
    }
    const locale = (await this.getLocales({ cache: false })).find((lc) => lc.code === code)
    if (!locale?.isInstalled) {
      throw new CustomError('localeNotInstalled', `Locale ${code} is not installed.`, 404)
    }

    const uses = await this.usesOf(code)
    if (uses.length > 0) {
      throw new CustomError(
        'localeInUse',
        `Locale ${code} is still in use: ${uses.join('; ')}.`,
        409
      )
    }

    WIKI.logger.info(`Deleting locale ${code}...`)
    if (locale.completeness === null) {
      await WIKI.db.delete(localesTable).where(eq(localesTable.code, code))
    } else {
      await WIKI.db
        .update(localesTable)
        .set({
          isInstalled: false,
          strings: [],
          hash: '',
          customCode: null,
          customName: null,
          updatedAt: sql`now()`
        })
        .where(eq(localesTable.code, code))
    }
    await this.reloadCache()
    WIKI.events.outbound.emit('reloadLocales')
    WIKI.logger.info(`Locale ${code} deleted successfully. [ OK ]`)
  }

  /**
   * Set — or, with empty values, clear — what a locale is called and what it is addressed as.
   *
   * The two are held to different standards because they answer to different things. A name is a
   * label: anything non-empty will do, and two locales reading alike is somebody's choice. A code is
   * an identifier: it has to be a language tag, and it is refused when it is already how some other
   * locale is addressed, since an alias colliding with another row's `code` or shown code makes the
   * two indistinguishable in a list and a locale-prefixed path ambiguous.
   *
   * Clearing either one puts its derived form back.
   */
  async setAliases(
    code: string,
    { customName, customCode }: { customName?: string | null; customCode?: string | null }
  ): Promise<void> {
    const locales = await this.getLocales()
    const target = locales.find((lc: any) => lc.code === code)
    if (!target) {
      throw new Error(`Locale ${code} does not exist.`)
    }

    let nextCode = customCode?.trim() || null
    if (nextCode) {
      try {
        new Intl.Locale(nextCode)
      } catch {
        throw new Error(`"${nextCode}" is not a valid language code.`)
      }
      if (nextCode === target.derivedCode) {
        /*
          Storing what would be derived anyway pins it. `fr-FR` shows as `fr` on its own, but
          installing `fr-CA` has to lengthen it back to `fr-FR` — which it cannot do with `fr`
          written into the row. Asking for the default is asking for no override, so this is how
          the admin area can offer the derived form as the field's starting value without a save
          that changes nothing quietly freezing it.
        */
        nextCode = null
      } else if (
        locales.some(
          (lc: any) =>
            lc.code !== code &&
            (lc.code === nextCode ||
              lc.displayCode === nextCode ||
              // -> Its derived code too, which is a folder its content may still be sitting in even
              //    though nothing shows that code any more. Taking the name would make a stored path
              //    ambiguous between the two locales.
              lc.derivedCode === nextCode)
        )
      ) {
        throw new Error(`"${nextCode}" is already used by another locale.`)
      }
    }

    // -> Same reasoning as the code: the derived name written into the row is an override that
    //    stops following the tag, so asking for it is asking for none
    let nextName = customName?.trim() || null
    if (nextName === target.nativeName) {
      nextName = null
    }

    await WIKI.db
      .update(localesTable)
      .set({ customCode: nextCode, customName: nextName })
      .where(eq(localesTable.code, code))

    await this.reloadCache()
    WIKI.events.outbound.emit('reloadLocales')
  }

  /**
   * The locale list as the cache holds it, for the callers that cannot await.
   *
   * Empty before `reloadCache` has run, which for the storage layout means falling back to the raw
   * code — the same path the wiki wrote before aliases existed, rather than a wrong one.
   */
  #cachedLocales(): any[] {
    return (WIKI.cache?.get('locales') as any[]) ?? []
  }

  /**
   * The short code a locale is addressed by: its alias where it has one.
   *
   * The segment a storage target files its content under and the one a locale-prefixed URL starts
   * with are the same answer, which is why this is not named for either. Sync, because both callers
   * are: `pathPrefixFor` is not async, and neither is the request hook that redirects a page URL.
   */
  shortCodeFor(code: string): string {
    return (WIKI.cache?.get(`locale:${code}`) as any)?.displayCode ?? code
  }

  /**
   * Whether a locale's script runs right to left. Sync for the same reason as `shortCodeFor`: the
   * document a page is served in is assembled without awaiting anything per locale. A code the cache
   * does not hold reads as left to right.
   */
  isRTL(code: string): boolean {
    return Boolean((WIKI.cache?.get(`locale:${code}`) as any)?.isRTL)
  }

  /**
   * The locale a short code names, whichever of its codes was used.
   *
   * All three are accepted because all three can be in play at once: an alias set after content was
   * written leaves the old folder exactly where it was, so `fr-FR` aliased to `fra` may have a `fra/`
   * beside a `fr/` it filled while the short code was still derived, and a `fr-FR/` from before short
   * codes. Reading each of them back to the same locale is what keeps a later import from adopting
   * the old folder as a locale of its own — which is how `notes/trois` ends up existing twice — and
   * what keeps a link someone saved from breaking when the alias changes. `setAliases` keeps the
   * three sets disjoint, so a segment names at most one locale, and one that names none is passed
   * through: a folder the wiki has never heard of reads as it always did.
   */
  localeForShortCode(segment: string): string {
    const locales = this.#cachedLocales()
    const match =
      locales.find((lc) => lc.code === segment) ??
      locales.find((lc) => lc.displayCode === segment || lc.derivedCode === segment)
    return match?.code ?? segment
  }

  /**
   * The segments a site's locale-prefixed URLs may start with, mapped to the locale each names.
   *
   * Every code a locale answers to, not only the short one it is addressed by now: an alias an
   * administrator changed leaves the links people have already saved pointing at the old segment, and
   * a wiki that answers 404 to them has broken them — the same reasoning as `localeForShortCode`,
   * built as a map because the request hooks that read a page URL do it on every request.
   *
   * @param activeCodes The locales the site offers, i.e. `config.locales.active`
   */
  urlPrefixesFor(activeCodes?: string[] | null): Map<string, string> {
    const prefixes = new Map<string, string>()
    for (const code of activeCodes ?? []) {
      const locale = WIKI.cache?.get(`locale:${code}`) as any
      for (const segment of [locale?.displayCode, locale?.derivedCode, code]) {
        if (segment) {
          prefixes.set(segment, code)
        }
      }
    }
    return prefixes
  }

  async getLocales({ cache = true }: { cache?: boolean } = {}): Promise<any[]> {
    if (!WIKI.cache.has('locales') || !cache) {
      const locales = await WIKI.db
        .select({
          code: localesTable.code,
          isRTL: localesTable.isRTL,
          isInstalled: localesTable.isInstalled,
          language: localesTable.language,
          name: localesTable.name,
          nativeName: localesTable.nativeName,
          customCode: localesTable.customCode,
          customName: localesTable.customName,
          createdAt: localesTable.createdAt,
          updatedAt: localesTable.updatedAt,
          completeness: localesTable.completeness
        })
        .from(localesTable)
        .orderBy(localesTable.code)
      resolveDisplayNames(locales)
      WIKI.cache.set('locales', locales)
      for (const locale of locales) {
        WIKI.cache.set(`locale:${locale.code}`, locale)
      }
    }
    return WIKI.cache.get('locales') as any[]
  }

  /** The locales that hold a string set, which are the only ones a site may activate. */
  async getInstalledLocales({ cache = true }: { cache?: boolean } = {}): Promise<any[]> {
    return (await this.getLocales({ cache })).filter((lc) => lc.isInstalled)
  }

  async getStrings(locale: string) {
    const results = await WIKI.db
      .select({ strings: localesTable.strings })
      .from(localesTable)
      .where(eq(localesTable.code, locale))
      .limit(1)
    return results.length === 1 ? results[0].strings : []
  }

  /**
   * One locale's string set, held in memory after the first read.
   *
   * Only the locale METADATA is cached by `getLocales`; the strings are a blob of a few thousand
   * entries, read by the interface on every page load and by the mails a handful of keys at a time.
   * Paying a query for each — of a set that changes only when a locale is installed or updated — is
   * the wrong trade.
   *
   * **A translation is held only as far as it can be shown** (`usableTranslations`): a string
   * vue-i18n cannot parse, or one asking for a placeholder its English source does not pass, is
   * left out, so the browser and `translator` both show the English for that key. That is judged
   * here, on the way into the cache, rather than when a locale is stored, because the answer depends
   * on `en` as well — and `en` changes with every build, while the translation in the row does not.
   * The source locale itself is never filtered, having nothing to fall back to; it is reported.
   *
   * Dropped by `reloadCache`, which is what every install and update already calls and what the
   * `reloadLocales` event runs on the other instances of an HA set.
   */
  async #stringsFor(code: string): Promise<Record<string, string>> {
    const cacheKey = `localeStrings:${code}`
    const cached = WIKI.cache.get(cacheKey) as Record<string, string> | undefined
    if (cached) {
      return cached
    }
    const strings = (await this.getStrings(code)) as Record<string, string>
    // -> `getStrings` answers `[]` for a locale that has no row at all
    const stored = Array.isArray(strings) ? {} : (strings ?? {})
    let resolved: Record<string, string>
    if (code === SOURCE_LOCALE) {
      reportUnparsableSource(stored)
      resolved = stored
    } else {
      resolved = usableTranslations(code, stored, await this.#stringsFor(SOURCE_LOCALE))
    }
    WIKI.cache.set(cacheKey, resolved)
    return resolved
  }

  /**
   * The strings the interface is drawn with in a locale, as `GET /locales/:code/strings` serves them.
   *
   * The same set `translator` reads, so the browser and the mails agree on which translations are
   * shown. Only for an installed locale: the code is straight off a public URL, and anything else
   * would be an entry in the string cache per name somebody thought to ask for. A locale that is not
   * installed has no strings to give, which is what it always answered.
   */
  async interfaceStrings(code: string): Promise<Record<string, string>> {
    const installed = this.#cachedLocales().some((lc) => lc.code === code && lc.isInstalled)
    return installed ? this.#stringsFor(code) : {}
  }

  /**
   * Resolve strings server-side, the way the interface resolves them in the browser.
   *
   * Everything the wiki writes for a person to read rather than for a machine to parse belongs in
   * `locales/en.json` and is translated with the rest of it — today that is the mails, which used to
   * be English literals in `models/mail.ts`. The keys and the `{name}` placeholders are vue-i18n's,
   * because a translator working on CrowdIn should not have to know which side of the wire a string
   * is rendered on.
   *
   * **It is a bound translator rather than a `t(locale, key)` call** because the strings have to be
   * fetched, and everything that renders text does it one locale at a time and several strings at a
   * time: awaiting the locale once and then filling in a template synchronously is what keeps the
   * rendering itself readable.
   *
   * Two fallbacks, and they are not the same thing. A locale that is not installed — or is not a
   * locale this wiki has heard of — is not used at all, so that an unvalidated code from a request
   * body cannot put an entry in the cache above. A locale that IS installed but is missing the key
   * asked for falls back to `en` for that key alone, because a translation lags the release that
   * added the string and a half-translated locale must not emit raw keys at a reader.
   *
   * @param code The locale wanted, if there is one
   */
  async translator(code?: string | null): Promise<Translator> {
    const known = this.#cachedLocales().find((lc) => lc.code === code && lc.isInstalled)
    const locale = known?.code ?? SOURCE_LOCALE
    const strings = await this.#stringsFor(locale)
    const fallback = locale === SOURCE_LOCALE ? strings : await this.#stringsFor(SOURCE_LOCALE)
    return {
      locale,
      isRTL: known?.isRTL ?? false,
      t(key, params = {}) {
        // -> The key itself for a string no locale has, which is what vue-i18n shows and is the one
        //    form of this that says what is missing
        const template = strings[key] ?? fallback[key] ?? key
        return template.replace(INTERPOLATION, (match, name: string) =>
          name in params ? String(params[name]) : match
        )
      }
    }
  }

  async reloadCache(): Promise<void> {
    WIKI.logger.info('Reloading locales cache...')
    const locales = await WIKI.models.locales.getLocales({ cache: false })
    // -> The string sets too, since an update run is exactly what changes them
    for (const locale of locales) {
      WIKI.cache.del(`localeStrings:${locale.code}`)
    }
    WIKI.logger.info(`Loaded ${locales.length} locales into cache [ OK ]`)
  }
}

export const locales = new Locales()
