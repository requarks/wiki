import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

import { describeInstanceKey } from '../core/dataRoomKeys.ts'
import { parseRange } from '../controllers/files.ts'
import { audit } from '../helpers/audit.ts'
import { CustomError, attachmentDisposition } from '../helpers/common.ts'
import { singleFileOf } from '../helpers/multipart.ts'
import {
  limitAuthAttempts,
  limitDataRoomPasswords,
  limitDataRoomChanges
} from '../helpers/rateLimit.ts'
import { requestUserId } from '../helpers/requester.ts'
import { ASSET_CSP } from '../models/assets.ts'
import {
  DATA_ROOM_ACTIVITY,
  DATA_ROOM_KEY_PATTERN,
  DATA_ROOM_ROLES,
  MAX_FILES,
  MAX_FILE_REQUEST_MINUTES,
  MAX_UPLOAD_TOKEN_MINUTES,
  MIN_PASS_PASSWORD_LENGTH,
  dataRoomNotFound,
  isMarkdownName,
  uploadTokenInvalid
} from '../models/dataRooms.ts'
import { LIST_GROUPS_PERMISSIONS, LIST_USERS_PERMISSIONS } from '../models/groups.ts'

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type {
  DataRoomMember,
  DataRoomPerson,
  DataRoomRequester,
  DataRoomRights,
  DataRoomRow,
  DataRoomUploadToken
} from '../models/dataRooms.ts'

/** Somebody in a room: the room, and what they may do there. */
interface RoomVisit {
  room: DataRoomRow
  requester: DataRoomRequester
  rights: DataRoomRights
  person: DataRoomPerson
}

/** Images and media a browser draws by itself, from an address in the page. Everything else is fetched. */
const INLINE_TYPE = /^(image|audio|video)\/[^+;]+$|^image\/svg\+xml$/i

/** The types a `Range` request is honoured for, as `/_files/` does: what a browser seeks in. */
const RANGE_TYPE = /^(?:(?:audio|video)\/[^+;]+|application\/pdf)$/i

/** The requester as `dataRooms.rightsFor` asks about it. Also what the sockets ask with. */
export function dataRoomRequester(req: FastifyRequest): DataRoomRequester {
  return {
    userId: requestUserId(req),
    actor: WIKI.models.groups.actorForRequest(req),
    guestIds: req.session?.dataRoomGuests ?? [],
    kind: req.apiKey ? 'key' : 'session'
  }
}

/**
 * The requester as their session is NOW rather than as the request read it, or null once it has ended:
 * logging out, being disabled and leaving a group all end one (`sessions.refreshAccess`). For what goes
 * on long after a request began, an upload and a socket.
 */
export async function currentDataRoomRequester(
  req: FastifyRequest
): Promise<DataRoomRequester | null> {
  const session = await WIKI.models.sessions.get(req.session.sessionStoreId)
  // -> All that `dataRoomRequester` reads of a request
  return session
    ? dataRoomRequester({ session, apiKey: req.apiKey } as unknown as FastifyRequest)
    : null
}

/**
 * The room a request names and what its sender may do there. Throws the one answer everybody else gets
 * (`dataRoomNotFound`), and 403 to somebody who is in the room but may not do this.
 */
async function visit(
  req: FastifyRequest,
  needs: 'read' | 'write' | 'manage',
  requester = dataRoomRequester(req)
): Promise<RoomVisit> {
  const { siteId, key } = req.params as { siteId: string; key: string }
  const room = await WIKI.models.dataRooms.getByKey(String(siteId), String(key))
  const rights = room ? await WIKI.models.dataRooms.rightsFor(room, requester) : null
  if (!room || !rights) {
    throw dataRoomNotFound()
  }
  if ((needs === 'write' && !rights.write) || (needs === 'manage' && !rights.manage)) {
    throw new CustomError(
      'dataRoomForbidden',
      needs === 'write'
        ? 'You can only view this data room.'
        : 'Only a manager of this data room can do this.',
      403
    )
  }
  const person = await WIKI.models.dataRooms.personFor(room, requester, rights)
  return { room, requester, rights, person }
}

/**
 * The room an upload token is for, and who files are added as with it. Throws the one answer for a
 * token that cannot be used (`uploadTokenInvalid`), regardless of what is wrong with it.
 *
 * What it may do is what whoever made it may do now. A request for files adds them as the external
 * person it was made to, and is counted by itself: whoever has that link must not be able to use up
 * the changes of whoever sent it.
 */
async function visitWithToken(req: FastifyRequest): Promise<{
  room: DataRoomRow
  token: DataRoomUploadToken
  rights: DataRoomRights
  person: DataRoomPerson
  countedAs: string
}> {
  const { siteId, key } = req.params as { siteId: string; key: string }
  const header = req.headers['x-upload-token']
  const room = await WIKI.models.dataRooms.getByKey(String(siteId), String(key))
  const token =
    room && typeof header === 'string'
      ? await WIKI.models.dataRooms.findUploadToken(room, header)
      : null
  const rights = token ? await WIKI.models.dataRooms.rightsFor(room!, token.maker) : null
  if (!room || !token || !rights?.write) {
    throw uploadTokenInvalid()
  }
  if (token.recipient) {
    return { room, token, rights, person: token.recipient, countedAs: token.id }
  }
  const person = await WIKI.models.dataRooms.personFor(room, token.maker, rights)
  return { room, token, rights, person, countedAs: rights.passId ?? person.id }
}

/**
 * Count a change against whoever is making it, and throw 429 once they have made too many. For the
 * link an external person came in by rather than for each of them: see `limitDataRoomChanges`.
 */
function countChange(
  reply: FastifyReply,
  { room, rights, person }: RoomVisit,
  rewrites = false
): Promise<void> {
  return limitDataRoomChanges(reply, room.id, rights.passId ?? person.id, rewrites)
}

/**
 * The name of a file being uploaded, from the `X-File-Name` header, or null when that is not one.
 *
 * In a header because the body is the file and nothing else, and never in the address: a query string
 * is written to every access log between the browser and here, and a file's name is encrypted wherever
 * the wiki itself keeps it. Percent-encoded, since a header takes no more than Latin-1.
 */
function uploadName(req: FastifyRequest): string | null {
  const header = req.headers['x-file-name']
  if (typeof header !== 'string') {
    return null
  }
  try {
    const name = decodeURIComponent(header)
    return name.length > 0 && name.length <= 1000 ? name : null
  } catch {
    return null
  }
}

