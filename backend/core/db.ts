import { isPlainObject } from 'es-toolkit/predicate'
import path from 'node:path'
import fs from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool, type PoolConfig } from 'pg'
import { parse } from 'pg-connection-string'
import semver from 'semver'

import { relations } from '../db/relations.ts'
import { flags } from '../models/flags.ts'
import { createDeferred } from '../helpers/common.ts'
import { createChannel } from '../helpers/pubsub.ts'
import maintenance from './maintenance.ts'
// import migrationSource from '../db/migrator-source.js'

/**
 * Inbound events replayed on this instance after its event bus connection was lost and replaced.
 *
 * Each of these says "something stored changed, read it back", and is harmless to act on when nothing
 * did, so an instance that may have missed one simply acts on all of them. `flushCaches` and
 * `disconnectWebsockets` are left out: they are an administrator's one-off actions, not state that
 * drifts, and replaying them would purge every disk cache and drop every editor on a network blip.
 */
const RESYNC_EVENTS = [
  'reloadConfig',
  'reloadLocales',
  'reloadSites',
  'reloadGroups',
  'reloadApprovals',
  'reloadBanners',
  'reloadStorageTargets',
  'reloadFeedbackBoards',
  'reloadBlocks'
]

/**
 * The event bus's connection: LISTEN on `wiki` for what other instances publish, NOTIFY for what this
 * one does.
 *
 * Built here rather than on the object below because `notifyViaDB` is handed to Emittery as a bare
 * listener and so has no `this` to reach it through.
 */
const channel = createChannel({
  channel: 'wiki',
  role: 'EVENTS',
  label: 'event bus',
  onNotification(payload) {
    const decoded = JSON.parse(payload)
    if ('event' in decoded && decoded.source !== WIKI.INSTANCE_ID) {
      WIKI.logger.info(`Received event ${decoded.event} from instance ${decoded.source}: [ OK ]`)
      WIKI.events.inbound.emit(decoded.event, decoded.value)
    }
  },
  async onResubscribe() {
    for (const event of RESYNC_EVENTS) {
      await WIKI.events.inbound.emit(event).catch((err: any) => {
        WIKI.logger.warn(`Failed to replay ${event} after reconnecting: ${err.message}`)
      })
    }
  }
})

/**
 * Postgres extensions the schema depends on, installed before the migrations run.
 *
 * `ltree` types the folder paths of the page tree and answers the ancestor queries the navigation is
 * built from; `pg_trgm` backs fuzzy text matching. `pgcrypto` used to be here for `gen_random_uuid()`,
 * which every primary key defaults to — that has been core since Postgres 13, and 17 is the minimum
 * this runs on, so nothing needs it any more.
 */
const REQUIRED_EXTENSIONS = ['ltree', 'pg_trgm']

/**
 * Tables whose presence means the database belongs to a Wiki.js 2.x installation.
 *
 * `knex_migrations` is the 2.x migration ledger — 3.x tracks its own in `migrations`, via Drizzle —
 * and `searchEngines` is a 2.x-only table, kept as a second signal for a database whose migration
 * ledger somebody has dropped or renamed. Either one is enough: 3.x creates neither, so seeing one
 * cannot be a 3.x database. The names are the exact identifiers 2.x created, `searchEngines`
 * included, so they are compared case-sensitively against `information_schema`.
 */
const LEGACY_TABLES = ['knex_migrations', 'searchEngines']

/**
 * Tables that together mark a 2.x installation in ANOTHER schema of the same database — 2.x installs
 * into whatever schema its connection lands in, `public` unless told otherwise, while 3.x defaults to
 * `wiki`, so pointing a 3.x config at the 2.x database finds nothing in its own schema at all.
 *
 * Two of these in one schema, rather than one: `knex_migrations` is simply Knex's ledger, and an
 * unrelated application sharing the database may well have one. The other three are 2.x tables 3.x
 * never created, and two at once is no coincidence -- while still catching a 2.x schema whose ledger
 * somebody dropped.
 */
const LEGACY_SCHEMA_TABLES = ['knex_migrations', 'searchEngines', 'commentProviders', 'pageTree']

/**
 * Query logger, consulted by Drizzle on every query.
 *
 * The decision is made per query rather than when the instance is built, so that the `sqlLog` system
 * flag can be turned on in the admin area and take effect on the next query — a logger chosen at boot
 * would need a restart.
 */
const queryLogger = {
  logQuery(query: string, params: unknown[]): void {
    if (!flags.isEnabled('sqlLog') && !WIKI.config.dev?.logQueries) {
      return
    }
    WIKI.logger.info(`[SQL] ${query}${params.length > 0 ? ` -- ${JSON.stringify(params)}` : ''}`)
  }
}

