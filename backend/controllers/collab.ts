import { validate as uuidValidate } from 'uuid'

import { mayOnPage, unlockedFor, unpublishedFor } from '../api/pages.ts'
import { isCrossOrigin } from '../helpers/common.ts'
import { effectiveMaintenance } from '../helpers/maintenance.ts'

import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { WebSocket } from 'ws'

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
 * a permission taken away mid-session takes effect the next time the editor is opened. It is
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

      await WIKI.collab.join(socket, { kind: 'page', id: pageId, siteId }, session, {
        userId: req.session.user!.id
      })
    }
  )

  /*
    A base's room, addressed by its page. Nothing is edited through it -- a base is changed over REST,
    by `POST …/bases/:baseId/changes` -- so it is where the changes others commit arrive, and where
    presence travels. Joining it is reading the base: `read:pages` on the page, live or visible to the
    requester while it is not, and unlocked if it has a password. A guest may follow a base the guests
    group may read, sharing no presence; everybody joins read-only.

    Checked once, here: what reaches a socket afterwards is what the base's readers may see anyway.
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
        readOnly: true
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
      await WIKI.collab.join(socket, { kind: 'note', id: note.id, siteId }, session, {
        userId,
        readOnly: !rights.write || maintenance === 'readonly',
        manager: rights.manage
      })
    }
  )
}

export default routes
