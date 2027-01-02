---
paths:
  - "backend/models/bases.ts"
  - "backend/api/bases.ts"
  - "backend/helpers/records/**"
  - "backend/helpers/baseRender.ts"
  - "backend/helpers/baseRecords.ts"
  - "backend/tasks/simple/export-bases.ts"
  - "backend/core/collab.ts"
  - "backend/mcp/bases.ts"
  - "backend/mcp/tools/bases.ts"
  - "backend/controllers/collab.ts"
  - "frontend/src/components/PageBase.vue"
  - "frontend/src/components/EditorBase.vue"
  - "frontend/src/components/base/**"
  - "frontend/src/components/records/**"
  - "frontend/src/stores/base.js"
  - "frontend/src/helpers/baseOps.js"
  - "frontend/src/helpers/baseClipboard.js"
  - "frontend/src/composables/baseRecords.js"
  - "dev/specs/bases.md"
---

# Bases

Tables of records that people edit together, live, with no save: a page written with the `base`
editor. **`dev/specs/bases.md` is the design**; `models/bases.ts`, `api/bases.ts`, the base room in
`core/collab.ts`; on the frontend `PageBase.vue`, `stores/base.js`, and the views in
`components/records/`.

- **A base is a page, and its tables are kept beside it.** `pages.content` is always `{}`
  (`normalizeBaseContent`); tables, fields, records and views are the `base*` tables, keyed to the page
  by id with **no foreign key**, because a deleted page comes back from the recycle bin under the same
  id: `deletePage` / `deleteOrphaned` set `bases.deletedAt`, `restorePage` clears it, and the history
  purge that empties the bin drops what can no longer come back (`bases.purgeOrphaned`). A base page
  is never in a set of translations (`applyLocaleRelations` refuses both ways), never held for approval,
  and the site switch is the editor's own (`editors.base`, Admin → Editors), not a feature flag.
- **Every change goes through `bases.commit`**, which takes the base's row lock, checks each operation
  against the base as it stands, applies the batch or none of it, records it in `baseChanges` with what
  each operation replaced, and moves `bases.seq` on by one. The lock is what numbers changes without
  gaps across instances; the log IS the history. A new way of changing a base — an import, say —
  commits operations; it never writes the tables. The MCP tools send theirs to the route below,
  in-process, and are marked `via: 'mcp'` by `currentVia()`. The commit answers with the change as applied,
  ops included even for a bulk one (undo needs them); the broadcast leaves a bulk change's ops out and
  says which tables to reload.
- **Commits travel over REST, changes come back over the socket.** `POST …/bases/:pageId/changes` is
  the only way in (permissions, the edit lock, maintenance mode and the body limit all apply as to any
  route; `write:pages`, plus `manage:pages` for structure while `structureLocked`). The socket at
  `/_collab/:siteId/bases/:pageId` carries `MESSAGE_BASE` frames (JSON: `joined`, `change`, `settings`)
  and awareness, and nothing a client sends of a document; anybody with `read:pages` joins, read-only,
  and only a signed-in member's awareness is kept. A batch carries `client: { id, seq, since }`: the
  first two are echoed on the answer and the broadcast, so a browser recognises its own change whichever
  arrives first, and stored in `baseChanges`, so a batch sent again after its answer was lost is found
  among the changes after `since` and not applied twice (`bases.commit`).
- **One shape per value, decided in `helpers/records/`**, which the frontend imports straight from the
  backend as `@backend/records` (alias and `server.fs.allow` in `vite.config.js`, as
  `@backend/sanitizeRender`). Nothing in that folder may import anything but its siblings — no package
  (it would be resolved from `backend/node_modules` by the frontend build), no `WIKI`, no models — and
  it is tested with `node --test` (`npm test` in `backend/`). It is not about bases: field types, views
  and positions are meant for structured data too (spec §19), so keep base-specific code out of it.
  Empty is the key absent; a select stores its choice's id; a date without a time is a `PlainDate`
  string, never an instant; the server and the grid sort, filter and group with the same functions.
- **The trash is limited like what is live** (`BASE_LIMITS.deleted*`): records, fields and views per table,
  tables per base, the ones deleted longest ago going for good (`trimTrash`, at the end of `write`). A
  conversion loads a table whole, deleted records too, and the limit on live records says nothing of those.
  A record takes its comments with it, and a field its values, which stay in the records' cells only for
  as long as it can be restored. What one batch both adds and deletes has to be stored as deleted, or it
  comes out live, past every limit.