/**
 * Build the Drizzle instance.
 *
 * `logger` is passed unconditionally rather than spread in from a conditional: a spread in the config
 * literal collapses the inferred relations to `EmptyRelations`, which would untype the whole
 * `db.query.*` relational API.
 */
function createDb(client: Pool) {
  return drizzle({ client, relations, logger: queryLogger })
}

/** The Drizzle instance, as returned by `init()` and exposed as `WIKI.db`. */
export type WikiDb = ReturnType<typeof createDb>

/**
 * ORM DB module
 */
export default {
  pool: null as Pool | null,
  config: null as PoolConfig | null,
  dbName: null as string | null | undefined,
  /** The host connected to, regardless of whether `DATABASE_URL` or the config file named it. */
  dbHost: null as string | null | undefined,
  VERSION: null as string | null,
  onReady: createDeferred(),
  connectAttempts: 0,
  /**
   * Initialize DB
   */
  async init(workerMode = false): Promise<WikiDb> {
    WIKI.logger.info('Checking DB configuration...')

    // Fetch DB Config

    if (process.env.DATABASE_URL) {
      this.config = {
        connectionString: process.env.DATABASE_URL
      }
      const { database, host } = parse(process.env.DATABASE_URL)
      this.dbName = database
      this.dbHost = host
    } else {
      this.config = {
        host: WIKI.config.db.host.toString(),
        user: WIKI.config.db.user.toString(),
        password: WIKI.config.db.pass.toString(),
        database: WIKI.config.db.db.toString(),
        port: WIKI.config.db.port
      }
      this.dbName = this.config.database
      this.dbHost = this.config.host
    }

    // Handle SSL Options

    let dbUseSSL =
      WIKI.config.db.ssl === true ||
      WIKI.config.db.ssl === 'true' ||
      WIKI.config.db.ssl === 1 ||
      WIKI.config.db.ssl === '1'
    let sslOptions: any = null
    if (dbUseSSL && isPlainObject(this.config) && WIKI.config.db?.sslOptions?.auto === false) {
      sslOptions = WIKI.config.db.sslOptions
      sslOptions.rejectUnauthorized = sslOptions.rejectUnauthorized !== false
      if (sslOptions.ca && sslOptions.ca.indexOf('-----') !== 0) {
        sslOptions.ca = await fs.readFile(path.resolve(WIKI.ROOTPATH, sslOptions.ca), 'utf-8')
      }
      if (sslOptions.cert) {
        sslOptions.cert = await fs.readFile(path.resolve(WIKI.ROOTPATH, sslOptions.cert), 'utf-8')
      }
      if (sslOptions.key) {
        sslOptions.key = await fs.readFile(path.resolve(WIKI.ROOTPATH, sslOptions.key), 'utf-8')
      }
      if (sslOptions.pfx) {
        sslOptions.pfx = await fs.readFile(path.resolve(WIKI.ROOTPATH, sslOptions.pfx), 'utf-8')
      }
    } else {
      sslOptions = true
    }

    // Handle inline SSL CA Certificate mode
    if (process.env.DB_SSL_CA) {
      const chunks = []
      for (let i = 0, charsLength = process.env.DB_SSL_CA.length; i < charsLength; i += 64) {
        chunks.push(process.env.DB_SSL_CA.substring(i, i + 64))
      }

      dbUseSSL = true
      sslOptions = {
        rejectUnauthorized: true,
        ca: '-----BEGIN CERTIFICATE-----\n' + chunks.join('\n') + '\n-----END CERTIFICATE-----\n'
      }
    }

    if (dbUseSSL && isPlainObject(this.config)) {
      this.config.ssl = sslOptions === true ? { rejectUnauthorized: true } : sslOptions
    }

    // Initialize Postgres Pool

    this.pool = new Pool({
      application_name: `Wiki.js - ${WIKI.INSTANCE_ID}:${workerMode ? 'WORKER' : 'MAIN'}`,
      ...this.config,
      ...(workerMode ? { min: 0, max: 1 } : WIKI.config.pool),
      // -> timezone=UTC because every timestamp column is zoneless and read back as UTC. A value
      //    written from a JS Date is UTC already, but one Postgres fills in itself (`now()`,
      //    `defaultNow()`) is the session's wall time, and so is `now()` wherever it is compared to a
      //    stored value. Left to the server's own `timezone` setting, a Postgres outside UTC shifts
      //    those by its offset: a login reads hours old, an API key outlives its expiry.
      options: `-c search_path=${WIKI.config.db.schema} -c timezone=UTC`
    })

    /*
      A connection that drops — a failover, a proxy timing it out, `pg_terminate_backend` — makes its
      client emit `error`, and an `error` event with no listener ends the process. pg-pool listens on
      the clients it holds idle and re-emits on the pool, which has no listener of its own either; a
      client checked out (a transaction, the storage lock, the LISTEN connections) has none at all
      until somebody adds one. So every client gets one the moment it exists, and whoever is using it
      learns of the loss the ordinary way: its query fails, and pg-pool discards the client on release.
      The pool's listener is only there so that its re-emit of the same error is not fatal; the
      client's has already logged it.
    */
    this.pool.on('connect', (client) => {
      client.on('error', (err) => {
        WIKI.logger.warn(`Lost a database connection: ${err.message}`)
      })
    })
    this.pool.on('error', () => {})

    const db = createDb(this.pool)

    // Connect
    await this.connect(db)

    // Check DB Version
    const resVersion = await db.execute('SHOW server_version;')
    const dbVersion = semver.coerce(resVersion.rows[0].server_version as string, { loose: true })!
    this.VERSION = dbVersion.version
    // -> 17 for the ltree that ships with it (1.3), the first with a hash operator class, which the
    //    tree's folder path index is built with. Checked here so that 16 is told so plainly rather than
    //    failing halfway through the migrations
    if (dbVersion.major < 17) {
      WIKI.logger.error(
        `Your PostgreSQL database version (${dbVersion.major}) is too old and unsupported by Wiki.js. Requires >= 17. Exiting...`
      )
      process.exit(1)
    }
    WIKI.logger.info(`Using PostgreSQL v${dbVersion.version} [ OK ]`)

    if (!workerMode) {
      /*
        DEV - Drop schema. The main process only: it is what migrates the schema back. A worker
        thread opens its own connection through here whenever a job first runs, mid-session, and
        dropping there wiped the database out from under the running instance with nothing to put
        it back.
      */
      if (WIKI.config.dev?.dropSchema) {
        WIKI.logger.warn(`DEV MODE - Dropping schema ${WIKI.config.db.schema}...`)
        await db.execute(`DROP SCHEMA IF EXISTS ${WIKI.config.db.schema} CASCADE;`)
      }

      // Run Migrations
      await this.syncSchemas(db)
    }

    return db
  },
  /**
   * Subscribe to database LISTEN / NOTIFY for multi-instances events
   */
  async subscribeToNotifications(): Promise<void> {
    await channel.open()
    // -> Cast because `onAny` types the event as every pair the map allows plus Emittery's own meta
    //    events, and this listener is written to the one shape they have in common
    WIKI.events.outbound.onAny(this.notifyViaDB as any)

    // -> Listen to inbound events

    // WIKI.auth.subscribeToEvents()
    WIKI.configSvc.subscribeToEvents()
    maintenance.subscribeToEvents()
    // WIKI.db.pages.subscribeToEvents()

    WIKI.logger.info('Event Listener initialized successfully: [ OK ]')
  },
  /**
   * Unsubscribe from database LISTEN / NOTIFY
   */
  async unsubscribeFromNotifications(): Promise<void> {
    WIKI.events.outbound.offAny(this.notifyViaDB as any)
    WIKI.events.inbound.clearListeners()
    await channel.close()
  },
  /**
   * Publish event via database NOTIFY
   *
   * Takes one `{ name, data }` object, which is what Emittery hands an `onAny` listener — not the
   * `(eventName, eventData)` pair `on` listeners used to get before 2.x. `data` is absent, rather
   * than undefined, for an event emitted without a payload.
   *
   * @param event Event fired, and its payload
   */
  notifyViaDB({ name, data }: { name?: string; data?: unknown }): void {
    channel.send(
      JSON.stringify({
        source: WIKI.INSTANCE_ID,
        event: name,
        value: data ?? null
      })
    )
  },
  /**
   * Attempt initial connection
   */
  async connect(db: WikiDb): Promise<void> {
    try {
      WIKI.logger.info('Connecting to database...')
      await db.execute('SELECT 1 + 1;')
      WIKI.logger.info('Database connection successful [ OK ]')
    } catch (err: any) {
      WIKI.logger.debug(err)
      if (this.connectAttempts < 10) {
        if (err.code) {
          WIKI.logger.error(`Database connection error: ${err.code} ${err.address}:${err.port}`)
        } else {
          WIKI.logger.error(`Database connection error: ${err.message}`)
        }
        WIKI.logger.warn(`Will retry in 3 seconds... [Attempt ${++this.connectAttempts} of 10]`)
        await setTimeout(3000)
        await this.connect(db)
      } else {
        throw err
      }
    }
  },
  /**
   * Refuse to run against a Wiki.js 2.x database.
   *
   * Checked before anything is created or migrated, because there is no upgrade path: the 3.x
   * migrations would run over the 2.x tables they know nothing about and leave a database that is
   * neither version. Exits rather than throws — a 2.x database is not something a retry or a later
   * boot phase can recover from, and the operator has to point the config at a fresh one.
   *
   * Two questions, asked of the catalog (`pg_tables`) rather than `information_schema`, which lists
   * only the tables the connecting role has a privilege on — and a 2.x installation is as likely as
   * not to belong to a different role:
   *
   *   - **The configured schema** holding either of `LEGACY_TABLES` is a 2.x database, full stop.
   *   - **Any other schema** holding two of `LEGACY_SCHEMA_TABLES` is a 2.x installation beside it,
   *     which is what pointing a 3.x config at the 2.x database looks like when the two disagree about
   *     the schema (2.x in `public`, 3.x in `wiki`): the configured schema is empty, and without this
   *     the boot would carry on and lay a fresh, empty wiki down next to the old one. Only refused
   *     when the configured schema has no 3.x installation yet — no `migrations` ledger — so that a
   *     3.x already running beside an old 2.x schema, deliberately or not, keeps booting; it is
   *     warned about instead.
   */
  async checkForLegacyInstall(db: WikiDb): Promise<void> {
    const schema = WIKI.config.db.schema
    const own = await db.execute(sql`
      SELECT tablename FROM pg_catalog.pg_tables
      WHERE schemaname = ${schema} AND tablename IN ${LEGACY_TABLES}
      LIMIT 1
    `)
    if (own.rows.length > 0) {
      WIKI.logger.error('ERROR: UPGRADING FROM A 2.x INSTALLATION IS NOT YET SUPPORTED. Exiting...')
      WIKI.logger.error(
        `Found the Wiki.js 2.x table "${own.rows[0].tablename}" in schema "${schema}".`
      )
      process.exit(1)
    }

    const elsewhere = await db.execute(sql`
      SELECT schemaname FROM pg_catalog.pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema', ${schema})
        AND tablename IN ${LEGACY_SCHEMA_TABLES}
      GROUP BY schemaname
      HAVING count(*) >= 2
      ORDER BY schemaname
    `)
    if (elsewhere.rows.length < 1) {
      return
    }
    const legacySchemas = elsewhere.rows.map((row) => `"${row.schemaname}"`).join(', ')
    const installed = await db.execute(sql`
      SELECT 1 FROM pg_catalog.pg_tables
      WHERE schemaname = ${schema} AND tablename = 'migrations'
      LIMIT 1
    `)
    if (installed.rows.length > 0) {
      WIKI.logger.warn(
        `A Wiki.js 2.x installation was found in schema ${legacySchemas} of this database. It is not used by this installation, which is in schema "${schema}".`
      )
      return
    }
    WIKI.logger.error('ERROR: UPGRADING FROM A 2.x INSTALLATION IS NOT YET SUPPORTED. Exiting...')
    WIKI.logger.error(
      `Found a Wiki.js 2.x installation in schema ${legacySchemas} of this database. This installation is configured for schema "${schema}" and would be created empty beside it. Point the database configuration at a separate, empty database to install Wiki.js 3.x.`
    )
    process.exit(1)
  },
  /**
   * Migrate DB Schemas
   */
  async syncSchemas(db: WikiDb) {
    await this.checkForLegacyInstall(db)

    WIKI.logger.info('Ensuring DB schema exists...')
    await db.execute(`CREATE SCHEMA IF NOT EXISTS ${WIKI.config.db.schema}`)

    /*
      Here rather than at the top of the first migration, for the same reason the schema itself is:
      the migrations need these to exist and cannot express them.

      `drizzle-kit generate` builds a migration by diffing the schema definition against the previous
      snapshot, and an extension is part of neither — so a hand-written `CREATE EXTENSION` preamble
      survives only until somebody regenerates, at which point the very first migration fails on the
      `ltree` column it can no longer create. Stated here, that cannot happen.

      Idempotent, so a database whose extensions an administrator installed by hand is untouched.
    */
    WIKI.logger.info('Ensuring required DB extensions are installed...')
    for (const extension of REQUIRED_EXTENSIONS) {
      await db.execute(`CREATE EXTENSION IF NOT EXISTS ${extension}`)
    }

    WIKI.logger.info('Ensuring DB migrations have been applied...')
    return migrate(db, {
      migrationsFolder: path.join(WIKI.SERVERPATH, 'db/migrations'),
      migrationsSchema: WIKI.config.db.schema,
      migrationsTable: 'migrations'
    })
  }
}
