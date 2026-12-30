import { audit } from '../helpers/audit.ts'
import { requestUserId } from '../helpers/requester.ts'
import { ADMIN_ALERT_SEVERITIES } from '../models/adminAlerts.ts'
import type { FastifyInstance } from 'fastify'

/**
 * Admin Alerts API Routes
 *
 * Reaching them takes `access:admin`; which alerts each caller sees is decided per alert, by the
 * permissions that do something about it (`models/adminAlerts.ts`).
 */
async function routes(app: FastifyInstance) {
  /**
   * LIST ADMIN ALERTS
   */
  app.get(
    '/',
    {
      config: {
        permissions: ['access:admin']
      },
      schema: {
        summary: 'List the admin alerts',
        description:
          'What the wiki has to tell its administrators about how it is set up, critical ones first and then the most recent. Each is limited to the callers who can do something about it. An alert applies until what it is about is fixed: `acknowledgedAt` only says that somebody has seen it, and `resolvedAt` that it no longer applies.',
        tags: ['System'],
        response: {
          200: {
            description: 'List of alerts',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string', description: 'Which alert it is, e.g. `wildcardHostname`.' },
                severity: { type: 'string', enum: ADMIN_ALERT_SEVERITIES },
                data: {
                  type: 'object',
                  additionalProperties: true,
                  description: 'What exactly it is about, e.g. `siteId`. Empty for most.'
                },
                raisedAt: { type: 'string', format: 'date-time' },
                acknowledgedAt: { type: ['string', 'null'], format: 'date-time' },
                acknowledgedByName: {
                  type: ['string', 'null'],
                  description:
                    'Null when it was acknowledged with a system API key, or the account is gone.'
                },
                resolvedAt: { type: ['string', 'null'], format: 'date-time' }
              }
            }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.adminAlerts.list(WIKI.models.groups.actorForRequest(req).permissions)
    }
  )

  /**
   * ACKNOWLEDGE AN ADMIN ALERT
   */
  app.put<{ Params: { key: string }; Body: { acknowledged: boolean } }>(
    '/:key',
    {
      config: {
        permissions: ['access:admin']
      },
      schema: {
        summary: 'Acknowledge an admin alert, or take the acknowledgement back',
        description:
          'An acknowledged alert is no longer shown on the dashboard, for any administrator. It is raised again when what it is about changes, or when it applies again after having been resolved.',
        tags: ['System'],
        params: {
          type: 'object',
          properties: {
            key: { type: 'string', maxLength: 64 }
          },
          required: ['key']
        },
        body: {
          type: 'object',
          required: ['acknowledged'],
          properties: {
            acknowledged: { type: 'boolean' }
          }
        },
        response: {
          200: {
            description: 'Alert updated successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { key } = req.params
      const { acknowledged } = req.body
      const isDone = await WIKI.models.adminAlerts.setAcknowledged(
        key,
        acknowledged,
        requestUserId(req),
        WIKI.models.groups.actorForRequest(req).permissions
      )
      if (!isDone) {
        return reply.notFound('There is no such alert, or it no longer applies.')
      }
      await audit(req, 'admin', acknowledged ? 'acknowledgeAlert' : 'unacknowledgeAlert', {
        alert: key
      })
      return { ok: true }
    }
  )
}

export default routes
