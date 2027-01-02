import { createHash } from 'node:crypto'
import { createPatch } from 'diff'
import { CustomError } from '../helpers/common.ts'
import { liveCondition } from '../helpers/publishing.ts'
import { requestUserId } from '../helpers/requester.ts'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  approvalRules as approvalRulesTable,
  groups as groupsTable,
  pageEditSubmissions as submissionsTable,
  pages as pagesTable,
  users as usersTable
} from '../db/schema.ts'
import type { RulePageRef } from '../helpers/pageRules.ts'
import type { Page, PageActor } from './pages.ts'

/**
 * The longest source a suggestion may carry, in characters.
 *
 * A suggestion is a whole page, so this is a bound on a page rather than on a remark, and it is far
 * above anything written by hand. What it is for is the anonymous submitter: each guest suggestion is
 * a row of its own, holding this much content and a patch about as large again.
 */
export const SUGGESTION_MAX_LENGTH = 1048576

/**
 * How long working out a suggestion's patch may take, in milliseconds, before it is refused.
 *
 * The diff runs on the main thread and its cost grows with how many lines differ times how long the
 * page is, so a suggestion well inside the size limit can still hold the server for half a minute
 * against a long page. Bounding the edit length instead would not do: the work done before the bound
 * is reached grows with the page too. A suggestion that changes a tenth of a 20,000-line page takes a
 * fraction of this.
 */
const SUGGESTION_DIFF_TIMEOUT = 2000

/**
 * How many guest suggestions may wait on one page at a time.
 *
 * A guest has no identity to collapse their submissions onto, so without this a page's queue, and its
 * reviewers' inboxes, grow by one entry for every request anybody sends. Reviewers decide them one by
 * one. Once the limit is reached, more are refused until a reviewer has dealt with some of them, and
 * accounts can still submit. Counted before the insert, so two guests submitting at the same moment can
 * take it one over, which does not matter for a limit of this kind.
 */
export const GUEST_SUGGESTIONS_PER_PAGE_MAX = 10

/**
 * How a rule decides which pages it covers. The same set group page rules use, so an administrator
 * writing one has learnt the other.
 */
export const approvalMatchModes = [
  'START',
  'EXACT',
  'SUBTREE',
  'END',
  'REGEX',
  'TAG',
  'TAGALL'
] as const

export type ApprovalMatchMode = (typeof approvalMatchModes)[number]

/** The part of a page a rule is matched against. */
/** What a rule is matched against: where the page is, and what it is tagged with. */
export interface ApprovalPageMatch {
  path: string
  tags: string[]
}

export interface ApprovalPageRef extends ApprovalPageMatch {
  id: string
  /**
   * The page's own switch, from its properties. A page with contributions turned off takes no
   * suggestions whatever the rules say — which is how a single page is exempted without writing a
   * rule around it.
   */
  allowContributions: boolean
}

/** A page as the reviewer question is asked about it: where it is, in which locale, and its tags. */
export interface ReviewPageRef extends ApprovalPageMatch {
  locale: string
}

/**
 * Who is reviewing, as the rules see them. Built by `reviewerScope`.
 *
 * `reviewsPage` covers the two ways of being a reviewer without a rule naming your group: the
 * `manage:system` permission, which sees everything everywhere, and `review:pages`, which is granted
 * to review pages and would be worth nothing if it could not. Neither widens WHICH pages take
 * suggestions -- a page still needs a rule -- only who may answer them.
 *
 * It is a question about ONE page, never a flag for the whole queue: `review:pages` is a page
 * permission, so a group may hold it everywhere but a folder, or in a folder and nowhere else, and
 * every suggestion is answered for its own page.
 */
export interface ReviewerScope {
  groupIds: string[]
  reviewsPage: (page: ReviewPageRef) => boolean
}

/**
 * Whether the reviewer may be told of the page a submission is about at all: `read:pages` on it, and
 * live or let through by the publish rule (`mayKnowOfPage` in `api/pages.ts`).
 *
 * Being a reviewer is not that. An approval rule says which pages take suggestions and which groups
 * answer them; it says nothing about whether a member may read a page their own group rules deny
 * them, or one that is not live. So the queue asks both, and this is the second, supplied by the
 * route because only the route has the request. A caller that has already read the page through
 * `getPage` -- the page view, the per-page queue -- has asked it already and passes `() => true`.
 */
export type SubmissionPageFilter = (page: RulePageRef & { isLive: boolean }) => boolean

