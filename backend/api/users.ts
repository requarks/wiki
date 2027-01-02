import { audit } from '../helpers/audit.ts'
import { CustomError, rethrowAsBadRequest } from '../helpers/common.ts'
import { detectImageMime, imageMimeTypes } from '../helpers/images.ts'
import { hasUserSession, requestUser, requestUserId } from '../helpers/requester.ts'
import {
  elevatedMembershipGuard,
  elevatedUserGuard,
  systemUserGuard
} from '../helpers/userGuards.ts'
import { LIST_USERS_PERMISSIONS } from '../models/groups.ts'
import { MAX_IMPORT_ROWS } from '../models/importUsers.ts'
import { USER_SORTS } from '../models/users.ts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { UserImportOptions, UserImportResult, UserImportRow } from '../models/importUsers.ts'
import type { UserPatch, UserProfilePatch, UserSort } from '../models/users.ts'

interface UserUpdateBody {
  name?: string
  email?: string
  handle?: string
  isActive?: boolean
  isVerified?: boolean
  meta?: Record<string, any>
  prefs?: Record<string, any>
  groups?: string[]
  auth?: Record<string, any>
}

/** How large an avatar upload may be, before any resizing. */
const avatarUploadLimit = 2 * 1024 * 1024

/**
 * The user the session belongs to, or null when the request is not from a logged in user.
 *
 * The `/profile` routes are session-authenticated rather than permission-gated: every logged in user
 * may read and change its own profile, and no permission expresses that. The ones a personal access
 * token may reach (`config.scope`) ask `requestUserId` instead; the rest — passwords, 2FA, passkeys,
 * the tokens themselves — stay on this, so that a token can never be used to take over the account it
 * belongs to, even if a route were opened to it by mistake.
 */
function sessionUserId(req: FastifyRequest): string | null {
  return req.session?.authenticated && req.session.user?.id ? req.session.user.id : null
}

/**
 * `sessionUserId` for the routes that change how the account signs in — its password, 2FA and
 * passkeys — which also refuse an account that has been deactivated.
 *
 * Deactivating ends the account's sessions, so a session should never get here for one. This is the
 * second lock on the door: a session that had somehow survived would otherwise be able to set a
 * password of its own choosing, ready for the day the account is reactivated.
 */
async function credentialUserId(req: FastifyRequest): Promise<string | null> {
  const userId = sessionUserId(req)
  if (!userId) {
    return null
  }
  const user = await WIKI.models.users.getById(userId)
  return user?.isActive ? userId : null
}

/**
 * Who is asking, as the interface needs to know it: the account on the session — or the one a
 * personal access token acts as — and the group-wide permissions it holds, or nothing at all for a
 * guest.
 *
 * Exported because `bootstrap` answers the same question as part of the one call an app load makes,
 * and two versions of "who is this" would be one too many.
 */
export function whoAmI(req: FastifyRequest): Record<string, any> {
  const user = requestUser(req)
  if (!user) {
    return { authenticated: false }
  }
  return {
    authenticated: true,
    ...user,
    /*
      The same list the route permission hook checks against — written onto the session at login from
      the groups the user belongs to. Nothing is added for the interface's benefit: a control it shows
      on a permission the session does not hold leads to a button that gets a 403 from the endpoint
      behind it.
    */
    permissions: req.apiKey?.permissions ?? req.session?.permissions ?? []
  }
}

/**
 * The profile fields an identity provider owns: who the person is, as the wiki displays them.
 * `allowProfileEditing` is what says whether they are the user's to change here.
 */
const IDENTITY_PROFILE_FIELDS = ['name', 'handle', 'location', 'jobTitle', 'pronouns'] as const

/**
 * The rest of the profile: how the wiki behaves for this one person.
 *
 * Never gated on `allowProfileEditing`, because no identity provider owns them — a time zone, a date
 * format, a colour-vision setting and the language to be written to in are properties of whoever is
 * reading, not of the account record an administrator is keeping authoritative. Turning profile
 * editing off to keep names in step with a directory must not take somebody's accessibility settings
 * away with it.
 */
const PERSONAL_PROFILE_FIELDS = [
  'locale',
  'timezone',
  'dateFormat',
  'timeFormat',
  'appearance',
  'cvd',
  'reduceMotion',
  'underlineLinks',
  'collapseHeaderOnScroll',
  'contentTextSize'
] as const

/**
 * Users API Routes
 */
