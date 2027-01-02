import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { load } from 'js-yaml'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * How long an install may run before it is given up on.
 *
 * Generous because of what the slowest one has to do: Puppeteer fetches a Chromium build of a few
 * hundred megabytes, which on a thin connection is minutes of transfer before npm has anything to
 * unpack. A ceiling rather than a wait — Sharp still finishes in seconds.
 */
const installTimeout = 20 * 60 * 1000

/** How much npm output is kept when reporting a failure, taken from the end where the error is. */
const installErrorLength = 800

/** How an extension's presence on this system is detected. */
export interface ExtensionDetection {
  /** `command` looks for an executable on PATH, `module` for a resolvable npm package. */
  type: 'command' | 'module'
  value: string
  /**
   * Whether the module drives a browser it installs beside itself, as Puppeteer does. The package being
   * there says nothing about the browser, so it is looked for as well — see `getProblem()`.
   */
  hasBrowser?: boolean
}

/** An extension as declared by its `definition.yml`. */
export interface ExtensionDefinition {
  key: string
  title: string
  description: string
  website?: string
  detect: ExtensionDetection
  /** Architectures the extension can run on. Any architecture when absent. */
  architectures?: string[]
  /** Platforms the extension can run on. Any platform when absent. */
  platforms?: string[]
  /** Whether the admin area can install it, as opposed to it being installed by hand. */
  isInstallable: boolean
  /**
   * The version `install()` asks npm for.
   *
   * For an extension that is not declared in `package.json` at all, which is the only place a version
   * would otherwise be written down — without it npm resolves whatever is newest today, and two
   * instances installed a month apart are running different software. An extension the manifest
   * already declares leaves this out, since a second pin here could only disagree with the first.
   */
  installVersion?: string
}

/** An extension plus its state on this system, as exposed by the API. */
export interface ExtensionState {
  key: string
  title: string
  description: string
  website: string
  isInstalled: boolean
  /** Why it cannot be used although it is installed, or null when nothing says so. */
  problem: string | null
  isInstallable: boolean
  isCompatible: boolean
}

/**
 * Whether an executable of this name exists on PATH.
 *
 * Walks PATH rather than shelling out to `which` / `where`, which is both faster and free of any
 * quoting concerns around the name being looked up.
 */
async function commandExists(command: string): Promise<boolean> {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  // -> On Windows the name on disk carries an extension, e.g. `git.exe`
  const suffixes =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : ['']

  for (const dir of dirs) {
    for (const suffix of suffixes) {
      try {
        await fs.access(path.join(dir, `${command}${suffix}`), fs.constants.X_OK)
        return true
      } catch {
        // -> Not in this directory, or not executable by us; keep looking
      }
    }
  }
  return false
}

/**
 * Whether an npm package is installed in the backend's `node_modules`.
 *
 * Not `import()`: optional dependencies like Sharp load native binaries, which is expensive and can
 * fail for reasons that have nothing to do with the package being there. Not `import.meta.resolve`
 * either — it caches package.json lookups, so a package removed after being resolved once keeps
 * reporting as present until the server restarts, which is the misleading direction here. Reading the
 * manifest is cheap and always current.
 */
async function moduleExists(specifier: string): Promise<boolean> {
  try {
    await fs.access(path.join(WIKI.SERVERPATH, 'node_modules', specifier, 'package.json'))
    return true
  } catch {
    return false
  }
}

/**
 * Why the browser Puppeteer would launch cannot be, or null when it is there to launch.
 *
 * Puppeteer only says which file it would run, without looking for it. `PUPPETEER_EXECUTABLE_PATH` is
 * named when it is what decided, since it outlives what it was set for: a container recreated from a
 * newer image can carry over the variables of the one before, and point at a browser that image had.
 *
 * @param file The executable Puppeteer would launch
 */
export async function browserProblem(file: string): Promise<string | null> {
  try {
    await fs.access(file, fs.constants.X_OK)
    return null
  } catch {
    return process.env.PUPPETEER_EXECUTABLE_PATH
      ? `The PUPPETEER_EXECUTABLE_PATH environment variable points to a browser that is not there or cannot be run (${file}). Unset it to use the browser Puppeteer installs for itself, then restart the server.`
      : `The browser Puppeteer needs is not there or cannot be run (${file}). Reinstall the extension to download it.`
  }
}

