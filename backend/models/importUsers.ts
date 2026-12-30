import { randomBytes } from 'node:crypto'
import { inArray, sql } from 'drizzle-orm'
import { uniq } from 'es-toolkit/array'

import { groups as groupsTable, userGroups, users as usersTable } from '../db/schema.ts'
import { CustomError } from '../helpers/common.ts'

import type { FastifyRequest } from 'fastify'

/** How many rows one request may carry. The screen sends far fewer when it is creating accounts. */
export const MAX_IMPORT_ROWS = 100

/**
 * How many emails in a row may fail before a batch gives up. One refused address is that address's
 * problem; several are the mail server's, and carrying on would create accounts nobody hears about.
 */
const MAX_MAIL_FAILURES = 3

/** The longest a name, an address, a password or a profile field may be, as `POST /users` has it. */
const MAX_VALUE_LENGTH = 255

/** The shortest a password may be, as everywhere one is set. */
const MIN_PASSWORD_LENGTH = 8

/**
 * What counts as an address: the pattern `format: 'email'` in a route schema is checked against
 * (`ajv-formats`), so that every address taken here is one the user editor can save again. Matched here
 * rather than in the schema, where one bad row would refuse the whole request.
 */
const EMAIL_PATTERN =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i

const META_FIELDS = ['location', 'jobTitle', 'pronouns'] as const

/** One account as the source describes it. Everything but the address may be left out. */
export interface UserImportRow {
  email: string
  name?: string
  password?: string
  /** Group NAMES, on top of the groups everybody in the import is put into. */
  groups?: string[]
  location?: string
  jobTitle?: string
  pronouns?: string
  locale?: string
  timezone?: string
}

export interface UserImportOptions {
  /** Group ids everybody is put into. */
  groups: string[]
  /**
   * How somebody whose row has no password signs in: `invite` emails them a link to choose one, `none`
   * leaves the account without one, to be signed in to through an identity provider.
   */
  withoutPassword: 'invite' | 'none'
  /** Only for a password given in a row; an invited user has just chosen theirs. */
  mustChangePassword: boolean
  tfaRequired: boolean
  /** Whether those who are not invited are told their account exists. */
  sendWelcomeEmail: boolean
  /** What to do with an address that already has an account. */
  existing: 'skip' | 'addGroups'
  /** The site the emails are about. Required when any may be sent. */
  siteId?: string
}

/** Why a row was not imported. Each is a string under `admin.utilities.usersImport.reason`. */
export type UserImportReason =
  | 'ambiguousGroup'
  | 'duplicate'
  | 'exists'
  | 'failed'
  | 'guestsGroup'
  | 'invalidEmail'
  | 'invalidLocale'
  | 'invalidName'
  | 'invalidTimezone'
  | 'passwordTooShort'
  | 'systemUser'
  | 'unknownGroup'
  | 'valueTooLong'

/** What became of one row — or, for a check, what would. */
export interface UserImportResult {
  status: 'created' | 'updated' | 'skipped' | 'error'
  email: string
  name: string
  id?: string
  reason?: UserImportReason
  /** What the reason is about: a group's name, a field, a time zone. */
  detail?: string
  mailError?: string
}

/** One row worked out: what it comes to, and what is needed to carry it out. */
export interface UserImportPlan {
  result: UserImportResult
  row: UserImportRow
  /** The groups a new account is created in, or an existing one ends up in. */
  groupIds: string[]
  /** The ones among them that this import adds, which is what the caller has to be allowed to grant. */
  addedGroupIds: string[]
}

/**
 * Creating many accounts at once, from the rows of a CSV or JSON document the browser has read.
 *
 * Two steps, so that a check and an import cannot disagree: {@link plan} decides what each row comes to
 * and writes nothing, and {@link apply} carries one planned row out. An existing account is never
 * changed beyond being given groups, which is what makes importing the same file twice safe.
 *
 * Whether the caller may put somebody in a group is not asked here: that is about the request, and
 * belongs to the route.
 */
class UsersImport {
  /**
   * Refuse options that could not work for any row, before the first account rather than after it.
   *
   * @throws A `CustomError` saying what is missing
   */
  async assertOptions(options: UserImportOptions, protocol?: string): Promise<void> {
    if (options.siteId && !WIKI.sites[options.siteId]) {
      throw new CustomError('usersImportInvalidSite', 'Site does not exist.', 404)
    }
    if (options.withoutPassword !== 'invite' && !options.sendWelcomeEmail) {
      return
    }
    if (!options.siteId) {
      throw new CustomError('usersImportMissingSite', 'Select the site the emails are sent from.')
    }
    if (!WIKI.models.mail.isConfigured) {
      throw new CustomError(
        'usersImportMailUnavailable',
        'No SMTP server is configured, so no email can be sent.'
      )
    }
    if (!WIKI.models.mail.baseUrl({ siteId: options.siteId, protocol })) {
      throw new CustomError(
        'usersImportNoBaseUrl',
        'The site answers to any hostname and no base URL is set under Admin → Mail, so the emails would have no address to link to.'
      )
    }
    if (
      options.withoutPassword === 'invite' &&
      !(await WIKI.models.authentication.getSiteStrategy(
        options.siteId,
        WIKI.data.systemIds.localAuthId
      ))
    ) {
      throw new CustomError(
        'usersImportLocalUnavailable',
        'Password login is not enabled on the selected site, so a user who chose a password could not sign in with it.'
      )
    }
  }