/**
 * The policy an HTML file is served with. It is somebody else's document shown inside the wiki, so it
 * gets an origin of its own (`sandbox` without `allow-same-origin`), and may load what a report is
 * unreadable without -- styles, fonts, pictures -- from the file itself or anywhere over HTTPS.
 * Scripts only when the reader asked for them, for that one view. Nothing may be fetched, submitted,
 * opened or navigated to either way, so what a script can send out is only what is in the file.
 */
function htmlPolicy(withScripts: boolean): string {
  return [
    "default-src 'none'",
    'img-src https: data: blob:',
    "style-src 'unsafe-inline' https: data:",
    'font-src https: data:',
    'media-src https: data: blob:',
    ...(withScripts ? ["script-src 'unsafe-inline' https: data: blob:"] : []),
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    withScripts ? 'sandbox allow-scripts' : 'sandbox'
  ].join('; ')
}

const personSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['user', 'guest'] },
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    label: {
      type: ['string', 'null'],
      description:
        'For a guest, the label of the link they came in with: their name is whatever they typed, and this is what a manager wrote.'
    },
    via: {
      type: 'string',
      enum: ['mcp'],
      description:
        'Present when an AI assistant did it for them, through the MCP server. Whether the interface marks it is the `showAiBadge` flag on the site payload.'
    }
  }
}

const fileSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    kind: {
      type: 'string',
      enum: ['document', 'upload'],
      description: 'A markdown document edited live, or a file kept as it was uploaded.'
    },
    name: { type: 'string', description: 'Unique in the data room, regardless of case.' },
    mimeType: { type: 'string' },
    size: { type: 'integer', description: 'In bytes.' },
    sha256: { type: ['string', 'null'], description: 'Of an upload. Null for a document.' },
    addedBy: personSchema,
    changedBy: personSchema,
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' }
  }
}

const roleSchema = { type: 'string', enum: [...DATA_ROOM_ROLES] }
const passRoleSchema = { type: 'string', enum: ['viewer', 'editor'] }
const keySchema = { type: 'string', pattern: DATA_ROOM_KEY_PATTERN.source }
const expirySchema = {
  type: ['string', 'null'],
  format: 'date-time',
  description:
    'When the data room is deleted, no further than the site’s `maxLifetimeDays` from now. Null for never, where the site allows it.'
}

const uploadsSchema = {
  type: ['integer', 'null'],
  minimum: 1,
  maximum: MAX_FILES,
  description: 'How many files it adds. Null for any number, until it expires.'
}
const uploadsLeftSchema = {
  type: ['integer', 'null'],
  description: 'How many more files it adds. Null for any number.'
}

const okSchema = { type: 'object', properties: { ok: { type: 'boolean' } } }

const siteParams = {
  type: 'object',
  properties: { siteId: { type: 'string', format: 'uuid' } },
  required: ['siteId']
}
const roomParams = {
  type: 'object',
  properties: { ...siteParams.properties, key: keySchema },
  required: ['siteId', 'key']
}
const fileParams = {
  type: 'object',
  properties: { ...roomParams.properties, fileId: { type: 'string', format: 'uuid' } },
  required: ['siteId', 'key', 'fileId']
}

type SiteParams = { siteId: string }
type RoomParams = SiteParams & { key: string }
type FileParams = RoomParams & { fileId: string }

const NOT_A_MEMBER =
  'Answers 404 `dataRoomNotFound` for a data room that does not exist, one that has expired and one the caller is not in alike. API keys and personal access tokens are always answered that way.'

/** The access token kinds are refused on the administrators' routes too: a person looks at that list. */
function refuseAutomation(req: FastifyRequest, reply: FastifyReply): boolean {
  if (req.apiKey) {
    reply.forbidden('Data rooms cannot be managed with an API key.')
    return true
  }
  return false
}

/**
 * Data Rooms API Routes
 *
 * No route-level permissions but on the administrators' two: `write:datarooms` is a page rule whose
 * pattern is ignored, asked in the site's primary locale (`dataRooms.mayCreate`), and what anybody may
 * do in a room is up to the room (`dataRooms.rightsFor`, asked by `visit`). Editing a document is not a
 * route: it happens over `/_collab/:siteId/datarooms/:key/:fileId`.
 *
 * Nothing here is written to a log, and an audit entry names a room by its id: never by its key, its
 * name, or a file in it.
 */