/** The folders of an installed extension, moved out of npm's sight for the length of a reinstall. */
interface SetAside {
  /**
   * Whether what was moved came back. npm does not fail over an optional package it could not fetch, so
   * it can report success having brought back Sharp without the binary it runs on.
   */
  isReplaced(): Promise<boolean>
  /** Put the previous copy back, over whatever the install left in its place. */
  restore(): Promise<void>
  /** Delete the previous copy, once it has been replaced. */
  discard(): Promise<void>
}

/**
 * Move an installed npm package out of the way, so that npm fetches it again.
 *
 * npm takes a package whose folder is there as installed, without looking inside: asked for one that is
 * missing a file it answers `up to date`, `--force` or not. Moved rather than deleted, since a reinstall
 * that fails -- no network, no space -- would otherwise take away what was there.
 *
 * Its `optionalDependencies` go with it. Those are the binaries published per platform, which is the
 * part of Sharp that breaks. Ordinary dependencies stay, as the server may be using them itself.
 *
 * @returns Null when there is nothing to move, or when it could not be: Windows refuses while the server
 *          has a file of it loaded. The install then goes ahead on what is there.
 */
async function setAside(specifier: string): Promise<SetAside | null> {
  const modulesPath = path.join(WIKI.SERVERPATH, 'node_modules')
  // -> In `node_modules` so that moving is a rename, and hidden, which npm leaves alone
  const asidePath = path.join(modulesPath, `.reinstall-${specifier.replaceAll('/', '-')}`)
  const moved: string[] = []

  const restore = async () => {
    try {
      for (const name of moved) {
        await fs.rm(path.join(modulesPath, name), { recursive: true, force: true })
        await fs.mkdir(path.dirname(path.join(modulesPath, name)), { recursive: true })
        await fs.rename(path.join(asidePath, name), path.join(modulesPath, name))
      }
      await fs.rm(asidePath, { recursive: true, force: true })
    } catch (err: any) {
      // -> Logged rather than thrown, so that the failure that led here is the one reported
      WIKI.logger.warn(
        `Could not put the previous copy of ${specifier} back from ${asidePath}: ${err.message}`
      )
    }
  }

  let names = [specifier]
  try {
    const manifest = JSON.parse(
      await fs.readFile(path.join(modulesPath, specifier, 'package.json'), 'utf8')
    )
    names = [specifier, ...Object.keys(manifest.optionalDependencies ?? {})]
  } catch {
    // -> Not installed, or so damaged that it does not say what comes with it
  }

  try {
    // -> Left by a server that went down halfway through a reinstall
    await fs.rm(asidePath, { recursive: true, force: true })
    for (const name of names) {
      await fs.mkdir(path.dirname(path.join(asidePath, name)), { recursive: true })
      try {
        await fs.rename(path.join(modulesPath, name), path.join(asidePath, name))
        moved.push(name)
      } catch (err: any) {
        // -> Every platform is listed, and only this one's is installed
        if (err.code !== 'ENOENT') {
          throw err
        }
      }
    }
  } catch (err: any) {
    WIKI.logger.warn(`Could not move the installed copy of ${specifier} aside: ${err.message}`)
    await restore()
    return null
  }

  if (moved.length < 1) {
    await fs.rm(asidePath, { recursive: true, force: true })
    return null
  }
  return {
    restore,
    async isReplaced() {
      if (!(await moduleExists(specifier))) {
        return false
      }
      // -> One is enough: the platform it was moved from may not be this one, which is a reason to
      //    reinstall, and then it is another that comes
      const hadBinaries = moved.some((name) => name !== specifier)
      const present = await Promise.all(names.slice(1).map(moduleExists))
      return !hadBinaries || present.includes(true)
    },
    async discard() {
      try {
        await fs.rm(asidePath, { recursive: true, force: true })
      } catch (err: any) {
        // -> Only taking space: the next reinstall clears it first
        WIKI.logger.warn(`Could not delete the previous copy of ${specifier}: ${err.message}`)
      }
    }
  }
}

/**
 * The folder holding the one browser build this file belongs to, or null when the file is not laid out
 * the way Puppeteer's own downloads are: `<cache>/chrome-headless-shell/<platform>-<build>/<name>/<file>`.
 */
export function browserBuildFolder(file: string): string | null {
  const folder = path.dirname(path.dirname(file))
  return path.basename(path.dirname(folder)) === 'chrome-headless-shell' ? folder : null
}

