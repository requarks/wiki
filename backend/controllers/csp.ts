import type { FastifyInstance } from 'fastify'
import { rateLimitAddress } from '../helpers/network.ts'
import { TokenBucketLimiter } from '../helpers/tokenBucket.ts'
import { fromBrowserReport } from '../models/cspReports.ts'

/**
 * Reports are small; a browser's is well under a kilobyte. Anything near this is not one.
 */
const REPORT_BODY_LIMIT = 16 * 1024

/**
 * Per client, and for the whole instance: a reader's browser sends one report per blocked load, so a
 * page full of blocked images is a burst, and what is limited is a client sending far more than any
 * page could make. The instance-wide bucket bounds the writes to the database regardless of how many
 * addresses they come from. Counted in memory — see `TokenBucketLimiter` for why that is enough.
 */
const limiter = new TokenBucketLimiter()
const PER_CLIENT = { burst: 50, perMinute: 60 }
const PER_INSTANCE = { burst: 500, perMinute: 1200 }

/**
 * _csp Routes
 *
 * Where browsers send what the Content-Security-Policy blocked: the `report-uri` every policy the wiki
 * sends ends with (`CSP_REPORT_PATH`). Open to anybody, as it has to be — the browser posting is a
 * reader's, signed in or not — so what is posted is reduced to a few bounded fields before it is kept
 * (`fromBrowserReport`) and the table it lands in is bounded (`models/cspReports.ts`).
 *
 * Answered with 204 whatever happens to the report: a browser does nothing with the answer, and
 * anybody else has no business learning whether one was kept.
 */
async function routes(app: FastifyInstance) {
  // -> The two types browsers send reports as. Plain JSON is already parsed by Fastify itself
  app.addContentTypeParser(
    ['application/csp-report', 'application/reports+json'],
    { parseAs: 'string', bodyLimit: REPORT_BODY_LIMIT },
    (_req, body, done) => {
      try {
        done(null, JSON.parse(body as string))
      } catch {
        done(null, null)
      }
    }
  )

  app.post('/report', { bodyLimit: REPORT_BODY_LIMIT }, async (req, reply) => {
    reply.code(204)
    // -> Nobody is asked for reports while the policy is off, so whatever arrives then is not one
    if ((WIKI.config.security?.csp?.mode ?? 'OFF') === 'OFF') {
      return
    }
    if (
      !limiter.take(`client:${rateLimitAddress(req.ip)}`, PER_CLIENT).allowed ||
      !limiter.take('instance', PER_INSTANCE).allowed
    ) {
      return
    }
    const reports = Array.isArray(req.body) ? req.body.slice(0, 20) : [req.body]
    for (const raw of reports) {
      const violation = fromBrowserReport(raw)
      if (!violation) {
        continue
      }
      try {
        await WIKI.models.cspReports.record(violation)
      } catch (err: any) {
        WIKI.logger.warn(`Cannot record a CSP violation report: ${err.message}`)
      }
    }
  })
}

export default routes
