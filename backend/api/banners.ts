import { audit } from '../helpers/audit.ts'
import { CustomError } from '../helpers/common.ts'
import type { Banner, BannerPatch } from '../models/banners.ts'
import type { FastifyInstance } from 'fastify'

const SITE_PARAMS = {
  type: 'object',
  properties: {
    siteId: { type: 'string', format: 'uuid' }
  },
  required: ['siteId']
}

const BANNER_PARAMS = {
  type: 'object',
  properties: {
    siteId: { type: 'string', format: 'uuid' },
    bannerId: { type: 'string', format: 'uuid' }
  },
  required: ['siteId', 'bannerId']
}

/**
 * Banners API Routes
 *
 * Configuration only: a reader gets the banners of a page with the page, as its `banners`.
 */
async function routes(app: FastifyInstance) {
  /**
   * LIST SITE BANNERS
   */
  app.get<{ Params: { siteId: string } }>(
    '/sites/:siteId/banners',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'List the banners of a site',
        description:
          'Each banner that is on is shown at the top of every page carrying all of its tags. Listed by title, which is also the order they are shown in on a page matching several.',
        tags: ['Banners'],
        params: SITE_PARAMS,
        response: {
          200: {
            description: 'List of banners',
            type: 'array',
            items: { $ref: 'Banner#' }
          }
        }
      }
    },
    async (req, reply) => {
      if (!WIKI.sites[req.params.siteId]) {
        return reply.notFound('Site does not exist.')
      }
      return WIKI.models.banners.getBanners(req.params.siteId)
    }
  )

  /**
   * CREATE A BANNER
   */
  app.post<{ Params: { siteId: string }; Body: BannerPatch & Pick<Banner, 'title' | 'tags'> }>(
    '/sites/:siteId/banners',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Create a banner',
        tags: ['Banners'],
        params: SITE_PARAMS,
        body: {
          allOf: [{ $ref: 'BannerInput#' }, { type: 'object', required: ['title', 'tags'] }]
        },
        response: {
          200: {
            description: 'Banner created successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              banner: { $ref: 'Banner#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId } = req.params
      if (!WIKI.sites[siteId]) {
        return reply.notFound('Site does not exist.')
      }
      const banner = await WIKI.models.banners.createBanner(siteId, req.body)

      await audit(req, 'admin', 'createBanner', {
        bannerId: banner.id,
        siteId,
        title: banner.title
      })

      return { ok: true, banner }
    }
  )

  /**
   * UPDATE A BANNER
   */
  app.put<{ Params: { siteId: string; bannerId: string }; Body: BannerPatch }>(
    '/sites/:siteId/banners/:bannerId',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Update a banner',
        description: 'Accepts any subset of the fields; omitted ones are left unchanged.',
        tags: ['Banners'],
        params: BANNER_PARAMS,
        body: { $ref: 'BannerInput#' },
        response: {
          200: {
            description: 'Banner updated successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              banner: { $ref: 'Banner#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId, bannerId } = req.params
      if (Object.keys(req.body).length < 1) {
        throw new CustomError('bannerEmpty', 'No banner fields provided to update.')
      }
      const banner = await WIKI.models.banners.updateBanner(siteId, bannerId, req.body)
      if (!banner) {
        return reply.notFound('Banner does not exist.')
      }

      await audit(req, 'admin', 'updateBanner', {
        bannerId,
        siteId,
        title: banner.title,
        changedFields: Object.keys(req.body)
      })

      return { ok: true, banner }
    }
  )

  /**
   * DELETE A BANNER
   */
  app.delete<{ Params: { siteId: string; bannerId: string } }>(
    '/sites/:siteId/banners/:bannerId',
    {
      config: {
        permissions: ['manage:sites']
      },
      schema: {
        summary: 'Delete a banner',
        tags: ['Banners'],
        params: BANNER_PARAMS,
        response: {
          204: {
            description: 'Banner deleted successfully'
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId, bannerId } = req.params
      if (!(await WIKI.models.banners.deleteBanner(siteId, bannerId))) {
        return reply.notFound('Banner does not exist.')
      }

      await audit(req, 'admin', 'deleteBanner', { bannerId, siteId })

      return reply.code(204).send()
    }
  )
}

export default routes