/** An edit suggested against a page, as the author's own view of it. */
export interface PageEditSubmission {
  id: string
  content: string
  baseHash: string
  createdAt: Date
  updatedAt: Date
}

/** A submission as a reviewer sees it in their queue. */
export interface ReviewableSubmission {
  id: string
  createdAt: Date
  updatedAt: Date
  /** Whether the page has changed since the suggestion was made against it. */
  isStale: boolean
  page: {
    id: string
    path: string
    title: string
    locale: string
  }
  author: {
    /** Null for a guest, who has no account to point at. */
    id: string | null
    name: string
    email: string
    isGuest: boolean
  }
}

/** A submission opened for review, with everything the diff needs. */
export interface ReviewableSubmissionDetail extends ReviewableSubmission {
  /** What format the page is written in, which is what the reviewer's browser renders it by. */
  contentType: string
  /** What the suggestion proposes the page should say. */
  content: string
  /** What it currently says, i.e. the other side of the diff. */
  pageContent: string
  /** Unified diff against the page as it stood when the suggestion was made. */
  patch: string
}

/** An approval rule as the API exposes it. */
export interface ApprovalRule {
  id: string
  name: string
  isEnabled: boolean
  match: ApprovalMatchMode
  path: string
  /** IDs of the groups whose members may submit edit suggestions for a matching page. */
  submitterGroups: string[]
  /** IDs of the groups that review those submissions, and are notified of new ones. */
  reviewerGroups: string[]
  createdAt: Date
  updatedAt: Date
}

/** The fields a rule is created or updated with. */
export interface ApprovalRulePatch {
  name?: string
  isEnabled?: boolean
  match?: ApprovalMatchMode
  path?: string
  submitterGroups?: string[]
  reviewerGroups?: string[]
}

/**
 * The tags of a tag-mode rule, as they are written into the one pattern field: comma-separated, and
 * compared in lower case the way page tags are stored.
 */
function parseTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim().toLowerCase())
    .filter((tag) => tag.length > 0)
}

const ruleSelection = {
  id: approvalRulesTable.id,
  name: approvalRulesTable.name,
  isEnabled: approvalRulesTable.isEnabled,
  match: approvalRulesTable.match,
  path: approvalRulesTable.path,
  submitterGroups: approvalRulesTable.submitterGroups,
  reviewerGroups: approvalRulesTable.reviewerGroups,
  createdAt: approvalRulesTable.createdAt,
  updatedAt: approvalRulesTable.updatedAt
}

/**
 * Every site's rules, by site id, in the order `getRules` promises.
 *
 * Cached for the reason the group rules are (`models/groups.ts`): whether a page takes suggestions
 * and who reviews it are questions the page view asks about every page it draws, and answering them
 * from the database would put two queries in front of every page read. Rules change from one admin
 * screen, and the cache is reloaded there.
 *
 * A single instance's memory, like the group and site caches beside it: a rule changed on one node of
 * a cluster reaches the others when they next reload.
 */
let rulesCache: Record<string, ApprovalRule[]> = {}

/**
 * Approvals model
 *
 * Only the rules for now: which pages accept edit suggestions, from whom, and who reviews them. The
 * submissions themselves are a separate concern and are not stored yet.
 */
class Approvals {
  /**
   * Reload every site's rules into memory.
   *
   * Called at boot and after any change to a rule, so that an administrator's edit takes effect on the
   * next request — the same contract `models/groups.ts` gives page rules.
   */
  async reloadCache(): Promise<void> {
    const rows = (await WIKI.db
      .select({ ...ruleSelection, siteId: approvalRulesTable.siteId })
      .from(approvalRulesTable)
      .orderBy(
        asc(sql`lower(${approvalRulesTable.name})`),
        asc(approvalRulesTable.createdAt)
      )) as (ApprovalRule & { siteId: string })[]
    rulesCache = {}
    for (const { siteId, ...rule } of rows) {
      rulesCache[siteId] ??= []
      rulesCache[siteId].push(rule as ApprovalRule)
    }
    WIKI.logger.info(`Loaded ${rows.length} approval rules [ OK ]`)
  }

  /**
   * Reload the rules here, and tell every other instance of an HA set to do the same.
   *
   * Whether an edit goes straight to the page or waits for a reviewer is decided against the cached
   * rules, so an instance that never heard about a new rule would go on publishing edits the rule was
   * written to hold back — on whichever instance the load balancer picked. `reloadCache` itself does
   * not emit, or two instances would answer each other for ever — the same arrangement as
   * `sites.reloadCacheEverywhere`.
   */
  async reloadCacheEverywhere(): Promise<void> {
    await this.reloadCache()
    WIKI.events.outbound.emit('reloadApprovals')
  }

