---
paths:
  - "backend/models/dataRooms.ts"
  - "backend/api/dataRooms.ts"
  - "backend/mcp/tools/dataRooms.ts"
  - "backend/core/dataRoomKeys.ts"
  - "backend/core/collab.ts"
  - "backend/controllers/collab.ts"
  - "backend/helpers/multipart.ts"
  - "backend/helpers/sealedBlob.ts"
  - "backend/cli/commands/dataRooms.ts"
  - "backend/tasks/simple/purge-expired-data-rooms.ts"
  - "backend/notifications/categories/dataRoomExpiry.ts"
  - "frontend/src/pages/DataRoom*.vue"
  - "frontend/src/layouts/DataRoomLayout.vue"
  - "frontend/src/components/DataRoom*.vue"
  - "frontend/src/components/MarkdownReader.vue"
  - "frontend/src/components/EditorMarkdown.vue"
  - "frontend/src/composables/collab.js"
  - "frontend/src/composables/dataRoom.js"
  - "frontend/src/composables/markdownSource.js"
  - "frontend/src/helpers/dataRoom*.js"
  - "frontend/src/stores/dataRoom*.js"
---

# Data rooms

A temporary, private space at `/p/<key>` where a few people, external ones included, share files and
write documents together. Nothing in it is part of the wiki, and all of it is deleted with the room. The
design and the reasons are in `dev/specs/data-rooms.md`. The site switch is `features.dataRooms` (off by
default), which also needs `collaborativeEditing`; `config.dataRooms` holds the lifetimes and the size
limit.

## What must stay true

- **Nothing outside `models/dataRooms.ts` reads or writes the `dataRoom*` tables.** Search, the tree,
  storage targets, `wkbackup`, webhooks, metrics and the file manager know nothing of rooms, and the MCP
  tools go through the model. A file
  in a room is not an asset, and must not become one: the assets table feeds all of those.
- **`rightsFor(room, requester)` is the only thing that decides access.** Every route and both sockets ask
  it. It refuses an expired room to the minute, without waiting for the hourly purge.
- **`manage:system` does not open a room.** The one exception to that permission bypassing every check.
  An administrator lists rooms (`GET /_api/datarooms`: name, who has access, size, dates, never the key
  or a file name) and deletes them. API keys and personal access tokens are refused everywhere
  on `/_api`, and no route may declare a `config.scope`.
- **An AI assistant gets in through the MCP tools only, and only where three switches say so**, all off
  until somebody turns them on: the `dataRooms` tool group (Admin → MCP), the room's `allowAssistants` (its
  managers, in the room menu), and the token's `datarooms` scope. `rightsFor` asks the second, of a
  requester whose `kind` is `assistant`. An assistant then has the role of its token's owner and no more, and
  a room that lets none in is the same answer as one that is not there. Everybody in the room is shown
  that assistants are allowed: what one reads goes to whoever runs it.
- **What an assistant did says so in the person** (`DataRoomPerson.via`), which `personFor` stamps, in the
  log and on the file. Never read off `currentVia()` here: a tool stores the open document before it
  changes it, and what people typed in it would be marked as the assistant's.
- **One answer for a wrong key, a deleted room and a room the asker is not in**: `dataRoomNotFound()`, 404.
  The served document is the same for all three (`renderDataRoomShell`).
- **The key in the URL opens nothing**; it only says which room. An external person's link carries a secret
  after the `#`, which `helpers/dataRoomSecret.js` takes out of the address before the router or any
  request sees it. Never put it in a query string, a log or a redirect. Only its hash is stored.
- **The server, the router and `isDataRoomPath` agree on what a room's address is, to the letter.** The
  server picks the document's policy by `isDataRoomUrl`, so an address the router took for a room and
  the server did not (`/P/<key>`, before the route was made `sensitive`) opens a room under the site's
  own policy and analytics. Change one of the three and the other two change with it.
- **A pass is always a link**, which may ask for a password on top (`dataRoomPasses.passwordHash`); no
  password opens a room by itself. `enter` checks the secret first and answers 404 when it is wrong, so
  only somebody who has the link is told that there is a password (`dataRoomPasswordRequired`). The count
  of tries is kept per link (`limitDataRoomPasswords`), so nobody else can lock it. That limit and the
  two on changes are set under Admin → Security → Rate Limiting (see [Request trust](request-trust.md)).
