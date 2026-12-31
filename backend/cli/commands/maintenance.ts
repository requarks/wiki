import chalk from 'chalk'
import { sql } from 'drizzle-orm'
import { MAX_PROXY_HOPS, proxyTrustRefusal } from '../../helpers/requestTrust.ts'
import { CliError } from '../runtime.ts'
import type { ProxyTrust } from '../../helpers/requestTrust.ts'
import type { Command } from '../runtime.ts'

/**
 * The instances connected to this database right now, by the `application_name` each one's main
 * pool connects with (`core/db.ts`). There is no registry of instances; this is the closest thing,
 * and it is exact for as long as they are up.
 *
 * Postgres shows another role's sessions to a role without `pg_read_all_stats` with most columns
 * blanked, but the application name is not one of them.
 */
export async function connectedInstances(): Promise<
  Array<{ id: string; address: string; since: string }>
> {
  const rows = await WIKI.db.execute(sql`
    SELECT substring(application_name FROM '^Wiki[.]js - (.+):MAIN$') AS id,
           min(host(client_addr)) AS address,
           to_char(min(backend_start) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' AS since
    FROM pg_stat_activity
    WHERE datname = current_database() AND application_name ~ '^Wiki[.]js - .+:MAIN$'
    GROUP BY 1
    ORDER BY min(backend_start)
  `)
  return rows.rows.map((row: any) => ({
    id: String(row.id),
    address: row.address ? String(row.address) : 'local socket',
    since: String(row.since ?? '')
  }))
}

export const resetSecurity: Command = {
  name: 'reset-security',
  summary: 'Turn off the settings that can stop the interface from loading',
  description:
    'For a wiki whose interface no longer loads because of a Content Security Policy, a CORS setting ' +
    'or the refusal of unknown hostnames. Turns the policy off (keeping the directives, to fix and ' +
    'turn back on), sets CORS back to its default, and answers unknown hostnames again. CORS is read ' +
    'when an instance starts, so restart them afterwards if it changed; the others apply at once.',
  options: {},
  async run(ctx) {
    const security = WIKI.config.security ?? {}
    const cspMode = security.csp?.mode ?? 'OFF'
    ctx.heading('Security headers')
    ctx.line(
      `  Content Security Policy: ${
        cspMode === 'ENFORCE'
          ? chalk.yellow('enforced')
          : cspMode === 'REPORT_ONLY'
            ? 'report only'
            : 'off'
      }`
    )
    ctx.line(`  CORS mode: ${security.corsMode}`)
    const refusesHostnames = security.refuseUnknownHostnames === true
    ctx.line(`  Unknown hostnames: ${refusesHostnames ? chalk.yellow('refused') : 'answered'}`)
    if (security.enforceHsts) {
      ctx.line(
        chalk.dim(
          '  HSTS is on and is left alone: browsers remember it for its full duration whatever the server says next.'
        )
      )
    }
    if (cspMode === 'OFF' && security.corsMode === 'OFF' && !refusesHostnames) {
      ctx.success(
        'Nothing to reset: the CSP is off, CORS is at its default and unknown hostnames are answered.'
      )
      return
    }

    await ctx.confirmWrite('Turn the CSP off, reset CORS and answer unknown hostnames?')

    const corsChanged = security.corsMode !== 'OFF'
    WIKI.config.security = {
      ...security,
      csp: { ...security.csp, mode: 'OFF' },
      corsMode: 'OFF',
      refuseUnknownHostnames: false
    }
    // -> Emits `reloadConfig`, which `cli.ts` forwards to the running instances
    if (!(await WIKI.configSvc.saveToDb(['security']))) {
      throw new Error('The settings could not be saved.')
    }
    await ctx.audit('admin', 'updateSecurity', {
      csp: { mode: 'OFF' },
      corsMode: 'OFF',
      refuseUnknownHostnames: false
    })
    ctx.line()
    ctx.success(
      corsChanged
        ? 'Saved. The CSP is off and unknown hostnames are answered from the next page load; restart every instance for CORS to change, since it is set up as the server starts.'
        : 'Saved. The CSP is off and unknown hostnames are answered from the next page load.'
    )
  }
}

/** A proxy setting as a sentence, for before and after a change. */
function describeProxyTrust(trust: ProxyTrust): string {
  switch (trust.mode) {
    case 'ADDRESSES':
      return [
        ...(trust.addresses.length > 0 ? [`the proxies at ${trust.addresses.join(', ')}`] : []),
        ...(trust.cloudflare ? ['Cloudflare'] : [])
      ].join(' and ')
    case 'HOPS':
      return `${trust.hops} ${trust.hops === 1 ? 'proxy' : 'proxies'}, regardless of the address`
    case 'ALL':
      return chalk.yellow('every proxy, which lets a client choose its own address')
    default:
      return 'none'
  }
}

