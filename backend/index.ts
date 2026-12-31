// ===========================================
// Wiki.js Server
// Licensed under AGPLv3
// ===========================================

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import semver from 'semver'
import { customAlphabet } from 'nanoid'
import { uniq } from 'es-toolkit/array'

import fastify from 'fastify'
import fastifyCompress from '@fastify/compress'
import fastifyCors from '@fastify/cors'
import fastifyCookie from '@fastify/cookie'
import fastifyFormBody from '@fastify/formbody'
import fastifyHelmet from '@fastify/helmet'
import fastifySensible from '@fastify/sensible'
import fastifySession from '@fastify/session'
import fastifyStatic from '@fastify/static'
import fastifySwagger from '@fastify/swagger'
import fastifySwaggerUi from '@fastify/swagger-ui'
import fastifyWebsocket from '@fastify/websocket'
import gracefulServer from '@gquittet/graceful-server'
import ajvFormats from 'ajv-formats'
import Emittery from 'emittery'
import NodeCache from 'node-cache'

import { metricsHook } from './controllers/metrics.ts'
import collab from './core/collab.ts'
import configSvc from './core/config.ts'
import dbManager from './core/db.ts'
import logger from './core/logger.ts'
import scheduler from './core/scheduler.ts'
import { runStartupChecks } from './core/startupChecks.ts'
import { grantsScope, requiredScope } from './models/personalTokens.ts'
import { replayedKeyId } from './mcp/inject.ts'
import {
  legacyPathRedirect,
  renderAppShell,
  renderDataRoomShell,
  shellWithNonce
} from './helpers/appShell.ts'
import {
  MAINTENANCE_HEADER,
  maintenanceRefusal,
  maintenanceRefusalMessage
} from './helpers/maintenance.ts'
import {
  isCanonicalUuid,
  isLocalRedirectPath,
  isDataRoomUrl,
  isPageUrl,
  originOf,
  RESERVED_ROOT_FILES,
  splitLocalePath,
  stripPageExtension
} from './helpers/common.ts'
import { cleanForwardedHeaders, isServedHostname, isTrustedHop } from './helpers/requestTrust.ts'
import { corsOrigin, privateCacheControl } from './helpers/security.ts'

const nanoid = customAlphabet('1234567890abcdef', 10)

/**
 * First path segments the SERVER itself answers — every prefix registered in `initHTTPServer`.
 *
 * Spelled out rather than tested with `isPageUrl`, because a leading underscore does not mean the
 * server: the frontend router owns `/_admin`, `/_profile`, `/_inbox`, `/_search`, `/_create`, `/_edit`,
 * `/_version` and `/_error` too, and those have to reach the app shell like any page path. The distinction the
 * shell needs is "does something here serve this", which is this list, and it has to be kept in step
 * with the registrations below.
 *
 * `_user` is registered below but absent here: it is shared with the frontend router, and `isServerUrl`
 * is what splits it.
 */
const SERVER_ROUTE_SEGMENTS = new Set([
  '_api',
  '_assets',
  '_blocks',
  '_collab',
  '_csp',
  '_files',
  '_icons',
  '_mcp',
  '_oauth',
  '_render',
  '_scim',
  '_site',
  '_terminal',
  '_thumb'
])

/**
 * Whether the server answers this URL, as opposed to the app shell being handed over for the frontend
 * router to resolve.
 *
 * `_user` is the one segment the two SHARE, so it cannot be settled by its first segment alone: the
 * server serves avatars at `/_user/<id>/avatar`, while the frontend owns the public profile page at
 * `/_user/<id>`. Only the avatar is the server's, and everything else under there is the app's — so a
 * mistyped avatar URL hands back a profile page that says the user does not exist, which is the same
 * answer by a different route.
 *
 * `frontend/vite.config.js` draws the same line from the other side: its dev proxy forwards only the
 * avatar path to this server, and the two have to agree.
 */
function isServerUrl(urlPath: string): boolean {
  const segments = urlPath.split('/')
  if (segments[1] === '_user') {
    return segments[3] === 'avatar'
  }
  return SERVER_ROUTE_SEGMENTS.has(segments[1] ?? '')
}

/** The session cookie's name. */
const SESSION_COOKIE = 'wikiSession'

/**
 * The URLs served without the session: the same bytes for everyone, cached hard, and read by nothing
 * that asks who the requester is — the frontend's build, the icons, the compiled blocks, a site's
 * logo, favicon and login background, and the two root files no maintenance mode refuses.
 *
 * Not for the cost alone, though it is most of what a page load asks for and the session is a row
 * read and written per request. These are exactly the responses a shared cache stores, and a session
 * cookie travelling with one is handed to everyone the cache answers after (see
 * `privateCacheControl`). Kept out of the session entirely, they never carry one in the first place.
 *
 * Nothing on this list may read the session: it sees a requester with none. `sitemap.xml` is absent
 * for that reason — a restricted site's maintenance hook decides from the session whether to answer it.
 */
const SESSIONLESS_ROUTE_SEGMENTS = new Set(['_assets', '_blocks', '_icons', '_site'])
const SESSIONLESS_ROOT_FILES = new Set(['/favicon.ico', '/robots.txt'])

function isSessionlessUrl(urlPath: string): boolean {
  return (
    SESSIONLESS_ROOT_FILES.has(urlPath) ||
    SESSIONLESS_ROUTE_SEGMENTS.has(urlPath.split('/')[1] ?? '')
  )
}

if (!semver.satisfies(process.version, '>=26')) {
  console.error('ERROR: Node.js 26.x or later required!')
  process.exit(1)
}

if (existsSync('./package.json')) {
  console.error('ERROR: Must run server from the parent directory!')
  process.exit(1)
}