- **An upload token sends files and nothing else** (`dataRoomUploadTokens`): the `curl` command of **New /
  Upload**, and a **request for files**, which has a `name`. It is not a way in: it only says who made it,
  and `rightsFor` is asked about them as they are now, on every use and again once the body is in
  (`visitWithToken`). It always expires. It goes in the `X-Upload-Token` header, never in the address, and
  the file's name in the form `curl -F` makes. What it may still add (`uploadsLeft`) is counted in the
  transaction that adds the file, so a refused upload does not count. One answer for every token that cannot be used (`uploadTokenInvalid`), and the answer to an
  upload does not say what the file was named: a name that had to be changed gives away another file. A command
  may be made to replace the file of the name it is sent (`overwrite`); a request for files never is. One that an
  assistant made (`via`) has an assistant for its maker, and so stops working when the room lets none in.
- **Whoever answers a request for files is told nothing of the room**, its name included: only whom the
  request was made to and what may still be sent (`GET …/upload`). `pages/DataRoomUpload.vue` goes by the
  secret alone and stays clear of `stores/dataRoom.js`. Files are added as a guest with the request's name,
  and its uploads are counted against the request, not against whoever made it. Its secret
  (`uploadSecret`) and a pass's (`pendingSecret`) are never tried for one another.
- **What somebody wrote or named is encrypted wherever it is stored**: room, file, pass and guest names,
  documents, uploads, snapshots and the activity log (`helpers/sealedBlob.ts`, bound to the row by
  `contextOf`). A new column that says something about the content is a `bytea` sealed the same way.
  Collaboration updates are sealed before they are relayed, since `pg_notify` is a statement that can be
  logged. A room's name goes in no log, audit entry, notification or email. Nor does a file's name go
  in an address, which every access log on the way keeps: an upload names its file in the `X-File-Name`
  header.
- **Nothing in a room loads from outside the wiki.** `security.dataRoomPolicy` enforces it for the document,
  regardless of the site's own CSP, and `renderDataRoomDocument` explains it in place of a broken
  picture. `EXCLUDED_BLOCKS` lists the blocks that cannot work. An HTML file is the one exception, in a
  sandbox of its own. Neither layer stands in for the other: `renderDataRoomDocument` closes every way
  a sanitized render can still fetch (a style's `url()`, a drawing's `href` and `fill`), so an element
  or attribute newly allowed by `helpers/sanitizeRender.ts` that names an address needs a line there.
- **Somebody who came in by a link sees no recovery copy of a text from before the link was made**
  (`rights.since`, `listSnapshots`): it may hold exactly what was taken out before they were let in.
  Compared with the copy's `writtenAt`, when the document came to say it, and never its `createdAt`: an
  edit is stored 2 to 10 seconds after it is typed, and the copy is made then. For the same reason
  whatever reads or clears what is stored flushes the open documents first (`flushDataRoomFile`,
  `flushDataRoom`), which reaches this instance only.

## Encryption keys

Each room has a key of its own, stored encrypted under the **instance key** (`core/dataRoomKeys.ts`). That
one is either supplied in the file `DATA_ROOMS_KEY_FILE` names, or generated into the `dataRooms` settings
row by a startup check. `dataRooms.activeKeyId` says which one new rooms use, for every instance.

- No route may answer with the settings row: `storedKey` is in it. `describeInstanceKey()` is what a
  screen gets.
- An instance that lacks the active key refuses to create rooms (503) and never falls back on another key,
  which would write rooms the other instances cannot open.
- Only `rotate-data-rooms-key` changes the active key. It updates the setting first, and `create` reads it
  under a share lock, so no room is left behind on the old one.

## Live

`core/collab.ts` holds two kinds of room: one per data room, for who is there and "something changed"
notices, and one per open document, which stores itself.

- **The server stamps who somebody is** over whatever their browser announces, as in every room of
  `core/collab.ts`, so a guest cannot appear as a colleague.
- **4409 means "come back and be asked again"**: access changed, a pass or the room ran out, or the site
  switched data rooms off (`disconnectSite`). `y-websocket` takes any 44xx as final by itself, so both
  sockets are opened with `DATA_ROOM_SOCKET` from `composables/collab.js`. 4404 is out of the room.
