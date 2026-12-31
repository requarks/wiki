import { validate as uuidValidate } from 'uuid'

import { currentDataRoomRequester, dataRoomRequester } from '../api/dataRooms.ts'
import { mayOnPage, unlockedFor, unpublishedFor } from '../api/pages.ts'
import { isCrossOrigin } from '../helpers/common.ts'
import { effectiveMaintenance } from '../helpers/maintenance.ts'
import { MAX_DOCUMENT_STATE_BYTES } from '../models/dataRooms.ts'
import { MAX_NOTE_STATE_BYTES } from '../models/liveNotes.ts'

import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RoomIdentity, RoomMember } from '../core/collab.ts'
import type { DataRoomRights, DataRoomRow } from '../models/dataRooms.ts'
import type { WebSocket } from 'ws'

/**
 * How large the document of a page being edited may become, with what Yjs keeps about every edit.
 *
 * Several times what saving a page can carry, so that no page that can be saved comes near it: the
 * Visual editor's room holds the page twice, as markdown and as the tree it is edited as.
 */
function maxPageRoomBytes(): number {
  return 4 * (WIKI.config.bodyParserLimit || 5242880)
}

/**
 * _collab Routes
 *
 * The websocket behind live collaborative editing. One socket per editor, one room per page or live
 * note — see `core/collab.ts` for what a room is and how rooms find each other across instances.
 *
 * Unlike its neighbours under `controllers/`, nothing here is public. A room carries a page's unsaved
 * text and everyone's cursor, so joining one takes a session that may edit that page — the same
 * `write:pages` the save itself takes, checked against the page rather than against the group's
 * permission list. Whoever may only *suggest* edits does not qualify, which is what keeps a suggestion
 * the private draft it is meant to be.
 *
 * The handshake is the only place authorization happens: a socket is checked once, when it opens, and
 * a permission taken away mid-session takes effect the next time the editor is opened. A data room's is
 * the exception, and is checked again for as long as it is open (`dataRoomVisitor`). It is
 * authenticated by the session cookie alone, so it is refused first of all when a page on another
 * host opened it (`isCrossOrigin`) — otherwise a sibling subdomain could join a room as its visitor.
 */