/**
 * Extensions model
 *
 * Optional third-party tooling that unlocks extra functionality — a Git binary, Sharp,
 * Puppeteer. Each lives in `modules/extensions/<key>/definition.yml`, which declares how to detect it,
 * what it is compatible with, and whether it can be installed from here.
 *
 * The `command` ones cannot be installed from here: a Git binary comes from the system
 * package manager, and the admin area links out to the instructions instead. An extension detected as
 * a `module` is an npm package, which `install()` can fetch — Sharp to replace a native binary that
 * is missing or does not match the platform, Puppeteer because it is deliberately not shipped and has
 * to come from somewhere.
 */
class Extensions {
  /** Definitions read from disk, refreshed by `refreshFromDisk()`. */
  definitions: ExtensionDefinition[] = []

  /**
   * npm specifiers this process tried to load and could not, reported by whoever attempted it.
   *
   * Node caches a failed module load for the lifetime of the process: an `import()` that threw keeps
   * throwing the same error afterwards, even once the files it was missing are back on disk. So a
   * repaired install does not take effect here until the server restarts, and the only way to know
   * that is to remember having failed.
   */
  loadFailures = new Set<string>()

  /**
   * Load the extension definitions from disk.
   */
  async refreshFromDisk(): Promise<void> {
    const extensionsPath = path.join(WIKI.SERVERPATH, 'modules/extensions')
    const definitions: ExtensionDefinition[] = []
    try {
      for (const dir of await fs.readdir(extensionsPath)) {
        const raw = await fs.readFile(path.join(extensionsPath, dir, 'definition.yml'), 'utf8')
        const parsed = load(raw) as ExtensionDefinition
        // -> The directory name is the key, as it is for every other module type
        parsed.key = dir
        definitions.push(parsed)
      }
      this.definitions = definitions.sort((a, b) => a.title.localeCompare(b.title))
      WIKI.logger.info(`Found ${this.definitions.length} extensions [ OK ]`)
    } catch (err: any) {
      this.definitions = []
      WIKI.logger.warn(`Could not read the extension definitions at ${extensionsPath} [ SKIPPED ]`)
      WIKI.logger.warn(err.message)
    }
  }

  /**
   * Whether this system can run the extension at all, regardless of whether it is installed
   */
  isCompatible(definition: ExtensionDefinition): boolean {
    if (definition.architectures && !definition.architectures.includes(os.arch())) {
      return false
    }
    if (definition.platforms && !definition.platforms.includes(process.platform)) {
      return false
    }
    return true
  }

  /**
   * Whether the extension is present on this system
   */
  async isInstalled(definition: ExtensionDefinition): Promise<boolean> {
    switch (definition.detect?.type) {
      case 'command':
        return commandExists(definition.detect.value)
      case 'module':
        return moduleExists(definition.detect.value)
      default:
        WIKI.logger.warn(`Extension ${definition.key} has no usable detection method.`)
        return false
    }
  }

  /**
   * Why an extension whose package is installed cannot be used, or null when nothing says so — which is
   * also the answer for one that is not installed, whose absence says enough.
   *
   * Only for a module with a browser of its own. Anything else would have to be loaded and tried to
   * know more than `isInstalled()` does, and is left to whoever uses it.
   */
  async getProblem(definition: ExtensionDefinition): Promise<string | null> {
    if (!definition.detect?.hasBrowser || !(await this.isInstalled(definition))) {
      return null
    }
    const specifier = definition.detect.value
    let file: string
    try {
      file = await this.browserPath(specifier)
    } catch (err: any) {
      this.noteLoadFailure(specifier)
      return `${definition.title} is installed but could not be loaded: ${err.message}`
    }
    return browserProblem(file)
  }

  /** The browser a module launches: the headless shell, which is what the renderer asks for. */
  async browserPath(specifier: string): Promise<string> {
    const { default: puppeteer } = await import(specifier)
    return puppeteer.executablePath({ headless: 'shell' })
  }

  /**
   * Delete what is left of a browser that cannot be launched, ahead of reinstalling the module it
   * belongs to.
   *
   * The module downloads its browser as it is installed, but refuses to when the folder is there without
   * the executable in it, which is what an interrupted download leaves. Only ever a build Puppeteer
   * downloaded, never one the operator pointed it at.
   */
  private async clearBrokenBrowser(definition: ExtensionDefinition): Promise<void> {
    if (!definition.detect.hasBrowser || process.env.PUPPETEER_EXECUTABLE_PATH) {
      return
    }
    try {
      const file = await this.browserPath(definition.detect.value)
      const folder = browserBuildFolder(file)
      if (folder && (await browserProblem(file))) {
        await fs.rm(folder, { recursive: true, force: true })
      }
    } catch (err: any) {
      // -> Nothing to clear if the module cannot even say where its browser is
      WIKI.logger.debug(`Could not look for the browser of ${definition.key}: ${err.message}`)
    }
  }