  /**
   * Every rule configured for a site, by name.
   *
   * Order carries no meaning — a page is covered if any enabled rule matches it — so the list is
   * sorted for the reader: alphabetically, ignoring case, since `Zoo` sorting before `apple` is not
   * what alphabetical means to anyone. Two rules sharing a name keep a stable order by age.
   *
   * From `rulesCache`, so this costs nothing to ask; async because every caller awaits it and because
   * where the rules come from is this model's business. The array is the cached one — read it, do not
   * sort or splice it.
   */
  async getRules(siteId: string): Promise<ApprovalRule[]> {
    return rulesCache[siteId] ?? []
  }

  /** The enabled rules covering pages by tag, with the tags each one names, lowercased. */
  async tagRules(siteId: string): Promise<{ name: string; tags: string[] }[]> {
    return (await this.getRules(siteId))
      .filter((rule) => rule.isEnabled && (rule.match === 'TAG' || rule.match === 'TAGALL'))
      .map((rule) => ({ name: rule.name, tags: parseTags(rule.path) }))
  }

  /**
   * A single rule, scoped to its site so that an ID from another site cannot be reached through it.
   *
   * @returns The rule, or null if this site has no such rule
   */
  async getRule(siteId: string, id: string): Promise<ApprovalRule | null> {
    const rows = await WIKI.db
      .select(ruleSelection)
      .from(approvalRulesTable)
      .where(and(eq(approvalRulesTable.siteId, siteId), eq(approvalRulesTable.id, id)))
      .limit(1)
    return (rows[0] as ApprovalRule) ?? null
  }

  /**
   * The IDs among those given that are not groups on this instance.
   *
   * A picker only offers real groups, so a miss means a stale client or a group deleted mid-edit —
   * worth reporting rather than storing an ID that resolves to nobody.
   */
  async getUnknownGroupIds(groupIds: string[]): Promise<string[]> {
    const wanted = [...new Set(groupIds)]
    if (wanted.length < 1) {
      return []
    }
    const found = await WIKI.db
      .select({ id: groupsTable.id })
      .from(groupsTable)
      .where(inArray(groupsTable.id, wanted))
    const foundIds = new Set(found.map((g: any) => g.id))
    return wanted.filter((id) => !foundIds.has(id))
  }

  /**
   * Create a rule for a site.
   *
   * @returns The rule as stored
   */
  async createRule(siteId: string, patch: ApprovalRulePatch): Promise<ApprovalRule> {
    const rows = await WIKI.db
      .insert(approvalRulesTable)
      .values({
        siteId,
        name: patch.name ?? '',
        isEnabled: patch.isEnabled ?? true,
        match: patch.match ?? 'START',
        // -> Trimmed, so a pattern typed with a stray space still matches what it reads as -- and so
        //    that a `START` path of nothing but spaces is the whole site rather than a rule that
        //    quietly covers no page at all
        path: (patch.path ?? '').trim(),
        submitterGroups: patch.submitterGroups ?? [],
        reviewerGroups: patch.reviewerGroups ?? []
      })
      .returning(ruleSelection)
    // -> Every rule read afterwards comes from the cache, so it has to know about this one
    await this.reloadCacheEverywhere()
    return rows[0] as ApprovalRule
  }

  /**
   * Update a rule, leaving out fields alone.
   *
   * @returns The updated rule, or null if this site has no such rule
   */
  async updateRule(
    siteId: string,
    id: string,
    patch: ApprovalRulePatch
  ): Promise<ApprovalRule | null> {
    const values: Record<string, any> = { updatedAt: new Date() }
    for (const key of [
      'name',
      'isEnabled',
      'match',
      'path',
      'submitterGroups',
      'reviewerGroups'
    ] as const) {
      if (patch[key] !== undefined) {
        // -> Trimmed for the same reason it is on create
        values[key] = key === 'path' ? String(patch[key]).trim() : patch[key]
      }
    }

    const rows = await WIKI.db
      .update(approvalRulesTable)
      .set(values)
      .where(and(eq(approvalRulesTable.siteId, siteId), eq(approvalRulesTable.id, id)))
      .returning(ruleSelection)
    await this.reloadCacheEverywhere()
    return (rows[0] as ApprovalRule) ?? null
  }