  /**
   * Work out what each row comes to, writing nothing.
   *
   * @returns One entry per row, in the order given
   */
  async plan(rows: UserImportRow[], options: UserImportOptions): Promise<UserImportPlan[]> {
    const guestsGroupId = WIKI.data.systemIds.guestsGroupId
    const allGroups = await WIKI.db
      .select({ id: groupsTable.id, name: groupsTable.name })
      .from(groupsTable)
    // -> In the database's spelling, so that comparing ids below means something
    const commonGroupIds = await WIKI.models.groups.resolveGroupIds(options.groups)
    if (commonGroupIds.length !== uniq(options.groups.map((id) => id.toLowerCase())).length) {
      throw new CustomError('usersImportInvalidGroup', 'One of the selected groups does not exist.')
    }
    if (commonGroupIds.includes(guestsGroupId)) {
      throw new CustomError('usersImportGuestsGroup', 'Users cannot be added to the guests group.')
    }

    const emails = uniq(rows.map((row) => row.email.trim().toLowerCase()).filter(Boolean))
    const existing = new Map(
      emails.length < 1
        ? []
        : (
            await WIKI.db
              .select({
                id: usersTable.id,
                email: usersTable.email,
                name: usersTable.name,
                isSystem: usersTable.isSystem
              })
              .from(usersTable)
              .where(inArray(sql`lower(${usersTable.email})`, emails))
          ).map((user) => [user.email.toLowerCase(), user] as const)
    )
    const memberships = new Map<string, string[]>()
    if (existing.size > 0 && options.existing === 'addGroups') {
      const held = await WIKI.db
        .select({ userId: userGroups.userId, groupId: userGroups.groupId })
        .from(userGroups)
        .where(
          inArray(
            userGroups.userId,
            [...existing.values()].map((user) => user.id)
          )
        )
      for (const { userId, groupId } of held) {
        memberships.set(userId, [...(memberships.get(userId) ?? []), groupId])
      }
    }

    const locales = new Map(
      (await WIKI.models.locales.getLocales()).map((locale) => [
        locale.code.toLowerCase(),
        locale.code as string
      ])
    )
    const timezones = new Map(
      Intl.supportedValuesOf('timeZone').map((zone) => [zone.toLowerCase(), zone])
    )

    const seen = new Set<string>()
    return rows.map((source) => {
      const row = trimmed(source)
      const email = row.email
      const name = row.name || email.split('@')[0]!
      const ending = (
        status: UserImportResult['status'],
        reason?: UserImportReason,
        detail?: string
      ): UserImportPlan => ({
        result: {
          status,
          email,
          name,
          ...(reason && { reason }),
          ...(detail && { detail })
        },
        row,
        groupIds: [],
        addedGroupIds: []
      })

      if (!EMAIL_PATTERN.test(email)) {
        return ending('error', 'invalidEmail')
      }
      if (seen.has(email)) {
        return ending('error', 'duplicate')
      }
      seen.add(email)

      const user = existing.get(email)
      if (user?.isSystem) {
        return ending('error', 'systemUser')
      }
      if (user && options.existing === 'skip') {
        const plan = ending('skipped', 'exists')
        plan.result.id = user.id
        plan.result.name = user.name
        return plan
      }

      const groupIds = [...commonGroupIds]
      for (const groupName of row.groups ?? []) {
        const matches = allGroups.filter(
          (group) => group.name.toLowerCase() === groupName.toLowerCase()
        )
        if (matches.length !== 1) {
          return ending('error', matches.length > 1 ? 'ambiguousGroup' : 'unknownGroup', groupName)
        }
        if (matches[0]!.id === guestsGroupId) {
          return ending('error', 'guestsGroup')
        }
        groupIds.push(matches[0]!.id)
      }

      // -> Nothing else in the row is looked at: it would not be written to an existing account
      if (user) {
        const current = memberships.get(user.id) ?? []
        const wanted = uniq([...current, ...groupIds])
        const added = wanted.filter((id) => !current.includes(id))
        const plan = added.length > 0 ? ending('updated') : ending('skipped', 'exists')
        plan.result.id = user.id
        plan.result.name = user.name
        plan.groupIds = wanted
        plan.addedGroupIds = added
        return plan
      }

      for (const field of ['email', 'name', 'password', ...META_FIELDS] as const) {
        if ((row[field]?.length ?? 0) > MAX_VALUE_LENGTH) {
          return ending('error', 'valueTooLong', field)
        }
      }
      if (/[<>"]/.test(name)) {
        return ending('error', 'invalidName')
      }
      if (row.password && row.password.length < MIN_PASSWORD_LENGTH) {
        return ending('error', 'passwordTooShort')
      }
      if (row.locale) {
        // -> As the wiki spells them: `pt-br` and `europe/paris` are what people type
        const locale = locales.get(row.locale.toLowerCase())
        if (!locale) {
          return ending('error', 'invalidLocale', row.locale)
        }
        row.locale = locale
      }
      if (row.timezone) {
        const timezone = timezones.get(row.timezone.toLowerCase())
        if (!timezone) {
          return ending('error', 'invalidTimezone', row.timezone)
        }
        row.timezone = timezone
      }

      const plan = ending('created')
      plan.groupIds = uniq(groupIds)
      plan.addedGroupIds = plan.groupIds
      return plan
    })
  }

  /**
   * Carry out one planned row. Never throws: what went wrong is the row's result, and the rows after it
   * are nobody's reason to stop.
   *
   * @param req The request, whose own session is kept if it is among the accounts given a group
   */
  async apply(
    { result, row, groupIds, addedGroupIds }: UserImportPlan,
    options: UserImportOptions,
    req: FastifyRequest
  ): Promise<UserImportResult> {
    if (result.status === 'updated') {
      try {
        // -> Only what the plan adds. It was drawn up before the first row was written, and a user taken
        //    out of a group since then is not to be put back by it
        await WIKI.models.users.setUserGroups(result.id!, addedGroupIds, { req, from: [] })
        return result
      } catch (err: any) {
        WIKI.logger.warn(`Could not add user ${result.id} to groups: ${err.message}`)
        return { ...result, status: 'error', reason: 'failed' }
      }
    }
    if (result.status !== 'created') {
      return result
    }

    const isInvited = !row.password && options.withoutPassword === 'invite'
    let id: string
    try {
      id = await WIKI.models.users.createUser({
        name: result.name,
        email: result.email,
        /*
          An invited account is given a password nobody knows rather than none: having one is what lets
          the login page send another link once the invitation has expired, and what a reset replaces
          (`requestPasswordReset`, `resetPassword`).
        */
        password: isInvited ? randomBytes(32).toString('base64url') : row.password || undefined,
        groups: groupIds,
        mustChangePassword: !isInvited && options.mustChangePassword,
        tfaRequired: options.tfaRequired,
        locale: row.locale ?? '',
        timezone: row.timezone,
        meta: { location: row.location, jobTitle: row.jobTitle, pronouns: row.pronouns }
      })
    } catch (err: any) {
      // -> Somebody else created it since the plan was made
      if ((err.cause?.code ?? err.code) === '23505') {
        return { ...result, status: 'skipped', reason: 'exists' }
      }
      WIKI.logger.warn(`Could not import user <${result.email}>: ${err.message}`)
      return { ...result, status: 'error', reason: 'failed' }
    }

    // -> After the account, and never allowed to undo it, as `POST /users` has it
    if (isInvited || options.sendWelcomeEmail) {
      try {
        await WIKI.models.users.sendWelcomeEmail({
          userId: id,
          siteId: options.siteId,
          invite: isInvited,
          req
        })
      } catch (err: any) {
        WIKI.logger.warn(`Welcome email for imported user ${id} failed: ${err.message}`)
        return { ...result, id, mailError: err.message }
      }
    }
    return { ...result, id }
  }

  /**
   * Carry out a plan row by row, stopping when the mail server does. The rows after that are left out of
   * what comes back, and nothing was written for them.
   */
  async *run(
    plans: UserImportPlan[],
    options: UserImportOptions,
    req: FastifyRequest
  ): AsyncGenerator<{ plan: UserImportPlan; result: UserImportResult }> {
    let mailFailures = 0
    for (const plan of plans) {
      const result = await this.apply(plan, options, req)
      yield { plan, result }
      if (result.status === 'created') {
        mailFailures = result.mailError ? mailFailures + 1 : 0
      }
      if (mailFailures >= MAX_MAIL_FAILURES) {
        return
      }
    }
  }
}

/** A row without the space around its values. The password is kept as given: a space may be part of it. */
function trimmed(row: UserImportRow): UserImportRow {
  return {
    email: row.email.trim().toLowerCase(),
    name: row.name?.trim(),
    password: row.password,
    groups: uniq((row.groups ?? []).map((name) => name.trim()).filter(Boolean)),
    location: row.location?.trim(),
    jobTitle: row.jobTitle?.trim(),
    pronouns: row.pronouns?.trim(),
    locale: row.locale?.trim(),
    timezone: row.timezone?.trim()
  }
}

export const usersImporter = new UsersImport()
