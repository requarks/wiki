import type { FastifyInstance } from 'fastify'

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * SIEM CONFIG - What a client may change about forwarding the audit log
   */
  app.addSchema({
    $id: 'SiemConfigInput',
    type: 'object',
    properties: {
      isEnabled: {
        type: 'boolean',
        description:
          'Whether audit log entries are forwarded as they are recorded. Can only be turned on once the selected platform has everything it requires. Entries recorded while it is off are never sent.'
      },
      provider: {
        type: 'string',
        maxLength: 255,
        description: 'The key of the platform events are sent to. One at a time.'
      },
      providers: {
        type: 'object',
        additionalProperties: { type: 'object', additionalProperties: true },
        description:
          'The settings of each platform, by key. Unknown settings are dropped, and a platform or a setting that is left out keeps what is stored, as does a sensitive one sent back as the mask it was read as.'
      },
      host: {
        type: 'string',
        maxLength: 255,
        pattern: '^[^\\s]*$',
        description:
          "What the wiki calls itself in the events. Empty for the server's own host name, which in a container is different for every instance."
      },
      acceptUntrusted: {
        type: 'boolean',
        description: 'Whether to accept a TLS certificate that cannot be verified.'
      },
      excludedKinds: {
        type: 'array',
        uniqueItems: true,
        items: { $ref: 'AuditKind#' },
        description:
          'The areas of the log that are not forwarded. A change to these settings always is, regardless of what is listed here.'
      }
    }
  })

  /**
   * SIEM PLATFORM - A platform events can be sent to, as configured
   */
  app.addSchema({
    $id: 'SiemProvider',
    type: 'object',
    properties: {
      key: {
        type: 'string',
        description: 'Directory name under `modules/siem`.'
      },
      title: { type: 'string' },
      description: { type: 'string' },
      website: { type: 'string' },
      icon: { type: 'string' },
      instructions: {
        type: 'string',
        description: 'What has to be set up on the platform first, one step per line.'
      },
      requires: {
        type: 'array',
        items: { type: 'string' },
        description:
          'The settings that must hold a value, as long as their `if` conditions hold, for forwarding to be turned on.'
      },
      props: {
        type: 'object',
        additionalProperties: true,
        description: 'The settings the module declares, as the admin area renders them.'
      },
      config: {
        type: 'object',
        additionalProperties: true,
        description:
          "The value of each setting, completed from the module's defaults. A sensitive one is replaced by a fixed mask."
      }
    }
  })

  /**
   * SIEM STATUS - How delivery is going
   */
  app.addSchema({
    $id: 'SiemStatus',
    type: 'object',
    properties: {
      pending: {
        type: 'integer',
        description: 'How many entries are queued and have not been accepted yet.'
      },
      oldestPendingAt: { type: 'string', format: 'date-time', nullable: true },
      lastSuccessAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'When events were last accepted.'
      },
      lastErrorAt: { type: 'string', format: 'date-time', nullable: true },
      lastError: {
        type: 'string',
        nullable: true,
        description:
          'Why the last attempt failed. Null once one succeeds, or once the settings are saved.'
      },
      retryAt: {
        type: 'string',
        format: 'date-time',
        nullable: true,
        description: 'When delivery is tried again after a failure.'
      }
    }
  })
}