  /**
   * Whether a rule covers a page.
   *
   * Paths are compared without a leading slash on either side, which is how they are stored and how
   * the rule is written. A regular expression that will not compile matches nothing rather than
   * throwing: the rule is already refused at the API, so this is only reached by one that was valid
   * when it was written and stopped being so.
   */
  matchesPage(rule: ApprovalRule, page: ApprovalPageMatch): boolean {
    const pagePath = page.path.replace(/^\/+/, '')
    const rulePath = rule.path.replace(/^\/+/, '')
    switch (rule.match) {
      case 'START':
        return pagePath.startsWith(rulePath)
      case 'EXACT':
        return pagePath === rulePath
      case 'SUBTREE': {
        // -> A page and everything filed under it, as `ruleMatchesPage` reads it for group rules: a
        //    prefix of `foo/bar` would also take in `foo/barometer`
        const branch = rulePath.replace(/\/+$/, '')
        return branch.length < 1 || pagePath === branch || pagePath.startsWith(`${branch}/`)
      }
      case 'END':
        return pagePath.endsWith(rulePath)
      case 'REGEX':
        try {
          return new RegExp(rulePath).test(pagePath)
        } catch {
          return false
        }
      case 'TAG':
        return parseTags(rule.path).some((tag) => page.tags.includes(tag))
      case 'TAGALL': {
        const wanted = parseTags(rule.path)
        return wanted.length > 0 && wanted.every((tag) => page.tags.includes(tag))
      }
      default:
        return false
    }
  }

  /**
   * The groups an actor belongs to, as the rules see them.
   *
   * A request with no session is not nobody: it is the guests group, and a rule naming that group is
   * how an administrator opens suggestions to anyone reading the site. Taken from the fixed ID in the
   * configuration rather than by reading the guest account's membership — that account's groups cannot
   * be changed, and the ID of the account itself only exists while an instance is being seeded.
   */
  getActorGroupIds(req: any): string[] {
    // -> Whoever acts as a user — a session, or a personal access token — is judged by that user's
    //    groups. A system API key is nobody, and stays the guests group here as it always has.
    if (requestUserId(req)) {
      return WIKI.models.groups.groupIdsForRequest(req)
    }
    return [WIKI.data.systemIds.guestsGroupId]
  }

  /**
   * The enabled rule that lets these groups suggest an edit to this page, if there is one.
   *
   * The page's own `allowContributions` is a veto rather than another condition to match: a rule says
   * which pages MAY take suggestions, and turning the switch off on one page says that this one does
   * not — no rule has to be rewritten, narrowed or excluded around it.
   *
   * Everything asking whether a page takes a suggestion asks this, which is why the check lives here
   * rather than at either route.
   *
   * @returns The first matching rule, or null when the page takes no suggestions from them
   */
  async findSubmitRule(
    siteId: string,
    page: ApprovalPageRef,
    groupIds: string[]
  ): Promise<ApprovalRule | null> {
    if (groupIds.length < 1 || !page.allowContributions) {
      return null
    }
    const rules = await this.getRules(siteId)
    return (
      rules.find(
        (rule) =>
          rule.isEnabled &&
          rule.submitterGroups.some((id) => groupIds.includes(id)) &&
          this.matchesPage(rule, page)
      ) ?? null
    )
  }

  /**
   * Whether this reviewer has any business reviewing this page at all.
   *
   * What decides whether the page view offers a review button, so it is about the page rather than
   * about what happens to be waiting on it: a reviewer of a page with an empty queue is still its
   * reviewer. A page no rule covers takes no suggestions, so nobody reviews it -- not even an
   * administrator, who would only be offered a button that could never have anything behind it.
   */
  async canReviewPage(siteId: string, page: ReviewPageRef, scope: ReviewerScope): Promise<boolean> {
    const rules = await this.getRules(siteId)
    return this.reviewsUnder(rules, page, scope)
  }

  /**
   * Whether an enabled rule covers the page and this reviewer answers it: the rule names one of
   * their groups, or they hold `review:pages` on the page itself.
   *
   * The one definition both the review button and the queue are drawn from. The permission is asked
   * last and only once, since a rule naming their group settles it without a page rule being resolved.
   */
  reviewsUnder(rules: ApprovalRule[], page: ReviewPageRef, scope: ReviewerScope): boolean {
    const covering = rules.filter((rule) => rule.isEnabled && this.matchesPage(rule, page))
    if (covering.length < 1) {
      return false
    }
    return (
      covering.some((rule) => rule.reviewerGroups.some((id) => scope.groupIds.includes(id))) ||
      scope.reviewsPage(page)
    )
  }

