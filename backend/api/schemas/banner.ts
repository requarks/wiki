import { PAGE_ICON_COLORS } from '../../models/pages.ts'
import type { FastifyInstance } from 'fastify'

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * PAGE BANNER - A banner as a page carries it
   */
  app.addSchema({
    $id: 'PageBanner',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      title: { type: 'string' },
      description: {
        type: 'string',
        description: 'Markdown source. Raw HTML in it is not to be rendered.'
      },
      icon: {
        type: 'string',
        description: 'An Iconify reference, an `img:` URL, or empty for no icon.'
      },
      color: {
        type: 'string',
        enum: [...PAGE_ICON_COLORS],
        description: 'What the text and, faintly, the background are drawn in.'
      }
    }
  })

  /**
   * BANNER - Shown at the top of every page carrying all of its tags
   */
  app.addSchema({
    $id: 'Banner',
    type: 'object',
    allOf: [
      { $ref: 'PageBanner#' },
      {
        type: 'object',
        properties: {
          isEnabled: {
            type: 'boolean',
            description: 'A banner that is off keeps its configuration but is shown nowhere.'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description:
              'The banner is shown on pages carrying every one of these, compared regardless of case.'
          },
          createdAt: { type: 'string', format: 'date-time', description: 'RFC 3339 Date Time' },
          updatedAt: { type: 'string', format: 'date-time', description: 'RFC 3339 Date Time' }
        }
      }
    ]
  })

  /**
   * BANNER INPUT - The fields a banner is written with
   */
  app.addSchema({
    $id: 'BannerInput',
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 255, pattern: '\\S' },
      description: { type: 'string', maxLength: 4096 },
      icon: { type: 'string', maxLength: 255 },
      color: { type: 'string', enum: [...PAGE_ICON_COLORS] },
      isEnabled: { type: 'boolean' },
      tags: {
        type: 'array',
        minItems: 1,
        maxItems: 50,
        items: { type: 'string', maxLength: 255, pattern: '\\S' }
      }
    }
  })
}