async function routes(app: FastifyInstance) {
  app.get<{ Params: { siteId: string; pageId: string } }>(
    '/:siteId/:pageId',
    { websocket: true, schema: { hide: true } },
    async (
      socket: WebSocket,
      req: FastifyRequest<{ Params: { siteId: string; pageId: string } }>
    ) => {
      const { siteId, pageId } = req.params

      /*
        Before the first `await`, and that is the point: the client starts talking as soon as the
        socket is open, which is well before the checks below have finished asking the database
        anything. See `capture` in `core/collab.ts`.
      */
      const session = WIKI.collab.capture(socket)

      /*
        Refusals close the socket rather than answering with anything: the client is y-websocket, which
        speaks the sync protocol and nothing else, and it treats a close as the signal to back off.
        The codes are in the private 4000 range, where the browser hands them to the page — which is
        how the editor tells "you may not edit this" apart from "the connection dropped" and knows not
        to reconnect. See `composables/collab.js`.
      */
      if (isCrossOrigin(req)) {
        return socket.close(4403, 'Connections from another origin are refused')
      }
      if (!uuidValidate(siteId) || !uuidValidate(pageId)) {
        return socket.close(4400, 'Invalid site or page id')
      }
      if (!req.session?.authenticated) {
        return socket.close(4401, 'Authentication is required')
      }
      if (!WIKI.sites[siteId]?.config?.features?.collaborativeEditing) {
        return socket.close(4403, 'Collaborative editing is disabled on this site')
      }
      // -> Editing is a write, which either maintenance mode holds back
      if (effectiveMaintenance(req, siteId) !== 'off') {
        return socket.close(4403, 'This site is in maintenance mode')
      }

      const page = await WIKI.models.pages.getPage({ siteId, id: pageId })
      if (!page) {
        return socket.close(4404, 'This page does not exist')
      }
      if (!mayOnPage(req, 'write:pages', page)) {
        return socket.close(4403, 'You are not allowed to edit this page')
      }

      await WIKI.collab.join(
        socket,
        { kind: 'page', id: pageId, siteId, maxBytes: maxPageRoomBytes() },
        session,
        { userId: req.session.user!.id, identity: accountIdentity(req) }
      )
    }
  )

  /*
    A base's room, addressed by its page. Nothing is edited through it -- a base is changed over REST,
    by `POST …/bases/:baseId/changes` -- so it is where the changes others commit arrive, and where
    presence travels. Joining it is reading the base: `read:pages` on the page, live or visible to the
    requester while it is not, and unlocked if it has a password. A guest may follow a base the guests
    group may read, sharing no presence; everybody joins read-only.

    Checked once, here: what reaches a socket afterwards is what the base's readers may see anyway --
    but for the news that a record was commented on, which takes `read:comments` as well.
  */
  app.get<{ Params: { siteId: string; pageId: string } }>(
    '/:siteId/bases/:pageId',
    { websocket: true, schema: { hide: true } },
    async (
      socket: WebSocket,
      req: FastifyRequest<{ Params: { siteId: string; pageId: string } }>
    ) => {
      const { siteId, pageId } = req.params

      // -> Before the first `await`, for the reason given on the page route above
      const session = WIKI.collab.capture(socket)

      if (isCrossOrigin(req)) {
        return socket.close(4403, 'Connections from another origin are refused')
      }
      if (!uuidValidate(siteId) || !uuidValidate(pageId)) {
        return socket.close(4400, 'Invalid site or page id')
      }
      // -> A closed site serves nothing; a read-only one still lets a base be followed
      if (effectiveMaintenance(req, siteId) === 'restricted') {
        return socket.close(4403, 'This site is in maintenance mode')
      }
      const page = await WIKI.models.pages.getPage({
        siteId,
        id: pageId,
        unpublished: unpublishedFor(req),
        unlocked: (target) => unlockedFor(req, target)
      })
      if (!page || page.editor !== 'base' || !mayOnPage(req, 'read:pages', page)) {
        return socket.close(4404, 'This base does not exist')
      }
      if (page.isLocked) {
        return socket.close(4403, 'This page is protected by a password')
      }
      const base = await WIKI.models.bases.getForPage(pageId)
      if (!base || base.deletedAt) {
        return socket.close(4404, 'This base does not exist')
      }

      const userId = req.session?.authenticated && req.session.user?.id ? req.session.user.id : null
      await WIKI.collab.join(socket, { kind: 'base', id: base.id, siteId }, session, {
        userId,
        identity: accountIdentity(req),
        readOnly: true,
        readsComments: mayOnPage(req, 'read:comments', page)
      })
    }
  )

  /*
    A live note's room, addressed by the note's key. There is no page to ask about: `read:notes` and
    `write:notes`, the key, and the note's own access setting are the whole of its access control (see
    `rightsFor` in `models/liveNotes.ts`).

    The one room a guest may join, where the guests group holds `read:notes` -- as a reader, which is
    following the note as it is written. Nothing a reader sends of the document is kept.
  */
  app.get<{ Params: { siteId: string; noteKey: string } }>(
    '/:siteId/notes/:noteKey',
    { websocket: true, schema: { hide: true } },
    async (
      socket: WebSocket,
      req: FastifyRequest<{ Params: { siteId: string; noteKey: string } }>
    ) => {
      const { siteId, noteKey } = req.params

      // -> Before the first `await`, for the reason given on the page route above
      const session = WIKI.collab.capture(socket)

      if (isCrossOrigin(req)) {
        return socket.close(4403, 'Connections from another origin are refused')
      }
      if (!uuidValidate(siteId) || !WIKI.models.liveNotes.isValidKey(noteKey)) {
        return socket.close(4400, 'Invalid site id or note key')
      }
      if (!WIKI.models.liveNotes.isEnabled(siteId)) {
        return socket.close(4403, 'Live notes are disabled on this site')
      }
      // -> A closed site serves nothing; a read-only one still lets a note be followed, below
      const maintenance = effectiveMaintenance(req, siteId)
      if (maintenance === 'restricted') {
        return socket.close(4403, 'This site is in maintenance mode')
      }
      const userId = req.session?.authenticated && req.session.user?.id ? req.session.user.id : null
      const requester = { userId, actor: WIKI.models.groups.actorForRequest(req) }
      if (!WIKI.models.liveNotes.permissionsFor(requester, siteId).read) {
        return userId
          ? socket.close(4403, 'You may not use live notes on this site')
          : socket.close(4401, 'Authentication is required')
      }

      const note = await WIKI.models.liveNotes.getByKey(siteId, noteKey)
      if (!note) {
        return socket.close(4404, 'This note does not exist')
      }
      const rights = WIKI.models.liveNotes.rightsFor(note, requester)
      if (!rights.read) {
        return socket.close(4403, 'This note is private')
      }

      // -> Whoever may not write joins as a reader -- of a locked note, without `write:notes`, as a
      //    guest, or on a site in read-only maintenance: the room drops what they send
      await WIKI.collab.join(
        socket,
        { kind: 'note', id: note.id, siteId, maxBytes: MAX_NOTE_STATE_BYTES },
        session,
        {
          userId,
          identity: accountIdentity(req),
          readOnly: !rights.write || maintenance === 'readonly',
          manager: rights.manage
        }
      )
    }
  )

  /*
    A data room: `/:key` is the room itself, where its presence and its notices travel, and
    `/:key/:fileId` one of its documents being written. Being in the data room is the whole of the
    access control (`dataRooms.rightsFor`), and the one place an external person may write.

    Everything that goes wrong is 4404, whether the room does not exist or the visitor is not in it:
    the difference is not for them to know.
  */
  app.get<{ Params: { siteId: string; key: string } }>(
    '/:siteId/datarooms/:key',
    { websocket: true, schema: { hide: true } },
    async (socket: WebSocket, req: FastifyRequest<{ Params: { siteId: string; key: string } }>) => {
      // -> Before the first `await`, for the reason given on the page route above
      const session = WIKI.collab.capture(socket)
      const visitor = await dataRoomVisitor(socket, req)
      if (!visitor) {
        return
      }
      const { room, member } = visitor
      await WIKI.collab.join(
        socket,
        {
          kind: 'dataRoom',
          id: room.id,
          siteId: room.siteId,
          dataRoomId: room.id,
          relayKey: WIKI.models.dataRooms.roomKey(room)
        },
        session,
        { ...member, readOnly: true }
      )
    }
  )

  app.get<{ Params: { siteId: string; key: string; fileId: string } }>(
    '/:siteId/datarooms/:key/:fileId',
    { websocket: true, schema: { hide: true } },
    async (
      socket: WebSocket,
      req: FastifyRequest<{ Params: { siteId: string; key: string; fileId: string } }>
    ) => {
      // -> Before the first `await`, for the reason given on the page route above
      const session = WIKI.collab.capture(socket)
      if (!uuidValidate(req.params.fileId)) {
        return socket.close(4400, 'Invalid file id')
      }
      const visitor = await dataRoomVisitor(socket, req)
      if (!visitor) {
        return
      }
      const { room, member } = visitor
      const file = await WIKI.models.dataRooms.getFile(room, req.params.fileId)
      if (file?.kind !== 'document') {
        return socket.close(4404, 'This file does not exist')
      }
      if (!member.readOnly && !(await WIKI.models.dataRooms.hasSpaceToWrite(room))) {
        return socket.close(4414, 'This data room is full')
      }
      await WIKI.collab.join(
        socket,
        {
          kind: 'dataRoomFile',
          id: file.id,
          siteId: room.siteId,
          dataRoomId: room.id,
          relayKey: WIKI.models.dataRooms.roomKey(room),
          maxBytes: MAX_DOCUMENT_STATE_BYTES,
          store: WIKI.models.dataRooms.documentStore(room, file.id)
        },
        session,
        member
      )
    }
  )
}