  /**
   * Every extension with its current state.
   *
   * Detection runs on each call rather than being cached at boot, so that installing a tool and
   * hitting refresh in the admin area reflects reality without restarting the server.
   */
  async getExtensions(): Promise<ExtensionState[]> {
    const results: ExtensionState[] = []
    for (const definition of this.definitions) {
      const isCompatible = this.isCompatible(definition)
      results.push({
        key: definition.key,
        title: definition.title,
        description: definition.description,
        website: definition.website ?? '',
        // -> An incompatible extension cannot be present, and skipping the check keeps a pointless
        //    PATH walk out of the way
        isInstalled: isCompatible ? await this.isInstalled(definition) : false,
        problem: isCompatible ? await this.getProblem(definition) : null,
        isInstallable: definition.isInstallable === true,
        isCompatible
      })
    }
    return results
  }

  /**
   * What npm is asked for to install an extension: the extension itself, and every other one it would
   * otherwise delete.
   *
   * npm prunes whatever neither the manifest nor the command names each time it installs something, and
   * an extension with an `installVersion` is one the manifest does not declare. Asked for Sharp alone,
   * it takes Puppeteer away.
   */
  async npmRequestsFor(definition: ExtensionDefinition): Promise<string[]> {
    const request = ({ detect, installVersion }: ExtensionDefinition) =>
      installVersion ? `${detect.value}@${installVersion}` : detect.value

    const requests = [request(definition)]
    for (const other of this.definitions) {
      if (
        other.key !== definition.key &&
        other.detect?.type === 'module' &&
        other.installVersion &&
        (await this.isInstalled(other))
      ) {
        requests.push(request(other))
      }
    }
    return requests
  }

  /**
   * Install, or reinstall, an extension with npm.
   *
   * Only a `module` extension can be installed from here — a `command` extension is an operating
   * system package, and no amount of npm will produce one. Callers are expected to have checked
   * `isInstallable` and `isCompatible` first; this repeats the detection check afterwards, since npm
   * exiting zero and the module actually being there are not the same claim.
   *
   * The two installable extensions ask for different things, and the flags below serve both.
   *
   * Sharp is a declared optional dependency, so an ordinary install already has it — reinstalling is
   * the point as much as installing is. What goes wrong is its *native* binary: an image built on one
   * platform and run on another, or an install that skipped optional dependencies, leaves the
   * JavaScript package in place and the binary for this OS and architecture missing.
   *
   * Puppeteer is not declared anywhere, so this is a genuine first install, and the bulk of it is the
   * browser. Nothing has to be arranged for that: Puppeteer's own postinstall fetches one into its
   * cache, which is the ordinary case, and the Docker image does the same at build time into a fixed
   * `PUPPETEER_CACHE_DIR`. A server that already has a browser can opt out with
   * `PUPPETEER_SKIP_DOWNLOAD` and point at it with `PUPPETEER_EXECUTABLE_PATH`, but it has to be the
   * Chrome release this Puppeteer was built for, which a distro package does not stay. None of these
   * is set here: npm inherits this process's environment, so an install from the admin area sees
   * exactly what the operator set for the server and nothing else.
   *
   * Hence the flags:
   *
   * - `--no-save` because the manifest already declares the package, and an HTTP request has no
   *   business rewriting the manifests the release was built from.
   * - `--force` so that npm goes ahead where it would rather not, over a peer dependency or an engine
   *   version. It does not make npm replace a copy that is already there: `setAside` is for that.
   * - `--include=optional` because the per-platform binaries are themselves optional dependencies of
   *   the package, and omitting them is the usual cause of the failure being repaired here.
   * - `--no-ignore-scripts` because the browser IS Puppeteer's postinstall. An operator who has set
   *   `ignore-scripts` — a reasonable thing to harden an npm config with — would otherwise get the
   *   package with no browser under it, npm exiting zero, and this model reporting it as installed:
   *   the failure would surface much later, as a render that cannot start a browser. Which scripts
   *   are trusted is still decided by the `allowScripts` policy in `package.json`, and a package
   *   denied there is skipped whatever this flag says.
   *
   * @throws If the extension cannot be installed this way, if npm fails, or if the module or the browser
   *         it needs is still missing afterwards
   */
  async install(definition: ExtensionDefinition): Promise<void> {
    if (definition.detect?.type !== 'module') {
      throw new Error(`${definition.title} is not an npm package, so it cannot be installed here.`)
    }
    // -> Two at once would have npm working on the same folder, and each other's packages half moved
    if (this.installing) {
      throw new Error('An extension is already being installed. Try again once it is done.')
    }
    this.installing = true
    try {
      await this.runInstall(definition)
    } finally {
      this.installing = false
    }
  }

