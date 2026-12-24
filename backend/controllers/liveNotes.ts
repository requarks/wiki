import { noteCaller } from '../api/liveNotes.ts'
import { attachmentDisposition, CustomError } from '../helpers/common.ts'

import type { FastifyInstance } from 'fastify'

/**
 * The second segments the frontend router owns under `/n`: HedgeDoc's published and slide URLs,
 * `/n/s/<ref>` and `/n/p/<ref>`. `/n/s/download` is one of those unless a note is keyed `s`.
 */
const REF_KIND_SEGMENTS = new Set(['s', 'p'])

/**
 * Live note routes the server answers itself, under `/n` — the frontend router's namespace for
 * everything else there, which reaches the app shell through the not-found handler.
 */
async function routes(app: FastifyInstance) {
  /**
   * A live note's markdown as a file: `/n/<key>/download`, saved as `<key>.md`.
   *
   * For tools such as `curl` that fetch it directly, so it is answered here rather than by the app,
   * and it carries HedgeDoc's `/<note>/download` URL over for imported notes, which the reverse proxy
   * moves under `/n`. An old name of an imported note (`liveNoteLegacyRefs`) is answered as its key
   * is, a key winning over a ref; the file is named after the note's key either way.
   *
   * The caller's own rights, the same as reading the note in the app: the site is the hostname's,
   * `noteCaller` decides whether live notes may be read there at all, and `rightsFor` decides about
   * this note. A request with no session cookie — `curl` as it usually is — is a guest, so it gets a
   * note when guests hold `read:notes` and the note is not `private`. A bearer token is never read
   * here (the API key hook only verifies one under `/_api`, `/_scim`, `/_mcp`). An unknown name is 404,
   * a private note that is not the caller's 403 `notePrivate`. Nothing creates a note here.
   *
   * Never cached anywhere, since the key is the credential and the content changes as people type.
   * A restricted site refuses it from the maintenance hook (`surfaceOf` in `helpers/maintenance.ts`
   * names it), a read-only one does not.
   */
  app.get<{ Params: { key: string } }>('/:key/download', async (req, reply) => {
    const siteId = WIKI.sitesMappings[req.hostname] || WIKI.sitesMappings['*']
    const caller = noteCaller(req, reply, siteId)
    if (!caller) {
      return reply
    }
    const { key } = req.params
    const note =
      (await WIKI.models.liveNotes.getByKey(siteId, key)) ??
      (await WIKI.models.liveNotes.getByRef(siteId, key))
    if (!note) {
      // -> `/n/s/download` with no note keyed `s` is a HedgeDoc published URL, and the app's to resolve
      if (REF_KIND_SEGMENTS.has(key)) {
        return reply.callNotFound()
      }
      return reply.notFound('This note does not exist.')
    }
    if (!WIKI.models.liveNotes.rightsFor(note, caller).read) {
      throw new CustomError('notePrivate', 'This note is private.', 403)
    }
    const content = await WIKI.models.liveNotes.contentOf(note.id)
    if (content === null) {
      // -> Deleted between the two reads
      return reply.notFound('This note does not exist.')
    }
    return reply
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', attachmentDisposition(`${note.key}.md`))
      .header('X-Robots-Tag', 'noindex, nofollow')
      .type('text/markdown; charset=utf-8')
      .send(content)
  })
}

export default routes