export const setProxyTrust: Command = {
  name: 'set-proxy-trust',
  summary: 'Change which reverse proxies are trusted about client addresses',
  description:
    'For a wiki nobody can sign in to because its proxy setting is wrong: with no proxy trusted, or ' +
    'too few, every visitor has the address of the proxy and shares one login limit. The same as ' +
    'Trusted Proxies under Admin → Security. Name the proxies with --addresses, or say how many there ' +
    'are with --hops, or trust none with --none. Running instances pick the change up straight away, ' +
    'and any login limit in force is lifted.',
  options: {
    addresses: {
      type: 'string',
      short: 'a',
      placeholder: 'list',
      description: 'The addresses of the proxies, comma-separated: 10.0.0.5,10.0.1.0/24'
    },
    hops: {
      type: 'string',
      short: 'n',
      placeholder: 'number',
      description: `How many proxies are in front of the wiki, 1 to ${MAX_PROXY_HOPS}`
    },
    none: { type: 'boolean', description: 'Trust no proxy: nothing is in front of the wiki' }
  },
  async run(ctx, values) {
    const current: ProxyTrust = WIKI.config.security.proxyTrust
    ctx.heading('Trusted proxies')
    ctx.line(`  Now: ${describeProxyTrust(current)}`)

    const given = ['addresses', 'hops', 'none'].filter((name) => values[name] !== undefined)
    if (given.length > 1) {
      throw new CliError('Use only one of --addresses, --hops and --none.', 2)
    }
    const mode =
      given[0] ??
      (
        await ctx.pick(
          'Which proxies should be trusted?',
          [
            { option: 'addresses', label: 'The proxies at these addresses' },
            { option: 'hops', label: 'This many proxies, regardless of their addresses' },
            { option: 'none', label: 'None: nothing is in front of the wiki' }
          ],
          (item) => item.label,
          'addresses, --hops or --none'
        )
      ).option

    const trust: ProxyTrust = { ...current, mode: 'NONE', cloudflare: false }
    if (mode === 'addresses') {
      const list = String(values.addresses ?? (await ctx.ask('Their addresses:', 'addresses')))
      trust.mode = 'ADDRESSES'
      trust.addresses = [
        ...new Set(
          list
            .split(/[\s,]+/)
            .map((entry) => entry.trim())
            .filter(Boolean)
        )
      ]
    } else if (mode === 'hops') {
      trust.mode = 'HOPS'
      trust.hops = Number(values.hops ?? (await ctx.ask('How many:', 'hops')))
    }
    const refusal = proxyTrustRefusal(trust)
    if (refusal) {
      throw new CliError(refusal)
    }
    ctx.line(`  New: ${describeProxyTrust(trust)}`)
    if (trust.mode === 'HOPS') {
      ctx.warn(
        'Anybody who can reach the wiki without going through the proxies can choose the address it sees them at.'
      )
    }

    await ctx.confirmWrite('Change the trusted proxies?')

    WIKI.config.security = { ...WIKI.config.security, proxyTrust: trust }
    // -> Emits `reloadConfig`, which `cli.ts` forwards to the running instances
    if (!(await WIKI.configSvc.saveToDb(['security']))) {
      throw new Error('The settings could not be saved.')
    }
    // -> Counted against the addresses the old setting gave, the proxy's own among them
    await WIKI.models.rateLimits.resetAuth()
    await ctx.audit('admin', 'updateSecurity', { proxyTrust: trust })
    ctx.line()
    ctx.success('Saved. The running instances use it from the next request.')
  }
}

export const flushCaches: Command = {
  name: 'flush-caches',
  summary: 'Tell every running instance to drop its caches',
  description:
    'The same as Admin → Utilities → Flush Caches, without the admin area: every instance throws ' +
    'away what it holds that the database is the real copy of, and reads it back. Nothing is lost.',
  options: {},
  async run(ctx) {
    const instances = await connectedInstances()
    if (instances.length < 1) {
      ctx.warn('No running instance is connected to this database, so there is nothing to flush.')
      return
    }
    await ctx.broadcast('flushCaches')
    await ctx.audit('admin', 'flushCache', {})
    ctx.success(`Asked ${instances.length} running instance(s) to flush their caches.`)
  }
}