  /**
   * Who is reviewing, as the approval rules see them: the groups on their session, plus whether they
   * review a given page regardless of which groups a rule names.
   *
   * Two different kinds of rule meet here. An APPROVAL rule says which pages take suggestions and who
   * reviews them; a group's PAGE rules say what a member may do to a page, `review:pages` among them.
   * Holding that permission is the second way of being a reviewer, because reviewing is the entire
   * content of it — a group granted it and named in no approval rule could otherwise review nothing.
   *
   * That second way is asked of each page, with its path, locale and tags, and never of the site root
   * on behalf of a queue: a DENY on a folder has to keep its suggestions out of the inbox and away
   * from approve and reject, and a grant on a folder alone has to let them in.
   *
   * Either way this says only who REVIEWS, never who may READ. An approval rule says which pages take
   * suggestions and which groups answer them, not that a member may see a page their own group rules
   * deny them, one that is not live, or one whose password they have not entered. Each entry is held
   * to those separately: by `mayKnowOfPage` in the queue, and by `loadReviewTarget` for one opened
   * (both in `api/approvals.ts`).
   *
   * Nobody reviews anything without an account. A guest is treated as a member of the guests group,
   * which is right for SUBMITTING — anonymous suggestions are a feature — but a review is an act with
   * an author: accepting one writes the page and records who accepted it. So a rule that named the
   * guests group among its reviewers, or a page rule granting them `review:pages`, would otherwise hand
   * the queue to the public. An empty scope reviews nothing, regardless of what the rules say.
   */
  reviewerScope(req: any, siteId: string): ReviewerScope {
    if (!this.isReviewerSession(req)) {
      return { groupIds: [], reviewsPage: () => false }
    }
    const actor = WIKI.models.groups.actorForRequest(req)
    return {
      groupIds: this.getActorGroupIds(req),
      // -> `checkAccess` answers `manage:system` itself, above every rule
      reviewsPage: (page) =>
        WIKI.models.groups.checkAccess(actor, 'review:pages', {
          siteId,
          path: page.path,
          locale: page.locale,
          tags: page.tags
        })
    }
  }

  /**
   * Whether this request could review anything at all, i.e. it is a logged in user.
   *
   * Reads the session and nothing else, so a guest can be turned away before a single query is made on
   * their behalf. A guest counts as a member of the guests group everywhere else, which is right for
   * SUBMITTING — anonymous suggestions are a feature — but a review is an act with an author.
   */
  isReviewerSession(req: any): boolean {
    return Boolean(requestUserId(req))
  }

  /**
   * Where this reader stands on this page: may they suggest an edit to it, and do they review it.
   *
   * Answered here, in one place, because it is answered on EVERY page view — the page route carries it
   * back with the page rather than leaving the browser to ask two more questions about a page it has
   * just been given. The cost is kept to what is actually needed: the rules are in memory, and neither
   * of the two queries below is reached by a reader the rules say nothing about.
   *
   * @param req The request, for its session; both answers are about who is asking
   */
  async pageViewerState(
    req: any,
    siteId: string,
    page: ApprovalPageRef & { locale: string }
  ): Promise<{
    canSuggestEdits: boolean
    hasOpenSuggestion: boolean
    canReview: boolean
    pendingSubmissions: ReviewableSubmission[]
  }> {
    const actorId = requestUserId(req)
    const groupIds = this.getActorGroupIds(req)

    const submitRule = await this.findSubmitRule(siteId, page, groupIds)
    /*
      Only a logged in author can have one waiting: a guest suggestion is attributed to nobody, so
      there is nothing to look up and nothing to carry on from. `getOwnSubmission` says the same, and
      this keeps the query from being made at all.
    */
    const hasOpenSuggestion = Boolean(
      submitRule && actorId && (await this.getOwnSubmission(page.id, actorId))
    )

    const reviewerScope = this.reviewerScope(req, siteId)
    const canReview = await this.canReviewPage(siteId, page, reviewerScope)

    return {
      canSuggestEdits: Boolean(submitRule),
      hasOpenSuggestion,
      canReview,
      pendingSubmissions: canReview
        ? // -> The page view has already read the page through `getPage`, which asked everything
          //    `visible` would
          await this.getReviewableSubmissions(siteId, reviewerScope, {
            pageId: page.id,
            visible: () => true
          })
        : []
    }
  }

