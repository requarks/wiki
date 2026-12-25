import { and, asc, eq, inArray } from 'drizzle-orm'
import { groups as groupsTable, pages as pagesTable } from '../db/schema.ts'
import {
  applyContentFixes,
  CONTENT_FIXES,
  fixAppliesTo,
  normalizeTag
} from '../helpers/contentFixes.ts'
import { hashContent } from './rendering.ts'
import type { ContentFix } from '../helpers/contentFixes.ts'
import type { GroupRule } from './groups.ts'
import type { PageActor } from './pages.ts'

/** The editor of a page that only sends its reader somewhere else. */
const REDIRECT_EDITOR = 'redirect'

/** A page a run works through, as it lists them. */
export interface FixablePageRef {
  id: string
  locale: string
  path: string
  title: string
  editor: string
}

/** A page of a batch that the selected fixes would change, and what they make of it. */
export interface PageFixPreview {
  id: string
  locale: string
  path: string
  title: string
  editor: string
  url: string
  /** The fixes that change something on this page, in the order they are applied. */
  applied: ContentFix[]
  /** Saving refuses a page locked against edits, so the browser need not render one. */
  isEditLocked: boolean
  /**
   * The source as the fixes leave it, for the browser to render — present only when a fix changed it.
   * A page whose only fix is its tags has nothing new to render.
   */
  content?: string
  /** Sent back with the save, which refuses it if the source has changed since. */
  contentHash: string
  /** The tags as the fixes leave them. */
  tags: string[]
  /** What rendering the new source needs: the site's config for the editor, and its page extensions. */
  config: Record<string, any>
  pageExtensions: string[]
  /** Whether to render it as a submitted idea — see `rendering.rerenderPermissions`. */
  proseOnly: boolean
}

/** A tag rule that would stop matching the pages it was written for once their tags are normalized. */
export interface TagRuleConflict {
  group: string
  rule: string
  tag: string
  normalized: string
}

/**
 * Where to open a page from the admin area, which may be on another site's hostname — as the page
 * problem scan links them, `?redirect=no` included for a redirection a tags-only run may touch.
 */
function pageUrl(siteId: string, locale: string, path: string, editor: string): string {
  const hostname = WIKI.sites[siteId]?.hostname
  const origin = hostname && hostname !== '*' ? `//${hostname}` : ''
  const query = editor === REDIRECT_EDITOR ? '?redirect=no' : ''
  return `${origin}${WIKI.models.pages.urlFor(siteId, locale, path)}${query}`
}

/** How a fix's save went. */
export type PageFixOutcome =
  | { status: 'saved'; applied: ContentFix[]; versionId: string | null }
  | { status: 'unchanged' | 'missing' | 'changed' | 'locked' | 'renderMissing' }

/**
 * Check and Fix Content
 *
 * An administrator's sweep over a site for what pages carry from an older wiki or an older rule — tags
 * that are not kebab-case, and three things Wiki.js 2.x wrote with classes that 3.x writes as syntax.
 * What each fix does is `helpers/contentFixes.ts`; this is the run.
 *
 * The browser drives it, a batch at a time, as Rerender All Pages is driven, and for the same reason:
 * a fix that changes the source changes what the page renders to, and the renderer is in the frontend.
 * `pagesFor` lists the pages, `previewBatch` says what the fixes would do to a batch of them — the new
 * source included, for the browser to render — and `fixPage` saves one.
 *
 * The save takes nothing from the browser but the render. It applies the fixes again to the page as it
 * stands, refuses if the source is no longer the one the render was made from, and goes through
 * `updatePage` like any other edit: a version in the page's history, attributed to whoever ran it and
 * giving the fixes as its reason, a fresh copy on every storage target, the links and the search index.
 * Every save of a run is made in one storage batch (`storage.inBatch`), so a git target records the run
 * as one commit rather than one per page.
 */
class ContentFixes {
  /**
   * Every page on the site that one of the selected fixes could apply to — every page for the tags,
   * the markdown ones for the rest.
   */
  async pagesFor(siteId: string, fixes: ContentFix[]): Promise<FixablePageRef[]> {
    const rows = await WIKI.db
      .select({
        id: pagesTable.id,
        locale: pagesTable.locale,
        path: pagesTable.path,
        title: pagesTable.title,
        editor: pagesTable.editor
      })
      .from(pagesTable)
      .where(eq(pagesTable.siteId, siteId))
      .orderBy(asc(pagesTable.locale), asc(pagesTable.path))
    return rows.filter((row) => fixes.some((fix) => fixAppliesTo(fix, row.editor)))
  }

  /**
   * What the fixes would do to a batch of pages. Only the pages they would change are answered for; a
   * page that has gone, or belongs to another site, is left out with the rest.
   */
  async previewBatch(
    siteId: string,
    ids: string[],
    fixes: ContentFix[]
  ): Promise<PageFixPreview[]> {
    if (ids.length < 1) {
      return []
    }
    const rows = await WIKI.db
      .select({
        id: pagesTable.id,
        locale: pagesTable.locale,
        path: pagesTable.path,
        title: pagesTable.title,
        editor: pagesTable.editor,
        content: pagesTable.content,
        tags: pagesTable.tags,
        render: pagesTable.render,
        isEditLocked: pagesTable.isEditLocked
      })
      .from(pagesTable)
      .where(and(eq(pagesTable.siteId, siteId), inArray(pagesTable.id, ids)))
    const previews: PageFixPreview[] = []
    for (const row of rows) {
      const content = row.content ?? ''
      const result = applyContentFixes({ editor: row.editor, content, tags: row.tags ?? [] }, fixes)
      if (result.applied.length < 1) {
        continue
      }
      previews.push({
        id: row.id,
        locale: row.locale,
        path: row.path,
        title: row.title,
        editor: row.editor,
        url: pageUrl(siteId, row.locale, row.path, row.editor),
        applied: result.applied,
        isEditLocked: row.isEditLocked,
        ...(result.content !== content ? { content: result.content } : {}),
        contentHash: hashContent(row.content),
        tags: result.tags,
        config: WIKI.models.rendering.editorConfigFor(siteId, row.editor),
        pageExtensions: WIKI.sites[siteId]?.config?.pageExtensions ?? [],
        proseOnly: WIKI.models.rendering.isSubmittedIdea({ ...row, siteId })
      })
    }
    return previews
  }