  private installing = false

  private async runInstall(definition: ExtensionDefinition): Promise<void> {
    const specifier = definition.detect.value
    // -> What npm is asked for, which carries the pin; what is checked for afterwards is the package
    //    name on its own, since that is what lands in `node_modules`
    const requests = await this.npmRequestsFor(definition)
    const request = requests.join(' ')

    WIKI.logger.info(`Installing extension ${definition.key} (npm package ${request})...`)
    if (await this.isInstalled(definition)) {
      await this.clearBrokenBrowser(definition)
    }
    const previous = await setAside(specifier)
    try {
      const { stdout } = await execFileAsync(
        process.platform === 'win32' ? 'npm.cmd' : 'npm',
        [
          'install',
          '--no-save',
          '--force',
          '--include=optional',
          '--no-ignore-scripts',
          '--no-audit',
          '--no-fund',
          ...requests
        ],
        {
          cwd: WIKI.SERVERPATH,
          timeout: installTimeout,
          windowsHide: true,
          // -> `npm.cmd` is a batch file, which Node will not run without a shell. Nothing here comes
          //    from a request: the package name is read from a definition on disk.
          shell: process.platform === 'win32'
        }
      )
      WIKI.logger.debug(stdout.trim())
    } catch (err: any) {
      // -> npm says what went wrong on stderr, and the tail of it is the part worth passing on
      const detail: string = (err.stderr || err.stdout || err.message || '').toString().trim()
      WIKI.logger.warn(`Failed to install extension ${definition.key}:`)
      WIKI.logger.warn(detail || err)
      await previous?.restore()
      throw new Error(
        `npm could not install ${request}: ${detail.slice(-installErrorLength) || 'no output'}`
      )
    }

    const isReplaced = previous ? await previous.isReplaced() : await this.isInstalled(definition)
    if (!isReplaced) {
      await previous?.restore()
      throw new Error(
        `npm reported success but ${specifier} is not complete in node_modules. Check the server logs.`
      )
    }
    await previous?.discard()
    const problem = await this.getProblem(definition)
    // -> A module this process failed to load keeps failing until a restart, however good the install:
    //    the caller says so from `hasLoadFailed()`
    if (problem && !this.hasLoadFailed(definition)) {
      throw new Error(problem)
    }
    WIKI.logger.info(`Extension ${definition.key} is installed. [ OK ]`)
  }

  /**
   * Record that loading a module failed in this process, so that a later reinstall can say a restart is
   * needed rather than claim the extension is ready to use.
   */
  noteLoadFailure(specifier: string): void {
    this.loadFailures.add(specifier)
  }

  /**
   * Whether this process has already failed to load the extension's module, and therefore cannot use it
   * however healthy the files on disk now are.
   */
  hasLoadFailed(definition: ExtensionDefinition): boolean {
    return definition.detect?.type === 'module' && this.loadFailures.has(definition.detect.value)
  }

  /**
   * A single definition, or null if there is no extension with this key
   */
  getDefinition(key: string): ExtensionDefinition | null {
    return this.definitions.find((d) => d.key === key) ?? null
  }

  /**
   * Log which extensions were found, the way the other module types report at boot
   */
  async logState(): Promise<void> {
    for (const extension of await this.getExtensions()) {
      if (!extension.isCompatible) {
        WIKI.logger.info(
          `Extension ${extension.key} is not compatible with this system. [ SKIPPED ]`
        )
      } else if (extension.problem) {
        WIKI.logger.warn(`Extension ${extension.key} is installed but cannot be used. [ FAILED ]`)
        WIKI.logger.warn(extension.problem)
      } else if (extension.isInstalled) {
        WIKI.logger.info(`Extension ${extension.key} is installed. [ OK ]`)
      } else {
        WIKI.logger.info(`Extension ${extension.key} was not found on this system. [ SKIPPED ]`)
      }
    }
  }
}

export const extensions = new Extensions()