// The global is assembled progressively: the literal below holds what is known at startup, and
// preBoot()/initHTTPServer() fill in db, models, cache, scheduler, events, app and server.
const WIKI = {
  IS_DEBUG: process.env.NODE_ENV === 'development',
  ROOTPATH: process.cwd(),
  INSTANCE_ID: nanoid(10),
  SERVERPATH: path.join(process.cwd(), 'backend'),
  auth: {
    groups: {},
    strategies: {}
  },
  collab,
  configSvc,
  sites: {},
  sitesMappings: {},
  startedAt: Temporal.Now.instant()
} as unknown as WikiGlobal
global.WIKI = WIKI

if (WIKI.IS_DEBUG) {
  process.on('warning', (warning: Error) => {
    console.log(warning.stack)
  })
}

await WIKI.configSvc.init()

// ----------------------------------------
// Init Logger
// ----------------------------------------

WIKI.logger = logger.init()

// ----------------------------------------
// Init Server
// ----------------------------------------

WIKI.logger.info('=======================================')
WIKI.logger.info(`= Wiki.js ${(WIKI.version + ' ').padEnd(29, '=')}`)
WIKI.logger.info('=======================================')
WIKI.logger.info('Initializing...')
WIKI.logger.info(`Running node.js ${process.version} [ OK ]`)

// ----------------------------------------
// Pre-Boot Sequence
// ----------------------------------------

async function preBoot() {
  WIKI.dbManager = (await import('./core/db.ts')).default
  WIKI.db = await dbManager.init()
  WIKI.models = (await import('./models/index.ts')).default

  try {
    if (await WIKI.configSvc.loadFromDb()) {
      WIKI.logger.info('Settings merged with DB successfully [ OK ]')
      // -> Only read by the first-boot seed, so say so rather than let a later setting look ignored
      const adminVars = ['ADMIN_EMAIL', 'ADMIN_PASS'].filter((key) => process.env[key])
      if (adminVars.length > 0) {
        const plural = adminVars.length > 1
        WIKI.logger.warn(
          `${adminVars.join(' and ')} ${plural ? 'are' : 'is'} set but ignored: ${plural ? 'they only apply' : 'it only applies'} to the first start against an empty database.`
        )
      }
    } else {
      WIKI.logger.warn('No settings found in DB. Initializing with defaults...')
      await WIKI.configSvc.initDbValues()

      if (!(await WIKI.configSvc.loadFromDb())) {
        throw new Error('Settings table is empty! Could not initialize [ ERROR ]')
      }
    }
    // -> On a fresh install as much as an upgraded one: the seed leaves to these what has to be
    //    generated, so there is one place each such value is made
    if (await runStartupChecks()) {
      await WIKI.configSvc.loadFromDb()
    }
  } catch (err: any) {
    WIKI.logger.error('Database Initialization Error: ' + err.message)
    if (WIKI.IS_DEBUG) {
      WIKI.logger.error(err)
    }
    process.exit(1)
  }

  WIKI.cache = new NodeCache({ checkperiod: 0 })
  WIKI.scheduler = await scheduler.init()
  WIKI.events = {
    inbound: new Emittery(),
    outbound: new Emittery()
  }
}

// ----------------------------------------
// Post-Boot Sequence
// ----------------------------------------

async function postBoot() {
  await WIKI.models.locales.refreshFromDisk()

  await WIKI.models.authentication.refreshStrategiesFromDisk()

  await WIKI.models.authentication.activateStrategies()
  await WIKI.models.locales.reloadCache()
  await WIKI.models.sites.reloadCache()
  // -> Page access is decided from these on every request, so they are in memory from the start --
  //    the feedback boards included, since everything under one is ruled as the board
  await WIKI.models.groups.reloadCache()
  await WIKI.models.feedback.reloadBoards()
  // -> Likewise: every page view asks whether the page takes suggestions and who reviews it
  await WIKI.models.approvals.reloadCache()
  // -> And which banners its tags put on it
  await WIKI.models.banners.reloadCache()

  // -> Must follow the sites cache: every site gets a row per installed block
  await WIKI.models.blocks.refreshFromDisk()
  await WIKI.models.blocks.syncAllSites()
  // -> And which blocks were imported rather than installed, which is what `/_blocks` answers from
  await WIKI.models.blocks.refreshCustomIndex()
  // -> Then drop whatever is cached for a block or a site that has gone since this instance last ran.
  //    The cache is a directory in a container while the blocks are rows elsewhere, so an instance
  //    coming back to a volume it left behind is exactly where stale files accumulate.
  await WIKI.models.blocks.sweepCache()

  // -> Same: every site gets a row per installed storage module
  await WIKI.models.storage.refreshFromDisk()
  await WIKI.models.storage.syncAllSites()

  // -> No per-site rows to create: what a site has turned on lives in its own config blob, which the
  //    sites cache above already holds
  await WIKI.models.analytics.refreshFromDisk()
  await WIKI.models.comments.refreshFromDisk()
  await WIKI.models.siem.refreshFromDisk()

  // -> Optional third-party tooling: report what is available, since features silently degrade
  //    without it
  await WIKI.models.extensions.refreshFromDisk()
  await WIKI.models.extensions.logState()

  // -> So that an alert this release adds, or an upgrade causes, dates from now rather than from the
  //    first time an administrator looks
  await WIKI.models.adminAlerts.refresh()

  // -> The icon cache is derived from the db and starts empty on a fresh instance
  await WIKI.models.icons.ensureCacheDir()

  // -> The system's cron entries are defined in code, so they are brought in line here rather than
  //    only seeded on a fresh database — must precede the scheduler start that queues from them
  await WIKI.models.jobs.reconcileSchedule()

  await WIKI.dbManager.subscribeToNotifications()
  // -> Its own postgres listener, on its own channel: collaboration traffic is far heavier than the
  //    event bus's and has nothing to do with it. Must follow the sites cache, which the websocket
  //    handshake reads the per-site feature toggle from.
  await WIKI.collab.init()
  await WIKI.scheduler.start()

  // -> A page queued for rendering when this instance went down is still queued, and nothing looks at
  //    that table until somebody asks for another render. Costs one query when there is nothing to do.
  await WIKI.scheduler.addJob({ task: 'renderPages', maxRetries: 0 })
}