async function routes(app: FastifyInstance) {
  // ----------------------------------------
  // Rooms
  // ----------------------------------------

  // -> `_access` is not 32 letters and digits, so no room can be taken for it
  app.get<{ Params: SiteParams }>(
    '/sites/:siteId/datarooms/_access',
    {
      schema: {
        summary: 'What the caller may do with data rooms',
        description:
          'Whether the site has data rooms, whether the caller may create one (`write:datarooms`, a page permission whose rule’s path is ignored, asked in the site’s primary locale), and what a new one may be. Being let into a data room is not decided here but by each room.',
        tags: ['Data Rooms'],
        params: siteParams,
        response: {
          200: {
            description: 'Data rooms access of the caller',
            type: 'object',
            properties: {
              enabled: {
                type: 'boolean',
                description:
                  'The site’s `features.dataRooms` switch, together with `features.collaborativeEditing`.'
              },
              canCreate: { type: 'boolean' },
              canListUsers: {
                type: 'boolean',
                description: 'Whether the caller may look users up, and so add them to a room.'
              },
              canListGroups: { type: 'boolean' },
              defaultLifetimeDays: { type: 'integer' },
              maxLifetimeDays: { type: 'integer' },
              allowNeverExpire: { type: 'boolean' }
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
      const requester = dataRoomRequester(req)
      const enabled = WIKI.models.dataRooms.isEnabled(siteId)
      const may = lookupRights(requester)
      const { defaultLifetimeDays, maxLifetimeDays, allowNeverExpire } =
        WIKI.models.dataRooms.settingsFor(siteId)
      return {
        enabled,
        canCreate: enabled && WIKI.models.dataRooms.mayCreate(requester, siteId),
        canListUsers: may.listUsers,
        canListGroups: may.listGroups,
        defaultLifetimeDays,
        maxLifetimeDays,
        allowNeverExpire
      }
    }
  )

  app.get<{ Params: SiteParams }>(
    '/sites/:siteId/datarooms',
    {
      schema: {
        summary: 'List the data rooms the caller is in',
        description:
          'The data rooms of the site a signed-in user created, was added to, or entered with a link that still stands, the most recently active first. Empty for anybody else.',
        tags: ['Data Rooms'],
        params: siteParams,
        response: {
          200: {
            description: 'Data rooms of the caller',
            type: 'array',
            items: {
              type: 'object',
              properties: {
                key: keySchema,
                name: {
                  type: ['string', 'null'],
                  description: 'Null when this server lacks the key to read it.'
                },
                role: roleSchema,
                createdAt: { type: 'string', format: 'date-time' },
                lastActivityAt: { type: 'string', format: 'date-time' },
                expiresAt: expirySchema
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { siteId } = req.params
      const requester = dataRoomRequester(req)
      return WIKI.models.dataRooms.isEnabled(siteId) && requester.kind === 'session'
        ? WIKI.models.dataRooms.listFor(requester, siteId)
        : []
    }
  )

  app.post<{ Params: SiteParams; Body: { name: string; expiresAt?: string | null } }>(
    '/sites/:siteId/datarooms',
    {
      schema: {
        summary: 'Create a data room',
        description:
          'Creates an empty data room, whose only member and manager is the caller. Its URL is `/p/<key>`, which is an address and opens nothing by itself.\n\nNeeds a signed-in account holding `write:datarooms`, and the site’s `features.dataRooms` switch.',
        tags: ['Data Rooms'],
        params: siteParams,
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            expiresAt: {
              ...expirySchema,
              description: `${expirySchema.description} The site’s default when absent.`
            }
          }
        },
        response: {
          200: {
            description: 'The data room was created',
            type: 'object',
            properties: { ok: { type: 'boolean' }, key: keySchema }
          }
        }
      }
    },
    async (req, reply) => {
      const { siteId } = req.params
      const requester = dataRoomRequester(req)
      if (!WIKI.models.dataRooms.isEnabled(siteId)) {
        return reply.forbidden('Data rooms are disabled on this site.')
      }
      if (!WIKI.models.dataRooms.mayCreate(requester, siteId)) {
        return reply.forbidden('You may not create data rooms on this site.')
      }
      const room = await WIKI.models.dataRooms.create({
        siteId,
        creator: {
          kind: 'user',
          id: requester.userId!,
          name: req.session.user!.name,
          label: null
        },
        name: req.body.name,
        expiresAt: req.body.expiresAt
      })
      await audit(req, 'page', 'createDataRoom', { dataRoomId: room.id, siteId })
      return { ok: true, key: room.key }
    }
  )

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key',
    {
      schema: {
        summary: 'Open a data room',
        description: `The data room with its files, and what the caller may do in it.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: {
          200: {
            description: 'The data room',
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              key: keySchema,
              name: { type: 'string' },
              role: roleSchema,
              canWrite: { type: 'boolean' },
              canManage: { type: 'boolean' },
              isGuest: {
                type: 'boolean',
                description: 'Whether the caller is here by a link, and so can leave.'
              },
              person: { ...personSchema, description: 'Who the caller is to the others.' },
              createdAt: { type: 'string', format: 'date-time' },
              lastActivityAt: { type: 'string', format: 'date-time' },
              expiresAt: expirySchema,
              startFileId: {
                type: ['string', 'null'],
                format: 'uuid',
                description: 'The file to show somebody who enters without a link to another one.'
              },
              allowAssistants: {
                type: 'boolean',
                description:
                  'Whether AI assistants may act here, through the MCP server, for those who are in the data room.'
              },
              assistantsAvailable: {
                type: 'boolean',
                description:
                  'Whether the wiki lets assistants reach data rooms at all. Without it, `allowAssistants` lets none in.'
              },
              size: { type: 'integer', description: 'What its files take up, in bytes.' },
              maxSize: { type: 'integer' },
              files: { type: 'array', items: fileSchema }
            }
          }
        }
      }
    },
    async (req) => {
      const { room, rights, person } = await visit(req, 'read')
      await WIKI.models.dataRooms.recordOpened(room, person, rights)
      return WIKI.models.dataRooms.describe(room, rights, person)
    }
  )

  app.patch<{
    Params: RoomParams
    Body: { name?: string; expiresAt?: string | null; allowAssistants?: boolean }
  }>(
    '/sites/:siteId/datarooms/:key',
    {
      schema: {
        summary: 'Change the name, expiry or settings of a data room',
        description: `For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          minProperties: 1,
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 120 },
            expiresAt: expirySchema,
            allowAssistants: {
              type: 'boolean',
              description:
                'Let AI assistants act here through the MCP server, each as somebody who is in the data room and with that person’s role.'
            }
          }
        },
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const { room, person } = await visit(req, 'manage')
      await WIKI.models.dataRooms.update(room, person, req.body)
      return { ok: true }
    }
  )

  app.delete<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key',
    {
      schema: {
        summary: 'Delete a data room',
        description: `Deletes it with everything in it, at once and for good. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const { room } = await visit(req, 'manage')
      await WIKI.models.dataRooms.delete(room.id)
      await audit(req, 'page', 'deleteDataRoom', { dataRoomId: room.id, siteId: room.siteId })
      return { ok: true }
    }
  )

  // ----------------------------------------
  // Coming in and leaving
  // ----------------------------------------

  app.post<{
    Params: RoomParams
    Body: { secret: string; password?: string; name?: string }
  }>(
    '/sites/:siteId/datarooms/:key/enter',
    {
      config: {
        // -> Reading the room, which a read-only site still allows
        maintenance: 'read'
      },
      // -> The request is the guess, as on the login
      onRequest: limitAuthAttempts,
      preHandler: limitDataRoomPasswords,
      schema: {
        summary: 'Enter a data room with a link',
        description:
          'Lets the session in, with what the link gives. `secret` is what follows the `#` in it.\n\nA link may ask for a password as well: without `password` the answer is then 400 `dataRoomPasswordRequired`, and with a wrong one 400 `dataRoomPasswordWrong`. Somebody without an account says who they are in `name`. Left out, the answer is 400 `dataRoomNameRequired`. Both are only said once the secret has proved right, so that a wrong one is known before anything is asked. A signed-in user enters under their account, and `name` is ignored.\n\nA wrong secret, an expired link and a data room that does not exist are all 404 `dataRoomNotFound`.',
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['secret'],
          properties: {
            secret: { type: 'string', minLength: 1, maxLength: 128 },
            password: { type: 'string', minLength: 1, maxLength: 255 },
            name: { type: 'string', maxLength: 60 }
          }
        },
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const requester = dataRoomRequester(req)
      const { guestId } = await WIKI.models.dataRooms.enter({
        siteId: req.params.siteId,
        key: req.params.key,
        requester,
        ...req.body
      })
      // -> An account is found by its own id, so only somebody without one needs the session to say
      if (!requester.userId && !requester.guestIds.includes(guestId)) {
        // -> A session is for one browser, and nobody is in this many rooms at once
        req.session.dataRoomGuests = [...requester.guestIds, guestId].slice(-100)
      }
      return { ok: true }
    }
  )

  app.post<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/leave',
    {
      config: { maintenance: 'read' },
      schema: {
        summary: 'Leave a data room entered with a link',
        description: `Gives up what the pass gave. The link still works for coming back. A membership is not given up this way.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const { room, requester } = await visit(req, 'read')
      await WIKI.models.dataRooms.leave(room, requester)
      return { ok: true }
    }
  )

  // ----------------------------------------
  // Sharing
  // ----------------------------------------

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/members',
    {
      schema: {
        summary: 'Who may enter a data room',
        description: `Its members, and the links and passwords made for others, never with their secret. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: {
          200: {
            description: 'Who may enter',
            type: 'object',
            properties: {
              members: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    kind: { type: 'string', enum: ['user', 'group'] },
                    id: { type: 'string', format: 'uuid' },
                    name: { type: 'string' },
                    handle: { type: 'string' },
                    hasAvatar: { type: 'boolean' },
                    isEverybody: {
                      type: 'boolean',
                      description: 'The Users group, which every account is added to.'
                    },
                    role: roleSchema
                  }
                }
              },
              passes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    creatorId: {
                      type: ['string', 'null'],
                      format: 'uuid',
                      description: 'Who made it, and so knows how to come in with it.'
                    },
                    hasPassword: { type: 'boolean' },
                    label: { type: 'string' },
                    role: passRoleSchema,
                    expiresAt: { type: ['string', 'null'], format: 'date-time' },
                    createdAt: { type: 'string', format: 'date-time' },
                    lastUsedAt: { type: ['string', 'null'], format: 'date-time' },
                    guests: {
                      type: 'array',
                      description: 'Who came in with it, the last seen first.',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          lastSeenAt: { type: 'string', format: 'date-time' }
                        }
                      }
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
      const { room } = await visit(req, 'manage')
      return WIKI.models.dataRooms.access(room)
    }
  )

  app.put<{ Params: RoomParams; Body: { members: DataRoomMember[] } }>(
    '/sites/:siteId/datarooms/:key/members',
    {
      schema: {
        summary: 'Change who is a member of a data room',
        description: `Replaces the list of members. At least one must be a manager, and only a user can be one. The Guests group is refused.\n\nAdding a user takes \`list:users\` or a permission above it, and adding a group \`list:groups\`: without them, 403 \`dataRoomLookupForbidden\`. Everybody connected is checked again at once. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          required: ['members'],
          additionalProperties: false,
          properties: {
            members: {
              type: 'array',
              minItems: 1,
              maxItems: 1000,
              items: {
                type: 'object',
                required: ['kind', 'id', 'role'],
                additionalProperties: false,
                properties: {
                  kind: { type: 'string', enum: ['user', 'group'] },
                  id: { type: 'string', format: 'uuid' },
                  role: roleSchema
                }
              }
            }
          }
        },
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const { room, person, requester } = await visit(req, 'manage')
      await WIKI.models.dataRooms.setMembers(
        room,
        person,
        req.body.members,
        lookupRights(requester)
      )
      await audit(req, 'page', 'shareDataRoom', { dataRoomId: room.id, siteId: room.siteId })
      return { ok: true }
    }
  )

  app.post<{
    Params: RoomParams
    Body: {
      label: string
      role: 'viewer' | 'editor'
      expiresAt?: string | null
      password?: string | null
    }
  }>(
    '/sites/:siteId/datarooms/:key/passes',
    {
      schema: {
        summary: 'Make a link into a data room',
        description: `For somebody who is not a member, without an account included. The answer holds the \`secret\`, which goes after \`/p/<key>#\`, and the password if there is one. Both are stored only as hashes and are never shown again. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          required: ['label', 'role'],
          additionalProperties: false,
          properties: {
            label: {
              type: 'string',
              minLength: 1,
              maxLength: 80,
              description: 'Who it is for. Shown next to the name of whoever comes in with it.'
            },
            role: passRoleSchema,
            expiresAt: { type: ['string', 'null'], format: 'date-time' },
            password: {
              type: ['string', 'null'],
              minLength: MIN_PASS_PASSWORD_LENGTH,
              maxLength: 255,
              description:
                'Asked for on top of the link. Null to have one generated, and absent for none.'
            }
          }
        },
        response: {
          200: {
            description: 'The pass was made',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              id: { type: 'string', format: 'uuid' },
              secret: { type: 'string' },
              password: { type: ['string', 'null'] }
            }
          }
        }
      }
    },
    async (req) => {
      const { room, person } = await visit(req, 'manage')
      const pass = await WIKI.models.dataRooms.createPass(room, person, req.body)
      await audit(req, 'page', 'shareDataRoom', { dataRoomId: room.id, siteId: room.siteId })
      return { ok: true, ...pass }
    }
  )

  app.delete<{ Params: RoomParams & { passId: string } }>(
    '/sites/:siteId/datarooms/:key/passes/:passId',
    {
      schema: {
        summary: 'Revoke a link',
        description: `Everybody who came in with it is out at once. For the managers of the data room.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: {
          type: 'object',
          properties: { ...roomParams.properties, passId: { type: 'string', format: 'uuid' } },
          required: ['siteId', 'key', 'passId']
        },
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      const { room, person } = await visit(req, 'manage')
      if (!(await WIKI.models.dataRooms.deletePass(room, person, req.params.passId))) {
        return reply.notFound('This link does not exist.')
      }
      await audit(req, 'page', 'shareDataRoom', { dataRoomId: room.id, siteId: room.siteId })
      return { ok: true }
    }
  )

  // ----------------------------------------
  // Files
  // ----------------------------------------

  app.put<{ Params: RoomParams; Body: { fileId: string | null } }>(
    '/sites/:siteId/datarooms/:key/start-page',
    {
      schema: {
        summary: 'Choose the start page of a data room',
        description: `The file shown to everybody who enters the data room without a link to another one: a markdown document or an HTML file, or null for none. For whoever may edit the room’s files. 400 \`dataRoomStartPageKind\` for any other kind of file.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          required: ['fileId'],
          additionalProperties: false,
          properties: { fileId: { type: ['string', 'null'], format: 'uuid' } }
        },
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor)
      await WIKI.models.dataRooms.setStartPage(visitor.room, visitor.person, req.body.fileId)
      return { ok: true }
    }
  )

  app.post<{
    Params: RoomParams
    Body: { uploads: number | null; minutes: number; overwrite: boolean }
  }>(
    '/sites/:siteId/datarooms/:key/upload-tokens',
    {
      schema: {
        summary: 'Make a token to upload to a data room from a command line',
        description: `For a file on a server. The answer holds the \`token\`, to be sent in the \`X-Upload-Token\` header of \`POST …/:key/upload\`. It is stored only as a hash and never shown again.\n\nThe token adds files as the caller, or replaces them where \`overwrite\` says so, and does nothing else. It stops working when it expires, once it has added as many files as it may, and as soon as the caller may not add files themselves any more. For whoever may edit the room’s files.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          required: ['uploads', 'minutes'],
          additionalProperties: false,
          properties: {
            uploads: uploadsSchema,
            minutes: {
              type: 'integer',
              minimum: 1,
              maximum: MAX_UPLOAD_TOKEN_MINUTES,
              description: 'How long it works for.'
            },
            overwrite: {
              type: 'boolean',
              default: false,
              description:
                'Whether a file of the same name is replaced, regardless of case. It keeps its ID, and what it said before can be restored for 24 hours. Otherwise the new one gets a number: `report-1.pdf`.'
            }
          }
        },
        response: {
          200: {
            description: 'The token was made',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              token: { type: 'string' },
              expiresAt: { type: 'string', format: 'date-time' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor)
      const { room, person, requester, rights } = visitor
      const made = await WIKI.models.dataRooms.createUploadToken(
        room,
        person,
        requester,
        rights,
        req.body
      )
      return { ok: true, ...made }
    }
  )

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/file-requests',
    {
      schema: {
        summary: 'List the requests for files of a data room',
        description: `Those that still work, never with what is in their link. A manager is shown all of them, and any other editor their own.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', description: 'Who the files are requested from.' },
                uploadsLeft: uploadsLeftSchema,
                expiresAt: { type: 'string', format: 'date-time' },
                createdAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { room, requester, rights } = await visit(req, 'write')
      return WIKI.models.dataRooms.listFileRequests(room, requester, rights)
    }
  )

  app.post<{
    Params: RoomParams
    Body: { name: string; uploads: number | null; minutes: number }
  }>(
    '/sites/:siteId/datarooms/:key/file-requests',
    {
      schema: {
        summary: 'Request files from somebody outside a data room',
        description: `Makes a link for somebody who is to add files and see nothing of the data room. The answer holds the \`token\`, which goes after \`/p/<key>/upload#\`. It is stored only as a hash and never shown again.\n\nFiles are added as an external person called \`name\`. The link stops working when it expires, once it has added as many files as it may, when it is revoked, and as soon as the caller may not add files themselves any more. For whoever may edit the room’s files.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        body: {
          type: 'object',
          required: ['name', 'uploads', 'minutes'],
          additionalProperties: false,
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 80,
              description: 'Who the files are requested from. Shown to them as well.'
            },
            uploads: uploadsSchema,
            minutes: {
              type: 'integer',
              minimum: 1,
              maximum: MAX_FILE_REQUEST_MINUTES,
              description: 'How long it works for.'
            }
          }
        },
        response: {
          200: {
            description: 'The request was made',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              token: { type: 'string' },
              expiresAt: { type: 'string', format: 'date-time' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor)
      const { room, person, requester, rights } = visitor
      const { name, uploads, minutes } = req.body
      const made = await WIKI.models.dataRooms.createUploadToken(room, person, requester, rights, {
        recipient: name,
        uploads,
        minutes
      })
      return { ok: true, ...made }
    }
  )

  app.delete<{ Params: RoomParams & { requestId: string } }>(
    '/sites/:siteId/datarooms/:key/file-requests/:requestId',
    {
      schema: {
        summary: 'Revoke a request for files',
        description: `Its link stops working at once. Files already added stay. A manager may revoke any, and any other editor their own.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: {
          type: 'object',
          properties: { ...roomParams.properties, requestId: { type: 'string', format: 'uuid' } },
          required: ['siteId', 'key', 'requestId']
        },
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor)
      const { room, person, requester, rights } = visitor
      const revoked = await WIKI.models.dataRooms.deleteFileRequest(
        room,
        person,
        requester,
        rights,
        req.params.requestId
      )
      return revoked ? { ok: true } : reply.notFound('This request does not exist.')
    }
  )

  app.patch<{ Params: FileParams; Body: { name: string } }>(
    '/sites/:siteId/datarooms/:key/files/:fileId',
    {
      schema: {
        summary: 'Rename a file in a data room',
        description: `Links and images in the room’s documents that point at the file by name are changed along. 409 \`dataRoomFileExists\` when another file has the name.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: fileParams,
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1, maxLength: 255 } }
        },
        response: {
          200: { type: 'object', properties: { ok: { type: 'boolean' }, file: fileSchema } }
        }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      // -> Every document of the room is read for what it says of the file
      await countChange(reply, visitor, true)
      const file = await WIKI.models.dataRooms.renameFile(
        visitor.room,
        visitor.person,
        req.params.fileId,
        req.body.name
      )
      return { ok: true, file }
    }
  )

  app.delete<{ Params: FileParams }>(
    '/sites/:siteId/datarooms/:key/files/:fileId',
    {
      schema: {
        summary: 'Delete a file from a data room',
        description: `At once and for good, its snapshots included.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: fileParams,
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor)
      const { room, person } = visitor
      if (!(await WIKI.models.dataRooms.deleteFile(room, person, req.params.fileId))) {
        return reply.notFound('This file does not exist.')
      }
      return { ok: true }
    }
  )

  app.get<{ Params: FileParams; Querystring: { download?: boolean; scripts?: boolean } }>(
    '/sites/:siteId/datarooms/:key/files/:fileId/content',
    {
      schema: {
        summary: 'Read a file of a data room',
        description: `The bytes of an upload, or the markdown of a document. Audio, video and PDF can be read in parts with \`Range\`. Never cached.\n\nImages, audio, video and HTML are served to be shown, and anything else to be saved. An HTML file is served sandboxed, in an origin of its own, and only into a frame of the wiki: opened by itself, it is a download.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: fileParams,
        querystring: {
          type: 'object',
          properties: {
            download: {
              type: 'boolean',
              description: 'Serve it to be saved, regardless of what it is.'
            },
            scripts: {
              type: 'boolean',
              description:
                'Let an HTML file run its scripts, still sandboxed. Only into a frame, and so only where the browser says what it is loading (`Sec-Fetch-Dest`), which takes HTTPS or localhost.'
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { room } = await visit(req, 'read')
      const file = await WIKI.models.dataRooms.getFile(room, req.params.fileId)
      if (!file) {
        return reply.notFound('This file does not exist.')
      }

      /*
        A page of somebody else's making must never be the whole of a tab whose address says it is the
        wiki. A browser says what it is loading in `Sec-Fetch-Dest`, but only over HTTPS (and on
        localhost), so its absence proves nothing and is let through.
      */
      const destination = req.headers['sec-fetch-dest']
      const isHtml =
        file.mimeType === 'text/html' &&
        !req.query.download &&
        (destination === undefined || destination === 'iframe')
      // -> An SVG is a page as well when it is opened by itself, and a picture only where one is wanted
      const isPage =
        file.mimeType === 'image/svg+xml' && ![undefined, 'image', 'empty'].includes(destination)
      const isInline = isHtml || (INLINE_TYPE.test(file.mimeType) && !isPage && !req.query.download)
      /*
        Scripts only where the browser has said that this is going into a frame. Without its word the
        file may as well be the whole of a tab, where `scripts` is whatever the link somebody was sent
        says: a page of somebody else's making, running under the wiki's address.
      */
      const withScripts = req.query.scripts === true && destination === 'iframe'

      reply.headers({
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
        'Content-Security-Policy': isHtml ? htmlPolicy(withScripts) : ASSET_CSP,
        // -> The wiki's own answer is DENY, which would keep the file out of the room's frame too
        'X-Frame-Options': isHtml ? 'SAMEORIGIN' : 'DENY'
      })
      if (!isInline) {
        reply.header('Content-Disposition', attachmentDisposition(file.name))
      }

      const rangeable = file.kind === 'upload' && RANGE_TYPE.test(file.mimeType)
      if (rangeable) {
        reply.header('Accept-Ranges', 'bytes')
      }
      const rangeHeader = rangeable ? req.headers.range : undefined
      const content = await WIKI.models.dataRooms.readContent(
        room,
        file,
        rangeHeader ? (size) => parseRange(rangeHeader, size) : undefined
      )
      if (content.range === false) {
        return reply.header('Content-Range', `bytes */${content.size}`).code(416).send()
      }
      if (content.range) {
        reply
          .code(206)
          .header(
            'Content-Range',
            `bytes ${content.range.start}-${content.range.end}/${content.size}`
          )
      }
      reply.header(
        'Content-Length',
        content.range ? content.range.end - content.range.start + 1 : content.size
      )
      /*
        What is served to be saved is bytes and nothing more: a browser asked to run a script ignores
        `Content-Disposition`, and one from this address is what the wiki's own policy trusts.
      */
      const inlineType = isInline ? file.mimeType : 'application/octet-stream'
      return reply
        .type(file.kind === 'document' ? 'text/markdown; charset=utf-8' : inlineType)
        .send(Buffer.isBuffer(content.body) ? content.body : Readable.from(content.body))
    }
  )

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/blocks',
    {
      schema: {
        summary: 'List the blocks a document in a data room may use',
        description:
          "What the browser sanitizes a document's render against. The site's own list, with the blocks that load from outside the wiki or show its pages marked as disabled. Answered to anybody in the room, external people included.",
        tags: ['Data Rooms'],
        params: roomParams,
        response: { 200: { type: 'array', items: { $ref: 'Block#' } } }
      }
    },
    async (req) => {
      const { room } = await visit(req, 'read')
      return WIKI.models.dataRooms.listBlocks(room)
    }
  )

  // ----------------------------------------
  // Recovery and activity
  // ----------------------------------------

  app.get<{ Params: FileParams }>(
    '/sites/:siteId/datarooms/:key/files/:fileId/snapshots',
    {
      schema: {
        summary: 'List the recovery copies of a file',
        description: `What a document said at some moments of the last 24 hours, and what an uploaded file was before each time it was replaced, the newest first. Nothing older is kept. For whoever may edit it. Somebody who came in with a link is shown none that was written before the link was made, even if the file was still that then.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: fileParams,
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                content: {
                  type: ['string', 'null'],
                  description: 'The text of a document. Null for an uploaded file.'
                },
                size: { type: 'integer', description: 'In bytes.' },
                createdAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { room, rights } = await visit(req, 'write')
      return WIKI.models.dataRooms.listSnapshots(room, req.params.fileId, rights.since)
    }
  )

  app.post<{ Params: FileParams; Body: { snapshotId: string } }>(
    '/sites/:siteId/datarooms/:key/files/:fileId/snapshots',
    {
      schema: {
        summary: 'Restore a file from a recovery copy',
        description: `Changes the file for everybody who has it open. What it was becomes a recovery copy itself.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: fileParams,
        body: {
          type: 'object',
          required: ['snapshotId'],
          additionalProperties: false,
          properties: { snapshotId: { type: 'string', format: 'uuid' } }
        },
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      const visitor = await visit(req, 'write')
      await countChange(reply, visitor, true)
      const restored = await WIKI.models.dataRooms.restoreSnapshot(
        visitor.room,
        visitor.person,
        req.params.fileId,
        req.body.snapshotId,
        visitor.rights.since
      )
      return restored ? { ok: true } : reply.notFound('This recovery copy does not exist.')
    }
  )

  app.delete<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/snapshots',
    {
      schema: {
        summary: 'Delete every recovery copy in a data room',
        description: `For when something was written that should not have been. Copies are taken again as files change. One of what a document said before the call can still appear for a few seconds, where the document was being edited on another instance, and is then deleted as well. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: { 200: okSchema }
      }
    },
    async (req) => {
      const { room, person } = await visit(req, 'manage')
      await WIKI.models.dataRooms.clearSnapshots(room, person)
      return { ok: true }
    }
  )

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/activity',
    {
      schema: {
        summary: 'What happened in a data room',
        description: `Its own log, the newest first: who opened it and changed what. It is deleted with the room. For its managers.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        params: roomParams,
        response: {
          200: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', format: 'uuid' },
                person: personSchema,
                action: { type: 'string', enum: [...DATA_ROOM_ACTIVITY] },
                detail: { type: 'object', additionalProperties: { type: ['string', 'null'] } },
                createdAt: { type: 'string', format: 'date-time' }
              }
            }
          }
        }
      }
    },
    async (req) => {
      const { room } = await visit(req, 'manage')
      return WIKI.models.dataRooms.listActivity(room)
    }
  )

  // ----------------------------------------
  // Administration
  // ----------------------------------------

  app.get(
    '/datarooms',
    {
      config: { permissions: ['manage:system'] },
      schema: {
        summary: 'List every data room of the wiki',
        description:
          'Each room’s name, who has access and how much it holds. Never what is in it, nor its key: an administrator is not let into a data room by being one. Rooms this server lacks the key for are listed without name or labels.\n\n`instanceKey` says which key data rooms are encrypted under, by id.',
        tags: ['Data Rooms'],
        response: {
          200: {
            type: 'object',
            properties: {
              instanceKey: {
                type: 'object',
                properties: {
                  activeKeyId: { type: 'string' },
                  source: {
                    type: 'string',
                    enum: ['stored', 'supplied', 'missing'],
                    description:
                      '`stored` in the database, `supplied` through `DATA_ROOMS_KEY_FILE`, or `missing` from this server.'
                  },
                  pendingKeyId: {
                    type: ['string', 'null'],
                    description:
                      'The key this server was supplied with to use, while the wiki still uses another: `rotate-data-rooms-key` has not been run.'
                  }
                }
              },
              rooms: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string', format: 'uuid' },
                    siteId: { type: 'string', format: 'uuid' },
                    name: { type: ['string', 'null'] },
                    creator: {
                      type: ['object', 'null'],
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        name: { type: 'string' }
                      }
                    },
                    members: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          kind: { type: 'string', enum: ['user', 'group'] },
                          id: { type: 'string', format: 'uuid' },
                          name: { type: 'string' },
                          role: roleSchema
                        }
                      }
                    },
                    passes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'string', format: 'uuid' },
                          hasPassword: { type: 'boolean' },
                          label: { type: ['string', 'null'] },
                          role: passRoleSchema
                        }
                      }
                    },
                    files: { type: 'integer' },
                    size: { type: 'integer' },
                    createdAt: { type: 'string', format: 'date-time' },
                    lastActivityAt: { type: 'string', format: 'date-time' },
                    expiresAt: { type: ['string', 'null'], format: 'date-time' }
                  }
                }
              }
            }
          }
        }
      }
    },
    async (req, reply) => {
      if (refuseAutomation(req, reply)) {
        return reply
      }
      return {
        instanceKey: describeInstanceKey(),
        rooms: await WIKI.models.dataRooms.listAll()
      }
    }
  )

  app.delete<{ Params: { roomId: string } }>(
    '/datarooms/:roomId',
    {
      config: { permissions: ['manage:system'] },
      schema: {
        summary: 'Delete any data room',
        description: 'With everything in it, at once and for good.',
        tags: ['Data Rooms'],
        params: {
          type: 'object',
          properties: { roomId: { type: 'string', format: 'uuid' } },
          required: ['roomId']
        },
        response: { 200: okSchema }
      }
    },
    async (req, reply) => {
      if (refuseAutomation(req, reply)) {
        return reply
      }
      if (!(await WIKI.models.dataRooms.delete(req.params.roomId))) {
        return reply.notFound('This data room does not exist.')
      }
      await audit(req, 'page', 'deleteDataRoom', { dataRoomId: req.params.roomId })
      return { ok: true }
    }
  )

  app.get<{ Params: { userId: string } }>(
    '/datarooms/managedBy/:userId',
    {
      config: { permissions: ['manage:users'] },
      schema: {
        summary: 'How many data rooms only this user manages',
        description:
          'Deleting the account would leave them without a manager, and nobody else can take one over.',
        tags: ['Data Rooms'],
        params: {
          type: 'object',
          properties: { userId: { type: 'string', format: 'uuid' } },
          required: ['userId']
        },
        response: { 200: { type: 'object', properties: { count: { type: 'integer' } } } }
      }
    },
    async (req) => {
      const managers = await WIKI.models.dataRooms.soleManagers()
      return { count: managers.get(req.params.userId) ?? 0 }
    }
  )

  // -> Plugins of their own, so that only these routes take the bodies they do
  await app.register(uploadRoutes)
  await app.register(tokenUploadRoutes)
}

/** Whether a requester may look accounts and groups up, as adding one to a room takes. */
function lookupRights(requester: DataRoomRequester): { listUsers: boolean; listGroups: boolean } {
  const holds = (permissions: readonly string[]) =>
    ['manage:system', ...permissions].some((permission) =>
      requester.actor.permissions.includes(permission)
    )
  return {
    listUsers: holds(LIST_USERS_PERMISSIONS),
    listGroups: holds(LIST_GROUPS_PERMISSIONS)
  }
}

async function uploadRoutes(app: FastifyInstance) {
  const maxFileSize = WIKI.config.security?.uploadMaxFileSize ?? 10485760
  app.addContentTypeParser(
    ['application/json', 'text/plain', '*'],
    { parseAs: 'buffer', bodyLimit: maxFileSize },
    (req, body, done) => {
      done(null, body)
    }
  )

  app.post<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/files',
    {
      bodyLimit: maxFileSize,
      // -> Asked before the body is read, which buffers the whole file, and again once it has been.
      //    Counted here and not there, for the same reason
      preParsing: async (req, reply, payload) => {
        await countChange(reply, await visit(req, 'write'))
        return payload
      },
      schema: {
        summary: 'Add a file to a data room',
        description: `The body is the file itself, not a multipart form, and its name goes in the \`X-File-Name\` header, percent-encoded as UTF-8. At most ${Math.round(maxFileSize / 1024 / 1024)} MB, and never written anywhere but the database.\n\nA markdown file (\`.md\`) of up to 1 MB becomes a document edited live, and an empty one is how a new document is made. Anything else is kept as it is. A name that is taken gets a number: \`report-1.pdf\`.\n\n413 \`dataRoomFull\` when the data room has no space left for it.\n\n${NOT_A_MEMBER}`,
        tags: ['Data Rooms'],
        consumes: ['*/*'],
        params: roomParams,
        headers: {
          type: 'object',
          required: ['x-file-name'],
          properties: {
            'x-file-name': {
              type: 'string',
              minLength: 1,
              description:
                'What the file is called, percent-encoded (`encodeURIComponent`). Not part of the address, which is logged.'
            }
          }
        },
        response: {
          200: { type: 'object', properties: { ok: { type: 'boolean' }, file: fileSchema } }
        }
      }
    },
    async (req, reply) => {
      const name = uploadName(req)
      if (name === null) {
        return reply.badRequest('The X-File-Name header is not a percent-encoded file name.')
      }
      const requester = await currentDataRoomRequester(req)
      if (!requester) {
        throw dataRoomNotFound()
      }
      const { room, person } = await visit(req, 'write', requester)
      const { file } = await WIKI.models.dataRooms.addFile(room, person, {
        name,
        data: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      })
      return { ok: true, file }
    }
  )
}

/**
 * What an upload token opens: adding a file, by the command it was made for (`upload-tokens`) or the page
 * a request for files is answered on (`file-requests`). Routes of their own rather than another way into
 * the one above: that one is the session's, and these look at nothing but the token.
 *
 * The upload is a form, unlike every other upload of the wiki, because `curl -F` puts the file's name in it by itself.
 * As a raw body the name would have to be typed again into a header, percent-encoded, or go in the address.
 */
async function tokenUploadRoutes(app: FastifyInstance) {
  const maxFileSize = WIKI.config.security?.uploadMaxFileSize ?? 10485760
  // -> Room for what the form puts around the file
  const bodyLimit = maxFileSize + 16384
  app.addContentTypeParser(
    'multipart/form-data',
    { parseAs: 'buffer', bodyLimit },
    (req, body, done) => {
      done(null, body)
    }
  )

  const tokenHeaders = {
    type: 'object',
    required: ['x-upload-token'],
    properties: {
      'x-upload-token': {
        type: 'string',
        description: 'Not part of the address, which is logged.'
      }
    }
  }

  app.get<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/upload',
    {
      schema: {
        summary: 'Read a request for files',
        description:
          'For whoever was sent its link, and all they are told: who the request was made to, and what may still be sent. Nothing of the data room.\n\n404 `dataRoomUploadTokenInvalid` for a request that cannot be used, regardless of why, and for the token of a command.',
        tags: ['Data Rooms'],
        params: roomParams,
        headers: tokenHeaders,
        response: {
          200: {
            description: 'The request',
            type: 'object',
            properties: {
              name: { type: 'string' },
              uploadsLeft: uploadsLeftSchema,
              expiresAt: { type: 'string', format: 'date-time' },
              maxFileSize: { type: 'integer', description: 'In bytes.' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const { token, rights } = await visitWithToken(req)
      if (!token.recipient) {
        throw uploadTokenInvalid()
      }
      // -> The room may be gone sooner, or its maker out of it
      const until = Math.min(token.expiresAt.getTime(), rights.validUntil?.getTime() ?? Infinity)
      reply.header('Cache-Control', 'no-store')
      return {
        name: token.recipient.name,
        uploadsLeft: token.uploadsLeft,
        expiresAt: new Date(until).toISOString(),
        maxFileSize
      }
    }
  )

  app.post<{ Params: RoomParams }>(
    '/sites/:siteId/datarooms/:key/upload',
    {
      bodyLimit,
      // -> As for the upload above: before the body is read, and again once it has been
      preParsing: async (req, reply, payload) => {
        const { room, countedAs } = await visitWithToken(req)
        await limitDataRoomChanges(reply, room.id, countedAs)
        return payload
      },
      schema: {
        summary: 'Add a file to a data room with an upload token',
        description: `Takes a token from \`POST …/:key/upload-tokens\` or \`POST …/:key/file-requests\` and nothing else, a session included:\n\n\`\`\`sh\ncurl -H "X-Upload-Token: <token>" -F "file=@report.pdf" <address>\n\`\`\`\n\nOne file to a request, of at most ${Math.round(maxFileSize / 1024 / 1024)} MB. It is added as whoever made the token, or as the person the files were requested from, and otherwise as any upload is. With a token made to \`overwrite\`, it replaces the file of its name if there is one: a document only with a text of up to 1 MB. A file that is refused does not count against what the token may add.\n\nAnswers with the size and the checksum of what was received, and not with the name it was given, which would tell whoever has the token what else is in the data room. Nor whether it replaced one.\n\n404 \`dataRoomUploadTokenInvalid\` for a token that cannot be used, regardless of why. 413 \`dataRoomFull\` when the data room has no space left for the file.`,
        tags: ['Data Rooms'],
        consumes: ['multipart/form-data'],
        params: roomParams,
        headers: tokenHeaders,
        response: {
          200: {
            description: 'The file is in the room',
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              size: { type: 'integer', description: 'In bytes.' },
              sha256: { type: 'string' }
            }
          }
        }
      }
    },
    async (req, reply) => {
      const upload = Buffer.isBuffer(req.body)
        ? singleFileOf(req.headers['content-type'] ?? '', req.body)
        : null
      if (!upload) {
        return reply.badRequest('Send one file, as curl does with -F "file=@/path/to/file".')
      }
      if (upload.data.length > maxFileSize) {
        return reply.payloadTooLarge('This file is larger than the wiki accepts.')
      }
      const { room, person, token, countedAs } = await visitWithToken(req)
      if (token.overwrite && isMarkdownName(upload.name)) {
        // -> May go through a document that people have open, as a restore does
        await limitDataRoomChanges(reply, room.id, countedAs, true)
      }
      await WIKI.models.dataRooms.addFile(room, person, {
        ...upload,
        overwrite: token.overwrite,
        uploadTokenId: token.id
      })
      return {
        ok: true,
        size: upload.data.length,
        sha256: createHash('sha256').update(upload.data).digest('hex')
      }
    }
  )
}

export default routes