- **Positions are fractional keys** (`positions.ts`), compared byte by byte — never with a collator,
  and `COLLATE "C"` if ever sorted in SQL. Equal keys are allowed and ordered by id; place things with
  `positionAt` / `positionBetween`, which step over equal neighbours.
- **The browser applies its own edits at once** (`stores/base.js`): a batch is applied locally, queued,
  and sent one at a time; incoming changes are applied strictly in `seq` order, buffered when early and
  fetched (`changes?since=`) when a gap does not close. A cell with an unanswered local edit is ours
  until answered — a remote change to it is kept aside (`shadow`) and drawn if ours is refused or changes
  nothing. A refused batch reloads the base and replays what is still queued. **One nobody answered is
  kept and sent again** (`isUndecided`, `holdBatch`), with edits queueing behind it: never treat a failed
  request as a refusal, nor send one again without its `since`. The queue is in memory only, so leaving
  asks first (`PageBase.vue`). Records are kept outside
  Vue's reactivity (thousands of them), with a revision number per table that views read.
- **A view is shared**: whoever may change the structure changes it for everybody (`view.update`);
  anybody else's sorts, filters and hidden fields are kept in their browser (`localStorage`, per view)
  and marked as theirs. New views and tables are committed with an already-normalized config, since the
  local copy is drawn before the server answers.
- **Readers never learn more than the page rules allow.** `POST …/resolve` names a user by display name
  (never email) and a page by title only when the caller may read it — `restricted` otherwise, in the
  grid, the history and the record panel alike. A cell may only name a user or page that exists, a page
  on the base's own site. **What was overwritten or deleted takes `read:history`**, by every route to
  it: `history`, `trash`, and `changes?since=`, which without it lists nothing and only says whether to
  reload (`complete`). An operation that replaces values in deleted records too (a conversion, a choice
  removed) is logged with them and sent, to its sender and to the room, without (`CommitState.sent`).
  The cells of a deleted field stay in the database and are left out by `loadRecords`, so
  `field.restore` is a bulk change, which has every client reload. What a commit derives from a page is
  held to the COMMITTER's reading, by the same test (`CommitActor.access`): converting a page field to
  text or to a select writes a title only for a page they may read, and nothing for any other. Once
  written, a title is stored text that every reader of the base sees — the same as typing it by hand.
- **A record's comments are the wiki's own, kept beside it** (see [Comments](comments.md)), and are no
  change to the base: no operation, no `seq`, no history, no "last modified". The room carries a
  `comments` notice (`{ recordId, count }`, `collab.baseCommentsChanged`), sent only to sockets that
  joined with `read:comments`: the rest of the room is there on `read:pages`, and would learn from it
  what is being discussed. A new notice that not every reader may see is held back in the same place
  (`sendNotice`), on the relay's side as well. The browser keeps the counts (`commentCounts`), which the
  grid and the board mark records with through the record source's optional `commentCountOf`. A record
  just added is open in its panel before the server has it, so nothing is asked about it until then
  (`isUnsaved`).
- **What the rest of the wiki sees is rebuilt, not kept live**: `exportBases` (every minute) takes a
  base quiet for two minutes, or unexported for thirty, and rebuilds its `searchContent`, its `render`
  (the first view of the first table as a plain table, through `postProcess` with no rights), its page
  links and `contentUpdatedAt`, and mirrors its document to storage. **The render is one document for
  every reader of the base**, so it never says what a page in a cell is called or where it is
  (`helpers/baseRender.ts`): the link is `/i/<id>`, and pages go unnamed into the sort too, since the
  order of the rows would otherwise place a hidden page among known ones. Any save of the page mirrors the
  document too (`storage.mirrorPage` swaps it in for `{}`). **Storage is export-only for bases**:
  `adoptStoredPage` skips a base file.
- **A base has its own layout, not the article's with pieces hidden** (`showBaseLayout` in
  `pages/Index.vue`). Outside its editor the page header and the actions rail are not drawn at all;
  `BasePageHeader.vue` takes their place and holds what a base keeps of them, sharing the page actions
  (`composables/pageActions.js`) with the rail. A control a base needs goes there, rather than another
  `isBase` test in `PageHeader.vue` or `PageActionsCol.vue`. Page Settings opens the properties panel
  over the base, not the editor, and settles its changes as it closes (`onSettingsClosed`) — a base has
  no Save or Discard in its header to leave them waiting on. **An existing base is never opened in an
  editor**: `pageEdit` refuses one (`ERR_PAGE_IS_BASE`) and the page view sends `/_edit/...` to the
  base. `EditorBase.vue` is only where a NEW base is created, with the page header and rail back.
