import type { FastifyInstance } from 'fastify'
import { audit } from '../helpers/audit.ts'
import { maskSensitiveProps } from '../helpers/common.ts'
import type { SiemConfigInput } from '../models/siem.ts'

/**
 * SIEM API Routes
 *
 * Every one takes `manage:system` and none `read:audit`: this sends the whole audit log to an address
 * of the caller's choosing for as long as nobody notices, which is a good deal more than reading it.
 */
async function routes(app: FastifyInstance) {
  /**
   * GET SIEM CONFIG
   */
  app.get(
    '/',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get the SIEM forwarding settings',
        description:
          'The settings, every platform that can be selected with what is configured for it, and how delivery is going.',
        tags: ['Audit Log'],
        response: {
          200: {
            description: 'SIEM forwarding settings',
            type: 'object',
            properties: {
              isEnabled: { type: 'boolean' },
              provider: { type: 'string' },
              host: { type: 'string' },
              acceptUntrusted: { type: 'boolean' },
              excludedKinds: { type: 'array', items: { type: 'string' } },
              providers: { type: 'array', items: { $ref: 'SiemProvider#' } },
              status: { $ref: 'SiemStatus#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      const { providers, ...config } = WIKI.models.siem.getConfig()
      return {
        ...config,
        providers: WIKI.models.siem.definitions.map((definition) => ({
          ...definition,
          config: maskSensitiveProps(definition.props, providers[definition.key])
        })),
        status: await WIKI.models.siem.status()
      }
    }
  )

  /**
   * GET SIEM STATUS
   */
  app.get(
    '/status',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Get how SIEM forwarding is going',
        tags: ['Audit Log'],
        response: {
          200: { $ref: 'SiemStatus#' }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      return WIKI.models.siem.status()
    }
  )

  /**
   * UPDATE SIEM CONFIG
   */
  app.put<{ Body: SiemConfigInput }>(
    '/',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Update the SIEM forwarding settings',
        description:
          'Accepts any subset of the settings. The change is recorded in the log, and if forwarding was on, that record and whatever else was still queued goes to the platform that was in use until then.',
        tags: ['Audit Log'],
        body: { $ref: 'SiemConfigInput#' },
        response: {
          200: {
            description: 'SIEM forwarding settings updated successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              message: { type: 'string' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const invalid = await WIKI.models.siem.validate(req.body)
      if (invalid) {
        return reply.badRequest(invalid)
      }

      const previous = WIKI.models.siem.getConfig()
      const result = await WIKI.models.siem.updateConfig(req.body)
      if (!result) {
        return reply.internalServerError('Failed to save the SIEM forwarding settings.')
      }

      const { isEnabled, provider } = WIKI.models.siem.getConfig()
      // -> The names of the settings and never their values, which include credentials
      await audit(req, 'admin', 'updateSiemConfig', {
        isEnabled,
        wasEnabled: previous.isEnabled,
        provider,
        previousProvider: previous.provider,
        changedFields: result.changed
      })
      // -> Not awaited: a platform that no longer answers must not hold up being replaced
      void WIKI.models.siem.handOver(previous)

      return {
        ok: true,
        message: 'SIEM forwarding settings updated successfully.'
      }
    }
  )

  /**
   * TEST SIEM CONFIG
   */
  app.post<{ Body: SiemConfigInput }>(
    '/test',
    {
      config: {
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Send a test event to a SIEM platform',
        description:
          'Uses the stored settings with the ones given on top of them, without saving anything, and answers once the platform has accepted the event or refused it.',
        tags: ['Audit Log'],
        body: { $ref: 'SiemConfigInput#' },
        response: {
          200: {
            description: 'The event was accepted',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              message: { type: 'string' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const invalid = await WIKI.models.siem.validate(req.body)
      if (invalid) {
        return reply.badRequest(invalid)
      }
      const provider = req.body.provider ?? WIKI.models.siem.getConfig().provider
      try {
        await WIKI.models.siem.test(req.body)
      } catch (err: any) {
        return reply.badRequest(err.message || err.code || 'The event could not be sent.')
      }

      await audit(req, 'admin', 'testSiem', { provider })

      return {
        ok: true,
        message: 'Test event sent successfully.'
      }
    }
  )
}

export default routes
