import { and, asc, eq, sql } from 'drizzle-orm'
import { banners as bannersTable } from '../db/schema.ts'
import { carriesAllTags } from '../helpers/tags.ts'

/** What a reader's browser draws. */
export interface PageBanner {
  id: string
  title: string
  /** Basic markdown source, rendered in the browser with raw HTML disabled. Never HTML. */
  description: string
  /** A `WIcon` reference, or empty for none. */
  icon: string
  /** One of `PAGE_ICON_COLORS`. */
  color: string
}

/** A banner as it is configured. */
export interface Banner extends PageBanner {
  /** One that is off keeps what it says and is shown nowhere. */
  isEnabled: boolean
  /** Every one of them has to be on a page for the banner to show there. */
  tags: string[]
  createdAt: Date
  updatedAt: Date
}

/** The writable half of a banner. Every field is optional so a PUT can carry just what changed. */
export type BannerPatch = Partial<
  Pick<Banner, 'title' | 'description' | 'icon' | 'color' | 'isEnabled' | 'tags'>
>

const bannerSelection = {
  id: bannersTable.id,
  title: bannersTable.title,
  description: bannersTable.description,
  icon: bannersTable.icon,
  color: bannersTable.color,
  isEnabled: bannersTable.isEnabled,
  tags: bannersTable.tags,
  createdAt: bannersTable.createdAt,
  updatedAt: bannersTable.updatedAt
}

/**
 * Every site's banners, by site id, in the order they are shown.
 *
 * Cached for the reason the approval rules are: which banners a page has is asked on every page read.
 */
let bannersCache: Record<string, Banner[]> = {}

/**
 * Banners model
 *
 * A banner that is on is shown at the top of every page carrying all of its tags. Nothing is stored on the page:
 * its banners are worked out from its tags each time it is read, so changing either is enough.
 */
class Banners {
  /** Reload every site's banners into memory. Called at boot and after any change to one. */
  async reloadCache(): Promise<void> {
    const rows = await WIKI.db
      .select({ ...bannerSelection, siteId: bannersTable.siteId })
      .from(bannersTable)
      .orderBy(asc(sql`lower(${bannersTable.title})`), asc(bannersTable.createdAt))
    const next: Record<string, Banner[]> = {}
    for (const { siteId, ...banner } of rows) {
      next[siteId] ??= []
      next[siteId].push(banner)
    }
    bannersCache = next
    WIKI.logger.info(`Loaded ${rows.length} banners [ OK ]`)
  }

  /** Reload the banners here, and tell every other instance of an HA set to do the same. */
  async reloadCacheEverywhere(): Promise<void> {
    await this.reloadCache()
    WIKI.events.outbound.emit('reloadBanners')
  }

  /**
   * Every banner of a site, by title, ignoring case. The array is the cached one — read it, do not
   * sort or splice it.
   */
  getBanners(siteId: string): Banner[] {
    return bannersCache[siteId] ?? []
  }

  /** The banners shown on a page with these tags. */
  forTags(siteId: string, tags: string[]): PageBanner[] {
    if (tags.length < 1) {
      return []
    }
    return this.getBanners(siteId)
      .filter((banner) => banner.isEnabled && carriesAllTags(tags, banner.tags))
      .map(({ id, title, description, icon, color }) => ({ id, title, description, icon, color }))
  }

  async createBanner(
    siteId: string,
    banner: BannerPatch & Pick<Banner, 'title' | 'tags'>
  ): Promise<Banner> {
    const rows = await WIKI.db
      .insert(bannersTable)
      .values({ ...normalized(banner), siteId })
      .returning(bannerSelection)
    await this.reloadCacheEverywhere()
    return rows[0]!
  }

  /**
   * Update a banner, leaving out fields alone.
   *
   * @returns The updated banner, or null if this site has no such banner
   */
  async updateBanner(siteId: string, id: string, patch: BannerPatch): Promise<Banner | null> {
    const rows = await WIKI.db
      .update(bannersTable)
      .set({ ...normalized(patch), updatedAt: new Date() })
      .where(and(eq(bannersTable.siteId, siteId), eq(bannersTable.id, id)))
      .returning(bannerSelection)
    if (!rows[0]) {
      return null
    }
    await this.reloadCacheEverywhere()
    return rows[0]
  }

  /**
   * Delete a banner.
   *
   * @returns Whether a banner was deleted
   */
  async deleteBanner(siteId: string, id: string): Promise<boolean> {
    const result = await WIKI.db
      .delete(bannersTable)
      .where(and(eq(bannersTable.siteId, siteId), eq(bannersTable.id, id)))
    if ((result.rowCount ?? 0) < 1) {
      return false
    }
    await this.reloadCacheEverywhere()
    return true
  }
}

/** The fields that were sent, as they are stored. */
function normalized<T extends BannerPatch>({
  title,
  description,
  icon,
  color,
  isEnabled,
  tags
}: T): T {
  return {
    ...(title !== undefined && { title: title.trim() }),
    ...(description !== undefined && { description: description.trim() }),
    ...(icon !== undefined && { icon: icon.trim() }),
    ...(color !== undefined && { color }),
    ...(isEnabled !== undefined && { isEnabled }),
    ...(tags !== undefined && {
      tags: [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))]
    })
  } as T
}

export const banners = new Banners()