  /**
   * Apply the fixes to one page and save it.
   *
   * @param input.contentHash The hash `previewBatch` gave for the source the render was made from
   * @param input.render The browser's render of the new source — required when a fix changes the
   *   source, ignored when only the tags change
   * @param input.batchId The run, which every save of it is queued for storage under
   */
  async fixPage(
    siteId: string,
    id: string,
    input: { fixes: ContentFix[]; contentHash: string; render?: string; batchId: string },
    actor: PageActor
  ): Promise<PageFixOutcome> {
    const [page] = await WIKI.db
      .select({
        editor: pagesTable.editor,
        content: pagesTable.content,
        locale: pagesTable.locale,
        path: pagesTable.path,
        tags: pagesTable.tags,
        render: pagesTable.render,
        isEditLocked: pagesTable.isEditLocked
      })
      .from(pagesTable)
      .where(and(eq(pagesTable.id, id), eq(pagesTable.siteId, siteId)))
      .limit(1)
    if (!page) {
      return { status: 'missing' }
    }
    // -> Asked here rather than left to `updatePage` to refuse, so it is reported for what it is
    if (page.isEditLocked) {
      return { status: 'locked' }
    }
    const content = page.content ?? ''
    const result = applyContentFixes(
      { editor: page.editor, content, tags: page.tags ?? [] },
      input.fixes
    )
    if (result.applied.length < 1) {
      return { status: 'unchanged' }
    }
    const contentChanged = result.content !== content
    if (contentChanged) {
      // -> The render describes the source it was made from, and that has to be the one there now
      if (hashContent(page.content) !== input.contentHash) {
        return { status: 'changed' }
      }
      if (!input.render) {
        return { status: 'renderMissing' }
      }
    }

    const reasonForChange = await this.reasonFor(siteId, result.applied)
    // -> One action over many pages, as a bulk delete is: a page's watchers hear about it, and no
    //    category that is about somebody doing one thing to one page fires for every page of the run
    const change = await WIKI.models.notifications.withOrigin('bulk', () =>
      WIKI.models.storage.inBatch(input.batchId, () =>
        WIKI.models.pages.updatePage(
          siteId,
          id,
          {
            ...(contentChanged ? { content: result.content, render: input.render } : {}),
            ...(result.applied.includes('tags') ? { tags: result.tags } : {}),
            reasonForChange
          },
          actor,
          // -> What the page was allowed to carry, never what the administrator running this may:
          //    see `rendering.storeRerender`, which faces the same question
          { renderPermissions: WIKI.models.rendering.rerenderPermissions({ ...page, siteId }) }
        )
      )
    )
    if (!change) {
      return { status: 'missing' }
    }
    return { status: 'saved', applied: result.applied, versionId: change.versionId }
  }

  /**
   * The tag rules on the site that name a tag normalizing would rename.
   *
   * A rule compares tags case-insensitively but otherwise exactly, so a rule written for
   * `internal docs` stops matching the pages tagged that way once they are tagged `internal-docs` —
   * and a DENY rule that stops matching opens those pages up. The run does not rewrite group rules,
   * which are a question of who may do what rather than of content; it says which ones need looking
   * at before anything is saved.
   */
  async tagRuleConflicts(siteId: string): Promise<TagRuleConflict[]> {
    const groups = await WIKI.db
      .select({ name: groupsTable.name, rules: groupsTable.rules })
      .from(groupsTable)
      .orderBy(asc(groupsTable.name))
    const conflicts: TagRuleConflict[] = []
    for (const group of groups) {
      for (const rule of (group.rules ?? []) as GroupRule[]) {
        if (rule.match !== 'TAG' && rule.match !== 'TAGALL') {
          continue
        }
        if (rule.sites?.length > 0 && !rule.sites.includes(siteId)) {
          continue
        }
        for (const tag of rule.tags ?? []) {
          const normalized = normalizeTag(tag)
          if (normalized !== tag.trim().toLowerCase()) {
            conflicts.push({ group: group.name, rule: rule.name, tag, normalized })
          }
        }
      }
    }
    return conflicts
  }

  /**
   * The reason for change a fixed page's version records: what was done to that page in particular.
   *
   * In the site's primary language rather than the administrator's, for the reason
   * `pages.relinkMovedPage` gives: it is read in the page's history by everyone, long after the run.
   */
  private async reasonFor(siteId: string, applied: ContentFix[]): Promise<string> {
    const { t, locale } = await WIKI.models.locales.translator(
      WIKI.sites[siteId]?.config?.locales?.primary
    )
    const done = CONTENT_FIXES.filter((fix) => applied.includes(fix)).map((fix) =>
      t(`admin.utilities.contentFixes.reasons.${fix}`)
    )
    let list: string
    try {
      list = new Intl.ListFormat(locale, { type: 'conjunction' }).format(done)
    } catch {
      list = done.join(', ')
    }
    return t('admin.utilities.contentFixes.reason', { fixes: list })
  }
}

export const contentFixes = new ContentFixes()