/**
 * Who a requester is to the others in a room: their account, or nobody for a guest, who shares no
 * presence. A data room has its own answer, since its guests are somebody -- see `dataRoomVisitor`.
 */
function accountIdentity(req: FastifyRequest): RoomIdentity | null {
  const user = req.session?.authenticated ? req.session.user : null
  return user?.id
    ? { id: user.id, name: user.name, hasAvatar: Boolean(user.hasAvatar), isGuest: false }
    : null
}

/**
 * Who is opening a socket on a data room, and what they may do there — or null, with the socket closed.
 */
async function dataRoomVisitor(
  socket: WebSocket,
  req: FastifyRequest<{ Params: { siteId: string; key: string } }>
): Promise<{ room: DataRoomRow; member: RoomMember } | null> {
  const { siteId, key } = req.params
  const refuse = (code: number, reason: string) => {
    socket.close(code, reason)
    return null
  }
  if (isCrossOrigin(req)) {
    return refuse(4403, 'Connections from another origin are refused')
  }
  if (!uuidValidate(siteId) || !WIKI.sites[siteId]) {
    return refuse(4400, 'Invalid site id')
  }
  // -> A closed site serves nothing; on a read-only one a document can still be followed
  const maintenance = effectiveMaintenance(req, siteId)
  if (maintenance === 'restricted') {
    return refuse(4403, 'This site is in maintenance mode')
  }
  try {
    const requester = dataRoomRequester(req)
    const room = await WIKI.models.dataRooms.getByKey(siteId, key)
    const rights = room ? await WIKI.models.dataRooms.rightsFor(room, requester) : null
    if (!room || !rights) {
      return refuse(4404, 'This data room does not exist')
    }
    const person = await WIKI.models.dataRooms.personFor(room, requester, rights)
    const isReadOnly = (held: DataRoomRights) =>
      !held.write || effectiveMaintenance(req, siteId) === 'readonly'
    const readOnly = isReadOnly(rights)
    return {
      room,
      member: {
        userId: requester.userId,
        readOnly,
        // -> As a request would be judged now, by the session as it is now
        isStillAllowed: async () => {
          const current = await currentDataRoomRequester(req)
          const row = current && (await WIKI.models.dataRooms.getByKey(siteId, key))
          const held = row && (await WIKI.models.dataRooms.rightsFor(row, current))
          return Boolean(
            held &&
            current.userId === requester.userId &&
            isReadOnly(held) === readOnly &&
            effectiveMaintenance(req, siteId) !== 'restricted'
          )
        },
        author: JSON.stringify(person),
        validUntil: rights.validUntil,
        passId: rights.passId,
        identity: {
          id: person.id,
          name: person.label ? `${person.name} (${person.label})` : person.name,
          hasAvatar: Boolean(requester.userId && req.session.user?.hasAvatar),
          isGuest: person.kind === 'guest'
        }
      }
    }
  } catch (err: any) {
    // -> A pass revoked in the middle of this, or a room whose key this instance lacks (logged there)
    return refuse(err.statusCode === 404 ? 4404 : 4500, 'This data room cannot be opened')
  }
}

export default routes