- A notice says that something changed, never what: the browser reads the room again.
- **A socket is judged for as long as it is open, not only as it opens.** `accessEpoch` catches a change of
  access that comes while one is still joining, and the keepalive runs `isStillAllowed`, which reads the
  session again: logging out, being disabled and leaving a group all end the session, and nothing else
  tells the room. That takes up to 30 seconds. An upload asks again once its body is in, for the same
  reason (`currentDataRoomRequester`).
- **Whoever is in a room may mean harm**, so what one can make the server do is bounded: messages and bytes
  per socket (`MemberBudget`), sockets per person, presence (`stampAwareness`), the size of a document
  (`MAX_DOCUMENT_STATE_BYTES`, closed with 4413), what all documents of a room take up
  (`hasSpaceToWrite`, 4414), and snapshots per document. **Both sizes hold for every way of writing**: a
  document changed by the server is held to the first by `editDocumentIn`, and the second is asked again
  each time an open document is stored, not only as a socket joins. Work over a document's text must be linear in it,
  and an edit made by the server goes through `boundedEdits`: thousands of small ones stall the process.
  The API has its budget too: every route open to an editor calls `countChange`, and the two that go
  through the room's documents (rename, restore) a tighter one. The MCP tools count against the same two.
  A new such route or tool does the same.
- **A link is as many people as its holder opens browsers**, so whatever is counted per person is
  counted per pass as well where a guest is concerned: its entries (`MAX_GUESTS_PER_PASS`), its sockets
  (`MAX_SOCKETS_PER_PASS`) and its changes (`rights.passId` in `countChange`).
- **A document is stored as a fresh encoding, not with `Y.mergeUpdates`**, which keeps deleted text
  readable. Snapshots are kept for 24 hours, and a manager can clear them.
- **`editFile` changes a file's text without an editor**: a document through Yjs, so that what others type
  meanwhile stays, and a text upload of up to `maxTextBytes()` by storing it anew. Passages are looked for with
  `placesOf` and never `indexOf`, which some passages keep busy for over a minute in a text of 10 MB.
- **An upload's chunks are never written over.** Other bytes go under another `contentId` (`changeUpload`), so that
  whoever is reading the file gets one version whole. The former chunks become a recovery copy by being given
  its `snapshotId`, and go with it by the foreign key. The order matters when restoring: chunks are taken off a snapshot
  before it is deleted. Chunks from before there was a `contentId` have their file's id for one, which is what they
  are sealed for.
- **Hold the room's row before a file's** (`lock`), in every transaction that needs both. Flush an open document
  before either: storing one waits for the room.

## Frontend

- **Entering and leaving a room is a full page load** (the guard in `App.vue`, by `isDataRoomPath`), since
  a document keeps the policy and the scripts it was loaded with. Don't add an in-app route into one.
- `isDataRoomPath` / `isDataRoomUrl` reserve a shape, `/p/` and exactly 32 letters and digits, with a file's
  id or `upload` after it or not, and not the folder: anything else under `/p/` is a page.
- `stores/dataRoomAccess.js` is what the rest of the wiki asks (is it on, may I create); `stores/dataRoom.js`
  is the open room. They are apart so that the main bundle does not carry the collaboration code.
- **`composables/markdownSource.js` is what tells a page, a live note and a room's document apart** in
  `EditorMarkdown.vue` and `MarkdownReader.vue`: what the text may refer to, how it is drawn, where a
  picture goes. Add to the source rather than testing for a kind in the editor.
- **The start page is shown on entering, and only then** (the watcher on `status` in `DataRoom.vue`): somebody
  already in the room is never moved to it. `dataRooms.startFileId` is cleared by deleting the file.
- Files are named in a document by their name alone (`![](screenshot.png)`), resolved as it is drawn.
  Renaming a file rewrites the documents that name it (`referenceEdits`), in one transaction with the
  rename: a longer name can make them too large for the room, and then nothing is renamed.
- **What a document draws stays in its pane** (`contain: paint` in `DataRoomDocument.vue`): its styles are the
  author's, and one element placed `fixed` could otherwise pass for the room's own interface.
- A file served to be saved is `application/octet-stream`, never its own type, so that an uploaded script
  can never be run from the wiki's address.
- **The frame of an HTML file never gets `allow-same-origin`.** With `allow-scripts` that would undo the
  sandbox. The response carries a sandboxing policy too, for when it is opened directly, and lets
  scripts run only where the browser said the file is going into a frame (`Sec-Fetch-Dest: iframe`):
  `?scripts` is part of a link anybody can send. So **Run scripts** does nothing over plain HTTP.