// ----------------------------------------
// Init HTTP Server
// ----------------------------------------

async function initHTTPServer() {
  // ----------------------------------------
  // Load core modules
  // ----------------------------------------

  // WIKI.auth = auth.init()
  // WIKI.mail = mail.init()
  // WIKI.system = system.init()

  // ----------------------------------------
  // Initialize Fastify App
  // ----------------------------------------

  const app = fastify({
    ajv: {
      // -> `ajv-formats` is CJS: the default import resolves to `module.exports`, so the callable
      //    plugin is reached via `.default` (verified identical at runtime: `f === f.default`).
      //    The tuple assertion is load-bearing twice over: it stops the element from widening
      //    (which makes fastify's overload resolution fall through to the HTTP/2 signature), and
      //    it bridges an upstream variance mismatch — @fastify/ajv-compiler declares plugin
      //    options as `unknown`, while ajv-formats declares its own narrower options type, and the
      //    two are contravariantly incompatible. (`ajv` itself is only a nested dependency here, so
      //    its `Plugin` type is not importable to state this more precisely.)
      plugins: [[ajvFormats.default, {}] as any],
      onCreate: (ajv: any) => {
        // -> Replaces the `uuid` format `ajv-formats` registered above, which takes either case: an
        //    id in any spelling but the stored one is refused here. See `isCanonicalUuid`.
        ajv.addFormat('uuid', isCanonicalUuid)
        // -> Accepts the shorthand, alpha and full forms a color picker can produce:
        //    #RGB, #RGBA, #RRGGBB and #RRGGBBAA
        ajv.addFormat('hexcolor', (data: unknown) => {
          return (
            typeof data === 'string' &&
            /^#(?:[a-fA-F0-9]{3,4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(data)
          )
        })
      }
    },
    bodyLimit: WIKI.config.bodyParserLimit || 5242880, // 5mb
    logger: {
      level: 'error'
    },
    /*
      Which proxies are believed (`security.proxyTrust`). A function, so that the setting is answered
      per request instead of being baked in here: the value fastify is handed at construction can never change, and this
      is the one security setting whose effect an administrator checks immediately — an audit entry
      or a rate limit recorded against the proxy rather than the visitor. Setting it up and being
      told to restart before it means anything is how a wrong address gets read as a bug.

      Fastify asks whether a given hop is trusted, per hop per request, hop 0 being whoever is
      connected. Returning false for all of them is exactly the `false` behaviour: `proxy-addr`
      truncates the chain at the socket, and `req.ip` / `req.host` / `req.protocol` come from the connection and
      the Host header as they would with the option off. The truthiness of the function is what
      matters at construction time, not the setting.

      Read through the `WIKI` global on every call, and that is load-bearing rather than incidental:
      an HA instance that did not serve the save learns about it from the `reloadConfig` event, whose
      handler REPLACES `WIKI.config` with a merged copy rather than mutating it. Hoisting this to a
      captured `WIKI.config.security` would keep working on the instance the administrator happened to
      hit and silently freeze on every other one. Verified across two instances sharing a database.
    */
    trustProxy: (address: string, hop: number) =>
      isTrustedHop(address, hop, WIKI.config.security?.proxyTrust),
    routerOptions: {
      ignoreTrailingSlash: true
    }
  })
  WIKI.app = app
  WIKI.server = gracefulServer(app.server, {
    livenessEndpoint: '/_live',
    readinessEndpoint: '/_ready',
    kubernetes: Boolean(process.env.KUBERNETES_SERVICE_HOST)
  })

  /*
    Before every other hook, and registered on the root before any plugin: from here on, `req.ip` and
    `req.host` read headers that have been through this. See `cleanForwardedHeaders`.
  */
  app.addHook('onRequest', async (req) => {
    cleanForwardedHeaders(req.headers, WIKI.config.security?.trustForwardedHost === true)
  })

  app.register(fastifySensible)
  app.register(fastifyCompress, { global: true })
  /*
    Websocket upgrades, for live collaborative editing (`controllers/collab.ts`) and the admin
    terminal's log stream (`controllers/terminal.ts`). Registered on the root instance because the
    upgrade handler is installed on the HTTP server itself, and before the routes below because a
    route declaring `websocket: true` needs it already there.

    A handshake is not subject to CORS, so every websocket route refuses one opened from another host
    (`isCrossOrigin` in `helpers/common.ts`) before anything else — a new route included.

    `maxPayload` bounds a single frame: these carry keystrokes and cursor positions, and the largest
    legitimate one is a client handing over a document it edited while offline.
  */
  app.register(fastifyWebsocket, { options: { maxPayload: 5242880 } })

  // ----------------------------------------
  // Handle graceful server shutdown
  // ----------------------------------------

  WIKI.server.on(gracefulServer.SHUTTING_DOWN, () => {
    WIKI.logger.info('Shutting down HTTP Server... [ STOPPING ]')
    WIKI.dbManager.unsubscribeFromNotifications()
    // -> Closes every editing socket with a going-away code, so the editors reconnect to whichever
    //    instance takes over rather than sitting on a dead connection
    WIKI.collab.shutdown()
  })

  WIKI.server.on(gracefulServer.SHUTDOWN, (err: Error) => {
    WIKI.logger.info(`HTTP Server has exited: [ STOPPED ] (${err.message})`)
    if (err.message !== 'SIGINT') {
      WIKI.logger.warn(err)
    }
  })

  // ----------------------------------------
  // Security
  // ----------------------------------------

  // -> Every setting below comes from the admin area's security view, and every one of them is read
  //    once, here, so a change takes effect on the next restart. Not every setting in that view is:
  //    `proxyTrust` above, `forceAssetDownload` and the rate limit elsewhere, and the CSP and framing
  //    settings below are read per request, which is why the view marks the restart on the
  //    individual options rather than on the page.
  const security = WIKI.config.security

  app.register(fastifyHelmet, {
    // -> Both sent per response instead, from the settings as they are now: the app shell's by its
    //    route, every other response's by the hook below. See `security.documentPolicy`
    contentSecurityPolicy: false,
    xFrameOptions: false,
    strictTransportSecurity:
      security.enforceHsts && security.hstsDuration > 0
        ? {
            maxAge: security.hstsDuration,
            includeSubDomains: true
          }
        : false,
    referrerPolicy: security.enforceSameOriginReferrerPolicy
      ? { policy: 'same-origin' }
      : { policy: 'no-referrer' }
  })

  /*
    The framing setting on every response but the app shell's document, which sets its own
    (`security.documentPolicy`): `X-Frame-Options` everywhere, as helmet sent it before the setting
    could name origins, and `frame-ancestors` on HTML for a list of origins. See
    `security.responseFramingHeaders`.
  */
  app.addHook('onSend', async (_req, reply, payload) => {
    const type = reply.getHeader('content-type')
    const policy = reply.getHeader('content-security-policy')
    const headers = WIKI.models.security.responseFramingHeaders(
      typeof type === 'string' ? type : '',
      typeof policy === 'string' ? policy : null
    )
    for (const [name, value] of Object.entries(headers)) {
      if (name === 'Content-Security-Policy' || !reply.hasHeader(name)) {
        reply.header(name, value)
      }
    }
    return payload
  })

  app.register(fastifyCors, {
    origin: corsOrigin(security),
    methods: ['GET', 'HEAD', 'POST', 'OPTIONS']
  })

  // ----------------------------------------
  // Public Assets
  // ----------------------------------------

  const assetsRoot = path.join(WIKI.ROOTPATH, 'assets/_assets')
  // -> The frontend's renderer entry keeps a fixed name (see `frontend/vite.config.js`) but does
  //    nothing except import a hashed chunk, so a copy held across an upgrade names a chunk that is
  //    gone. It is revalidated on every use instead; it is a few bytes and answers 304 by ETag.
  const rendererEntry = path.join(assetsRoot, 'renderer.js')
  app.register(fastifyStatic, {
    prefix: '/_assets/',
    root: assetsRoot,
    index: false,
    maxAge: '7d',
    decorateReply: false,
    setHeaders: (reply, filePath) => {
      if (filePath === rendererEntry) {
        reply.header('Cache-Control', 'no-cache')
      }
    }
  })

  // ----------------------------------------
  // Sessions
  // ----------------------------------------

  app.register(fastifyCookie, {
    secret: WIKI.config.auth.secret,
    hook: 'onRequest'
  })

  // -> Between the cookie and session plugins: with its cookie gone, the session plugin finds a
  //    requester with no session, reads no row, saves nothing and sets no cookie. See
  //    `isSessionlessUrl`. It only ever takes a session away, never lends one
  app.addHook('onRequest', async (req) => {
    if (
      req.cookies[SESSION_COOKIE] !== undefined &&
      isSessionlessUrl(req.raw.url!.split('?')[0]!)
    ) {
      delete req.cookies[SESSION_COOKIE]
    }
  })

  app.register(fastifySession, {
    secret: WIKI.config.auth.secret,
    cookieName: SESSION_COOKIE,
    cookie: {
      httpOnly: true,
      // -> A getter, since the plugin copies these options for every session it makes: a new session
      //    gets the timeout as it is set now. An existing one gets it from `sessions.get`
      get maxAge() {
        return WIKI.models.sessions.timeoutSeconds() * 1000
      },
      secure: 'auto',
      // -> Said outright rather than left to the browser, whose default for a cookie that names none
      //    is not Lax everywhere. The login flow is built on it — see `AUTH_FLOW_COOKIE`
      sameSite: 'lax'
    },
    saveUninitialized: false,
    store: {
      async get(sessionId: string, clb: (err: any, result?: any) => void) {
        try {
          clb(null, await WIKI.models.sessions.get(sessionId))
        } catch (err: any) {
          clb(err, null)
        }
      },
      async set(sessionId: string, sessionData: any, clb: (err: any, result?: any) => void) {
        try {
          clb(null, await WIKI.models.sessions.set(sessionId, sessionData))
        } catch (err: any) {
          clb(err, null)
        }
      },
      async compareAndSet(
        sessionId: string,
        expectedGeneration: string,
        sessionData: any,
        clb: (err: any, result?: any) => void
      ) {
        try {
          if (
            await WIKI.models.sessions.compareAndSet(sessionId, expectedGeneration, sessionData)
          ) {
            clb(null)
          } else {
            // -> ENOENT is what the plugin takes for "gone or replaced": it clears the cookie rather
            //    than failing the request
            clb(
              Object.assign(new Error('The session does not exist or has changed'), {
                code: 'ENOENT'
              })
            )
          }
        } catch (err: any) {
          clb(err, null)
        }
      },
      async destroy(sessionId: string, clb: (err: any, result?: any) => void) {
        try {
          clb(null, await WIKI.models.sessions.destroy(sessionId))
        } catch (err: any) {
          clb(err, null)
        }
      }
    }
  })

  /*
    Nothing that sets a cookie may be stored by a shared cache — see `privateCacheControl`. The
    session plugin re-issues its cookie on every response to a request that brought one (`rolling`),
    so this is most responses to a signed-in browser, redirects included.

    After the session plugin, since `addHook` keeps registration order and its `onSend` is what sets
    the session cookie; a route's own cookies and `Cache-Control` are set by its handler, earlier still.
  */
  app.addHook('onSend', async (_req, reply, payload) => {
    if (reply.hasHeader('set-cookie')) {
      reply.header('Cache-Control', privateCacheControl(reply.getHeader('cache-control')))
    }
    return payload
  })

  // ----------------------------------------
  // API Routes
  // ----------------------------------------

  app.register(fastifySwagger, {
    hideUntagged: true,
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Wiki.js API',
        version: WIKI.version
      },
      components: {
        securitySchemes: {
          // -> The one way to present a key: `Authorization: Bearer <key>`, which is the only header
          //    the API key hook below reads
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT'
          }
        }
      },
      security: [{ bearerAuth: [] }]
    },
    transform: ({ schema, url, route }: any) => {
      // Add permissions to the route schema description
      const permissions = route?.config?.permissions ?? []
      const transformedSchema = { ...schema }
      const currentDescription = transformedSchema.description || ''

      if (permissions?.length > 0) {
        const nestedPermissions: string[] = []
        for (const perm of permissions) {
          if (Array.isArray(perm)) {
            nestedPermissions.push(`\`${perm.join(' + ')}\``)
          } else {
            nestedPermissions.push(`\`${perm}\``)
          }
        }
        nestedPermissions.push('`manage:system`')
        transformedSchema.description =
          `${currentDescription}\n\n**Required Permissions:** ${uniq(nestedPermissions).join(' or ')}`.trim()
        transformedSchema['x-permissions'] = permissions
      } else if (route?.config?.publicAccess) {
        transformedSchema.description =
          `${currentDescription}\n\n**This API is public.** No special permissions required.`.trim()
      } else {
        /*
          No fixed permission is not the same as public, and saying so was wrong for most of these.
          A route without one is usually a route whose answer depends on the caller: the page rules of
          their groups, their own account, or the queue they happen to be a reviewer for. What it
          serves is scoped, not unrestricted.
        */
        transformedSchema.description =
          `${currentDescription}\n\n**No fixed permission.** What this returns, and what it acts on, is limited to what the caller is entitled to — their session, their groups' page rules, or their own account. A request that is entitled to nothing gets an empty answer or a refusal rather than an error about permissions.`.trim()
      }

      // -> Which personal access token scope reaches the route, said on every route that declares
      //    one. A route that says nothing is closed to personal tokens, and saying THAT on two hundred
      //    admin routes would bury what each of them actually does.
      const scope = requiredScope(route?.config?.scope, route?.method ?? 'GET')
      if (scope) {
        transformedSchema.description =
          `${transformedSchema.description}\n\n**Personal access token scope:** \`${scope}\``.trim()
        transformedSchema['x-token-scope'] = scope
      }

      return { schema: transformedSchema, url }
    }
  })
  app.register(fastifySwaggerUi, {
    routePrefix: '/_api',
    /*
      Swagger UI's own sorters, applied in the browser: tags down the page, and the operations inside
      each tag by path. Neither is on by default — the order is otherwise the order the routes were
      registered in, which is meaningful to `api/index.ts` and arbitrary to anyone reading the docs.

      `operationsSorter: 'alpha'` sorts on the path, not the summary, so the several methods of one
      path stay together and keep their registration order relative to each other.
    */
    uiConfig: {
      tagsSorter: 'alpha',
      operationsSorter: 'alpha'
    },
    // -> Left empty so the plugin inlines neither its own logo nor one of ours; the stylesheet below
    //    is what puts the site's logo in the topbar
    logo: {} as any,
    theme: {
      css: [
        {
          filename: 'wiki.css',
          /*
            The site's own logo in the topbar, as a background on the link swagger draws its wordmark
            in.

            A stylesheet rather than the plugin's `logo` option, which takes a buffer and base64-inlines
            it into the page when the server boots. This documentation is served for whichever site the
            request arrived at, and an administrator can change that site's logo at any time — a URL
            resolves both of those per request, and a buffer chosen at boot resolves neither.

            `contain` in a box wider than it is tall, so a square mark and a wordmark both sit sensibly
            without the logo being distorted to fit.
          */
          content: `
            .swagger-ui .topbar-wrapper a.link > * {
              display: none;
            }
            .swagger-ui .topbar-wrapper a.link {
              display: block;
              width: 160px;
              height: 40px;
              background: url('/_site/current/logo') left center / contain no-repeat;
            }
          `
        }
      ]
    }
  })

  // ----------------------------------------
  // API Key Authentication
  // ----------------------------------------

  app.decorateRequest('apiKey', null)

  app.addHook('onRequest', async (req, reply) => {
    /*
      Bearer tokens authenticate API calls, the SCIM endpoint, the MCP endpoint and the metrics
      endpoint; everything else is cookie-authenticated. None of the latter three verifies a key of
      its own, so that there is one place a bearer token is checked — metrics is served by a hook
      below, at a path that is a setting, and SCIM and MCP have prefixes of their own because their
      errors are not the API's.

      Note that the session is deliberately left untouched: writing to it would have
      @fastify/session persist a session row for every scraped request.
    */
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) {
      return
    }
    // -> The route the router matched, not the raw URL, which it percent-decodes before matching
    //    (see `surfaceOf` in `helpers/maintenance.ts`). Metrics is a hook rather than a route, and is
    //    matched on the path as it came
    const routePath = req.routeOptions.url ?? ''
    const isApi = routePath.startsWith('/_api/')
    const isMcp = routePath === '/_mcp' || routePath.startsWith('/_mcp/')
    if (
      !isApi &&
      !routePath.startsWith('/_scim/') &&
      !isMcp &&
      !WIKI.models.metrics.matches(req.url.split('?')[0]!)
    ) {
      return
    }
    const token = header.slice('Bearer '.length).trim()
    if (!token) {
      return
    }
    try {
      req.apiKey = await WIKI.models.apiKeys.verify(token)
    } catch (err: any) {
      // -> Say why: the caller holds the credential and can act on "revoked" or "expired"
      WIKI.logger.debug(`Rejected an API key: ${err.message}`)
      if (isMcp) {
        // -> The challenge an MCP client reads to know it has to (re)authenticate, and where to
        reply.header(
          'WWW-Authenticate',
          `Bearer error="invalid_token", resource_metadata="${originOf(req)}/.well-known/oauth-protected-resource/_mcp"`
        )
      }
      return reply.unauthorized(err.message)
    }

    /*
      A personal access token reaches only the routes that declare a scope it holds — see `scope` in
      `types/fastify.d.ts`. Checked here rather than with the route permissions in `preParsing`,
      because it is about the credential and not about the user: a token whose owner is an
      administrator is still refused an administration route, which declares no scope.

      403 rather than 401: the token is valid, and asking again with the same one gets the same answer.
      SCIM and metrics take system keys only, and neither declares a route scope to begin with.

      `/_mcp` is the other surface a personal token is for, and its scopes are checked there rather
      than here: it is one route carrying many tools, each of which needs the `mcp` scope and a
      category of its own (`mcp/tools/index.ts`), so there is no single `config.scope` to declare.
    */
    if (req.apiKey.kind === 'personal') {
      if (isMcp) {
        return
      }
      // -> RFC 8707: a token from an OAuth grant was asked for the MCP server, and reaches that alone
      //    — which includes the routes `/_mcp` calls in-process as the same caller (`mcp/inject.ts`)
      if (req.apiKey.oauthClientId && replayedKeyId() !== req.apiKey.id) {
        return reply.forbidden(
          'This token was granted to an MCP client and is accepted by /_mcp only.'
        )
      }
      if (!isApi) {
        return reply.forbidden(
          'Personal access tokens are accepted by the /_api and /_mcp endpoints only.'
        )
      }
      const config = req.routeOptions.config
      if (config?.publicAccess) {
        return
      }
      const scope = requiredScope(config?.scope, req.method)
      if (!scope) {
        return reply.forbidden('This endpoint cannot be used with a personal access token.')
      }
      if (!grantsScope(req.apiKey.scopes ?? [], scope)) {
        return reply.forbidden(`This personal access token does not have the ${scope} scope.`)
      }
    }
  })

  /*
    The API at a hostname no site has, refused while `security.refuseUnknownHostnames` is on. A page on
    somebody else's domain can have that domain resolve to this server (DNS rebinding), and is then the
    same origin as the wiki as far as the browser is concerned: it reads whatever a guest may read,
    from inside a network only the visitor can reach. The hostname in the request is the one thing
    it cannot choose — which holds only as long as `X-Forwarded-Host` is not taken from a client.

    A request with a verified key or token is let through, since such a page has none to send, and an
    integration calling the wiki by address or by an internal name does. Everything else under the
    API is refused, a route given a site's ID included: that is the case this is for.
  */
  app.addHook('onRequest', async (req, reply) => {
    if (
      WIKI.config.security?.refuseUnknownHostnames !== true ||
      req.apiKey ||
      !(req.routeOptions.url ?? '').startsWith('/_api') ||
      isServedHostname(req.hostname, Object.keys(WIKI.sitesMappings))
    ) {
      return
    }
    return reply.notFound(`There is no wiki site at the hostname this was sent to: ${req.hostname}`)
  })

  // ----------------------------------------
  // Permissions
  // ----------------------------------------

  /*
    Before the body is parsed, not after: a parser buffers the whole body into memory, and the upload
    routes accept megabytes (the import blob route, gigabytes) — so a check that waited for it would
    let anybody make the server hold that much per request just to be told no. Everything this reads
    is settled by the time `preParsing` runs, the session and the API key both being `onRequest`.

    Thrown rather than sent, which is how an async `preParsing` hook ends a request — whatever it
    resolves with is taken as the payload stream. The error reaches the same error handler either way.
  */
  app.addHook('preParsing', async (req, reply, payload) => {
    const routePermissions = req.routeOptions.config?.permissions
    if (routePermissions && routePermissions.length > 0) {
      // -> A verified API key stands in for a session, carrying the permissions of the groups it was
      //    issued for
      const permissions = req.apiKey
        ? req.apiKey.permissions
        : req.session?.authenticated
          ? req.session.permissions
          : null
      // Unauthenticated / No Permissions
      if (!permissions || permissions.length < 1) {
        throw app.httpErrors.unauthorized()
      }
      // Is Root Admin?
      if (!permissions.includes('manage:system')) {
        // Check for at least 1 permission
        const isAllowed = routePermissions.some((perms) => {
          // Check for all permissions
          if (Array.isArray(perms)) {
            return perms.every((perm) => permissions.some((p) => p === perm))
          } else {
            return permissions.some((p) => p === perms)
          }
        })
        // Forbidden
        if (!isAllowed) {
          throw app.httpErrors.forbidden()
        }
      }
    }
    return payload
  })

  // ----------------------------------------
  // Metrics
  // ----------------------------------------

  /*
    Before the SEO hook on purpose: the metrics path is a plain page-looking path, so the redirects
    below would send a scrape to the site's locale prefix or strip a page extension off it. And after
    the session and API key hooks, whose work it reads to decide whether a scrape from outside the
    addresses anonymous access was opened to is entitled to an answer.
  */
  app.addHook('onRequest', metricsHook)

  // ----------------------------------------
  // Maintenance Mode
  // ----------------------------------------

  /*
    A site in maintenance refuses what its mode holds back, for every requester it applies to — see
    `helpers/maintenance.ts` for what each mode refuses, and `config.maintenance` for the routes that
    stay open. After the session and API key hooks, since who bypasses it is decided by their groups,
    and before the body is read, for the reason the permission hook gives.

    503, the status that says the refusal is temporary. The header names the mode, so that the app
    can tell this from any other 503 and switch to the right view.
  */
  app.addHook('onRequest', async (req, reply) => {
    const mode = maintenanceRefusal(req)
    if (mode) {
      reply.header(MAINTENANCE_HEADER, mode)
      return reply.serviceUnavailable(maintenanceRefusalMessage(mode))
    }
  })

  // ----------------------------------------
  // SEO
  // ----------------------------------------

  app.addHook('onRequest', (req, reply, done) => {
    const [urlPath, urlQuery] = req.raw.url!.split('?')
    const withQuery = (newPath: string) => (urlQuery ? `${newPath}?${urlQuery}` : newPath)
    /*
      Every target below is cut from the path the client asked for, so it is only ever as local as
      that path: `//evil.example/` trimmed of its slash is `//evil.example`, which a browser follows
      to another site. A target that is not a path on this wiki is not redirected to at all -- the
      request goes on as it came, and is answered as the path it is.
    */
    const redirectTo = (target: string, code: 301 | 302) => {
      if (!isLocalRedirectPath(target)) {
        return false
      }
      reply.redirect(target, code)
      return true
    }

    const trimmed = urlPath!.length > 1 && urlPath!.endsWith('/') ? urlPath!.slice(0, -1) : urlPath!

    if (isPageUrl(trimmed)) {
      // -> Straight off the site caches rather than through the model: this runs on every request, and
      //    both lookups are the ones `getSiteByHostname` would do, minus its optional reload
      const siteId = WIKI.sitesMappings[req.hostname] || WIKI.sitesMappings['*']
      const withoutExtension = stripPageExtension(
        trimmed,
        WIKI.sites[siteId]?.config?.pageExtensions
      )
      if (withoutExtension) {
        // -> Answers a trailing slash as well, rather than sending the client back for a second
        //    round trip to be told about the extension.
        //
        //    Not a 301: which extensions resolve this way is a setting, and a browser that cached a
        //    permanent redirect would go on applying it after an administrator had changed it
        if (redirectTo(withQuery(withoutExtension), 302)) {
          return
        }
      }

      /*
        A site that brackets its URLs by locale sends a path arriving without one to its primary
        locale, so that every page has a single address. The prefix is the locale's SHORT code — `/fr`
        for `fr-FR` — which is the same segment its content is filed under on a storage target.

        302 for the same reason as the extension above: it is a setting, and a browser holding a
        permanent redirect would go on applying it after an administrator had turned it off.
      */
      const siteLocales = WIKI.sites[siteId]?.config?.locales
      if (siteLocales?.forcePrefix) {
        const prefixes = WIKI.models.locales.urlPrefixesFor(siteLocales.active)
        if (!splitLocalePath(trimmed, prefixes)) {
          const primary = WIKI.models.locales.shortCodeFor(siteLocales.primary)
          if (redirectTo(withQuery(`/${primary}${trimmed === '/' ? '' : trimmed}`), 302)) {
            return
          }
        }
      }
    }

    if (trimmed !== urlPath && redirectTo(withQuery(trimmed), 301)) {
      return
    }

    done()
  })

  app.register(fastifyFormBody, {
    bodyLimit: 1048576 // 1mb
  })

  // ----------------------------------------
  // Routing
  // ----------------------------------------

  // app.addHook('onRequest', async (req, reply, done) => {
  //   const currentSite = await WIKI.db.sites.getSiteByHostname({ hostname: req.hostname })
  //   if (!currentSite) {
  //     return reply.code(404).send('Site Not Found')
  //   }

  //   req.locals.siteConfig = {
  //     id: currentSite.id,
  //     title: currentSite.config.title,
  //     darkMode: currentSite.config.theme.dark,
  //     lang: currentSite.config.locales.primary,
  //     rtl: false, // TODO: handle RTL
  //     company: currentSite.config.company,
  //     contentLicense: currentSite.config.contentLicense
  //   }
  //   req.locals.theming = {

  //   }
  //   req.locals.langs = await WIKI.db.locales.getNavLocales({ cache: true })
  //   req.locals.analyticsCode = await WIKI.db.analytics.getCode({ cache: true })
  //   done()
  // })

  app.register(import('./api/index.ts'), { prefix: '/_api' })
  app.register(import('./controllers/blocks.ts'), { prefix: '/_blocks' })
  app.register(import('./controllers/collab.ts'), { prefix: '/_collab' })
  app.register(import('./controllers/csp.ts'), { prefix: '/_csp' })
  app.register(import('./controllers/files.ts'), { prefix: '/_files' })
  app.register(import('./controllers/site.ts'), { prefix: '/_site' })
  app.register(import('./controllers/icons.ts'), { prefix: '/_icons' })
  app.register(import('./controllers/mcp.ts'), { prefix: '/_mcp' })
  // -> Under the frontend router's `/n`, matching only `/n/<key>/download`: every other path there
  //    still falls through to the app shell
  app.register(import('./controllers/liveNotes.ts'), { prefix: '/n' })
  // -> At the root: two of its addresses are under `/.well-known/`, which is fixed by convention
  app.register(import('./controllers/oauth.ts'))
  app.register(import('./controllers/render.ts'), { prefix: '/_render' })
  app.register(import('./controllers/scim.ts'), { prefix: '/_scim' })
  app.register(import('./controllers/terminal.ts'), { prefix: '/_terminal' })
  app.register(import('./controllers/thumb.ts'), { prefix: '/_thumb' })
  app.register(import('./controllers/user.ts'), { prefix: '/_user' })

  // -> At the root and with no prefix of their own: `robots.txt`, `sitemap.xml` and `favicon.ico` are
  //    names a crawler asks for by convention, and `RESERVED_ROOT_FILES` is what keeps the SEO hook
  //    above from mistaking any of them for a page path
  app.register(import('./controllers/rootFiles.ts'))

  // ----------------------------------------
  // App Shell
  // ----------------------------------------

  const appShellPath = path.join(WIKI.ROOTPATH, 'assets/index.html')

  /*
    The compiled SPA, for every path no route above claimed.

    It has to be the fallback rather than a route of its own: a wiki page lives at any path a user cares
    to give it, and the frontend's router -- not this server -- is what resolves one. Which is also why
    the only paths held back are the segments the server itself mounts, so a mistyped `/_api/...` still
    answers as the API rather than handing back a page of HTML, and the root files a crawler asks for by
    convention, which are absent here rather than being the app.

    `no-store`: the bundles this pulls in are hashed and immutable under `/_assets`, but the document
    naming them must never be held, or a rebuilt frontend would keep booting the previous one. Read per
    request for the same reason -- `npm run build` while the server is up should be enough.
  */
  app.setNotFoundHandler(async (req, reply) => {
    const urlPath = req.raw.url!.split('?')[0]!
    const firstSegment = urlPath.split('/')[1] ?? ''
    const isSystemPath = isServerUrl(urlPath)
    const isReservedRootFile = RESERVED_ROOT_FILES.has(firstSegment.toLowerCase())
    // -> HEAD as well as GET: it has to answer what GET would, or a monitor pointed at the wiki reads a
    //    404 for a page the browser beside it loads. Node drops the body for HEAD on its own.
    const isReadRequest = req.method === 'GET' || req.method === 'HEAD'
    if (!isReadRequest || isSystemPath || isReservedRootFile) {
      return reply.notFound()
    }
    let shell: string
    try {
      shell = await readFile(appShellPath, 'utf8')
    } catch (err: any) {
      // -> Nothing to serve means the frontend was never built, which is a setup step rather than a
      //    fault of this request: say which one, since a bare 500 sends people looking in the server
      WIKI.logger.error(`Cannot serve the app shell from ${appShellPath}: ${err.message}`)
      return reply
        .code(503)
        .type('text/plain; charset=utf-8')
        .send('The frontend has not been built yet. Run `npm run build` in frontend/.\n')
    }

    /*
      Every HTML document this wiki serves leaves through here — a page and an app route alike — so this
      is the one place the site's indexing settings can be attached to all of them, and the one place a
      document can be made to say something about the page at its URL before the app has run.
      `renderAppShell` is that: what it does, what it costs and who it does it for are all set out in
      `helpers/appShell.ts`.

      The site is read straight off the caches for the same reason the SEO hook above reads it that way:
      both lookups are what `getSiteByHostname` would do, minus its optional reload.

      A failure there is logged and the plain shell goes out instead. Enriching a document is for the
      benefit of clients that will not run it, and a database that cannot answer for one is no reason to
      stop serving the app to a reader whose browser would have rendered the page anyway.
    */
    const siteId = WIKI.sitesMappings[req.hostname] || WIKI.sitesMappings['*']

    // -> An old link to a path that had underscores, now at its hyphenated spelling. See
    //    `legacyPathRedirect` for when this answers and why it is permanent. A failure is logged and
    //    the request answered as if there were nothing to redirect to
    try {
      const legacyTarget = await legacyPathRedirect(req, siteId)
      if (legacyTarget) {
        return reply.redirect(legacyTarget, 301)
      }
    } catch (err: any) {
      WIKI.logger.warn(`Cannot look up a hyphenated page for ${urlPath}: ${err.message}`)
    }

    // -> The Content-Security-Policy and framing headers, and the nonce this document's scripts carry
    const isDataRoom = isDataRoomUrl(urlPath)
    const policy = isDataRoom
      ? WIKI.models.security.dataRoomPolicy()
      : await WIKI.models.security.documentPolicy(siteId)
    shell = shellWithNonce(shell, policy.nonce)

    let doc = { html: shell, status: 200, robots: null as string | null }
    try {
      doc = isDataRoom
        ? renderDataRoomShell(req, siteId, shell)
        : await renderAppShell(req, siteId, shell, policy.nonce)
    } catch (err: any) {
      WIKI.logger.warn(
        `Cannot describe ${urlPath} for a client that will not render it: ${err.message}`
      )
    }
    // -> No site answers to this hostname, and no catch-all either: the app shows as much
    //    (`UnknownSitePage.vue`), and the status says it to whatever is not running the app
    if (!siteId) {
      doc.status = 404
    }
    if (doc.robots) {
      reply.header('X-Robots-Tag', doc.robots)
    }
    reply.headers(policy.headers)
    return reply
      .code(doc.status)
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(doc.html)
  })

  // ----------------------------------------
  // Error handling
  // ----------------------------------------

  app.setErrorHandler((error: any, req, reply) => {
    if (req.url.includes('/_api/')) {
      if (error.statusCode) {
        reply.code(error.statusCode).type('application/json').send({
          ok: false,
          error: error.name,
          statusCode: error.statusCode,
          message: error.message
        })
      } else {
        WIKI.logger.warn(error)
        reply.code(500).type('application/json').send({
          ok: false,
          error: 'Internal Server Error',
          statusCode: 500,
          message: 'Internal Server error'
        })
      }
    } else {
      reply.send(error)
    }
  })

  // ----------------------------------------
  // Bind HTTP Server
  // ----------------------------------------

  try {
    WIKI.logger.info(`Starting HTTP Server on port ${WIKI.config.port} [ STARTING ]`)
    await app.listen({ port: WIKI.config.port, host: WIKI.config.bindIP })
    WIKI.logger.info('HTTP Server: [ RUNNING ]')
    WIKI.server.setReady()
  } catch (err: any) {
    WIKI.logger.error(err)
    process.exit(1)
  }
}

// ----------------------------------------
// Register exit handler
// ----------------------------------------

// process.on('SIGINT', () => {
//   WIKI.kernel.shutdown()
// })
// process.on('message', (msg) => {
//   if (msg === 'shutdown') {
//     WIKI.kernel.shutdown()
//   }
// })

// ----------------------------------------
// Initialization Sequence
// ----------------------------------------

await preBoot()
await initHTTPServer()
await postBoot()
