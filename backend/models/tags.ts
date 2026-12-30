import { and, asc, eq, gt, sql } from 'drizzle-orm'
import { groups as groupsTable, pages as pagesTable } from '../db/schema.ts'
import { normalizeTag } from '../helpers/contentFixes.ts'
import { liveCondition } from '../helpers/publishing.ts'
import { isValidTag, replaceTag } from '../helpers/tags.ts'
import { cutPoint } from '../helpers/text.ts'
import type { RulePageRef } from '../helpers/pageRules.ts'
import type { AccessActor, GroupRule } from './groups.ts'
import type { PageActor } from './pages.ts'

export interface Tag {
  tag: string
  usageCount: number
}

/** What may be done to a tag, on every page carrying it. */
export const TAG_ACTIONS = ['rename', 'normalize', 'delete'] as const

export type TagAction = (typeof TAG_ACTIONS)[number]

/**
 * Something that names tags without being a page carrying them, and so does not follow a tag that is
 * renamed or deleted: it goes on naming the old one.
 */
export interface TagReference {
  kind: 'pageRule' | 'approvalRule' | 'banner' | 'feedbackBoard'
  /** The rule's name, or the title of the banner or board. */
  name: string
  /** The group a page rule belongs to. */
  group?: string
  /** As they were written. A rule compares them regardless of case. */
  tags: string[]
}

/** How one batch of a change went. */
export interface TagChangeBatch {
  changed: number
  /** Pages locked against edits, which keep the tag. */
  locked: number
  failed: number
  /** Where the next batch starts, or null once every page has been gone through. */
  next: string | null
}

/** Pages read at a time by `changeBatch`. */
const CHANGE_BATCH_SIZE = 50

/** How long a batch goes on starting pages, so that a request answers well before a proxy gives up. */
const CHANGE_BATCH_MS = 4000

/** What the reason column of a page version holds. */
const REASON_MAX_LENGTH = 255

/**
 * Tags
 *
 * A tag is not a row anybody creates: it exists because a page carries it, in `pages.tags`. The list
 * is therefore derived rather than stored, which is what keeps it from drifting out of step with the
 * pages after an edit, a delete or a restore.
 *
 * NOTE: the `tags` table in the schema is a leftover of an earlier design and is never written to.
 * Reading from it here would answer every request with an empty list.
 */