  /**
   * The suggestion this user already has open on this page, if any.
   *
   * Guests get null whoever they are: there is no account to look one up by, so every guest
   * suggestion is a new one.
   */
  async getOwnSubmission(
    pageId: string,
    authorId: string | null
  ): Promise<PageEditSubmission | null> {
    if (!authorId) {
      return null
    }
    const rows = await WIKI.db
      .select({
        id: submissionsTable.id,
        content: submissionsTable.content,
        baseHash: submissionsTable.baseHash,
        createdAt: submissionsTable.createdAt,
        updatedAt: submissionsTable.updatedAt
      })
      .from(submissionsTable)
      .where(and(eq(submissionsTable.pageId, pageId), eq(submissionsTable.authorId, authorId)))
      .limit(1)
    return (rows[0] as PageEditSubmission) ?? null
  }

  /**
   * Store an edit somebody has suggested for a page.
   *
   * The patch is taken against the page as it stands right now, which is what makes two suggestions to
   * different parts of the same page both applicable later. A logged in author has one open suggestion
   * per page and this replaces it; a guest has no identity to match on, so each submission is its own.
   *
   * @param baseContent The page source the suggestion was made against
   * @returns The stored suggestion
   */
  async saveSubmission({
    siteId,
    page,
    baseContent,
    content,
    authorId,
    guestName,
    guestEmail
  }: {
    siteId: string
    page: ApprovalPageRef
    baseContent: string
    content: string
    authorId: string | null
    guestName?: string
    guestEmail?: string
  }): Promise<PageEditSubmission> {
    const patch = createPatch(page.path, baseContent, content, undefined, undefined, {
      timeout: SUGGESTION_DIFF_TIMEOUT
    })
    // -> Undefined is the diff giving up at the timeout, not an empty patch
    if (patch === undefined) {
      throw new CustomError(
        'suggestionTooDifferent',
        'This suggestion changes too much of the page to be compared with it. Suggest a smaller change, or ask for edit access.',
        422
      )
    }
    const values = {
      siteId,
      pageId: page.id,
      authorId,
      content,
      patch,
      baseHash: createHash('sha256').update(baseContent).digest('hex'),
      guestName: authorId ? null : (guestName ?? ''),
      guestEmail: authorId ? null : (guestEmail ?? ''),
      updatedAt: new Date()
    }

    const rows = authorId
      ? await WIKI.db
          .insert(submissionsTable)
          .values(values)
          .onConflictDoUpdate({
            target: [submissionsTable.pageId, submissionsTable.authorId],
            // -> Matches the partial index, which only covers rows with an author
            targetWhere: sql`"authorId" IS NOT NULL`,
            set: {
              content: values.content,
              patch: values.patch,
              baseHash: values.baseHash,
              updatedAt: values.updatedAt
            }
          })
          .returning()
      : await WIKI.db.insert(submissionsTable).values(values).returning()

    const stored = rows[0]
    WIKI.logger.debug(
      `Stored an edit suggestion for page ${page.id} from ${authorId ?? `guest <${guestEmail}>`}`
    )
    return {
      id: stored.id,
      content: stored.content,
      baseHash: stored.baseHash,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt
    }
  }

  /**
   * How many suggestions from guests are waiting on a page, which `GUEST_SUGGESTIONS_PER_PAGE_MAX`
   * bounds.
   */
  async countGuestSubmissions(pageId: string): Promise<number> {
    return WIKI.db.$count(
      submissionsTable,
      and(eq(submissionsTable.pageId, pageId), isNull(submissionsTable.authorId))
    )
  }

  /**
   * How many suggestions are waiting on a page. Counted for every reviewer, whoever wrote them.
   */
  async countSubmissions(pageId: string): Promise<number> {
    return WIKI.db.$count(submissionsTable, eq(submissionsTable.pageId, pageId))
  }

