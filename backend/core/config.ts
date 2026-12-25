import { toMerged } from 'es-toolkit/object'
import { isPlainObject } from 'es-toolkit/predicate'
import chalk from 'chalk'
import cfgHelper from '../helpers/config.ts'
import { loadSuppliedKeys } from './dataRoomKeys.ts'
import fs from 'node:fs/promises'
import path from 'node:path'
import { load } from 'js-yaml'
import { v4 as uuid } from 'uuid'

/**
 * Config is assembled at runtime from config.yml + base.yml + the `settings` DB table, so its shape
 * is only known dynamically. Kept loose on purpose.
 */
type ConfigObject = Record<string, any>

/**
 * The configuration as `init` assembled it from the files alone — `base.yml` under `config.yml`,
 * before any stored setting is merged in. What every load from the database starts again from.
 */
let fileConfig: ConfigObject = {}

export default {
  /** The path of the config file in use, set by `init`. */
  configFile: '',
  /**
   * Load root config from disk
   */
  async init(silent = false): Promise<void> {
    const confPaths = {
      config: path.join(WIKI.ROOTPATH, 'config.yml'),
      data: path.join(WIKI.SERVERPATH, 'base.yml')
    }

    if (process.env.CONFIG_FILE) {
      confPaths.config = path.resolve(WIKI.ROOTPATH, process.env.CONFIG_FILE)
    }
    this.configFile = confPaths.config

    if (!silent) {
      process.stdout.write(chalk.blue(`Loading configuration from ${confPaths.config}... `))
    }

    let appconfig: ConfigObject = {}
    let appdata: ConfigObject = {}

    try {
      appconfig = load(
        cfgHelper.parseConfigValue(await fs.readFile(confPaths.config, 'utf8'))
      ) as ConfigObject
      appdata = load(await fs.readFile(confPaths.data, 'utf8')) as ConfigObject
      if (!silent) {
        console.info(chalk.green.bold('OK'))
      }
    } catch (err: any) {
      console.error(chalk.red.bold('FAILED'))
      console.error(err.message)

      console.error(
        chalk.red.bold('>>> Unable to read configuration file! Did you create the config.yml file?')
      )
      process.exit(1)
    }

    // Merge with defaults

    appconfig = toMerged(appdata.defaults.config, appconfig)

    // Override port

    let portSource = 'the port setting in config.yml'
    if (process.env.WIKI_PORT) {
      appconfig.port = process.env.WIKI_PORT
      portSource = 'the WIKI_PORT environment variable'
    } else if (appconfig.port < 1) {
      if (process.env.PORT) {
        appconfig.port = process.env.PORT
        portSource = 'the PORT environment variable'
      } else {
        appconfig.port = 80
      }
    }

    const port = Number(appconfig.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      console.error(
        chalk.red.bold(
          `>>> Invalid port "${appconfig.port}" from ${portSource}. Must be an integer between 1 and 65535.`
        )
      )
      process.exit(1)
    }
    appconfig.port = port

    // Load package info

    const packageInfo = JSON.parse(
      await fs.readFile(path.join(WIKI.SERVERPATH, 'package.json'), 'utf-8')
    )

    // Load DB Password from Docker Secret File
    if (process.env.DB_PASS_FILE) {
      if (!silent) {
        console.info(chalk.blue('DB_PASS_FILE is defined. Will use secret from file.'))
      }
      try {
        appconfig.db.pass = (await fs.readFile(process.env.DB_PASS_FILE, 'utf8')).trim()
      } catch (err: any) {
        console.error(
          chalk.red.bold(
            '>>> Failed to read Docker Secret File using path defined in DB_PASS_FILE env variable!'
          )
        )
        console.error(err.message)
        process.exit(1)
      }
    }

    // Load the Data Rooms keys, when they are supplied rather than kept in the database
    if (process.env.DATA_ROOMS_KEY_FILE && !silent) {
      console.info(chalk.blue('DATA_ROOMS_KEY_FILE is defined. Will use data room keys from file.'))
    }
    try {
      await loadSuppliedKeys()
    } catch (err: any) {
      console.error(
        chalk.red.bold(
          '>>> Failed to read the Data Rooms keys using path defined in DATA_ROOMS_KEY_FILE env variable!'
        )
      )
      console.error(err.message)
      process.exit(1)
    }

    fileConfig = structuredClone(appconfig)
    WIKI.config = appconfig
    WIKI.data = appdata
    WIKI.version = packageInfo.version
    WIKI.releaseDate = packageInfo.releaseDate
    WIKI.devMode = packageInfo.dev === true
  },

  /**
   * Load config from DB
   */
  async loadFromDb(): Promise<boolean> {
    WIKI.logger.info('Loading settings from DB...')
    const conf = await WIKI.models.settings.getConfig()
    if (conf) {
      /*
        Each stored section is rebuilt from the files' defaults and the stored value, rather than
        merged into the section already in memory. The merge is deep and merges arrays by position,
        so merging into the live config could only ever add: on an instance hearing `reloadConfig`
        from another, an entry removed from a list (an allowed framing origin, a private address)
        or a key removed from a map (a CSP directive) would have stayed in force until a restart.
        Keys that are not stored at all (the port, the database, a CLI's log level) are left alone.
      */
      const merged: ConfigObject = { ...WIKI.config }
      for (const [key, value] of Object.entries(conf)) {
        merged[key] =
          isPlainObject(value) && isPlainObject(fileConfig[key])
            ? toMerged(fileConfig[key], value)
            : structuredClone(value)
      }
      WIKI.config = merged
      return true
    } else {
      return false
    }
  },
  /**
   * Save config to DB
   *
   * @param keys Array of keys to save
   * @returns Promise
   */
  async saveToDb(keys: string[], propagate = true): Promise<boolean> {
    try {
      for (const key of keys) {
        let value = WIKI.config[key] ?? null
        if (!isPlainObject(value)) {
          value = { v: value }
        }
        await WIKI.models.settings.updateConfig(key, value)
      }
      if (propagate) {
        WIKI.events.outbound.emit('reloadConfig')
      }
    } catch (err: any) {
      WIKI.logger.error(`Failed to save configuration to DB: ${err.message}`)
      return false
    }

    return true
  },
  /**
   * Initialize DB tables with default values
   */
  async initDbValues(): Promise<void> {
    const ids = {
      groupAdminId: uuid(),
      groupUserId: WIKI.data.systemIds.usersGroupId,
      groupGuestId: WIKI.data.systemIds.guestsGroupId,
      siteId: uuid(),
      authModuleId: WIKI.data.systemIds.localAuthId,
      userAdminId: uuid(),
      userGuestId: uuid()
    }

    await WIKI.models.settings.init(ids)
    await WIKI.models.sites.init(ids)
    await WIKI.models.groups.init(ids)
    await WIKI.models.authentication.init(ids)
    await WIKI.models.users.init(ids)
    await WIKI.models.jobs.init()
    await WIKI.models.icons.init()
  },
  /**
   * Subscribe to HA propagation events
   */
  subscribeToEvents(): void {
    WIKI.events.inbound.on('reloadConfig', async () => {
      await WIKI.configSvc.loadFromDb()
    })
  }
}