class Tags {
  /**
   * Every tag used by a page of this site, most used first
   *
   * @param siteId Site the pages belong to
   * @param limit Ceiling on how many distinct tags come back, most used first
   * @param actor Who is asking. Given one, the list is built only from the pages they may read —
   *              a tag is the name of something on a page, and the set of tags in use tells a
   *              reader what a wiki is about. Counted over readable pages too, so the numbers agree
   *              with what a search for the tag would return.
   * @param unpublished Whether a page that is not live counts, as for `pages.getPage`: false, or a
   *                    predicate asked of each such page. Only applies alongside `actor`.
   */
  async getTags(
    siteId: string,
    {
      limit = 1000,
      actor,
      unpublished = false
    }: {
      limit?: number
      actor?: AccessActor
      unpublished?: false | ((page: RulePageRef) => boolean)
    } = {}
  ): Promise<Tag[]> {
    if (!actor) {
      const result = await WIKI.db.execute(sql`
        SELECT tag, COUNT(*)::int AS "usageCount"
        FROM pages, unnest(tags) AS tag
        WHERE "siteId" = ${siteId}
        GROUP BY tag
        ORDER BY COUNT(*) DESC, tag ASC
        LIMIT ${limit}
      `)
      return ((result.rows ?? result) as any[]).map((row) => ({
        tag: row.tag as string,
        usageCount: row.usageCount as number
      }))
    }

    /*
      Aggregated here rather than in postgres, because which pages count depends on the page rules and
      a rule can be a regular expression or a set of tags — neither of which a `GROUP BY` could take
      into account. Only tagged pages are read, and only their path, locale, tags and whether they
      are live — a page that is not live counts only for whoever may see it, as a listing would show it.
    */
    const isLive = liveCondition(pagesTable)
    const result = await WIKI.db.execute(sql`
      SELECT path, locale, tags, ${isLive} AS "isLive"
      FROM pages
      WHERE "siteId" = ${siteId} AND array_length(tags, 1) > 0
        ${unpublished ? sql`` : sql`AND ${isLive}`}
    `)
    const counts = new Map<string, number>()
    for (const row of (result.rows ?? result) as any[]) {
      const page = {
        siteId,
        path: row.path as string,
        locale: row.locale as string,
        tags: (row.tags ?? []) as string[]
      }
      if (!row.isLive && !(unpublished && unpublished(page))) {
        continue
      }
      if (!WIKI.models.groups.checkAccess(actor, 'read:pages', page)) {
        continue
      }
      for (const tag of page.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .map(([tag, usageCount]) => ({ tag, usageCount }))
      .sort((a, b) => b.usageCount - a.usageCount || a.tag.localeCompare(b.tag))
      .slice(0, limit)
  }

  /**
   * Every tag in use anywhere on the instance, most used first.
   *
   * For the group editor, whose page rules are not a site's: one rule may name several sites, or
   * none at all and mean every one of them, so the tags it offers cannot come from a single site's
   * list. Counted across sites, so a tag used on two of them counts the pages of both.
   *
   * Deliberately NOT filtered by who is asking, unlike `getTags`. Whoever writes page rules is
   * deciding what everyone else may read, and a list narrowed to the pages they happen to have
   * access to would quietly leave tags out of the field that their rules still act on — a rule
   * written against a tag it did not offer works exactly the same as one written against a tag it
   * did. The route it answers is gated on the permission to read groups instead.
   *
   * @param limit Ceiling on how many distinct tags come back, most used first
   */
  async getAllTags({ limit = 1000 }: { limit?: number } = {}): Promise<Tag[]> {
    const result = await WIKI.db.execute(sql`
      SELECT tag, COUNT(*)::int AS "usageCount"
      FROM pages, unnest(tags) AS tag
      GROUP BY tag
      ORDER BY COUNT(*) DESC, tag ASC
      LIMIT ${limit}
    `)
    return ((result.rows ?? result) as any[]).map((row) => ({
      tag: row.tag as string,
      usageCount: row.usageCount as number
    }))
  }

  /**
   * What a tag is called once normalized — the same transformation as Check and Fix Content — or null
   * when nothing usable is left of it, in which case normalizing takes it off its pages.
   */
  normalized(tag: string): string | null {
    const next = normalizeTag(tag)
    return isValidTag(next) ? next : null
  }

  /** How many pages of a site carry a tag, spelled exactly so. */
  async countPages(siteId: string, tag: string): Promise<number> {
    return WIKI.db.$count(pagesTable, this.#carrying(siteId, tag))
  }

  /**
   * The group page rules matching pages of a site by tag. Read from the database rather than from the
   * groups cache, since what it decides is who may read what.
   */
  async pageRuleReferences(siteId: string): Promise<TagReference[]> {
    const groups = await WIKI.db
      .select({ name: groupsTable.name, rules: groupsTable.rules })
      .from(groupsTable)
      .orderBy(asc(groupsTable.name))
    const references: TagReference[] = []
    for (const group of groups) {
      for (const rule of (group.rules ?? []) as GroupRule[]) {
        if (rule.match !== 'TAG' && rule.match !== 'TAGALL') {
          continue
        }
        if (rule.sites?.length > 0 && !rule.sites.includes(siteId)) {
          continue
        }
        references.push({
          kind: 'pageRule',
          name: rule.name,
          group: group.name,
          tags: (rule.tags ?? []).map((tag) => tag.trim()).filter(Boolean)
        })
      }
    }
    return references
  }

  /** The approval rules and banners matching pages by tag, and the boards filing their ideas under some. */
  async siteReferences(siteId: string): Promise<TagReference[]> {
    return [
      ...(await WIKI.models.approvals.tagRules(siteId)).map((rule) => ({
        kind: 'approvalRule' as const,
        name: rule.name,
        tags: rule.tags
      })),
      ...WIKI.models.banners
        .getBanners(siteId)
        .filter((banner) => banner.isEnabled)
        .map((banner) => ({
          kind: 'banner' as const,
          name: banner.title,
          tags: banner.tags
        })),
      ...WIKI.models.feedback
        .boardsOf(siteId)
        .filter((board) => board.settings.categories.length > 0)
        .map((board) => ({
          kind: 'feedbackBoard' as const,
          name: board.title,
          tags: board.settings.categories.map((category) => category.tag)
        }))
    ]
  }

  /**
   * Whether renaming `from` to `to` — or deleting it, with `to` null — may change which page rules
   * apply to the pages carrying it: a rule on this site names one of the two. A change of case alone
   * never does, since rules ignore it.
   */
  async changesPageRules(siteId: string, from: string, to: string | null): Promise<boolean> {
    const affected = lowercased([from, ...(to === null ? [] : [to])])
    if (to !== null && affected[0] === affected[1]) {
      return false
    }
    const references = await this.pageRuleReferences(siteId)
    return references.some((reference) =>
      lowercased(reference.tags).some((tag) => affected.includes(tag))
    )
  }

  /**
   * Rename a tag, or take it off, on the next batch of the pages carrying it.
   *
   * A batch rather than the whole site, because each page is saved through `updatePage` like any other
   * edit — a version in its history, a copy on every storage target, the search index — and a tag may
   * be on thousands of them. The caller asks again with the `next` it was given until that is null.
   * Every batch of one change shares a `batchId`, so a git target records it as one commit.
   *
   * Stopping halfway leaves the tag on the pages not reached, and asking for the same change again
   * finishes it: which pages are left is read from what they carry.
   *
   * @param change.to The new name, or null to take the tag off
   * @param after The `next` of the batch before, or null for the first
   */
  async changeBatch(
    siteId: string,
    change: { action: TagAction; tag: string; to: string | null },
    { batchId, after }: { batchId: string; after: string | null },
    actor: PageActor
  ): Promise<TagChangeBatch> {
    const deadline = performance.now() + CHANGE_BATCH_MS
    const rows = await WIKI.db
      .select({ id: pagesTable.id })
      .from(pagesTable)
      .where(and(this.#carrying(siteId, change.tag), after ? gt(pagesTable.id, after) : undefined))
      .orderBy(asc(pagesTable.id))
      .limit(CHANGE_BATCH_SIZE)
    const reasonForChange = await this.#reasonFor(siteId, change)
    const batch: TagChangeBatch = { changed: 0, locked: 0, failed: 0, next: null }

    // -> One action over many pages, as Check and Fix Content is
    await WIKI.models.notifications.withOrigin('bulk', () =>
      WIKI.models.storage.inBatch(batchId, async () => {
        for (const [idx, { id }] of rows.entries()) {
          const outcome = await this.#changePage(siteId, id, change, reasonForChange, actor)
          if (outcome) {
            batch[outcome]++
          }
          const isLast = idx === rows.length - 1
          if (isLast ? rows.length === CHANGE_BATCH_SIZE : performance.now() > deadline) {
            batch.next = id
            return
          }
        }
      })
    )
    return batch
  }

  /** One page of a batch. Never throws: a page that fails is that page's problem. */
  async #changePage(
    siteId: string,
    id: string,
    change: { tag: string; to: string | null },
    reasonForChange: string,
    actor: PageActor
  ): Promise<'changed' | 'locked' | 'failed' | null> {
    // -> Read again right before the save, which replaces the whole list: the batch takes seconds, and
    //    a tag somebody added in the meantime has to survive it
    const [page] = await WIKI.db
      .select({ tags: pagesTable.tags, isEditLocked: pagesTable.isEditLocked })
      .from(pagesTable)
      .where(and(eq(pagesTable.id, id), this.#carrying(siteId, change.tag)))
      .limit(1)
    if (!page) {
      return null
    }
    if (page.isEditLocked) {
      return 'locked'
    }
    try {
      const saved = await WIKI.models.pages.updatePage(
        siteId,
        id,
        { tags: replaceTag(page.tags ?? [], change.tag, change.to), reasonForChange },
        actor
      )
      return saved ? 'changed' : null
    } catch (err: any) {
      WIKI.logger.warn(`Could not change the tag "${change.tag}" on page ${id}: ${err.message}`)
      return 'failed'
    }
  }

  /** The pages of a site carrying a tag. Containment is what the GIN index on `tags` answers. */
  #carrying(siteId: string, tag: string) {
    return and(
      eq(pagesTable.siteId, siteId),
      sql`${pagesTable.tags} @> ${sql.param([tag])}::text[]`
    )
  }

  /**
   * The reason for change every page's version records, in the site's primary language: it is read in
   * the page's history by everyone, long after the change.
   */
  async #reasonFor(
    siteId: string,
    { action, tag, to }: { action: TagAction; tag: string; to: string | null }
  ): Promise<string> {
    const { t } = await WIKI.models.locales.translator(WIKI.sites[siteId]?.config?.locales?.primary)
    const reason =
      to === null
        ? t('admin.tags.reasons.delete', { tag })
        : t(`admin.tags.reasons.${action}`, { tag, to })
    return reason.slice(0, cutPoint(reason, REASON_MAX_LENGTH))
  }
}

/**
 * Tags as a rule compares them. Not trimmed, since `ruleMatchesPage` does not trim a page's tags: an
 * older page may carry `"vip "`, which a rule naming `vip` only matches once it is renamed.
 */
function lowercased(tags: string[]): string[] {
  return tags.map((tag) => tag.toLowerCase())
}

export const tags = new Tags()