  /**
   * Every suggestion waiting on this reviewer, oldest first.
   *
   * A suggestion is theirs to review when an enabled rule covers its page and either names a group
   * they are in — the same rules that let it be submitted, read from the other side — or they hold
   * `review:pages` on that page (`reviewsUnder`), AND `visible` lets them know of its page. Someone
   * holding `manage:system` sees the site's whole queue, as they do everywhere else.
   *
   * Ordered oldest first because a queue is worked through in the order things arrived.
   */
  async getReviewableSubmissions(
    siteId: string,
    scope: ReviewerScope,
    { pageId, visible }: { pageId?: string; visible: SubmissionPageFilter }
  ): Promise<ReviewableSubmission[]> {
    const rules = (await this.getRules(siteId)).filter((rule) => rule.isEnabled)
    if (rules.length < 1) {
      return []
    }

    const rows = await WIKI.db
      .select({
        id: submissionsTable.id,
        baseHash: submissionsTable.baseHash,
        guestName: submissionsTable.guestName,
        guestEmail: submissionsTable.guestEmail,
        createdAt: submissionsTable.createdAt,
        updatedAt: submissionsTable.updatedAt,
        pageId: pagesTable.id,
        pagePath: pagesTable.path,
        pageTitle: pagesTable.title,
        pageLocale: pagesTable.locale,
        pageTags: pagesTable.tags,
        pageContent: pagesTable.content,
        pageIsLive: sql<boolean>`${liveCondition(pagesTable)}`.mapWith(Boolean),
        authorId: usersTable.id,
        authorName: usersTable.name,
        authorEmail: usersTable.email
      })
      .from(submissionsTable)
      .innerJoin(pagesTable, eq(pagesTable.id, submissionsTable.pageId))
      .leftJoin(usersTable, eq(usersTable.id, submissionsTable.authorId))
      .where(
        pageId
          ? and(eq(submissionsTable.siteId, siteId), eq(submissionsTable.pageId, pageId))
          : eq(submissionsTable.siteId, siteId)
      )
      .orderBy(asc(submissionsTable.createdAt))

    // -> Matched in memory rather than in SQL: a rule can be a regular expression or a set of tags,
    //    which no `WHERE` clause here could express, and a review queue is small.
    /*
      No `allowContributions` here, deliberately: that switch governs whether a suggestion may be
      MADE. One already sent stays in its reviewers' queue if the page is later closed to
      contributions -- otherwise turning the switch off would silently strand work somebody had
      submitted in good faith, with nobody able to accept or decline it.
    */
    return rows
      .filter(
        (row: any) =>
          visible({
            siteId,
            path: row.pagePath,
            locale: row.pageLocale,
            tags: row.pageTags ?? [],
            isLive: row.pageIsLive
          }) &&
          // -> Per row, with the row's own page: `review:pages` held at the site root says nothing
          //    about a folder that denies it, nor its absence there about a folder that grants it
          this.reviewsUnder(
            rules,
            { path: row.pagePath, locale: row.pageLocale, tags: row.pageTags ?? [] },
            scope
          )
      )
      .map((row: any) => this.toReviewable(row))
  }

  /**
   * One submission, if it is this reviewer's to look at, with both sides of the diff.
   *
   * `pageContent` is the page's stored source, read regardless of the password: the route checks the
   * lock on the page before handing this over (`loadReviewTarget` in `api/approvals.ts`).
   *
   * @returns The submission, or null when it does not exist or is not theirs to review
   */
  async getSubmissionForReview(
    siteId: string,
    submissionId: string,
    scope: ReviewerScope,
    visible: SubmissionPageFilter
  ): Promise<ReviewableSubmissionDetail | null> {
    // -> Reuses the queue rather than re-deriving who may see what: one definition of reviewable
    const reviewable = await this.getReviewableSubmissions(siteId, scope, { visible })
    if (!reviewable.some((s) => s.id === submissionId)) {
      return null
    }

    const rows = await WIKI.db
      .select({
        content: submissionsTable.content,
        patch: submissionsTable.patch,
        contentType: pagesTable.contentType,
        pageContent: pagesTable.content
      })
      .from(submissionsTable)
      .innerJoin(pagesTable, eq(pagesTable.id, submissionsTable.pageId))
      .where(eq(submissionsTable.id, submissionId))
      .limit(1)
    const detail = rows[0]
    if (!detail) {
      return null
    }

    return {
      ...reviewable.find((s) => s.id === submissionId)!,
      contentType: detail.contentType,
      content: detail.content,
      pageContent: detail.pageContent ?? '',
      patch: detail.patch
    }
  }