async function routes(app: FastifyInstance) {
  // -> An avatar upload is the raw image rather than a multipart form: one file, no fields, and no
  //    dependency to add. Registered inside this plugin, so every other route keeps rejecting an
  //    image body outright.
  app.addContentTypeParser(
    [...imageMimeTypes],
    { parseAs: 'buffer', bodyLimit: avatarUploadLimit },
    (req, body, done) => {
      done(null, body)
    }
  )

  app.get<{
    Querystring: {
      page?: number
      limit?: number
      filter?: string
      assignableToGroupId?: string
      excludeSystem?: boolean
      isActive?: boolean
      sort?: UserSort
      descending?: boolean
    }
  }>(
    '/',
    {
      config: {
        permissions: ['read:users', 'manage:users']
      },
      schema: {
        summary: 'List all users',
        tags: ['Users'],
        querystring: {
          type: 'object',
          properties: {
            filter: {
              type: 'string',
              description: 'Matched against the user name and email, case-insensitively.',
              maxLength: 255
            },
            assignableToGroupId: {
              type: 'string',
              format: 'uuid',
              description:
                'Keep only the users that may be assigned to this group, i.e. omit its current members and any system user. Intended for pickers offering users to assign.'
            },
            excludeSystem: {
              type: 'boolean',
              default: false,
              description:
                'Omit system users (the guest account). Intended for pickers choosing an account to act as, which a system user cannot be.'
            },
            isActive: {
              type: 'boolean',
              description:
                'Keep only the active accounts, or only the inactive ones. Both when omitted.'
            },
            sort: {
              type: 'string',
              enum: [...USER_SORTS],
              default: 'name',
              description:
                'What the users are ordered by. Somebody who never logged in comes last by `lastLoginAt`, in either direction.'
            },
            descending: { type: 'boolean', default: false },
            page: { type: 'integer', minimum: 1, default: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 }
          }
        },
        response: {
          200: {
            description: 'List of Users',
            type: 'object',
            properties: {
              page: { type: 'integer' },
              limit: { type: 'integer' },
              total: { type: 'integer' },
              users: {
                type: 'array',
                items: { $ref: 'UserCore#' }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const page = req.query.page ?? 1
      const limit = req.query.limit ?? 20
      const { total, users } = await WIKI.models.users.getUsers({
        filter: req.query.filter ?? '',
        assignableToGroupId: req.query.assignableToGroupId ?? '',
        excludeSystem: req.query.excludeSystem ?? false,
        isActive: req.query.isActive,
        sort: req.query.sort,
        descending: req.query.descending,
        page,
        limit
      })
      return { page, limit, total, users }
    }
  )

  /**
   * LOOK UP USERS
   */
  app.get<{ Querystring: { query?: string; limit?: number } }>(
    '/lookup',
    {
      config: {
        permissions: LIST_USERS_PERMISSIONS
      },
      schema: {
        summary: 'Find users by name, for a picker',
        description:
          'Users whose display name contains the query, or whose handle starts with it — each with its id, name, handle and whether it has an avatar, and nothing else about the account. Never matched on the email, which this does not reveal.\n\nDisabled accounts and the guest account are never listed. `list:users` is the permission for exactly this, and the user permissions above it also answer it.',
        tags: ['Users'],
        querystring: {
          type: 'object',
          properties: {
            query: { type: 'string', maxLength: 255 },
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }
          }
        },
        response: {
          200: {
            description: 'Matching users, by name',
            type: 'array',
            items: { $ref: 'UserLookup#' }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.users.lookup({ query: req.query.query ?? '', limit: req.query.limit })
    }
  )

  /**
   * RECENT LOGINS
   */
  app.get<{ Querystring: { limit?: number } }>(
    '/recent-logins',
    {
      config: {
        // -> `access:admin`, not `read:users`: this answers a panel on the admin dashboard, which
        //    everyone who can open the admin area sees, and it is the same permission `system/info`
        //    fills the rest of that dashboard with. It is why the answer is identity plus a timestamp
        //    and nothing else -- the user list, and every account flag on it, still needs `read:users`.
        permissions: ['access:admin']
      },
      schema: {
        summary: 'List the most recent logins',
        description:
          'Who signed in last, most recent first. Accounts that have never logged in are left out rather than trailing the list, as are system accounts — nothing signs in as the guest.',
        tags: ['Users'],
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }
          }
        },
        response: {
          200: {
            description: 'The most recent logins, newest first',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string' },
                email: { type: 'string' },
                lastLoginAt: {
                  type: 'string',
                  format: 'date-time',
                  description: 'RFC 3339 Date Time'
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.users.getRecentLogins({ limit: req.query.limit ?? 10 })
    }
  )

  /**
   * NEWEST USERS
   */
  app.get<{ Querystring: { limit?: number } }>(
    '/newest',
    {
      config: {
        // -> `access:admin`, for the reason `recent-logins` gives: a dashboard panel, answered with
        //    identity plus a timestamp and nothing that needs `read:users`.
        permissions: ['access:admin']
      },
      schema: {
        summary: 'List the newest users',
        description:
          'The most recently created accounts, newest first. System accounts are left out — they come with the installation.',
        tags: ['Users'],
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 }
          }
        },
        response: {
          200: {
            description: 'The newest users, newest first',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string' },
                email: { type: 'string' },
                createdAt: {
                  type: 'string',
                  format: 'date-time',
                  description: 'RFC 3339 Date Time'
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      return WIKI.models.users.getNewestUsers({ limit: req.query.limit ?? 10 })
    }
  )

  app.get(
    '/whoami',
    {
      config: {
        maintenance: 'open',
        scope: 'profile'
      },
      schema: {
        summary: 'Get currently logged in user info',
        description:
          'Includes the group-wide permissions of the session, which is what the interface hides its own controls by. Permissions ON A PAGE are a different question, answered by `pages/userPermissions`.\n\nThe app itself gets this from `bootstrap` on load, together with the site and the flags; this endpoint is what asks again once a login or a logout has changed the answer.',
        tags: ['Users']
      }
    },
    async (req, reply) => {
      reply.preventCache()
      return whoAmI(req)
    }
  )

  /**
   * GET OWN PROFILE
   */
  app.get(
    '/profile',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: "Get the logged in user's own profile",
        description:
          'Returns the profile of the user the session belongs to, with the `meta` / `prefs` blobs flattened into plain fields.',
        tags: ['Users'],
        response: {
          200: {
            description: 'User profile',
            type: 'object',
            $ref: 'UserProfile#'
          }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      const profile = await WIKI.models.users.getProfile(userId)
      if (!profile) {
        // -> The session outlived the user it points at
        return reply.unauthorized()
      }
      return profile
    }
  )

  /**
   * UPDATE OWN PROFILE
   */
  app.put<{ Body: UserProfilePatch }>(
    '/profile',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: "Update the logged in user's own profile",
        description:
          'Updates any subset of the profile fields; omitted ones are left unchanged. The name, handle, location, job title and pronouns require profile editing to be allowed for the account (Administration → Authentication) and are refused otherwise; the language, time zone, date and time formats, appearance and accessibility settings are the user’s own and are always accepted. The email cannot be changed here, and neither can any field an administrator owns.',
        tags: ['Users'],
        body: {
          $ref: 'UserProfileUpdate#'
        },
        response: {
          200: {
            description: 'Profile updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              profile: {
                $ref: 'UserProfile#'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      // -> A bad time zone would break every date the user sees, and the list of valid zones is only
      //    known at runtime, so it cannot be expressed as a schema enum
      if (req.body.timezone !== undefined && req.body.timezone !== '') {
        if (!Intl.supportedValuesOf('timeZone').includes(req.body.timezone)) {
          throw new CustomError(
            'userProfileInvalidTimezone',
            `Not a recognized IANA time zone: ${req.body.timezone}`
          )
        }
      }

      const patch: UserProfilePatch = {}
      for (const key of [...IDENTITY_PROFILE_FIELDS, ...PERSONAL_PROFILE_FIELDS] as const) {
        if (req.body[key] !== undefined) {
          ;(patch as Record<string, any>)[key] = req.body[key]
        }
      }
      if (!WIKI.models.authentication.isAllowedForRequest('allowProfileEditing', req)) {
        const refused = IDENTITY_PROFILE_FIELDS.filter((key) => patch[key] !== undefined)
        if (refused.length > 0) {
          return reply.forbidden(
            `Profile editing is turned off for your account: ${refused.join(', ')} cannot be changed here.`
          )
        }
      }
      if (Object.keys(patch).length < 1) {
        throw new CustomError('userProfileEmpty', 'No profile fields provided to update.')
      }
      if (patch.name !== undefined && !/^[^<>"]+$/.test(patch.name)) {
        throw new CustomError('userProfileInvalidName', 'Invalid User Name')
      }

      const profile = await WIKI.models.users.updateProfile(userId, patch)
      if (!profile) {
        return reply.unauthorized()
      }

      // -> The session carries a copy of the name and the preferences, which `/whoami` serves on
      //    every page load. Left alone, it would hand back the pre-save values. A personal access
      //    token has no session copy to refresh: it reads the account afresh on every request.
      if (hasUserSession(req)) {
        req.session.user = {
          ...req.session.user!,
          name: profile.name,
          locale: profile.locale,
          timezone: profile.timezone,
          dateFormat: profile.dateFormat,
          timeFormat: profile.timeFormat,
          appearance: profile.appearance,
          cvd: profile.cvd,
          reduceMotion: profile.reduceMotion,
          underlineLinks: profile.underlineLinks,
          collapseHeaderOnScroll: profile.collapseHeaderOnScroll,
          contentTextSize: profile.contentTextSize
        }
      }

      // -> The fields that were touched, not the values: `patch` carries whatever the profile form
      //    sends, and a field added to it later should not start appearing in the log by itself
      await audit(req, 'profile', 'updateProfile', {
        changedFields: Object.keys(patch)
      })

      return {
        ok: true,
        message: 'Profile updated successfully.',
        profile
      }
    }
  )

  /**
   * UPLOAD OWN AVATAR
   */
  app.put(
    '/profile/avatar',
    {
      config: {
        scope: 'profile'
      },
      // -> Before the body is parsed, which buffers the whole image: refusing afterwards would let
      //    anybody make the server hold `avatarUploadLimit` per request only to be told no
      preParsing: async (req, reply, payload) => {
        if (!requestUserId(req)) {
          throw app.httpErrors.unauthorized()
        }
        if (!WIKI.models.authentication.isAllowedForRequest('allowProfileEditing', req)) {
          throw app.httpErrors.forbidden('Profile editing is turned off for your account.')
        }
        return payload
      },
      schema: {
        summary: "Replace the logged in user's own avatar",
        description: `The body is the raw image, not a multipart form — send the file itself with its \`Content-Type\`. At most ${avatarUploadLimit / 1024 / 1024} MB, and it must really be one of the accepted formats: the bytes are checked, not the declared type. Resized to a 180x180 JPEG when the Sharp extension is installed, which refuses an image that is damaged; otherwise stored as uploaded. Requires profile editing to be allowed for the account (Administration → Authentication).`,
        tags: ['Users'],
        consumes: [...imageMimeTypes],
        response: {
          200: {
            description: 'Avatar uploaded successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req) => {
      const userId = requestUserId(req)!

      const data = req.body
      if (!Buffer.isBuffer(data) || data.length < 1) {
        throw new CustomError('userAvatarEmpty', 'No image was sent.')
      }
      // -> The declared content type got the request this far; what the bytes actually are is what
      //    decides, since they are what gets stored and served back
      if (!detectImageMime(data)) {
        throw new CustomError(
          'userAvatarInvalidImage',
          'Not a PNG, JPEG, WebP or GIF image, whatever the request said it was.'
        )
      }

      await WIKI.models.users.setAvatar(userId, data)
      // -> The account menu reads `hasAvatar` off the session on every page load
      if (hasUserSession(req)) {
        req.session.user = { ...req.session.user!, hasAvatar: true }
      }

      await audit(req, 'profile', 'updateAvatar', {})

      return {
        ok: true,
        message: 'Avatar uploaded successfully.'
      }
    }
  )

  /**
   * CLEAR OWN AVATAR
   */
  app.delete(
    '/profile/avatar',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: "Remove the logged in user's own avatar",
        description:
          'Leaves the user to be rendered as a placeholder again. Succeeds even if there was no avatar to remove. Requires profile editing to be allowed for the account (Administration → Authentication).',
        tags: ['Users'],
        response: {
          200: {
            description: 'Avatar cleared successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      if (!WIKI.models.authentication.isAllowedForRequest('allowProfileEditing', req)) {
        return reply.forbidden('Profile editing is turned off for your account.')
      }

      await WIKI.models.users.clearAvatar(userId)
      if (hasUserSession(req)) {
        req.session.user = { ...req.session.user!, hasAvatar: false }
      }

      await audit(req, 'profile', 'deleteAvatar', {})

      return {
        ok: true,
        message: 'Avatar cleared successfully.'
      }
    }
  )

  /**
   * GET OWN GROUPS
   *
   * A user may see which groups it belongs to without holding `read:groups`, which would expose every
   * group on the instance.
   */
  app.get(
    '/profile/groups',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: 'Get the groups the logged in user belongs to',
        description:
          'Only the identity of each group. Reading what a group grants requires `read:groups`.',
        tags: ['Users'],
        response: {
          200: {
            description: 'Groups the user belongs to',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: {
                  type: 'string',
                  format: 'uuid'
                },
                name: {
                  type: 'string'
                }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      return WIKI.models.users.getUserGroups(userId)
    }
  )

  /**
   * GET OWN EDITOR SETTINGS
   *
   * Per-user and per-editor, e.g. whether the markdown editor opens with its preview pane showing.
   * Session-scoped like the rest of `/profile`, so it needs no permission of its own: a user can
   * only ever read its own.
   */
  app.get<{ Params: { editor: string } }>(
    '/profile/editor-settings/:editor',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: "Get the logged in user's settings for one editor",
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            editor: { type: 'string', description: 'Editor key, e.g. `markdown`' }
          },
          required: ['editor']
        },
        response: {
          200: {
            description: 'Editor settings. An object whose shape belongs to the editor.',
            type: 'object',
            additionalProperties: true
          }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      return WIKI.models.users.getEditorSettings(userId, req.params.editor)
    }
  )

  /**
   * UPDATE OWN EDITOR SETTINGS
   */
  app.put<{ Params: { editor: string }; Body: Record<string, any> }>(
    '/profile/editor-settings/:editor',
    {
      config: {
        scope: 'profile'
      },
      schema: {
        summary: "Update the logged in user's settings for one editor",
        description:
          "Replaces the settings for this editor. Other editors' settings, and every other preference, are left alone.",
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            editor: { type: 'string', description: 'Editor key, e.g. `markdown`' }
          },
          required: ['editor']
        },
        body: {
          type: 'object',
          additionalProperties: true
        },
        response: {
          200: {
            description: 'Editor settings updated successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              config: { type: 'object', additionalProperties: true }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = requestUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      const config = await WIKI.models.users.setEditorSettings(userId, req.params.editor, req.body)
      if (config === null) {
        // -> The session outlived the user it points at
        return reply.unauthorized()
      }

      await audit(req, 'profile', 'updateEditorSettings', { editor: req.params.editor })

      return { ok: true, config }
    }
  )

  /**
   * GET OWN AUTHENTICATION METHODS
   *
   * What the profile's authentication page is built from: the providers linked to the account and the
   * passkeys registered against it. Session-scoped like the rest of `/profile` — a user can only ever
   * see its own, and no permission expresses that.
   */
  app.get(
    '/profile/auth',
    {
      schema: {
        summary: "Get the logged in user's authentication methods",
        description:
          'The providers the account can be signed in with, plus its registered passkeys. Secrets are never included: each provider reports only whether a password is set, whether 2FA is active, and whether the user is allowed to turn it off.',
        tags: ['Users'],
        response: {
          200: {
            description: 'Authentication methods',
            type: 'object',
            properties: {
              authMethods: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    authId: { type: 'string', format: 'uuid' },
                    authName: { type: 'string' },
                    strategyKey: { type: 'string' },
                    strategyIcon: { type: 'string' },
                    config: {
                      type: 'object',
                      properties: {
                        isPasswordSet: { type: 'boolean' },
                        isTfaSetup: { type: 'boolean' },
                        isTfaRequired: {
                          type: 'boolean',
                          description:
                            'Either this user is flagged for 2FA or the strategy enforces it. Turning 2FA off is refused while this holds.'
                        },
                        isPasswordLoginEnabled: {
                          type: 'boolean',
                          description:
                            'False once password login has been turned off, by the user or by an administrator.'
                        },
                        canDisablePasswordLogin: {
                          type: 'boolean',
                          description:
                            'Whether the account has another way in — a passkey or another linked provider — and may therefore turn password login off.'
                        },
                        canChangePassword: {
                          type: 'boolean',
                          description:
                            'Whether this strategy lets a user change their own password here. False where an administrator has turned `allowPasswordChange` off, which does not stop a password change the wiki itself demands at sign-in.'
                        }
                      }
                    }
                  }
                }
              },
              passkeys: {
                type: 'array',
                items: { $ref: 'Passkey#' }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      reply.preventCache()
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      return {
        authMethods: await WIKI.models.users.getProfileAuthMethods(userId),
        passkeys: await WIKI.models.passkeys.list(userId)
      }
    }
  )

  /**
   * CHANGE OWN PASSWORD
   */
  app.put<{ Body: { strategyId: string; currentPassword: string; newPassword: string } }>(
    '/profile/password',
    {
      schema: {
        summary: "Change the logged in user's own password",
        description:
          'The current password has to be given, and is what authorizes the change. Only a provider that stores the password on this instance can be changed here, and only while its `allowPasswordChange` setting is on. Also clears any pending forced password change.',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['strategyId', 'currentPassword', 'newPassword'],
          properties: {
            strategyId: {
              type: 'string',
              format: 'uuid',
              description: 'The provider whose password is being changed.'
            },
            currentPassword: { type: 'string', minLength: 1, maxLength: 255 },
            newPassword: { type: 'string', minLength: 8, maxLength: 255 }
          }
        },
        response: {
          200: {
            description: 'Password changed successfully',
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
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      /*
        The strategy's own setting, not an instance-wide one: a wiki whose passwords are handed out
        by an administrator turns it off, and the strategy is where that is configured. It governs
        this route alone — a password change the wiki DEMANDS at sign-in (`mustChangePwd`) runs
        through the login continuation and is not somebody choosing to change their password.
      */
      const strategy = await WIKI.models.authentication.getStrategyById(req.body.strategyId)
      if (strategy?.config?.allowPasswordChange === false) {
        return reply.forbidden('This authentication strategy does not allow password changes.')
      }

      try {
        await WIKI.models.users.changeOwnPassword({
          userId,
          strategyId: req.body.strategyId,
          currentPassword: req.body.currentPassword,
          newPassword: req.body.newPassword,
          keepSessionId: req.session.sessionStoreId
        })
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }

      await audit(req, 'profile', 'changePassword', { strategyId: req.body.strategyId })

      return {
        ok: true,
        message: 'Password changed successfully.'
      }
    }
  )

  /**
   * TURN OWN PASSWORD LOGIN ON OR OFF
   */
  app.put<{ Body: { strategyId: string; isEnabled: boolean } }>(
    '/profile/password-login',
    {
      schema: {
        summary: "Turn password login on or off for the logged in user's own account",
        description:
          'The same restriction an administrator can apply from the admin area. Turning it off is refused unless the account has another way in — a registered passkey or another linked provider — so that a user cannot lock themselves out. The password itself is kept, so turning it back on restores it.',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['strategyId', 'isEnabled'],
          properties: {
            strategyId: {
              type: 'string',
              format: 'uuid',
              description:
                'The provider to change, which has to be one that stores a password here.'
            },
            isEnabled: { type: 'boolean' }
          }
        },
        response: {
          200: {
            description: 'Password login setting updated successfully',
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
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      try {
        await WIKI.models.users.setPasswordLoginEnabled({
          userId,
          strategyId: req.body.strategyId,
          isEnabled: req.body.isEnabled
        })
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }

      await audit(req, 'profile', 'togglePasswordLogin', {
        strategyId: req.body.strategyId,
        isEnabled: req.body.isEnabled
      })

      return {
        ok: true,
        message: req.body.isEnabled ? 'Password login enabled.' : 'Password login disabled.'
      }
    }
  )

  /**
   * START OWN 2FA SETUP
   *
   * Two steps, because the server cannot know the secret reached the user's authenticator until the
   * user proves it did: this hands out a QR code and a continuation token, and `PUT` activates the
   * secret once a code generated from it comes back.
   */
  app.post<{ Body: { strategyId: string } }>(
    '/profile/tfa',
    {
      schema: {
        summary: "Start setting up 2FA on the logged in user's account",
        description:
          'Generates a secret and returns the QR code to scan. The secret does nothing until a code produced by it is submitted to `PUT /users/profile/tfa` with the continuation token returned here. Starting again replaces a secret that was never activated.',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['strategyId'],
          properties: {
            strategyId: { type: 'string', format: 'uuid' }
          }
        },
        response: {
          200: {
            description: '2FA setup started',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              continuationToken: { type: 'string' },
              tfaQRImage: {
                type: 'string',
                description: 'The `otpauth://` URI as an SVG QR code, to be rendered as-is.'
              },
              tfaSecret: {
                type: 'string',
                description:
                  'The base32 secret the QR code encodes, for a user who would rather type it into an authenticator app than scan it. Returned only to the user setting 2FA up on their own account — here, and from the login flow that enforces it.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      // -> The site names the entry in the user's authenticator app, and is the one being browsed
      //    rather than one the client names: nothing else about this request is client-chosen either
      const site = req.hostname
        ? await WIKI.models.sites.getSiteByHostname({ hostname: req.hostname })
        : null

      try {
        const { continuationToken, tfaQRImage, tfaSecret } =
          await WIKI.models.users.startProfileTfaSetup({
            userId,
            strategyId: req.body.strategyId,
            siteId: site?.id
          })
        return {
          ok: true,
          continuationToken,
          tfaQRImage,
          tfaSecret
        }
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }
    }
  )

  /**
   * FINISH OWN 2FA SETUP
   */
  app.put<{ Body: { strategyId: string; continuationToken: string; securityCode: string } }>(
    '/profile/tfa',
    {
      schema: {
        summary: 'Activate the 2FA secret the logged in user just set up',
        description:
          'Checks a code from the user’s authenticator against the secret generated by `POST /users/profile/tfa`, and activates it. A wrong code can be retried a handful of times before the continuation token is discarded and the setup has to be started again.',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['strategyId', 'continuationToken', 'securityCode'],
          properties: {
            strategyId: { type: 'string', format: 'uuid' },
            continuationToken: { type: 'string', minLength: 1, maxLength: 255 },
            securityCode: {
              type: 'string',
              pattern: '^[0-9]{6}$',
              description: 'The six digits shown by the authenticator app.'
            }
          }
        },
        response: {
          200: {
            description: '2FA activated successfully',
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
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      try {
        await WIKI.models.users.confirmTfaSetup({
          userId,
          strategyId: req.body.strategyId,
          continuationToken: req.body.continuationToken,
          securityCode: req.body.securityCode
        })
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }

      await audit(req, 'profile', 'enableTfa', { strategyId: req.body.strategyId })

      return {
        ok: true,
        message: '2FA enabled successfully.'
      }
    }
  )

  /**
   * TURN OWN 2FA OFF
   */
  app.delete<{ Params: { strategyId: string } }>(
    '/profile/tfa/:strategyId',
    {
      schema: {
        summary: "Turn 2FA off on the logged in user's account",
        description:
          'Forgets the secret, so setting 2FA up again starts from a new one. Refused when the account is flagged for 2FA or the strategy enforces it — the next login would only ask for it again.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            strategyId: { type: 'string', format: 'uuid' }
          },
          required: ['strategyId']
        },
        response: {
          204: {
            description: '2FA turned off successfully'
          }
        }
      }
    },
    async (req, reply) => {
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      try {
        await WIKI.models.users.disableTfa(userId, req.params.strategyId)
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }

      await audit(req, 'profile', 'disableTfa', { strategyId: req.params.strategyId })

      return reply.code(204).send()
    }
  )

  /**
   * START REGISTERING A PASSKEY
   */
  app.post(
    '/profile/passkeys/challenge',
    {
      schema: {
        summary: 'Get the options for registering a new passkey',
        description:
          "Pass the result to the browser's WebAuthn API, then send what the authenticator produces to `POST /users/profile/passkeys`. The credential is bound to the hostname of this request, so a passkey registered on one site of a multi-site instance does not work on another.",
        tags: ['Users'],
        response: {
          200: {
            description: 'Registration options',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              registrationOptions: {
                type: 'object',
                additionalProperties: true,
                description: 'A WebAuthn `PublicKeyCredentialCreationOptions`, JSON-encoded.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      if (!WIKI.models.authentication.isAllowedForRequest('allowPasskeys', req)) {
        return reply.forbidden('Passkeys are turned off for your account.')
      }

      try {
        const { registrationOptions, pending } = await WIKI.models.passkeys.startRegistration({
          userId,
          hostname: req.hostname,
          origin: req.headers.origin
        })
        // -> Kept out of the client's hands: what the authenticator signs is only worth anything if the
        //    challenge it answers is one this server remembers issuing
        req.session.passkeyRegistration = pending
        return {
          ok: true,
          registrationOptions
        }
      } catch (err: any) {
        rethrowAsBadRequest(err)
      }
    }
  )

  /**
   * FINISH REGISTERING A PASSKEY
   */
  app.post<{ Body: { name: string; registrationResponse: Record<string, any> } }>(
    '/profile/passkeys',
    {
      schema: {
        summary: 'Register the passkey an authenticator just created',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['name', 'registrationResponse'],
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 255,
              description: 'What to call it in the list, e.g. the device it lives on.'
            },
            registrationResponse: {
              type: 'object',
              additionalProperties: true,
              description: "The browser's WebAuthn registration response, JSON-encoded."
            }
          }
        },
        response: {
          200: {
            description: 'Passkey registered successfully',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              passkey: { $ref: 'Passkey#' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }

      if (!WIKI.models.authentication.isAllowedForRequest('allowPasskeys', req)) {
        return reply.forbidden('Passkeys are turned off for your account.')
      }

      try {
        const passkey = await WIKI.models.passkeys.finalizeRegistration({
          userId,
          name: req.body.name,
          registrationResponse: req.body.registrationResponse as any,
          pending: req.session.passkeyRegistration
        })
        await audit(req, 'profile', 'registerPasskey', {
          passkeyId: passkey.id,
          name: passkey.name
        })

        return {
          ok: true,
          passkey
        }
      } catch (err: any) {
        rethrowAsBadRequest(err)
      } finally {
        // -> Spent either way: a rejected response does not get a second go at the same challenge
        req.session.passkeyRegistration = undefined
      }
    }
  )

  /**
   * REMOVE A PASSKEY
   */
  app.delete<{ Params: { passkeyId: string } }>(
    '/profile/passkeys/:passkeyId',
    {
      schema: {
        summary: 'Remove one of the logged in user’s passkeys',
        description:
          'Only this instance forgets it — the credential itself lives on the user’s device and has to be deleted there too. Every other session of the user is ended.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            passkeyId: {
              type: 'string',
              description: 'The credential ID, as listed by `GET /users/profile/auth`.'
            }
          },
          required: ['passkeyId']
        },
        response: {
          204: {
            description: 'Passkey removed successfully'
          }
        }
      }
    },
    async (req, reply) => {
      const userId = await credentialUserId(req)
      if (!userId) {
        return reply.unauthorized()
      }
      const isRemoved = await WIKI.models.passkeys.remove({
        userId,
        passkeyId: req.params.passkeyId,
        keepSessionId: req.session.sessionStoreId
      })
      if (!isRemoved) {
        return reply.notFound('You have no passkey with this ID.')
      }

      await audit(req, 'profile', 'deletePasskey', { passkeyId: req.params.passkeyId })

      return reply.code(204).send()
    }
  )

  /**
   * GET USER DEFAULTS
   *
   * Instance-wide, not per-site: stored as the `userDefaults` key of the settings table.
   */
  app.get(
    '/defaults',
    {
      config: {
        permissions: ['read:users', 'manage:users']
      },
      schema: {
        summary: 'Get the defaults applied to new users',
        tags: ['Users'],
        response: {
          200: {
            description: 'User defaults',
            type: 'object',
            $ref: 'UserDefaults#'
          }
        }
      }
    },
    async () => {
      return WIKI.config.userDefaults
    }
  )

  /**
   * UPDATE USER DEFAULTS
   */
  app.put<{ Body: { timezone?: string; dateFormat?: string; timeFormat?: string } }>(
    '/defaults',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: 'Update the defaults applied to new users',
        description:
          'These are instance-wide, not per-site. Existing users keep their own preferences.',
        tags: ['Users'],
        body: {
          $ref: 'UserDefaults#'
        },
        response: {
          200: {
            description: 'User defaults updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      // -> A bad time zone would break every date the affected users see, and the list of valid
      //    zones is only known at runtime, so it cannot be expressed as a schema enum
      if (req.body.timezone !== undefined && req.body.timezone !== '') {
        if (!Intl.supportedValuesOf('timeZone').includes(req.body.timezone)) {
          throw new CustomError(
            'userDefaultsInvalidTimezone',
            `Not a recognized IANA time zone: ${req.body.timezone}`
          )
        }
      }

      const patch: Record<string, any> = {}
      for (const key of ['timezone', 'dateFormat', 'timeFormat'] as const) {
        if (req.body[key] !== undefined) {
          patch[key] = req.body[key]
        }
      }
      if (Object.keys(patch).length < 1) {
        throw new CustomError('userDefaultsEmpty', 'No user defaults provided to update.')
      }

      const previousDefaults = WIKI.config.userDefaults
      WIKI.config.userDefaults = { ...previousDefaults, ...patch }

      if (!(await WIKI.configSvc.saveToDb(['userDefaults']))) {
        WIKI.config.userDefaults = previousDefaults
        return reply.internalServerError('Failed to save user defaults.')
      }

      await audit(req, 'admin', 'updateUserDefaults', { changedFields: Object.keys(patch) })

      return {
        ok: true,
        message: 'User defaults updated successfully.'
      }
    }
  )

  /**
   * PUBLIC USER PROFILE
   */
  app.get<{ Params: { userId: string } }>(
    '/:userId/profile',
    {
      config: {
        scope: 'profile'
      },
      /*
        No route-level permissions: this is the public profile page, readable by whoever can read the
        wiki — the same reach an avatar already has under `/_user/<id>/avatar`, and for the same reason.
        A page names its author, so a reader who can open the page can look them up.

        Nothing here enumerates users either: the ID has to be known, and `GET /users` — which is what
        turns a wiki into a list of names and addresses — still wants `read:users`.
      */
      schema: {
        summary: 'Get a user public profile',
        description:
          'What a user chose to say about themselves, plus when they were last here. Answers 404 for a system account — the guest an anonymous reader is, and the account content nobody authored is attributed to, are not people and have no profile.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        response: {
          200: {
            description: 'Public user profile',
            type: 'object',
            $ref: 'PublicUserProfile#'
          }
        }
      }
    },
    async (req, reply) => {
      const profile = await WIKI.models.users.getPublicProfile(req.params.userId)
      if (!profile) {
        return reply.notFound('User does not exist.')
      }
      return profile
    }
  )

  /**
   * GET USER
   */
  app.get<{ Params: { userId: string } }>(
    '/:userId',
    {
      config: {
        permissions: ['read:users', 'manage:users']
      },
      schema: {
        summary: 'Get user info',
        description:
          'Returns the user with its group membership and linked authentication providers.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        response: {
          200: {
            description: 'User info',
            type: 'object',
            $ref: 'User#'
          }
        }
      }
    },
    async (req, reply) => {
      const user = await WIKI.models.users.getUserDetail(req.params.userId)
      if (!user) {
        return reply.notFound('User does not exist.')
      }
      return user
    }
  )

  /**
   * CREATE USER
   */
  app.post<{
    Body: {
      name: string
      email: string
      password: string
      groups?: string[]
      mustChangePassword?: boolean
      sendWelcomeEmail?: boolean
      sendWelcomeEmailFromSiteId?: string
    }
  }>(
    '/',
    {
      config: {
        /*
          `write:users` is the rung that may bring an account into existence without being trusted
          with the ones that already exist: every route that CHANGES a user keeps asking for
          `manage:users`. (`create:users` stood here and matched nobody -- it was not a name the
          group editor offered, and nothing validates one that is not.)
        */
        permissions: ['write:users', 'manage:users']
      },
      schema: {
        summary: 'Create a new user',
        description:
          'Creates a user authenticated against the local strategy. With `sendWelcomeEmail` the new address is told the account exists and where to sign in — the account is created either way, so a mail that could not be sent is reported in the reply rather than failing the request.',
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['name', 'email', 'password'],
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 255
            },
            email: {
              type: 'string',
              format: 'email',
              maxLength: 255
            },
            password: {
              type: 'string',
              minLength: 8,
              maxLength: 255
            },
            groups: {
              type: 'array',
              items: {
                type: 'string',
                format: 'uuid'
              }
            },
            mustChangePassword: {
              type: 'boolean',
              default: false
            },
            sendWelcomeEmail: {
              type: 'boolean',
              default: false
            },
            sendWelcomeEmailFromSiteId: {
              type: 'string',
              format: 'uuid'
            }
          },
          examples: [
            {
              name: 'Jane Doe',
              email: 'jane@example.com',
              password: 'a-long-password',
              groups: []
            }
          ]
        },
        response: {
          200: {
            description: 'User created successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              },
              id: {
                type: 'string',
                format: 'uuid'
              },
              welcomeEmailError: {
                type: 'string',
                description:
                  'Only when `sendWelcomeEmail` was asked for and the mail server refused it — what it said. The account was still created.'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (!/^[^<>"]+$/.test(req.body.name)) {
        throw new CustomError('userCreateInvalidName', 'Invalid User Name')
      }
      // -> Any free address is accepted, a directory user's included, password and all: intended,
      //    see the SECURITY NOTE in `users.loginWithProvider`
      if (await WIKI.models.users.getByEmail(req.body.email.toLowerCase())) {
        throw new CustomError('userCreateDuplicateEmail', 'A user with this email already exists.')
      }
      if (req.body.sendWelcomeEmail && !WIKI.models.mail.isConfigured) {
        throw new CustomError(
          'userCreateWelcomeEmailUnavailable',
          'No SMTP server is configured, so no welcome email can be sent.'
        )
      }

      /*
        Which groups a new account may be born into. Creating a user and putting them in a group that
        administers the wiki is the same act as promoting an existing one, so it meets the same
        refusal -- otherwise the way around every guard below would be to make a second account
        instead of editing the first. Asked of `write:users` and `manage:users` alike: neither is
        trusted to decide who administers the instance, which is `manage:system`'s to give.

        The ids are taken in the database's spelling from here on, so that what is checked, written
        and audited is the same group -- see `groups.resolveGroupIds`.
      */
      req.body.groups = await WIKI.models.groups.resolveGroupIds(req.body.groups ?? [])
      const elevatedRefusal = await elevatedMembershipGuard(req, [], req.body.groups)
      if (elevatedRefusal) {
        throw elevatedRefusal
      }

      try {
        const id = await WIKI.models.users.createUser({
          name: req.body.name,
          email: req.body.email,
          password: req.body.password,
          groups: req.body.groups ?? [],
          mustChangePassword: req.body.mustChangePassword ?? false
        })
        /*
          After the account, and never allowed to undo it: an administrator asked for a user and got
          one, and a mail server that would not take the message does not change that. The failure is
          reported in the same reply instead, since the button that sends it again is one screen away.
        */
        if (req.body.sendWelcomeEmail) {
          try {
            await WIKI.models.users.sendWelcomeEmail({
              userId: id,
              siteId: req.body.sendWelcomeEmailFromSiteId,
              req
            })
          } catch (err: any) {
            WIKI.logger.warn(`Welcome email for new user ${id} failed: ${err.message}`)
            await audit(req, 'admin', 'createUser', {
              targetUserId: id,
              name: req.body.name,
              email: req.body.email,
              groups: req.body.groups ?? [],
              welcomeEmailSent: false
            })
            return {
              ok: true,
              message: 'User created successfully.',
              id,
              welcomeEmailError: err.message
            }
          }
        }

        // -> Who the account is for, and which groups it was put in — never the password it was
        //    given, which is the one thing about a new account that must not be recoverable from here
        await audit(req, 'admin', 'createUser', {
          targetUserId: id,
          name: req.body.name,
          email: req.body.email,
          groups: req.body.groups ?? [],
          welcomeEmailSent: Boolean(req.body.sendWelcomeEmail)
        })

        return {
          ok: true,
          message: 'User created successfully.',
          id
        }
      } catch (err: any) {
        WIKI.logger.warn(err)
        return reply.internalServerError()
      }
    }
  )

  /**
   * IMPORT USERS
   */
  app.post<{
    Body: Partial<UserImportOptions> & { users: UserImportRow[]; dryRun?: boolean }
  }>(
    '/import',
    {
      config: {
        // -> Every import takes this, for the reason `api/import.ts` gives: it puts accounts into groups
        permissions: ['manage:system']
      },
      schema: {
        summary: 'Create several users at once',
        description: `Creates up to ${MAX_IMPORT_ROWS} accounts, answering with what became of each in the order given. A row that cannot be imported is reported and the others go ahead. With \`dryRun\`, nothing is written and the answer says what would happen.\n\nAn address that already has an account is never changed, except that \`existing: addGroups\` adds it to the groups. Sending the same rows again is therefore safe.\n\nWhen several emails in a row cannot be sent, the import stops and \`isHalted\` is true: the rows missing from \`results\` were not imported.`,
        tags: ['Users'],
        body: {
          type: 'object',
          required: ['users'],
          properties: {
            users: {
              type: 'array',
              minItems: 1,
              maxItems: MAX_IMPORT_ROWS,
              items: {
                type: 'object',
                required: ['email'],
                properties: {
                  email: { type: 'string' },
                  name: {
                    type: 'string',
                    description: 'What precedes the `@` of the address when left out.'
                  },
                  password: { type: 'string' },
                  groups: {
                    type: 'array',
                    items: { type: 'string' },
                    description:
                      'Group names, matched ignoring case, on top of the groups everybody is put into. A name no group has is an error.'
                  },
                  location: { type: 'string' },
                  jobTitle: { type: 'string' },
                  pronouns: { type: 'string' },
                  locale: { type: 'string', description: 'The language to write to them in.' },
                  timezone: { type: 'string', description: 'An IANA time zone.' }
                }
              }
            },
            dryRun: { type: 'boolean', default: false },
            groups: {
              type: 'array',
              items: { type: 'string', format: 'uuid' },
              default: [],
              description: 'The groups everybody is put into.'
            },
            withoutPassword: {
              type: 'string',
              enum: ['invite', 'none'],
              default: 'none',
              description:
                'What a user whose row has no password gets: `invite` emails them a link to choose one, valid for 7 days; `none` leaves the account without one, to be signed in to through an identity provider using the same address.'
            },
            mustChangePassword: { type: 'boolean', default: false },
            tfaRequired: { type: 'boolean', default: false },
            sendWelcomeEmail: {
              type: 'boolean',
              default: false,
              description: 'Tell those who are not invited that their account exists.'
            },
            existing: { type: 'string', enum: ['skip', 'addGroups'], default: 'skip' },
            siteId: {
              type: 'string',
              format: 'uuid',
              description: 'The site the emails are about. Required when any may be sent.'
            }
          },
          examples: [
            {
              users: [{ email: 'jane@example.com', name: 'Jane Doe', groups: ['Editors'] }],
              withoutPassword: 'none',
              dryRun: true
            }
          ]
        },
        response: {
          200: {
            description: 'What became of each row',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              isHalted: { type: 'boolean' },
              results: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', enum: ['created', 'updated', 'skipped', 'error'] },
                    email: { type: 'string' },
                    name: { type: 'string' },
                    id: { type: 'string', format: 'uuid' },
                    reason: { type: 'string', description: 'Why it was skipped or failed.' },
                    detail: { type: 'string', description: 'What the reason is about.' },
                    mailError: {
                      type: 'string',
                      description: 'What the mail server said. The account was still created.'
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const options: UserImportOptions = {
        groups: req.body.groups ?? [],
        withoutPassword: req.body.withoutPassword ?? 'none',
        mustChangePassword: req.body.mustChangePassword ?? false,
        tfaRequired: req.body.tfaRequired ?? false,
        sendWelcomeEmail: req.body.sendWelcomeEmail ?? false,
        existing: req.body.existing ?? 'skip',
        siteId: req.body.siteId
      }
      await WIKI.models.usersImporter.assertOptions(options, req.protocol)
      const plans = await WIKI.models.usersImporter.plan(req.body.users, options)

      // -> Adding is all an import does to a membership, so what it adds is all there is to ask about
      const elevatedRefusal = await elevatedMembershipGuard(
        req,
        [],
        [...new Set(plans.flatMap((plan) => plan.addedGroupIds))]
      )
      if (elevatedRefusal) {
        throw elevatedRefusal
      }
      if (req.body.dryRun) {
        return { ok: true, isHalted: false, results: plans.map((plan) => plan.result) }
      }

      const results: UserImportResult[] = []
      for await (const { plan, result } of WIKI.models.usersImporter.run(plans, options, req)) {
        results.push(result)
        // -> One entry an account, under the actions doing it by hand is recorded as
        if (result.status === 'created') {
          const isMailed =
            options.sendWelcomeEmail || (!plan.row.password && options.withoutPassword === 'invite')
          await audit(req, 'admin', 'createUser', {
            targetUserId: result.id,
            name: result.name,
            email: result.email,
            groups: plan.groupIds,
            welcomeEmailSent: isMailed && !result.mailError,
            isImport: true
          })
        } else if (result.status === 'updated') {
          await audit(req, 'admin', 'updateUser', {
            targetUserId: result.id,
            targetName: result.name,
            targetEmail: result.email,
            changedFields: ['groups'],
            groups: plan.groupIds,
            isImport: true
          })
        }
      }
      return { ok: true, isHalted: results.length < plans.length, results }
    }
  )

  /**
   * UPDATE USER
   */
  app.put<{ Params: { userId: string }; Body: UserUpdateBody }>(
    '/:userId',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: 'Update a user',
        description:
          'Updates any subset of the user fields. Omitted fields are left unchanged. Passing `groups` replaces the group membership entirely — except for system users (the guest account), whose membership is fixed. The account the caller is signed in as cannot be deactivated.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        body: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 255
            },
            email: {
              type: 'string',
              format: 'email',
              maxLength: 255
            },
            handle: {
              type: 'string',
              maxLength: 32,
              pattern: '^$|^[A-Za-z0-9_-]{3,32}$',
              description:
                'The name the user is mentioned by in comments, without the `@`. Unique across the wiki, case-insensitively; an empty string takes it off. 409 if somebody else already has it.'
            },
            isActive: {
              type: 'boolean'
            },
            isVerified: {
              type: 'boolean'
            },
            meta: {
              type: 'object',
              additionalProperties: true
            },
            prefs: {
              type: 'object',
              additionalProperties: true
            },
            groups: {
              type: 'array',
              items: {
                type: 'string',
                format: 'uuid'
              }
            },
            auth: {
              type: 'object',
              description:
                'Local-strategy flags: `mustChangePwd`, `restrictLogin`, `tfaRequired`. Secrets cannot be set here — use the password endpoint.',
              properties: {
                mustChangePwd: {
                  type: 'boolean'
                },
                restrictLogin: {
                  type: 'boolean'
                },
                tfaRequired: {
                  type: 'boolean'
                }
              }
            }
          }
        },
        response: {
          200: {
            description: 'User updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const user = await WIKI.models.users.getById(req.params.userId)
      if (!user) {
        return reply.notFound('User does not exist.')
      }

      const systemUserRefusal = await systemUserGuard(req, user.id)
      if (systemUserRefusal) {
        throw systemUserRefusal
      }

      // -> Collect only the fields actually provided
      const patch: UserPatch = {}
      for (const key of ['name', 'email', 'isActive', 'isVerified', 'meta', 'prefs'] as const) {
        if (req.body[key] !== undefined) {
          ;(patch as Record<string, any>)[key] = req.body[key]
        }
      }
      if (req.body.handle !== undefined) {
        patch.handle = WIKI.models.users.handleToStore(req.body.handle)
      }

      if (
        Object.keys(patch).length < 1 &&
        req.body.groups === undefined &&
        req.body.auth === undefined
      ) {
        throw new CustomError('userUpdateEmpty', 'No user fields provided to update.')
      }

      // -> Only a name that changes: one a provider or an import supplied may hold these already, and
      //    the user editor sends it back along with everything else on every save
      if (patch.name !== undefined && patch.name !== user.name && !/^[^<>"]+$/.test(patch.name)) {
        throw new CustomError('userUpdateInvalidName', 'Invalid User Name')
      }

      /*
        The changes that hand an account over or shut it out: its email (where a reset link lands,
        and what a provider login is matched on), whether it may sign in at all, and its local login
        flags, among them whether it must use 2FA. On an account that administers the wiki those are
        `manage:system`'s alone -- see `elevatedUserGuard`. Compared rather than refused when
        present, because the user editor sends the whole user back on every save.

        What compares equal is then left out of the write, not written again: the guard was not asked
        about it, and an account disabled since it was read here would be enabled by a request that
        was only ever allowed because it changed nothing.
      */
      if (patch.email?.toLowerCase() === user.email.toLowerCase()) {
        delete patch.email
      }
      for (const key of ['isActive', 'isVerified'] as const) {
        if (patch[key] === user[key]) {
          delete patch[key]
        }
      }

      // -> Nor your own account, for the same reason it cannot be deleted: it would end the session
      //    making the request, with nothing left to undo it with
      if (patch.isActive === false && user.id === sessionUserId(req)) {
        return reply.conflict('You cannot deactivate your own account. Another administrator can.')
      }
      const localAuth = ((user.auth ?? {}) as Record<string, any>)[
        WIKI.data.systemIds.localAuthId
      ] as Record<string, any> | undefined
      const authFlags: Record<string, boolean> = {}
      for (const key of ['mustChangePwd', 'restrictLogin', 'tfaRequired'] as const) {
        const value = req.body.auth?.[key]
        if (localAuth && value !== undefined && Boolean(value) !== Boolean(localAuth[key])) {
          authFlags[key] = Boolean(value)
        }
      }
      const hasAuthFlags = Object.keys(authFlags).length > 0
      const takeover =
        patch.email !== undefined ||
        patch.isActive !== undefined ||
        patch.isVerified !== undefined ||
        hasAuthFlags
      if (takeover) {
        const elevatedUserRefusal = await elevatedUserGuard(
          req,
          user.id,
          'change their email, sign-in status or login settings'
        )
        if (elevatedUserRefusal) {
          throw elevatedUserRefusal
        }
      }

      // -> Email is unique, so a clash needs a clearer answer than a constraint violation
      if (patch.email) {
        if (await WIKI.models.users.getByEmail(patch.email.toLowerCase())) {
          throw new CustomError(
            'userUpdateDuplicateEmail',
            'A user with this email already exists.'
          )
        }
      }

      // -> Group membership is replaced wholesale here, which would otherwise be a way around the
      //    guards on the groups endpoint. Read once: what the guards allow is a change FROM this list,
      //    and that change is all that is written -- see `users.setUserGroups`.
      let currentGroups: string[] = []
      if (req.body.groups !== undefined) {
        currentGroups = await WIKI.models.users.getUserGroupIds(req.params.userId)
        // -> In the database's spelling from here on, so that every comparison below -- the guest
        //    account's, the elevated groups', the root admin group's -- is about the group the write
        //    will land in, not the string the request sent. See `groups.resolveGroupIds`.
        req.body.groups = await WIKI.models.groups.resolveGroupIds(req.body.groups)

        // -> The guest account must stay in the guests group and nowhere else. Resending the
        //    membership unchanged is allowed, so that saving another field is not blocked.
        if (user.isSystem) {
          const requested = req.body.groups
          const unchanged =
            currentGroups.length === requested.length &&
            currentGroups.every((id) => requested.includes(id))
          if (!unchanged) {
            return reply.conflict('Cannot change the group membership of a system user.')
          }
        }

        /*
          Moving somebody in or out of a group that administers the wiki, which `manage:users` may
          not do in either direction: adding hands them whatever that group can reach, and removing
          takes it from a real administrator. Both are checked -- an earlier version looked only at
          additions, on the grounds that `systemUserGuard` above had already refused anyone already
          inside such a group, which is true of `manage:system` and not of the rest of
          `ELEVATED_PERMISSIONS`: a user in a `manage:groups` group is not system-protected, so
          nothing else would have stopped them being quietly taken out of it.

          Groups this request leaves alone are not consulted, so a save that only renames the user
          still goes through whatever they belong to.
        */
        const elevatedRefusal = await elevatedMembershipGuard(req, currentGroups, req.body.groups)
        if (elevatedRefusal) {
          throw elevatedRefusal
        }

        const rootAdminGroupId = WIKI.config.auth.rootAdminGroupId
        const wasRootAdmin = await WIKI.models.groups.isUserInGroup(
          rootAdminGroupId,
          req.params.userId
        )
        if (wasRootAdmin && !req.body.groups.includes(rootAdminGroupId)) {
          if ((await WIKI.models.groups.countUsersInGroup(rootAdminGroupId)) <= 1) {
            return reply.conflict('Cannot remove the last user from the root administrators group.')
          }
        }
      }

      try {
        if (Object.keys(patch).length > 0) {
          await WIKI.models.users.updateUser(req.params.userId, patch)
        }
        if (req.body.groups !== undefined) {
          await WIKI.models.users.setUserGroups(req.params.userId, req.body.groups, {
            req,
            from: currentGroups
          })
        }
        // -> Login refuses an inactive account, but nothing re-checks a session it already holds:
        //    without this, deactivating somebody leaves them signed in wherever they already were
        if (req.body.isActive === false) {
          await WIKI.models.sessions.clearSessionsFromUser(req.params.userId)
        }
        if (hasAuthFlags) {
          await WIKI.models.users.setUserAuthFlags(req.params.userId, authFlags)
        }

        // -> Group membership is listed because who is in which group IS the permission model, so a
        //    change to it is the one thing here worth being able to read back without a diff
        await audit(req, 'admin', 'updateUser', {
          targetUserId: user.id,
          targetName: user.name,
          targetEmail: user.email,
          changedFields: [
            ...Object.keys(patch),
            ...(req.body.groups !== undefined ? ['groups'] : []),
            ...(hasAuthFlags ? ['auth'] : [])
          ],
          ...(req.body.groups !== undefined ? { groups: req.body.groups } : {})
        })

        return {
          ok: true,
          message: 'User updated successfully.'
        }
      } catch (err: any) {
        // -> A handle already taken is the administrator's to fix, so it goes back as said
        if (err instanceof CustomError) {
          throw err
        }
        WIKI.logger.warn(err)
        return reply.internalServerError()
      }
    }
  )

  /**
   * SET USER PASSWORD
   */
  app.put<{
    Params: { userId: string }
    Body: { newPassword: string; mustChangePassword?: boolean }
  }>(
    '/:userId/password',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: "Set a user's password",
        description: 'Replaces the local-strategy password. Other linked providers are untouched.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        body: {
          type: 'object',
          required: ['newPassword'],
          properties: {
            newPassword: {
              type: 'string',
              minLength: 8,
              maxLength: 255
            },
            mustChangePassword: {
              type: 'boolean',
              default: false
            }
          }
        },
        response: {
          200: {
            description: 'Password updated successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const systemUserRefusal = await systemUserGuard(req, req.params.userId)
      if (systemUserRefusal) {
        throw systemUserRefusal
      }
      const elevatedUserRefusal = await elevatedUserGuard(
        req,
        req.params.userId,
        'set their password'
      )
      if (elevatedUserRefusal) {
        throw elevatedUserRefusal
      }

      const updated = await WIKI.models.users.setUserPassword({
        id: req.params.userId,
        newPassword: req.body.newPassword,
        mustChangePassword: req.body.mustChangePassword ?? false,
        // -> Every session the account holds is ended, bar the one doing this to its own account
        keepSessionId:
          sessionUserId(req) === req.params.userId ? req.session.sessionStoreId : undefined
      })
      if (!updated) {
        return reply.notFound('User does not exist.')
      }

      await audit(req, 'admin', 'resetUserPassword', {
        targetUserId: req.params.userId,
        mustChangePassword: req.body.mustChangePassword ?? false
      })

      return {
        ok: true,
        message: 'User password updated successfully.'
      }
    }
  )

  /**
   * RESET A USER'S 2FA
   */
  app.delete<{ Params: { userId: string } }>(
    '/:userId/tfa',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: "Reset a user's 2FA",
        description:
          'Forgets the 2FA secret under every authentication strategy, so the enrolled authenticator no longer works. Where 2FA is required — by the account, a group or the strategy — the next login asks the user to set it up again; otherwise they sign in without it. Sessions are not ended.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        response: {
          200: {
            description: '2FA reset successfully',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const systemUserRefusal = await systemUserGuard(req, req.params.userId)
      if (systemUserRefusal) {
        throw systemUserRefusal
      }
      const elevatedUserRefusal = await elevatedUserGuard(
        req,
        req.params.userId,
        'reset their two-factor authentication'
      )
      if (elevatedUserRefusal) {
        throw elevatedUserRefusal
      }

      const result = await WIKI.models.users.resetTfa(req.params.userId)
      if (!result) {
        return reply.notFound('User does not exist.')
      }

      await audit(req, 'admin', 'resetUserTfa', {
        targetUserId: req.params.userId,
        tfaDisabled: result.tfaDisabled
      })

      return {
        ok: true,
        message: 'User 2FA has been reset.'
      }
    }
  )

  /**
   * SEND A WELCOME EMAIL
   *
   * The same mail `POST /users` offers to send on create, available afterwards — for an account
   * created before mail was configured, or one whose owner never got the first one.
   */
  app.post<{ Params: { userId: string }; Body: { siteId?: string } }>(
    '/:userId/send-welcome-email',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: 'Send a welcome email to a user',
        description:
          "Tells the account's address that it exists and where to sign in. Carries no password and no confirmation link: an account an administrator created is verified already.",
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        body: {
          type: 'object',
          properties: {
            siteId: {
              type: 'string',
              format: 'uuid',
              description:
                'Which site to welcome them to, i.e. whose name and address the mail carries. Defaults to the one this request was addressed to.'
            }
          }
        },
        response: {
          200: {
            description: 'The welcome email was accepted by the mail server',
            type: 'object',
            properties: {
              ok: {
                type: 'boolean'
              },
              message: {
                type: 'string'
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (!WIKI.models.mail.isConfigured) {
        return reply.badRequest('No SMTP server is configured, so no welcome email can be sent.')
      }
      try {
        await WIKI.models.users.sendWelcomeEmail({
          userId: req.params.userId,
          siteId: req.body?.siteId,
          req
        })
        await audit(req, 'admin', 'sendWelcomeEmail', {
          targetUserId: req.params.userId,
          siteId: req.body?.siteId ?? null
        })

        return {
          ok: true,
          message: 'Welcome email sent successfully.'
        }
      } catch (err: any) {
        if (err.message === 'ERR_INVALID_USER') {
          return reply.notFound('User does not exist.')
        }
        WIKI.logger.warn(`Welcome email for user ${req.params.userId} failed: ${err.message}`)
        // -> The mail server's own words, as with the test mail: what is wrong is on its end
        return reply.badRequest(err.message)
      }
    }
  )

  app.delete<{ Params: { userId: string } }>(
    '/:userId',
    {
      config: {
        permissions: ['manage:users']
      },
      schema: {
        summary: 'Delete a user',
        description:
          'System users cannot be deleted, nor the account the caller is signed in as, nor the last user of the root administrators group. A user who has authored pages or assets cannot be deleted either — deactivate them, or reassign what they own.',
        tags: ['Users'],
        params: {
          type: 'object',
          properties: {
            userId: {
              type: 'string',
              format: 'uuid'
            }
          },
          required: ['userId']
        },
        response: {
          204: {
            description: 'User deleted successfully'
          }
        }
      }
    },
    async (req, reply) => {
      const user = await WIKI.models.users.getById(req.params.userId)
      if (!user) {
        return reply.notFound('User does not exist.')
      }

      const systemUserRefusal = await systemUserGuard(req, user.id)
      if (systemUserRefusal) {
        throw systemUserRefusal
      }

      // -> The guest account is the only system user, and anonymous access is resolved through it
      if (user.isSystem) {
        return reply.conflict('Cannot delete a system user.')
      }

      /*
        Not your own account, whatever permissions you hold: the request would end the session making
        it, and an administrator who did it by accident has nothing left to undo it with. Another
        administrator can — which is also the answer to an account that has to go and cannot ask.
      */
      if (user.id === sessionUserId(req)) {
        return reply.conflict('You cannot delete your own account. Another administrator can.')
      }

      // -> Deleting an administrator takes them out of every group at once, which is the membership
      //    change `elevatedMembershipGuard` keeps from anybody below `manage:system`
      const elevatedUserRefusal = await elevatedUserGuard(req, user.id, 'delete them')
      if (elevatedUserRefusal) {
        throw elevatedUserRefusal
      }

      // -> Emptying the root administrators group would lock everyone out of system management
      const rootAdminGroupId = WIKI.config.auth.rootAdminGroupId
      if (await WIKI.models.groups.isUserInGroup(rootAdminGroupId, user.id)) {
        if ((await WIKI.models.groups.countUsersInGroup(rootAdminGroupId)) <= 1) {
          return reply.conflict('Cannot delete the last user of the root administrators group.')
        }
      }

      try {
        await WIKI.models.users.deleteUser(user.id)

        /*
          The deleted account's own name and email are on `meta` rather than on `meta.actor`, which
          belongs to whoever pressed the button. This is also the entry that explains why every OTHER
          entry that user left behind now has a null `userId`.
        */
        await audit(req, 'admin', 'deleteUser', {
          targetUserId: user.id,
          targetName: user.name,
          targetEmail: user.email
        })

        return reply.code(204).send()
      } catch (err: any) {
        // -> Pages and assets reference users without a cascade, so a user who authored content
        //    cannot be removed. That is a conflict to report, not a server fault.
        if (err.cause?.code === '23503' || err.code === '23503') {
          return reply.conflict(
            'Cannot delete a user who still owns pages or assets. Reassign them first.'
          )
        }
        WIKI.logger.warn(err)
        return reply.internalServerError()
      }
    }
  )
}

export default routes
