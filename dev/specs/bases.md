# Bases

**Status:** built through phase 7 of [§20](#20-suggested-order), last updated 2026-12-18. What is
built and what is still to come is in [§21](#21-implementation-status). This file is kept in step with
the code; `.claude/rules/bases.md` is the short version of what is load-bearing.
**Covers:** what a base is and where it lives, how its data is stored and edited together live, its
continuous history, field types, tabs, views (grid, board, gantt), sorting and grouping, who may do
what, how it connects to the rest of the wiki, and the order to build it in.

A base is a small database that people edit together in the wiki, in the style of Airtable, a Google
Sheet used as a list, or a Notion database. A base has **tabs**. Each tab is a **table** of
**records** (rows) with typed **fields** (columns). Each table can be looked at through several
**views**: a grid, a kanban board grouped by a field, or a gantt roadmap drawn from two date fields.
There is no Save button. Every change is stored as it is made, seen by everyone who has the base
open, and kept in a history that can be browsed and restored, the way live notes work.

The constraints this is written against:

- **A base is a page.** It sits in the tree, it is addressed by a path, it is read and written under
  page rules, and it moves, gets deleted and gets restored like any other page. Its data is not a
  second store with an access model of its own ([§3](#3-where-a-base-lives)).
- **The server decides what is stored.** Every change is validated by the server before anyone else
  sees it. A value has exactly one stored shape per field type, and a client cannot put any other
  shape into the database. "Empty" is the key being absent, never `null` or `""`.
- **History is a by-product of editing.** The log of changes that live editing already needs is the
  history itself. Nothing takes snapshots on a timer, and nobody has to remember to save.
- **Nothing on a base page tells a reader more than they may read.** That applies to a page column's
  title, a user column's email, an embedded view's row count and the search index.
- **It runs on more than one instance.** Production runs two replicas. Rooms live in memory per
  instance, so every change has to reach the people connected to the other instance.

---

## 1. Goals and non-goals

**Goals (the first release)**

- A new page kind, created from New Page → **Base**, edited in place by everyone with `write:pages`
  on it, live, with presence (who is here).
- **Tabs**: several tables in one base, which can be added, renamed, reordered, coloured, duplicated
  and deleted (deleted tabs can be restored).
- **Field types**: text, long text, markdown, number, checkbox, date, single select, multiple select, labels,
  page, user, URL, email, and the system fields: created/updated time and created/updated by
  ([§5](#5-field-types)).
- **Views per table**: grid, board (kanban) and gantt (roadmap), each with its own sort, filter,
  grouping, hidden fields and field order ([§8](#8-views)).
- **Sorting** on several fields and **grouping** on up to three levels, in the grid. The board is
  grouped by definition, and the gantt can be split into swimlanes.
- **Continuous history**: a timeline of who changed what, per base and per record. Any record, any
  deleted record, any deleted tab, or a whole table can be put back as it was at an earlier moment
  ([§7](#7-continuous-history)).
- **Undo and redo** of your own changes.
- **Copy and paste** of rectangular ranges to and from Excel and Google Sheets (TSV), and CSV import
  into a new or existing tab. A base that cannot take a pasted spreadsheet will not be adopted.
- **Storage targets**: a base is written to git and disk like any other page ([§13](#13-storage-targets)).

**Later (designed for now, built afterwards):** see [§18](#18-suggestions-and-later). The big ones are
links between records across tabs (relations, lookups, rollups), formulas, attachments, a calendar
view, an embed block for showing a view inside an ordinary page, and forms.

**Non-goals**

- **A spreadsheet.** There are no A1 cell addresses, no formulas that reference arbitrary ranges, no
  merged cells, and no per-cell formatting. Every column has one type, and a row is a record. This is
  the Airtable model, not the Excel one.
- **Field-level or record-level permissions.** Access is decided per base, by page rules. A record
  that only some readers may see belongs in another base.
- **Offline editing** beyond riding out a short disconnect ([§6.6](#66-reconnecting)).
- **Rows that are pages.** That is the structured-data proposal's model
  ([§19](#19-relation-to-structured-data)).

---

## 2. Vocabulary

| Term | Meaning | In code |
| --- | --- | --- |
| **Base** | The whole document: one page with the `base` editor. | `bases` |
| **Table** / **tab** | One sheet of the base. Has its own fields, records and views. "Tab" in the UI, "table" in code. | `baseTables` |
| **Field** | A typed column of a table. Has an immutable id and a name that can be changed. | `baseFields` |
| **Record** | A row of a table. Its values are its **cells**, keyed by field id. | `baseRecords` |
| **Primary field** | The field that names a record: the first column, never hidden, shown as the card title on a board and as the bar label on a gantt. | `baseTables.primaryFieldId` |
| **View** | A way of looking at one table: its type (grid / board / gantt) and its configuration. | `baseViews` |
| **Change** | One committed batch of operations, numbered in order per base. | `baseChanges` |
| **History entry** | Changes grouped for display: one person, one table, a few minutes. | Derived, not stored |

In the UI the page is a **Base** and each tab is a **Table** ("New Page → Base", "Add table"). Code
uses the same words.

---

## 3. Where a base lives

**A base is a page whose editor is `base`.** It is a bodyless destination, like a blog front page or a
feedback board: it has a path, a title, an icon, tags, a place in the tree and a page in the
navigation, and what it holds is not the `content` column.

What that buys, with nothing to build:

| Comes from being a page | |
| --- | --- |
| Access | Page rules (`read:pages`, `write:pages`, `manage:pages`) matched on its path and tags ([§10](#10-permissions)) |
| Finding it | The tree, browsing, navigation menus, search, links to it from other pages, backlinks |
| Lifecycle | Move, rename, duplicate, delete to the recycle bin and restore, edit lock, publish state, owners, lifecycle rules, templates |
| Export | Storage targets and backups already walk pages |

The alternatives considered:

| Option | Why not |
| --- | --- |
| A standalone object like a live note (`/b/<key>`, a key as the credential) | Bases are long-lived, shared team records. They have to be found, linked, permissioned by path and exported. A live note avoids all of that on purpose: it is a scratch pad. |
| A block inside an ordinary page, with the data inside the page body | The body is saved explicitly and versioned as a whole. A 5,000-row table inside markdown would be rewritten and re-rendered on every cell edit, and could not be edited live. |
| A view over pages of a data schema | That is the structured-data proposal, which fits a different problem ([§19](#19-relation-to-structured-data)). |

### 3.1 What the page row holds

- `editor = 'base'` and `contentType = 'base'`. A new entry is added to `EDITOR_CONTENT_TYPES`,
  `BODYLESS_EDITORS` (both in `models/pages.ts`, plus the copy in `models/import.ts`), and the
  extension maps ([§13](#13-storage-targets)).
- `content` holds the **base settings document**: a small JSON document, normalized like a blog's
  (`normalizeBaseContent`), for settings that belong to the page rather than to a table. For example,
  the default tab and whether the structure is locked ([§10](#10-permissions)). Rows, fields and
  views are **not** in it.
- `render` and `searchContent` are **derived** from the data by the server, at the same cadence as
  the storage export ([§12.1](#121-search)). They are never written by a browser.
- Page properties (title, description, icon, tags, publish state, scripts, owners) are saved the
  ordinary way, through the properties panel. They create `pageHistory` versions as they do on every
  other page. **Base data never creates a page version.** It has its own history ([§7](#7-continuous-history)).

---

## 4. Storage

All tables are keyed back to the base, and the base to its page. **No foreign key to `pages`**,
for the reason `pageHistory.pageId` has none: deleting a page moves it to the recycle bin, and the
base's data has to still be there when the page is restored. The data is removed when the recycle bin
entry is purged, by the same job (*to check:* that a restore brings the page back under the same
id. If it does not, `bases.pageId` is rewritten on restore).

### 4.1 Tables

**`bases`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | |
| `siteId` | uuid → `sites` | cascade |
| `pageId` | uuid | No FK, see above. Unique. |
| `seq` | bigint | The number of the last committed change. Incremented under the row lock by every commit. |
| `exportedSeq` | bigint | The `seq` of the last storage export and derived render ([§13](#13-storage-targets)). |
| `deletedAt` | timestamp | Set when the page goes to the recycle bin. Purged with it. |
| `createdAt`, `updatedAt` | timestamp | `updatedAt` moves on every commit. |

**`baseTables`**: `id`, `baseId`, `name`, `color`, `position` (fractional key, text), `primaryFieldId`,
`deletedAt`, `deletedBy`.

**`baseFields`**: `id`, `tableId`, `name`, `type`, `description`, `options` (jsonb, per type),
`position` (fractional key), `deletedAt`, `deletedBy`.

**`baseRecords`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Made by the client, so an optimistic insert can be referred to before it is acknowledged ([§6.2](#62-operations)). Checked for uniqueness on commit. |
| `tableId` | uuid | |
| `position` | varchar | Fractional index (`helpers/records/positions.ts`), compared byte by byte. The record's place when no sort applies, and its place within a lane on a board. |
| `cells` | jsonb | Keyed by **field id**, so renaming a field rewrites nothing. A missing key is an empty cell. |
| `createdAt`, `createdBy`, `updatedAt`, `updatedBy` | | What the system fields read. |
| `deletedAt`, `deletedBy` | | Soft delete. A deleted record stays restorable from history until the retention rule removes it ([§7.4](#74-retention)). |

Indexes: `(tableId, order) WHERE deletedAt IS NULL`. A `gin (cells jsonb_path_ops)` index waits
until a server-side query needs it ([§12.5](#125-embedding-a-view-in-a-page)).

**`baseViews`**: `id`, `tableId`, `name`, `type` (`grid` / `board` / `gantt`, a varchar so a calendar
view needs no migration), `position`, `config` (jsonb: sorts, filters, groups, hidden fields, field
order and widths, board and gantt settings), `deletedAt`.

**`baseChanges`**: the change log ([§7](#7-continuous-history))

| Column | Type | Notes |
| --- | --- | --- |
| `baseId` | uuid | PK with `seq` |
| `seq` | bigint | Gapless per base |
| `tableId` | uuid | Null for a change that touches no single table (renaming the base's default tab, for example). Used for per-table history. |
| `userId` | uuid → `users` | set null, as `pageHistory.authorId` does |
| `via` | varchar(16) | `mcp`, `api`, `import`, or null, as `pageHistory.via` does |
| `ops` | jsonb | The operations **as applied**, each carrying `before` and `after` ([§6.2](#62-operations)) |
| `clientId`, `clientSeq` | varchar(64), bigint | The browser that sent the batch and its number for it, by which one sent twice is recognized ([§6.6](#66-reconnecting)). Null for other callers. |
| `createdAt` | timestamp | |

Index `(baseId, tableId, seq)` for a table's history, and `(baseId, createdAt)` for the timeline.

### 4.2 Why relational rows, and not a Yjs document

The live notes model stores the room's Yjs document (`liveNotes.state`) and derives everything else
from it. Doing the same for a base would reuse more of `core/collab.ts`, and it was considered
seriously. It loses on these points:

| | Yjs document as storage | Relational rows + change log (proposed) |
| --- | --- | --- |
| Validation | A Yjs update merges whatever it says. The server can only accept or drop a whole update, so a client can store a string in a number field, and every reader has to cope with any shape. | Each operation is validated before it is committed. One shape per type is guaranteed. |
| Size | Every client loads the whole document, including tombstones of every row ever deleted. It grows without bound. | A client loads the live rows of the tab it opened. Deleted rows are in the database, not in the browser. |
| API, MCP, storage import | Each has to open a server-side `Y.Doc`, apply the change, and persist it. | An ordinary transactional write, followed by the same broadcast. |
| History | Snapshots on a timer, as live notes take them. "Who changed this cell" means diffing snapshots. | The change log *is* the history: per-cell before/after, author and time, with nothing extra to take. |
| Offline merge | Strong: a client can merge after hours away. | Weak: pending operations are replayed and last writer wins per cell ([§6.6](#66-reconnecting)). |
| Character-level merge in a long-text cell | Free, with a `Y.Text` per cell. | Last writer wins on the whole cell. Acceptable for a table, and fixable later ([§18](#18-suggestions-and-later)). |
| Server-side query (embedded views, API filters) | Needs a derived copy anyway. | It is already rows. |

Airtable, Notion databases, Grist and Google Sheets are all server-authoritative for this reason. The
one thing given up, long offline sessions, does not matter for a wiki.

**Presence still uses the Yjs awareness protocol.** It is a separate CRDT-free protocol in
`y-protocols` that the room already speaks. Only the document sync is replaced.

**It is still fully live.** Being server-authoritative changes who decides, not how quickly people
see each other's work:

- **Your own edit appears at once.** The browser applies it before the server answers
  ([§6.3](#63-optimistic-application-on-the-client)), so typing never waits on the network.
- **Everyone else sees it one commit later**: a round trip to the server, one short transaction and a
  broadcast. That is tens of milliseconds on the same instance, plus one NOTIFY hop on the other
  replica. A Yjs update between instances takes the same relay path, so the difference is the commit,
  which is small.
- **Who is here** travels over awareness, just as instantly as in a live note
  ([§6.4](#64-presence)). A cell's value changes for everyone else when its editor closes and the
  commit lands; what someone is typing is not shown as they type it.
- **The one thing a CRDT would do better** is two people typing into the *same* cell at the same moment
  and having their characters interleave. Here the later commit wins, which is the same trade Airtable
  makes.

---

## 5. Field types

A field is `{ id, name, type, description?, options }`. Field ids are UUIDs made by the client that
adds the field. **Names are unique per table, compared case-insensitively**, so CSV import and export
and the API ([§12.6](#126-rest-api-and-mcp)) can address a field by name. Adding or renaming a field
to a name the table already has is refused. In the field dialog, this shows while typing.

The type definitions, validation, normalization and comparators below live in a module that is not
specific to bases ([§19](#19-built-for-structured-data-later)). The module treats a field id and a
choice id as opaque strings.

| Type | Stored as | Options | Notes |
| --- | --- | --- | --- |
| `text` | string | `maxLength` (default 1,000) | One line. Trimmed. |
| `longText` | string | | Multi-line plain text, drawn with its line breaks and nothing else. Edited in a popup. Cap 100,000 chars. |
| `markdown` | string | | Multi-line. Basic markdown, stored as typed and rendered in the reader's browser with `createProseMarkdown` (`renderers/records.js`), as glossary definitions are. Never HTML. A cell shows the first line of its text without the markup; the record panel shows it rendered. Edited in a popup. Cap 100,000 chars. |
| `number` | JSON number | `format` (`decimal` / `integer` / `percent` / `currency`), `precision`, `currency`, `min`, `max` | Display formatting only, never rounding on store. Shown with `Intl.NumberFormat` in the reader's locale. |
| `checkbox` | `true` | | Unchecked is absent. There is no stored `false`, so the "one empty" rule holds. |
| `date` | `"YYYY-MM-DD"` | `includeTime: false` | A `Temporal.PlainDate`. Never an instant ([§17](#17-gotchas)). |
| `date` with time | ISO instant, ms, `Z` | `includeTime: true`, `timeZone?` | Shown in the reader's zone, or in the field's fixed zone if set. |
| `singleSelect` | choice id | `choices: [{ id, name, color }]` | The id is stored, so renaming or recolouring a choice rewrites nothing. Choice order is the board's lane order. A choice id matches `^[a-z0-9][a-z0-9-]{0,63}$` and never changes. Bases generate a short random one. |
| `multipleSelect` | array of choice ids | `choices` | Stored sorted by choice order, without duplicates. |
| `labels` | array of strings | | Free-form. See below. |
| `page` | page id, or an array if `multiple` | `multiple`, `under?` (restrict the picker to a subtree) | An id, not a path, so a page move rewrites nothing ([§11.2](#112-the-page-field)). |
| `user` | user id, or an array if `multiple` | `multiple`, `notify` ([§18](#18-suggestions-and-later)) | Chosen through `GET /users/lookup` (`list:users`). Shows the name and avatar, never the email. |
| `url` | string | | Scheme checked (`http`, `https`, `mailto`) on commit and again when drawn. |
| `email` | string | | Lowercased. |
| `createdTime`, `updatedTime`, `createdBy`, `updatedBy` | nothing | | Read from the record's own columns. Cannot be written. |

**`labels` versus `multipleSelect`.** A multiple select has a fixed list of choices, with colours and
an order, kept by whoever may edit the structure. **Labels** are typed in by whoever edits the record.
They are stored as the text itself, and the field's list of suggestions is whatever values are already
in the column. Labels have **no connection to the wiki's page tags** (`models/tags.ts`). The name
"Labels" rather than "Tags" is chosen to keep the two apart in the UI.

Labels are trimmed, compared case-insensitively for duplicates within a cell (keeping the first
spelling), at most 100 per cell and 100 characters each. Converting a labels field to a multiple select
turns each distinct value into a choice. That is the path for a column that has settled down.

**The primary field** may be `text`, `number`, `date`, or a later `formula` / `autonumber`. It cannot
be deleted, only changed to another field.

### 5.1 Changing a field's type

A type change is one operation (`field.convert`) that the server applies to every record in the
table, in the same transaction, recording each cell's `before` in the change, so it is undoable and
restorable like any other edit. Conversions are defined per pair (text → number parses, select →
text writes the choice name, text → select creates the missing choices, anything → checkbox is
"non-empty"). Values that do not convert are dropped, and **the client shows how many will be lost
before the change is sent.** On a large table this is the one operation that is slow, so it is the one
that runs with a progress indicator and locks the field against edits while it runs.

---

## 6. Live collaboration

### 6.1 The room

A base gets a room in `core/collab.ts` with id `base:<baseId>`, beside `note:<noteId>` and a page's id,
joined at `/_collab/:siteId/bases/:pageId` (`controllers/collab.ts`). The handshake reads the page as
a reader would — `read:pages`, live or visible while it is not, its password given — and everybody
joins **read-only**: nothing a client sends of a document is wanted, and only a signed-in member's
awareness is kept.

**Commits travel over REST, changes come back over the socket.** A client sends its batches to
`POST …/bases/:pageId/changes`, one at a time, and the room is only where committed changes are fanned
out and where presence travels. That puts the edit lock, maintenance mode, the body limit and the
permission checks on one path, the same as any other write, and checks them on every batch rather
than once at the handshake. The room keeps the y-websocket framing for awareness
(`MESSAGE_AWARENESS = 1`) and adds one message type of its own, `MESSAGE_BASE = 2`, carrying JSON:
`joined`, `change`, `settings` (a lock changed) and `comments` (a record was commented on). It never sends `MESSAGE_SYNC`, because there is no
Yjs document; the browser uses `y-protocols/awareness` directly and decodes the two frames itself
(`stores/base.js`).

**A base room is not the storage, the database is.** That is the reverse of a live note. A room holds
nothing that is not already committed: it is a fan-out point plus the awareness state. That removes
the delicate part of `collab.ts` (who seeds the room), because a room never seeds anything. A client
loads its starting state over REST (`GET …/bases/:pageId?tables=…`, which answers with the structure,
the records asked for and their `seq`, read under the base's lock in share mode so that they are of
one change), and then joins the room and asks for changes since that `seq`.

### 6.2 Operations

What a client sends: a batch, `{ ops: [...], client: { id, seq, since } }`. `client` is the browser's
own id and its number for the batch, echoed on the answer and on the broadcast, so that a browser
recognizes its own change whichever of the two arrives first, and stored with the change, so that a
batch sent twice is applied once ([§6.6](#66-reconnecting)). Operations state **intent**:
they never carry `before`, which the server fills in.

```text
record.insert   { tableId, recordId, position, cells }
record.update   { tableId, recordId, cells: { <fieldId>: value | null } }   // null = clear
record.move     { tableId, recordId, order }
record.delete   { tableId, recordIds: [...] }
record.restore  { tableId, recordIds: [...] }
field.insert    { tableId, field, order }
field.update    { tableId, fieldId, name?, description?, options? }        // no type change
field.convert   { tableId, fieldId, type, options }
field.move / field.delete / field.restore
table.insert / table.update / table.move / table.delete / table.restore / table.duplicate
view.insert / view.update / view.move / view.delete
```

What the server does with a batch, in one transaction:

1. Locks the `bases` row (`SELECT … FOR UPDATE`). That serializes commits on one base across
   instances, which is what makes `seq` gapless.
2. Checks the caller may still write ([§10](#10-permissions)). This happens on every batch, not just in
   the handshake.
3. Validates each operation against the **current** structure: the field exists and is not deleted,
   the value fits its type (normalizing it, see [§5](#5-field-types)), and the record exists and is
   not deleted.
4. Applies it, records `before`/`after` into `baseChanges`, and increments `bases.seq`.
5. After commit: answers the sender with the change as applied — `{ seq, userId, at, ops, client }`,
   ops included even for a bulk change, since undoing it needs them — and broadcasts it to the room on
   this instance and, through the relay, on the other ones. A bulk change (a conversion, a duplicated
   or restored table, a restored field, more than 1,000 operations or 64 kB) is broadcast as
   `{ bulk, tableIds }`, and clients reload those tables.

**A batch is all or nothing.** A paste of 300 cells is one batch and one change, so it is one undo
step and one history line. If any operation in it is invalid, the batch is refused with the reason,
and the sender rolls its optimistic copy back.

**Conflicts are per cell, last committed wins.** Two people editing different cells of the same
record both keep their edit, because `record.update` names cells, not whole records. Two people
editing the same cell: the later commit wins and the earlier writer sees their value replaced, with
a brief highlight showing who replaced it. Specific cases:

| Situation | Outcome |
| --- | --- |
| A cell is edited in a record somebody else just deleted | Refused (`recordDeleted`). The editor shows "this record was deleted by X", with Undo for whoever deleted it. |
| A cell is edited in a field that was just deleted or is being converted | That batch is refused. |
| Two people insert a record at the same spot | Both fractional keys are valid. The server breaks a tie by appending the record id's characters, so no key is ever equal to another. |
| Two people drag the same record | Last committed wins. |
| A field type change while someone is typing into that column | Their pending edit is refused after the convert commits, and the cell editor closes. |

### 6.3 Optimistic application on the client

The client applies its own batch immediately, keeps it in a pending queue, and on every incoming
broadcast:

- if the broadcast is its own (by `clientSeq`), drops it from the queue;
- otherwise applies the broadcast to the **confirmed** state and re-applies the still-pending batches
  on top. That is a rebase, and it is cheap because operations are per cell.

A gap in `seq` (a missed broadcast, or a relay message lost) is detected by the client, which fetches
`GET …/bases/:baseId/changes?since=<seq>` and fills it in. A reader without `read:history`
is not given the changes, only told that there are some, and reloads the base instead. The relay can
therefore lose a message without corrupting anyone's copy, which it cannot do for a live note.

### 6.4 Presence

Awareness carries `{ user: { id, name, color, hasAvatar } }` and nothing else. The base's header
shows everybody else who has it open, one avatar per person however many tabs they have, up to six and
then a count. A reader (read-only connection) shares their presence so editors can see who is
watching. Guests share none, as in live notes.

Where each person is — their table, their selected cell, what they are typing — is deliberately not
shared: drawn on the tabs, the grid's cells and the board's cards it proved more distracting than
useful.

### 6.5 Undo and redo

Undo is **per user and client-side**: a stack of the batches this client committed. Undoing a batch
sends a new batch with the inverse operations, as a normal change. It never rewrites the log. An
inverse that would overwrite somebody else's later change to the same cell skips that cell and tells
the user ("2 cells were changed by Alex since, and were left alone"). The stack is cleared on reload.
Undo across reloads is what the history panel is for.

### 6.6 Reconnecting

If the connection drops, the client keeps accepting edits locally into the pending queue, shows
"Offline" with how many changes wait, and tries again: the batch nobody answered, with a growing delay,
and the socket, which fetches the changes since its confirmed `seq` once it has joined. Whichever
succeeds first hurries the other. The queue is sent in order, and each batch is committed on top of
whatever was committed meanwhile, so for a cell two people wrote, the one sent last wins.

**No answer is not a refusal.** A request that fails without an answer, one a proxy answers for a wiki
that is not there (502 to 504), a 429 and a 401 keep the batch; anything else is the wiki's decision, and the
batch is given up as in [§6.3](#63-optimistic-application-on-the-client).

**A batch sent again is applied once.** The answer may be what was lost, with the batch committed. So a
batch carries `since`, the `seq` the client was at when it first sent it, and the commit looks among the
changes after that one for the same client, number and user, under the row lock. If it is there, the
answer is that nothing changed, and the client reloads. Undoing such a batch is given up.

Undo waits while changes do: a batch can be undone once it is answered, so it would undo an older one.

The pending queue is in memory only, so a reload during a disconnect loses it. The editor warns on
`beforeunload` while the queue is not empty, and asks before going to another page of the wiki when the
queue cannot be sent at once. Persisting the queue in IndexedDB is
possible later, but offline editing is a non-goal.

### 6.7 Across instances

Committing in postgres and then relaying over `wiki_collab` NOTIFY (the existing channel and chunking)
is what makes the two-replica case work. The relayed message is the broadcast, which is already
committed, so the receiving instance only fans it out to its local sockets. If a relay message is lost,
the gap detection in [§6.3](#63-optimistic-application-on-the-client) fixes it. A large batch (a
10,000-row paste or a type conversion) is sent as a `refetch` notice, not as a payload, and clients
reload the table over REST.

---

## 7. Continuous history

### 7.1 What is recorded

Every committed batch is one row in `baseChanges`, with every operation's `before` and `after`. That
includes structure changes, view changes (shown collapsed, one "changed view *Board*" line per entry) and changes
from the API, MCP and imports (`via`). Nothing is coalesced when it is written. Grouping is done when it
is read.

### 7.2 How it is shown

A **History** panel on the base, listing **entries**: consecutive changes by the same person to the same
table within `HISTORY_GROUP_MS` (5 minutes, the same interval as live note revisions). For example:

> **Alex Smith** · Tasks · 14:02–14:09
> Edited 12 cells in 5 records · added field *Owner* · deleted 2 records

Expanding an entry lists the changes, record by record and cell by cell, with before and after drawn
the way the field draws them (choice chips, user avatars, page titles subject to
[§11.2](#112-the-page-field)).

A record's own history is in its **expanded view** (the record detail panel), behind a History
button in its header that opens a second pane beside it — over it, where the base is too narrow for
both: every change to that record, newest first, fetched when the pane opens. Clicking a cell in the grid with history mode on shows that cell's history.

### 7.3 Restoring

Restoring never rewrites the log. It commits a new batch that sets things back, so a restore can itself
be undone and shows in history as "restored … to 14:02":

| Restore | Done by |
| --- | --- |
| A deleted record, or several | `record.restore` with the cells it had when deleted |
| A deleted field or tab | `field.restore` / `table.restore`. Its cells were never removed, only hidden ([§17](#17-gotchas)). |
| One record to a past moment | Inverse operations for that record's changes since then |
| A whole table to a past moment | Inverses of every change to the table after that moment, in reverse order, folded into one batch |
| "Show the table as it was at …" (read-only) | The same reverse walk, applied to a copy in the browser and never committed |

Walking backwards costs one step per change since the target time. For a busy base that is many steps,
so a restore further back than `N` changes (to be measured) is done by the server, not the browser.
Snapshots are only added if this turns out to be too slow.

### 7.4 Retention

The change log grows with every keystroke that is committed (a cell edit is committed when the cell
editor closes, not per keystroke). A rough figure is about 300 bytes per change, so a busy base with
2,000 changes a day adds about 200 MB a year. The proposal:

- Keep everything by default, the same way page history is kept.
- A site setting, `bases.historyRetentionDays` (off by default), lets an administrator drop changes
  older than N days. The base keeps working, but it can no longer be restored to before that point.
- Records soft-deleted longer ago than the retention period are purged along with their changes.

### 7.5 Relation to page history

The page's own `pageHistory` keeps recording what it records for every page: title, path, tags,
description, publish state, scripts and the base settings document. The two histories are separate, and
only the base's is offered: there is no Page History button for a base (no rail at all outside its
editor, see §11.3, and none in the editor's rail), since its page
versions record nothing but title and property changes, which would read as nothing happening to a
page edited all day. They are still kept, and a page restore (to an older page version, from the
recycle bin or the history API) does **not** touch the base data.

---

## 8. Views

### 8.1 What a view holds

Each table has at least one view, and each view stores:

```jsonc
{
  "fields": [{ "id": "…", "width": 180, "hidden": false }],  // order and widths, grid only for width
  "frozen": 1,                                                 // grid: frozen columns
  "rowHeight": "short",                                        // grid: short | medium | tall
  "sorts":   [{ "fieldId": "…", "dir": "asc" }],
  "filters": { "op": "and", "conditions": [{ "fieldId": "…", "is": "isAnyOf", "value": ["…"] }] },
  "groups":  [{ "fieldId": "…", "dir": "asc", "collapsed": ["…"] }],
  "board":   { "fieldId": "…", "cover": null, "hideEmptyLanes": false, "cardFields": ["…"] },
  "gantt":   { "startFieldId": "…", "endFieldId": "…", "colorFieldId": "…", "scale": "week" }
}
```

**Views are shared**: whoever may change the base's structure changes a view for everyone, live, as in
Airtable. Anybody else — a reader, or an editor while the structure is locked — can still sort, filter,
group, hide fields and resize columns **for themselves**. Those changes stay in the browser (per view,
in `localStorage`), are marked as theirs by a dot on the open view's segment, and are cleared from its menu
(Reset to the Shared View). A "Save to
view" for structure editors who would rather adjust privately first is not built (§21).

**Filtering** is not on your list but is included here: sorting and grouping without filtering is not
something anybody uses. The conditions are typed per field type (is / is not / contains / is empty /
before / after / is within the next N days / has any of / is me for a user field). Filters combine with
and/or, one level deep at first.

### 8.2 Where sorting, filtering and grouping happen

**In the browser.** A table's live records are all loaded (up to the limit in
[§16](#16-limits-and-performance)), and sorting, filtering and grouping are recomputed when they
change, so a live edit moves a record to its new place immediately. The server does the same work only
for the API and embedded views ([§12.5](#125-embedding-a-view-in-a-page)), and **the two have to give
the same order** ([§17](#17-gotchas)). That is why the comparators live in `@backend/records`, which
both sides run: one module, imported by the frontend from the backend
([§19.1](#191-what-is-built-shared-from-the-start)).

Sort rules per type: text uses `Intl.Collator` with the site's locale and `numeric: true`, select uses
choice order (not alphabetical), checkbox puts checked first, user and page sort by display name, and
empty cells sort last in both directions.

**A live edit that would move the row under the cursor** (sorting by the field being edited) is held:
the record stays in place, marked, until the cell editor closes, as Airtable does. Otherwise the row
disappears from under the person typing.

### 8.3 Grid

- Virtualized rows and columns. Only the visible cells are in the DOM, so 20,000 rows × 50 fields
  scroll smoothly.
- Keyboard navigation like a spreadsheet: arrows, Tab, Enter to edit and Enter to commit, Esc,
  Shift-selection, Ctrl/Cmd+C/V/X, Delete clears, Ctrl/Cmd+Z undo. ARIA `grid` roles.
- Typing over a selected cell starts editing with the typed character, as in a spreadsheet.
- Paste of a rectangle: from TSV (what Excel and Google Sheets put on the clipboard) with
  per-type parsing, extending the table with new records if the paste goes past the last row (after a
  confirmation over 100 rows).
- Column resize, reorder, hide, freeze, and "add field" at the right edge. A field header menu holds
  sort, group, filter by this field, edit, duplicate, insert left/right, and delete.
- A **record detail panel** (the row's "expand" button, and `?record=<id>` in the URL as a deep
  link), 1,280px wide where the base allows: the primary field as its heading, edited in place, and
  every other field as a form in two columns — text, long text, markdown and URL fields in the wide
  one, everything else in a narrower one beside it, each label above its value, one column under
  the other on a narrow screen. The side column always ends with who created the record and when,
  and who last modified it and when, whether or not the table has those fields (a field of one of
  those types is shown there rather than in its own place). The record's history in a second pane on request, and its comments under
  the main column's fields ([§12.3](#123-comments)).
- A summary footer per column (count, filled, sum, average, min, max, earliest, latest), per view.
- Grouping draws collapsible group header rows with the group's count and the footer summaries per
  group. Grouping on a multiple select or labels field puts a record **in each group it belongs to**, as
  Airtable does, and dragging between groups is disabled for those fields.
- A new record added in a filtered or grouped view gets the values that keep it visible: the view's
  "is" filters and the group it was added in.

### 8.4 Board (kanban)

- Grouped by a **single select, user (single), or checkbox** field: one lane per choice, in choice order,
  plus an "uncategorized" lane for empty cells. Multiple select and labels are refused as a board field,
  because a card cannot be in two lanes and dragging would be ambiguous.
- Dragging a card to another lane is a `record.update` of that field. Dragging within a lane is a
  `record.move`, with a new `position` between the neighbours. This uses the record's one shared order,
  so it also changes the grid's unsorted order. That is Airtable's behaviour, and per-view orders were
  rejected as a lot of state for little gain.
- If the view has a sort, manual reordering within a lane is disabled, with a hint explaining why.
- Lanes can be collapsed, and a lane can be added from the board, which adds a choice to the field (if
  the user may edit the structure).
- A lane's **…** menu: Collapse (Expand on a collapsed lane); for structure editors, Edit Field (the
  field the board is laid out by) and Move Left / Move Right, which move the lane's choice past the
  next lane that is a choice in the field's list — so only a single select's lanes move, never a
  user's (ordered by name) or the lane of records with none (always last), and a lane hidden for being
  empty is stepped over. Under **Items**, Remove All deletes the records the lane shows, which leaves
  alone any the view filters out or a search hides, after a confirmation naming how many. They go to
  the trash as any deleted record does.
- A lane's **+** opens a card at its foot with one input, the primary field, focused. Enter commits the
  record, with the lane's value and whatever the view's filters imply; Esc, or leaving it empty, drops
  it, and nothing is committed until then. The record panel is the card's to open afterwards, not a step
  of adding one.
- A card shows the primary field plus chosen fields. A cover image is an option once attachments exist.
- Uses `sortablejs` / `vuedraggable`, which are already dependencies.
- **Swimlanes** (a second grouping across the lanes) are a later addition.

### 8.5 Gantt (roadmap)

- Needs a **start date** field, and either an **end date** field or nothing. With no end, a record is a
  milestone (a diamond). Date fields without a time are the normal case. Fields with a time are drawn
  to the hour at day zoom.
- A list column on the left (the primary field plus chosen fields), a timeline on the right, scrolled
  together vertically.
- Scales: day, week, month, quarter, year. Pan by dragging the background, zoom with Ctrl+wheel
  (`d3-zoom`, already a dependency). Weekends are shaded, a line shows today, and the first day of the
  week follows the user's locale.
- Dragging a bar moves both dates. Dragging an end resizes it. Dragging on an empty row (a record with
  no dates) creates its bar. Each is a single `record.update`.
- Records with no start date are listed in an "unscheduled" tray, and dragging one onto the timeline
  schedules it.
- Grouping makes swimlanes (by select or user), with collapsible headers.
- The bar colour comes from a select field, or the table's colour.
- **Dependencies** (arrows, "finish to start") need a link-to-record field, and are later
  ([§18](#18-suggestions-and-later)).
- Drawn as SVG for the bars over an HTML list, both virtualized vertically.
- Dates are `PlainDate` from end to end. A drag computes days, not milliseconds
  ([§17](#17-gotchas)).
- **End dates are inclusive**, which is what people type ("ends 31 March" means it includes the
  31st). The bar is drawn to the end of that day, and a record whose start and end are the same day is
  a one-day bar, not a milestone. A duration shown anywhere is `end - start + 1` days.

---

## 9. Tabs

- A tab is a table. Tabs sit in a bar at the **top**, under the base's header (§11.3), as in Airtable. The
  bottom of a long page is far away and conflicts with the page footer. When there are more tabs than
  fit, the bar scrolls, and a menu at its end lists them all.
- The bar is drawn as the page's Article / Talk / Links strip (`.page-view-tabs`), with the tabs at the
  start of the line: a grey strip with the open table cut out of it in the colour of the view's toolbar
  below, so the table and its toolbar read as one surface. A dot in each tab carries the table's colour.
- Under it, **one toolbar for the open view**, on one line: the table's **views as segments** (icon and
  name, one click to switch), a **+** to add a view (structure editors), then the view's controls, then
  search and Add a Record at the end. The open view is drawn as a field, with a chevron for its menu
  (Rename, Duplicate, Delete for structure editors; Reset to the Shared View for a reader with their own
  settings); double-clicking it renames it. Not a second row of tabs under the tables', and not a
  dropdown, which made every switch two clicks.
- When the line runs short it gives way in order: first the controls that are off drop their word and
  keep their icon (named in a tooltip), then views fold from the end into a "… N" menu after the last
  segment shown. The open view is never folded; picked from that menu, it takes the last place shown.
  **Alt+[** and **Alt+]** step to the previous and next view, from anywhere in the base but a text
  field. (Not Alt+1…9, which Firefox on Linux keeps for switching browser tabs.)
- A control that is on becomes a chip naming what it does ("Filtered by Status", "Sorted by 2 fields",
  "3 hidden fields"); one that is off is an icon and a word. What is changed now and then (row height)
  is under a "…" View Options menu. Search is a magnifier until opened, by a click or Ctrl+F from inside
  the base, and stays open while it holds something. On a phone the controls move to a line of their
  own that scrolls sideways.
- Add, rename (double-click), reorder (drag), colour, duplicate (structure only, or structure and
  records), and delete. Deleting a tab hides it and keeps everything (`deletedAt`). A **trash** in the
  History panel lists deleted tabs and records, with Restore.
- The default tab is the first one. `?tab=<tableId>&view=<viewId>` in the URL selects the tab and view,
  so a link can point at a particular view.
- Each tab's records are loaded when the tab is first opened, not all at once.
- Linking records across tabs (relations) is the reason to have tabs at all in Airtable. It is listed
  under later work ([§18](#18-suggestions-and-later)), but the field type and storage are kept
  compatible with it from the start.

---

## 10. Permissions

Page rules, evaluated against the base's page, as everywhere else. **No new global permission is
needed**, and none is proposed.

| Action | Needs (on the base page) |
| --- | --- |
| See the base, follow it live | `read:pages` (and, while it is not live, `write:pages` or `manage:pages`, as for any unpublished page) |
| See its history and its trash | `read:history` as well, as for page history |
| Edit records (cells, add, delete, reorder, restore records) | `write:pages` |
| Edit structure (tabs, fields, field types, choices, views) | `write:pages`, unless the base's **structure lock** is on, in which case `manage:pages` |
| Turn the structure lock on or off | `manage:pages` |
| Lock the whole base against edits | `manage:pages`, the existing edit lock (`isEditLocked`). The room becomes read-only for everybody, and the API refuses with 423. |
| Create a base | `write:pages` at the path, as for any page |

**Why a structure lock instead of a new permission.** "Everyone fills it in, only the owners change its
columns" is the most common way a shared table is run. `manage:pages` already means "may do more than
edit this page", and the edit lock is the same kind of switch. This keeps the global permission list as
it is. Note that, per the permissions rules, `manage:pages` does not imply `write:pages`, so
structure editing under a lock asks for both.

**Checked on every batch, not only at the handshake.** The page collab socket checks once when it opens
(`controllers/collab.ts`). For a page that is fine, because a save still asks again. For a base the
batch *is* the save. The room keeps the result of the access check per connection and drops it when
the `groups`/page-rules caches are reloaded (the event that already exists for that), so it costs no
query per batch. Revoking someone's access takes effect on their next batch.

**Guests.** A base readable by guests can be followed live by guests, as a live note can, with read-only
connections and no presence. Guests never write to a base, whatever the rules say, because the change
log needs an author. A guest connection per reader on a popular public base is a cost to watch
([§16](#16-limits-and-performance)).

**No approvals.** An edit cannot wait for review one cell at a time, so approval rules never apply
to a base: not to its data, and not to its page either. `approvals.findSubmitRule` answers "none" for a
page with the `base` editor, so even a base's properties are saved directly. The approval rule editor
says so under its path matcher ("Bases are never held for approval"). People who may only suggest
edits elsewhere get nothing to suggest with here: they read the base.

**What a reader sees in a page or user cell** is limited by what they may see elsewhere
([§11.2](#112-the-page-field)).

---

## 11. The base page in the wiki

### 11.1 Creating, templates, duplicating, moving, deleting

- **New Page → Base** creates the page with one tab ("Table 1"), a primary field ("Name"), and a grid
  view, ready to type into. Also offered: **from CSV / XLSX**, which creates the base from a file (one
  tab per sheet for XLSX).
- **Templates**: a base page can be a template (`isTemplate`). Creating from it copies the structure, all
  views, and optionally the records (a checkbox in the From Template dialog, on by default for small
  ones).
- **Duplicate** copies the base the same way, as a new base with new ids and an empty history that starts
  with "duplicated from …".
- **Move and rename**: nothing to rewrite, because everything is keyed by ids.
- **Delete**: the page goes to the recycle bin, `bases.deletedAt` is set, and open rooms are closed with
  "this base was deleted" (the equivalent of `collab.noteDeleted`). Restoring brings it back. Purging
  removes the base and its data.
- **Convert to another editor**: not offered. `interchangeableEditors` already returns nothing for a
  content type no other editor shares.

### 11.2 The page field

- Stores page ids, so moving or renaming a page rewrites nothing. A deleted page is drawn as
  *missing* and comes back if the page is restored.
- **A page the reader may not read is drawn as "restricted page"**, never with its title, in the grid,
  the board, the gantt, history, exports for that reader, and the API. The title would leak exactly what
  the page rules hide. Resolution is batched: the client asks once for all page ids in the loaded tab
  (`POST …/bases/:baseId/resolve-pages`), and the server answers with title, path and icon for those it
  may show, and `restricted` for the rest.
- The picker is the existing page picker. `under` limits it to a subtree.
- **Links**: page references from a base count as links to those pages (`pageLinks`), so the base
  appears in the target's backlinks, and a page delete warns that a base links to it. This is
  recomputed on export cadence, not on every edit ([§13](#13-storage-targets)).
- A *"create a page for this record"* action, which creates a page from a chosen template, titled after
  the record, and puts it in a page field, is a useful later addition.

### 11.3 How the page looks

- The base page has **a layout of its own** (`showBaseLayout` in `pages/Index.vue`): the full width,
  with no table of contents, no sidebar, no page header and no actions rail. The breadcrumb bar stays.
  In place of the page header, the base draws its own (`BasePageHeader.vue`): the page's icon, title and
  description on the left, then the controls that act on the whole base — who else is in it, whether it
  is live, undo and redo, its history — the watch bell, and one menu. That menu holds what the rail
  offered and a base keeps: **Page Settings**, Duplicate, Rename / Move and Delete Page, the CSV export
  and import, the page's edit lock and the structure lock. Edit and Print are gone. **Page Settings
  opens the properties panel over the base**, with no editor: the panel writes to the page store and the
  page is saved without one, as the article layout's rail button already does. Closing the panel with
  changes pending asks once — Save (with the reason for the change, where the site asks for one),
  Discard, or Keep Editing, which Escape also gives, so no way of dismissing the question loses the
  changes. It is offered on a locked page too, since the panel is where the lock is lifted.
  `EditorBase.vue` is only what a NEW base is created in: an existing base is never opened in an
  editor, and `/_edit/...` on one is sent to the base itself (`pageEdit` throws `ERR_PAGE_IS_BASE`,
  which the page view answers with a redirect rather than an error). A base still waiting for its password shows the normal lock screen. The tab bar and the view toolbar sit under the base's header.
  On a phone the header keeps the title, the status dot, history, the bell and the menu.
- Readers get the same component, read-only: they can switch tabs and views, sort, filter and group for
  themselves, and expand records. Seeing the base's history asks `read:history`, as page history does.
- **Small screens**: the grid becomes a list of records, each one expanding to the detail panel. Board
  and gantt stay as they are, scrolled sideways.
- **Printing** prints the current view as a plain table.

---

## 12. Integration with the rest of the wiki

### 12.1 Search

The base's `searchContent` is derived from its data: the base title, tab names, field names, and the
text of text, long text, markdown, select, labels, email and URL cells (not numbers, dates, users or pages), capped at a
fixed size. It is rebuilt at export cadence ([§13](#13-storage-targets)), so search lags live edits by
a few minutes, and that is acceptable. A search hit opens the base.

Later: hits on individual records, linking to `?record=<id>`. This needs the record to be the unit of
search and an index of its own. Not in the first release.

### 12.2 App shell and SEO

A crawler or a client without JavaScript gets the page's `render`. For a base this is a plain HTML
table of the **first tab's first view**, at most `RENDER_ROW_LIMIT` (200) records, with a "this base
has N more records" line, built by the server at export cadence and sanitized like any render. This
gives search engines and link previews something, and feeds `searchContent`. (See the app shell rule for
where a page's render ends up.)

It is one document for every reader, so a page cell in it is a link by id (`/i/<id>`) reading "Page",
never the page's title or path, and a view sorted by a page field leaves its records in the table's
order: either would tell a reader about a page they may not read
([§11.2](#112-the-page-field)).

### 12.3 Comments

A base page has **no Article / Talk / Links strip**: the base is a workspace rather than an article, so the strip would only be chrome over its own tabs, and a link to `#talk` or `#links` opens the base. Its backlinks are still recorded. Page Properties likewise leaves out what is about a page body: the Relations, Scripts and Sidebar sections, everything but **Allow Comments** under Social, and **Use as Template** under Visibility.

What is discussed is **a record**, at the foot of its panel, exactly as a page is on its Talk tab:

- They are the wiki's own comments with a `recordId`, under `read:comments`, `write:comments` and
  `manage:comments` on the base's page. Commenting does not take `write:pages`. A site whose comments are
  at a third party has none here, and the base's **Allow Comments** turns them off.
- The base itself takes no comments: a comment that names no record is refused, and so are annotations.
- The grid and the board show how many comments a record has. The gantt does not.
- They are live, through a `comments` notice in the base's room, sent only to whoever may read comments.
- They are not part of the base's history and do not move when a record was last modified.
- A deleted record takes its comments out of sight, and a restore brings them back.
- Whoever watches the base is notified, one entry per record. The people a record names are not, unless
  they are mentioned.
- A link to a comment is the record's (`?table=…&record=…`) with `#comment-<id>`.

### 12.4 Notifications, watching, mentions

- **Watching** a base page never notifies per edit. A watcher gets a **daily digest**: one entry per
  base that changed that day, such as "Tasks: 34 changes by 3 people, 5 records added", built from the
  change log and linking to the History panel filtered to that day. Immediate notifications are only
  for the later `user` field option `notify` ("you were assigned").
- **Delivery.** No digest schedule exists yet (the fan-out has the seam for one, `emailAfterFor`), so the
  digest is a **notification category of its own**, `baseActivity` (`notifications/categories/`), not a
  mail-only digest. A daily task (`tasks/simple/base-activity-digest.ts`, off `SYSTEM_SCHEDULE`) reads
  the change log since its last run. It writes one `baseActivity` entry per watcher per base that
  changed, excluding changes the watcher made themselves. The entry goes to the inbox and to mail by
  the user's ordinary preferences for the category. A watcher who may no longer read the base gets
  nothing, checked as any notification is. If a general digest is built later, this category folds
  into it.
- `@mentions` inside long-text cells are later.

### 12.5 Embedding a view in a page

`block-base` (in `blocks/`): shows one view of a base inside an ordinary page, read-only, fetched when
the page is read (as `block-index` does), filtered for the reader. Props: base page, tab, view, row
limit, fields. This is the first later addition to build. It needs the server-side
sort/filter ([§8.2](#82-where-sorting-filtering-and-grouping-happen)), and its row count must be
computed after filtering, for the structured-data spec's reason. Clicking through opens the base on
that view.

### 12.6 REST API and MCP

REST, under `/_api/sites/:siteId/bases/:baseId`, page rules checked in the handler (the
`No route-level permissions:` pattern), `config.scope` for personal tokens:

- `GET …` structure (tabs, fields, views), `GET …/tables/:tableId/records` with paging, `filter`,
  `sort`, `fields`, accepting field ids or names.
- `POST …/changes`, which takes the same operation batches the socket does, and goes through the same
  commit path, so the API cannot do anything the editor cannot and live rooms see API writes
  immediately.
- `GET …/changes?since=` for gap fill. The changes are the history, so they are listed only with
  `read:history`; without it the answer is empty and says whether anything was missed (`complete`), and
  the client reloads.
- `GET …/tables/:tableId/export.csv`, `POST …/tables/:tableId/import` (CSV, with a dry-run).

MCP (`mcp/tools/bases.ts`), under the same groups, scopes and page permissions as any page:

- **Reading**: `list_bases`, `get_base` (structure), `query_base_records` (filters, sorts, a view,
  paging, and summaries computed over every match).
- **Records**: `add_base_records`, `update_base_records`, `delete_base_records`.
- **Structure**: `create_base`, `create_base_table`, `update_base_table`, `add_base_fields`,
  `update_base_field` (conversions included), `create_base_view`, `update_base_view`,
  `delete_base_item`.

Everything is named rather than given by id, in both directions, and each change is one commit through
`POST …/changes`, marked `via: 'mcp'`. Restoring what was deleted, reading the history and locking the
structure are left to people. Structured rows are a much better fit for an agent than
search when the question is "which tasks are overdue".

### 12.7 Everything else

| Area | What changes |
| --- | --- |
| **Storage targets** | [§13](#13-storage-targets) |
| **Backups** (`wkbackup`) | The six tables, restored after pages. A backup of a big base is large. Change history can be left out of a backup as an option. |
| **Webhooks** | A `base:changed` event, debounced per base (at export cadence), carrying the `seq` range, not the operations. Per-record events are later. |
| **Audit log** | Base created and deleted (already as page events), structure lock changed, a table restored to a point in time, a CSV import, a history retention purge. Not individual cell edits, which are in the change log. |
| **Metrics** | Number of bases, records, changes per day. |
| **Maintenance mode** | A site in read-only maintenance makes every base room read-only and refuses `POST …/changes`. |
| **Page lifecycle rules** | A data change moves `contentUpdatedAt` (debounced, at export cadence), so "review after 180 days" counts from the last edit. Rules work unchanged otherwise. |
| **Page problems / content fixes** | A `basePageMissing` check (page fields pointing at deleted pages) is a cheap addition later. |
| **Locale groups** | A base page cannot join a locale group. The properties panel hides the translation controls for one, and linking it from another page's translations is refused. A multilingual site makes a base per language if it wants one. |
| **Tools overlay** | "Export to CSV", "Import CSV", "Restore to a point in time". |
| **Importers** | Confluence and XWiki tables stay as page content. A later Airtable/CSV/XLSX importer creates bases. |
| **Site setting** | The **Base editor** under Admin → Editors (`editors.base`), on by default — a new site gets it from `models/sites.ts`, an existing one from the migration that created the tables. It is a page kind like the blog and the feedback board, so it is switched the way they are: off, New Page → Base is gone, and the bases a site already has keep working and stay editable, as every other editor's pages do. It does not need `collaborativeEditing`: a base's socket only carries what was already committed. |
| **Locale strings** | `bases.*`, `editor.base.*`, `admin.bases.*` in `backend/locales/en.json`. |
| **Rule file** | `.claude/rules/bases.md`, with `paths:` covering everything below, once the first piece is built. |

---

## 13. Storage targets

A base is written to the storage target like any page. The questions are **in what format** and
**how often**.

**Format.** One JSON document per base at the page's path, `<path>.json`, with the editor at the top
level, as every `.json` page a storage target writes does (so `importTree` recognises it without
`EDITOR_FOR_PAGE_EXTENSION`):

```jsonc
{
  "editor": "base",
  "title": "…", "description": "…", "tags": [], /* the usual page metadata */
  "content": { /* the base settings document */ },
  "tables": [
    {
      "id": "…", "name": "Tasks", "color": "blue", "primaryFieldId": "…",
      "fields": [{ "id": "…", "name": "Status", "type": "singleSelect", "options": { … } }],
      "views":  [{ "id": "…", "name": "Board", "type": "board", "config": { … } }],
      "records": [
        { "id": "…", "order": "a0", "cells": { "<fieldId>": "…" }, "createdAt": "…", "createdBy": "…" }
      ]
    }
  ]
}
```

- **Deterministic**: tables, fields and views in their order, records sorted by `position` then `id`,
  cell keys and the `users` / `pages` maps in a fixed order, pretty-printed as every JSON page is. A
  cell edit is then a small, local diff in git (a line or two, not one line: the storage helper writes
  every JSON page with one value per line).
- **Portable references**: a page cell is written as the target's path, with its id beside it. A user
  cell is written as the account's **id and display name**, never its email, which anyone reading the
  repository would otherwise see.
- Deleted records and the change history are **not** exported. Git has its own history.
- An alternative is a folder per base with one CSV per tab plus a `base.json` for the structure. It is
  friendlier for people editing in a spreadsheet, and loses types and ids. JSON is proposed. CSV is what
  the explicit export is for.

**Cadence.** A base cannot be committed on every cell edit. The `exportBases` task runs every minute on
whichever instance takes it, and exports a base once it has been quiet for two minutes, or at the latest
thirty minutes after its oldest unexported change while edits continue (`EXPORT_QUIET_MS`,
`EXPORT_MAX_WAIT_MS` in `models/bases.ts`). It compares `bases.seq` with `exportedSeq`. The same step
rebuilds `render`, `searchContent`, `pageLinks` and `contentUpdatedAt`. One storage commit per export,
authored by whoever made the last change in it. Any save of the page itself (a rename, a move, a tag)
writes the document too: `storage.mirrorPage` puts it in place of the page's empty content, and
`listForStorage` does the same for a target's full dump.

**Export only.** A base file found by a storage import (a pull, a disk import) is **skipped**,
neither read nor deleted, and the import log says so once per file. A base whose file was edited in git
keeps its own data, and the next export overwrites the file. The README a storage target writes, if
any, and the Admin → Storage screen say that bases are exported and not imported.

*Later, reading it back:* an incoming base file would replace the base's structure and records as one
change with `via: 'import'`, recorded in history like any other change. Records and fields would be
matched by id, so a hand edit to one line in git becomes a one-cell change. Invalid cells would be
dropped and reported as a page problem. The file format above is designed so that this needs no
change to it.

---

## 14. Frontend architecture

| Piece | Where |
| --- | --- |
| Page | `pages/Index.vue` picks `PageBase.vue` for `editor === 'base'`, through `defineAsyncComponent`, so nobody downloads the grid until they open a base. |
| Store | `stores/base.js`: the structure, the records of the tables opened (outside Vue's reactivity, with a revision per table), the commit queue, pending cells and what arrived for them meanwhile, the `seq` buffer and gap fill, undo/redo, presence, and the socket itself (`MESSAGE_BASE` and awareness frames). One base open at a time. |
| Operations | `helpers/baseOps.js`: an operation applied to the local copy, and the inverse of an applied change. |
| Grid | `components/records/RecordGrid.vue` (rows virtualized with `@tanstack/vue-virtual`), `RecordCell.vue` (every type drawn) and `RecordCellEditor.vue` (every type edited) |
| Board | `components/records/RecordBoard.vue` (vuedraggable) |
| Gantt | `components/records/RecordGantt.vue` (HTML bars over a virtualized list; no SVG or d3 was needed) |
| Toolbar | The views (segments, the "…" menu of those folded, `fitViews`), search and Add a Record in `PageBase.vue`; the controls in `components/records/RecordViewControls.vue`: fields, filter, group, sort, board and timeline settings, and View Options (row height) |
| Record source | `composables/recordSource.js`: the views inject it, `PageBase.vue` provides the base store as it ([§19.1](#191-what-is-built-shared-from-the-start)); a dialog is handed it as a prop |
| Panels | `components/base/BaseRecordPanel.vue`, `BaseHistoryPanel.vue` (history and trash), `BaseChangeLines.vue`, `BaseCsvImportDialog.vue` |
| Field types | Imported as `@backend/records`: the backend's module, not a copy ([§19.1](#191-what-is-built-shared-from-the-start)). Its alias and `server.fs.allow` entry go in `vite.config.js` beside `@backend/sanitizeRender`'s. |
| Dialogs | Field editor, view settings, history panel, record detail, CSV import |

**The grid is built in-house.** There is no grid library in the dependencies. The ones that would do this
job are either heavy and licensed commercially (Handsontable, AG Grid's useful parts) or headless and
leave the hard part (editing, selection, paste) to us (TanStack Table). A virtualized DOM grid scoped
to exactly these field types is a moderate amount of code and matches how the rest of the frontend is
built (the `W*` components). The one dependency is a small virtualizer, `@tanstack/vue-virtual` (MIT,
a few kB), for rows and columns in the grid and rows in the gantt.

Dark mode, the `.w-dark-surface` rule, the "no two statements in a template attribute" rule and
locale strings apply as everywhere.

---

## 15. Backend architecture

| Piece | Where |
| --- | --- |
| Tables | The six in [§4](#4-storage), in `db/schema.ts`, one generated migration (`--name=bases`) |
| Model | `models/bases.ts`: load, commit (validate, apply, log), history, restore, export, derive render/search |
| Field types | `helpers/records/` (`fieldTypes.ts`, `views.ts`, `positions.ts`, re-exported by `index.ts`): validation and normalization per type, conversions, formatting, comparators, filters, `applyView`. Shared with the frontend and not specific to bases ([§19.1](#191-what-is-built-shared-from-the-start)). Tested with `node --test` (`helpers/records/*.test.ts`). |
| Room | `core/collab.ts`: the `base:` room kind, `MESSAGE_BASE`, broadcast, relay. No seeding and no persistence. |
| Socket handshake | `controllers/collab.ts`: route a base page to its room with a read-only or writable member |
| API | `api/bases.ts`, schemas in `api/schemas/base.ts` |
| Export job | Debounced in the model. A `tasks/simple/export-bases.ts` sweep on `SYSTEM_SCHEDULE` catches anything left unexported (a crash, an instance that went away). |
| MCP | `mcp/tools/bases.ts` |
| Page hooks | `models/pages.ts`: the `base` editor in the editor maps, create/duplicate/delete/restore/purge hooks |

---

## 16. Limits and performance

Starting values, all in `base.yml` so an administrator can raise them:

| Limit | Value | Why |
| --- | --- | --- |
| Records per table | 20,000 | Everything is loaded into the browser. Past this, an Airtable-sized base needs server-side paging, which is a different design. |
| Fields per table | 200 | |
| Tabs per base | 50 | |
| Cell size | text 1,000, long text and markdown 100,000 characters | |
| Operations per batch | 10,000 | A paste of a whole sheet |
| Batches per connection | 20 per second, as a token bucket (`helpers/tokenBucket.ts`) | A runaway client |

- **Loading a 20,000-row table**: about 5–10 MB of JSON. The REST load is compressed, and a tab is only
  fetched when opened.
- **Commit cost**: one row lock on `bases` per batch serializes writers on one base, so a base gets on
  the order of a few hundred commits a second. That is far beyond what people typing produce.
- **Read-only sockets**: a popular public base opens one idle socket per reader. The proposal is to cap
  live readers per instance (`bases.maxLiveReaders`). Past the cap, a reader gets the data without live
  updates and a "refresh for latest" notice.

---

## 17. Gotchas

- **Dates are calendar dates.** A `PlainDate` turned into a `Date` or an `Instant` moves by a day for half
  the world. That mistake can be made in the cell editor, the paste parser, CSV, the gantt's drag
  arithmetic, relative filters ("next 7 days" is in the **reader's** zone), and the API.
- **The server and the browser must sort the same way.** `Intl.Collator` in Node and in each browser
  differs from Postgres collation. Server-side sorting is therefore done in JS on the fetched rows, not in
  SQL `ORDER BY`, at least for text.
- **A deleted field keeps its cells.** `field.delete` only sets `deletedAt`, so restoring it brings its
  values back. The cells are removed with the field, once the table's trash holds more fields than it
  keeps (`trimTrash`). A CSV export, the API, storage and
  search ignore cells of deleted fields (`loadRecords` leaves them out), so a client cannot be
  counted on to hold them, and `field.restore` is a bulk change: everybody reloads the table.
- **A field id reused across a duplicate.** Duplicating a tab or a base makes new ids for everything and
  rewrites the cell keys and the view configs that name them. Missing one leaves a view pointing at
  another table's field.
- **Gapless `seq` depends on the row lock.** Anything that commits a change (API, import, restore,
  conversion, retention) goes through the one commit function, or `seq` stops meaning anything.
- **Restoring a page version does not restore the base.** Say so in the UI ([§7.5](#75-relation-to-page-history)).
- **Leaking through references.** Page titles in page cells, user emails anywhere, and counts in
  embedded views. Also in **history**: a before/after value in a page cell is drawn under the same rule.
- **Leaking through history.** History holds what was overwritten and deleted, so every way of reading it
  asks `read:history`, `changes?since=` included. A record copied in from elsewhere stays in history
  after it is deleted, which a careful administrator may want to purge. A "purge record from history"
  action under `manage:pages` is a possible addition.
- **The structure lock and the API.** The API commit path has to apply the same check as the socket. Since
  both go through one commit function, put the check there, not in the socket handler.
- **Undoing a type conversion** restores every cell's `before`, which on a big table is a big batch. It
  goes through the `refetch` path, not the broadcast payload.
- **`position` keys grow.** Repeatedly inserting between the same two records lengthens fractional keys. A
  rebalance (a `record.move` batch rewriting all keys in a table) is run when a key passes a length,
  as one change.
- **Copying from Excel** gives localized numbers and dates ("1.234,5", "31/03/2026"). The paste parser
  uses the user's locale and asks when a date is ambiguous across a whole column.
- **Two people converting the same field** at the same time: the second is validated against the first's
  result, and most likely refused.

---

## 18. Suggestions and later

Roughly in order of value:

1. **`block-base`**, a view embedded in an ordinary page ([§12.5](#125-embedding-a-view-in-a-page)).
2. **Link to another record** (a relation between tabs, two-way), plus **lookup** and **rollup** fields.
   This is what turns tabs into a real database. It also enables gantt dependencies.
3. **Attachments field**: assets uploaded into a hidden folder per base, like live note images.
4. **Calendar view** over a date field. It is cheap once the gantt's date handling exists.
5. **Formula field**: an expression over the record's own fields, computed in both the browser and the
   server from one small expression language. It is never stored. The evaluator goes in the shared
   shared `@backend/records` module, so the browser and the server cannot disagree.
6. **Forms**: a public or internal form that adds a record, for people who may not edit the base, along the
   lines of feedback idea submission. Probably a new permission question, so the maintainer's call.
7. **"Assigned to you" notifications** from a user field with `notify` on, and "due soon" from a date field.
8. **Automations** ("when Status becomes Done, set Completed to today"), later still.
9. **Record-level search results.**
10. **Swimlanes on the board.**
11. **Character-level merge for long text**, with a `Y.Text` per open cell, as a room-scoped CRDT only
    while it is being edited and committed as an ordinary value when it closes.
12. **XLSX export**, and import of Airtable CSV exports with their types guessed.
13. **Personal views** (saved, visible only to their creator).
14. **A structured-data source for a tab**: a tab whose records are the pages of a data schema
    ([§19](#19-relation-to-structured-data)).

---

## 19. Built for structured data later

Bases come first. They are built so that `dev/specs/structured-data.md` can be added on top of them
later without rewriting anything.

`dev/specs/structured-data.md` proposes typed fields **on pages**: each page is a record, and the data is
saved and versioned with the page. Bases put records **inside one page**. They solve different
problems, and both are worth having:

| | Structured data | Bases |
| --- | --- | --- |
| A record is | a page, with a body, a path and its own page rules | a row, with no body |
| Saving | the page save, versions, approvals | continuous, change log |
| Scale | tens to a few thousand pages | up to 20,000 records per tab |
| Good for | working groups, products, people, anything that deserves a page | task lists, inventories, trackers, roadmaps, anything a spreadsheet is used for today |

### 19.1 What is built shared from the start

These are the rules bases are built to. Each one costs little now and would be a rewrite later.

1. **Field types are a module of their own, not a part of bases.** It is `backend/helpers/records/`
   (an `index.ts` plus a file per type), never named after bases. Per type, it holds the option schema,
   validation and normalization of a value, conversion from other types, formatting, the comparator,
   and the filter operators, plus `applyView` and later the formula evaluator. It knows nothing about
   records, tables, pages or the change log. It takes field definitions and values, and nothing else.

   **It is written once and the frontend imports the backend's file**, as `@backend/records`
   through a Vite alias. That is exactly how `@backend/sanitizeRender` is shared today, so the same
   conditions apply (see the top of `helpers/sanitizeRender.ts`):

   - **No runtime import of any package.** A bare import would be resolved against
     `backend/node_modules` by the frontend build. So no es-toolkit here: the module uses the language,
     `Intl` and `Temporal` only. `Temporal` is a global on both sides, native in Node 26 and polyfilled by
     `boot/temporal.js` in the browser. `import type` is fine, since it is erased.
   - **No `WIKI`, no database, nothing from `models/` or `core/`.** It only imports its own sibling files,
     with their `.ts` extension, as every backend import is written.
   - **The folder is named in `server.fs.allow`** in `vite.config.js`, or the dev server refuses to serve it.
   - **It is type-checked by the backend's `tsc`, and linted by the backend's oxlint.** The frontend lints
     only its own tree.
   - **Tested with `node --test`**, which runs `.ts` directly and needs no dependency. Neither workspace
     has a test runner today, so this adds an `npm test` script to the backend. The cases include the
     ones that matter most: sorting across locales, date parsing, conversions, and empty values. They
     are what keeps the server's view evaluation and the grid's in step.

   The alternative, a copy in each workspace kept in step by shared test cases, was rejected. Two
   comparators would eventually disagree, and an embedded view would then show a different order from
   the base it came from.
2. **One stored shape per type, for both features.** A field is `{ id, name, type, options }`, and a
   value is stored keyed by the field's id. Bases use UUIDs as ids. Structured data will use its
   readable keys (`status`). The module does not care which. Select choices are
   `{ id, name, color }`, with the choice's id stored (§5), and structured data's draft has been updated
   to the same shape. "Empty" is the key being absent in both.
3. **Views read records through an adapter, never through the base store directly.** `RecordGrid`,
   `RecordBoard` and `RecordGantt` take a **record source**:
   ```js
   {
     fields,                     // field definitions, in the view's order
     records,                    // [{ id, cells, meta: { createdAt, createdBy, … } }], live-updating
     canEdit, canEditStructure,
     commit(ops),                // the operations of §6.2, or a subset
     resolvePages(ids), resolveUsers(ids)
   }
   ```
   A base table is the first source. "The pages of schema X in this folder" will be the second, with
   `commit` turned into page saves. That is why the components live in `components/records/` and are
   named after records rather than bases: nothing in them may import the base store.
4. **The view configuration is the query.** The `sorts` / `filters` / `groups` shape of §8.1 is the one
   format for both. Structured data's query language (its §11.2) is then a text syntax for the same
   object, not a second engine. Server-side evaluation (for `block-base` now, and `block-data-table`
   later) is one function, `applyView(records, fields, config, ctx)` in `@backend/records`.
5. **Reference resolution is shared**: page titles shown or marked "restricted" for the reader, and user
   names without emails. It is one helper used by the base API, which the data-table block will reuse.
6. **Permissions on content stay page rules.** Neither feature adds a global permission for editing data.

### 19.2 Where the two meet

The natural meeting point is a base tab whose rows are the pages of a schema
([§18](#18-suggestions-and-later) item 15). It is a second record source in the same views, so a
maintainer gets an editable grid, a board and a roadmap over working-group pages with no new view code.
Structured data's own suggestions §17.1 (bulk edit grid) and §17.3 (board, timeline) are exactly these.

---

## 20. Suggested order

Each phase is usable on its own.

1. **Storage and commit path.** The `@backend/records` module with its `node --test` cases and the backend's
   `npm test` script, the `@backend/records` alias, the tables, the migration, `models/bases.ts` with validation through it, the commit function, the change log, and `POST …/changes` / `GET …` over REST. The `base`
   editor in the page maps, create/delete/restore/purge hooks. No live editing yet: the API alone.
2. **Grid, live.** The `base:` room, the socket client, optimistic updates and rebase, presence,
   `PageBase.vue` with tabs and the grid (text, number, checkbox, date, selects, URL, email), and
   keyboard editing, copy and paste. The Base editor switch.
3. **Views: sort, filter, group** in the grid, shared and personal, and the remaining field types (labels,
   user, page with restricted resolution, long text, system fields). Field type conversion.
4. **History.** The panel, per-record history, restore of records, tabs, fields and whole tables, the
   trash, and undo/redo.
5. **Board.**
6. **Gantt.**
7. **The wiki around it**: export to storage targets with its cadence, render and search derivation,
   page links, templates and duplication, CSV import and export, MCP tools, webhooks, audit, backups,
   and the rule file. Storage is export only.
8. **Later**: from [§18](#18-suggestions-and-later), starting with `block-base` and record links.

---

## 21. Implementation status

As of 2026-12-18. Phases 1 to 7 of [§20](#20-suggested-order) are built, verified against a running
instance with the API (every operation, refusals, 20 concurrent commits numbered without a gap, a
5,000-record paste in about 200 ms, delete and restore through the recycle bin) and in a browser (edits
by typing, a change made elsewhere appearing live, presence, paste from a spreadsheet, grouping, a
board and a timeline made from the toolbar, the record panel, history, a field added through its
dialog, dark mode).

**Built**

- Storage, the commit path, the change log, and the REST API (§4, §6.2, §12.6).
- The MCP tools (§12.6).
- The live room: changes, presence, gap fill, reload on refusal.
- Every field type in §5, conversions with the loss counted before they are made, removed choices
  cleared from cells.
- Grid, board and timeline (§8), with sorting, filtering, grouping, summaries, hidden and resized and
  reordered fields, shared views and readers' own adjustments.
- Tables as tabs: add, rename, colour, reorder, duplicate with or without records, delete and restore.
- History (§7): the timeline grouped by person, table and five minutes; a record's own history; revert
  of any change; undo and redo; the trash with restore of tables, fields and records.
- Permissions (§10), the structure lock, the edit lock, translations refused, no approvals.
- CSV import into a table and export of a view; copying a base from a template or a duplicate.
- Search text, render, page links, freshness and the storage export (§12.1, §12.2, §13), export-only.

**Not built yet**, roughly in the order worth doing:

1. **The daily digest** for watchers (§12.4): the `baseActivity` notification category and its daily task.
2. **`block-base`**, a view embedded in another page (§12.5). `applyView` and the records route already
   answer what it needs.
3. **Restoring a whole table to a moment** (§7.3), server-side. Reverting change by change is built.
4. **History retention** (§7.4) and the purge of soft-deleted records past it.
5. **Webhooks** for base changes, and **metrics**.
6. **Rebalancing positions** when keys grow long (§17), and the **cap on live readers** per instance (§16).
7. "Save to view" for structure editors' private adjustments; swimlanes on the board; the small-screen
   list layout (§11.3).
8. Everything in [§18](#18-suggestions-and-later): record links, formulas, attachments, forms, a
   calendar view.