  /**
   * Accept a suggestion: write it to the page and close the suggestion out.
   *
   * The content applied is whatever the reviewer settled on, which is not necessarily what was
   * submitted — the review screen lets them adjust it before accepting. It is written as an ordinary
   * page edit, so the render, the search index and the page hooks all happen the way they do for any
   * other save, with the reviewer recorded as the author: they are the one putting it on the page, and
   * a guest submitter has no account to attribute it to.
   *
   * Being a reviewer of the page is the whole of the authority for this write, adjusted content
   * included: an approval rule naming the reviewer's group, or `review:pages`, is the grant, and
   * `write:pages` is not asked. `page` is the page as the ROUTE read it for this reviewer, so the
   * read, publish and password checks have already been made by the time it gets here.
   *
   * @returns False when there is no such submission on that page
   */
  async approveSubmission({
    siteId,
    submissionId,
    page,
    content,
    render,
    actor
  }: {
    siteId: string
    submissionId: string
    page: Page
    content: string
    /** The rendered HTML. Rendered here instead when the caller has none, which needs an extension. */
    render?: string
    actor: PageActor
  }): Promise<boolean> {
    const rows = await WIKI.db
      .select({ id: submissionsTable.id, pageId: submissionsTable.pageId })
      .from(submissionsTable)
      .where(and(eq(submissionsTable.id, submissionId), eq(submissionsTable.siteId, siteId)))
      .limit(1)
    const submission = rows[0]
    if (!submission || submission.pageId !== page.id) {
      return false
    }

    /*
      The render has to move with the content, or the page keeps serving HTML that no longer matches
      its source. The markdown pipeline lives in the frontend, so the reviewer's browser produces it
      the same way the editor does on any other save, and it arrives with the approval.

      Falling back to the server-side renderer covers an API client that has no pipeline of its own.
      That one needs the Puppeteer extension and says so before the content is written if it is
      missing, rather than leaving a stale render on a page somebody just changed with no prospect of
      it being corrected.
    */
    if (!render) {
      await WIKI.models.rendering.ensureCanRender(page.editor)
    }
    await WIKI.models.pages.updatePage(
      siteId,
      page.id,
      { content, ...(render && { render }) },
      actor
    )
    if (!render) {
      // -> Briefly stale rather than wrong: the browser is a queue away, and a suggestion approved
      //    while it is busy waits its turn instead of starting a second one
      await WIKI.models.pages.queueRerender(siteId, page.id, actor)
    }

    await WIKI.db.delete(submissionsTable).where(eq(submissionsTable.id, submissionId))
    await WIKI.models.notifications.clearReviews([submissionId])
    WIKI.logger.debug(`Approved edit suggestion ${submissionId} onto page ${page.id}`)
    return true
  }

  /**
   * Decline a suggestion, which discards it. The page is untouched.
   *
   * @returns False when there is no such submission
   */
  async rejectSubmission(siteId: string, submissionId: string): Promise<boolean> {
    const result = await WIKI.db
      .delete(submissionsTable)
      .where(and(eq(submissionsTable.id, submissionId), eq(submissionsTable.siteId, siteId)))
    if ((result.rowCount ?? 0) < 1) {
      return false
    }
    await WIKI.models.notifications.clearReviews([submissionId])
    return true
  }

  /**
   * The suggestions waiting on some pages. What a page deletion reads BEFORE the rows go, since the
   * suggestions cascade with them, so that it can clear their review requests once they have.
   */
  async submissionIdsOn(pageIds: string[]): Promise<string[]> {
    if (pageIds.length < 1) {
      return []
    }
    const rows = await WIKI.db
      .select({ id: submissionsTable.id })
      .from(submissionsTable)
      .where(inArray(submissionsTable.pageId, pageIds))
    return rows.map((row) => row.id)
  }

  /** One joined row, as the review queue presents it. */
  toReviewable(row: any): ReviewableSubmission {
    return {
      id: row.id,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      // -> The page has moved on since this was written, so accepting it wholesale would undo whatever
      //    changed in between. The reviewer is shown the current page as the other side of the diff
      //    either way; this is what tells them to look closely.
      isStale:
        createHash('sha256')
          .update(row.pageContent ?? '')
          .digest('hex') !== row.baseHash,
      page: {
        id: row.pageId,
        path: row.pagePath,
        title: row.pageTitle,
        locale: row.pageLocale
      },
      author: {
        id: row.authorId ?? null,
        name: row.authorName ?? row.guestName ?? '',
        email: row.authorEmail ?? row.guestEmail ?? '',
        isGuest: !row.authorId
      }
    }
  }

  /**
   * Delete a rule.
   *
   * @returns Whether a rule was deleted
   */
  async deleteRule(siteId: string, id: string): Promise<boolean> {
    const result = await WIKI.db
      .delete(approvalRulesTable)
      .where(and(eq(approvalRulesTable.siteId, siteId), eq(approvalRulesTable.id, id)))
    await this.reloadCacheEverywhere()
    return (result.rowCount ?? 0) > 0
  }
}

export const approvals = new Approvals()
