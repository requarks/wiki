# Data Rooms

**Status:** all four phases of [§11](#11-suggested-order) are implemented. `.claude/rules/data-rooms.md` says
what has to stay true when changing it. [§12](#12-later) is not started.
**Covers:** the name, who can get into a room and how, how external people are let in, how the content
is stored and encrypted, what keeps it isolated from the rest of the wiki, the interface, what is left
behind after a deletion, and the order to build it in.

A data room is a temporary, private space where a few people, inside and outside the organisation, work
on sensitive files together. It holds markdown documents edited live and uploaded files. Nothing in it
is part of the wiki: it has no page, no path, no search entry and no copy in any storage target. When
the work is done, the room is deleted and everything in it goes with it.

The case it is designed around: a contractor reports a vulnerability. Somebody creates a room, sends the
contractor a link, both sides write up the findings, attach a proof of concept and review a patch. Two
weeks later the room is gone.

The constraints this is written against:

- **Being in the room is the only access rule.** No page rule, global permission or knowledge of the URL
  opens one ([§5](#5-access)).
- **Isolation is enforced by the browser and the database, not by convention.** The room's document
  carries its own Content-Security-Policy ([§7.1](#71-the-document)), and its content sits in tables
  that nothing else reads ([§4](#4-storage)).
- **The database is the only place content is written.** No storage target, no disk cache, no log.
- **It runs on more than one instance.** Rights, edits and deletions have to reach every replica.

---

## 1. The name

**Data Room** (decided). It is the established term for this exact thing: a private space where an
organisation shares confidential files with outside parties for the length of an engagement. An external
person who receives "you have been invited to a data room" knows what to expect.

| Candidate | For | Against |
| --- | --- | --- |
| **Data Room** | Established term. Reads naturally in an invitation and in the header | Slightly corporate. "Room" already means a collaboration room in `core/collab.ts`, so code always says `dataRoom` in full |
| **Enclave** | One word, distinctive, almost the same in every language. Says "isolated" | Does not suggest sharing. An odd word in an invitation |
| **Lockbox** | One word. Real-world lockboxes are how outsiders are given access | Too close to [Vaults](vault.md). Several languages translate both words the same way |
| **Clean Room** | Isolated, leaves nothing behind | Already means something else in software (reverse engineering) and in analytics |
| **Dossier** | One word, sensitive connotation | Simply means "folder" in French |

"Vault" is not available: [vault.md](vault.md) proposes it for encrypted folders of the wiki. The two are
different features and the interface should keep them apart:

| | Vault | Data Room |
| --- | --- | --- |
| What it is | A part of the wiki, encrypted | A space outside the wiki |
| Lifetime | Permanent | Temporary |
| For | Members of the organisation | A few named people, including external ones |
| Key | Held by people, entered to unseal | Held by the server |

---

## 2. Decisions

| | Decision | Why |
| --- | --- | --- |
| 1 | **The name is Data Room** | [§1](#1-the-name) |
| 2 | **Content is encrypted in the database from the first version** | Protects against a leaked backup or somebody reading the database, and keeps content out of query logs. Adding it later would mean a migration over every room ([§4.2](#42-encryption)) |
| 3 | **The URL is not a credential.** `/p/<key>` only says which room. External people get a link that also carries a secret after a `#` | A path ends up in proxy logs, browser history and chat previews. A fragment is never sent to a server. It also makes the plain URL safe to paste in a ticket ([§5.3](#53-external-people)) |
| 4 | **Administrators can list and delete rooms, and nothing else.** They see a room's name and who has access, never its contents | An exception to "`manage:system` bypasses every check". It is what lets the wiki tell a creator that a room is private ([§5.5](#55-administrators)) |
| 5 | **External people can edit**, if their pass says so and after giving a name | Working together on a fix needs it. It departs from the rule that guests never write in live notes |
| 6 | **Rooms expire**: 30 days by default, extendable, with a per-site maximum. A site setting, off by default, adds a "never expires" option | The feature promises to leave nothing behind, and people forget to delete things ([§8.1](#81-expiry)) |
| 7 | **Recovery snapshots for 24 hours**, nothing older, and managers can clear them | Enough to undo a mistake. A long history would keep a secret somebody pasted and then removed ([§4.4](#44-documents-and-their-history)) |
| 8 | **Nothing in a room loads from outside the wiki, except HTML files**, which may load external assets inside their sandbox | Kroki and PlantUML send the diagram's source to a public server by default, and an external image tells its host who opened the document ([§7.2](#72-markdown-in-a-room)). An HTML report is often unreadable without its stylesheet ([§7.4](#74-what-each-file-shows)) |
| 9 | **Finding people to add uses the existing `list:users` and `list:groups`.** Without them, a manager can only share by link | Same rule as page owners. Otherwise any creator could enumerate accounts ([§5.1](#51-creating)) |
| 10 | **The audit log records that a room was created, shared or deleted, by whom, with its id.** Never its name or its files | The log outlives the room, and a room's name can be sensitive by itself ([§8.3](#83-what-remains)) |
| 11 | **The wiki's upload limit applies per file.** A room holds 250 MB by default, set per site | Everything lands in PostgreSQL and its backups ([§4.3](#43-limits)) |

---

## 3. Goals and non-goals

**Goals (the first release)**

- Rooms created from **New Page → Data Room**, listed at `/_rooms`, opened at `/p/<key>`.
- Sharing with users, groups and external people, as viewer or editor, and revocable at once.
- Markdown documents edited live, with a split preview and a reader view.
- Uploads, with viewers for images, PDF, HTML and text, and a download card for the rest.
- Presence: who is in the room and which file they have open.
- Deletion, by hand or by expiry, that removes everything the wiki holds.
- A per-site switch and a `write:datarooms` permission.

**Non-goals**

- **End-to-end encryption.** The server can read a room while it runs. A design where it cannot was
  considered: members would have to hold the key, so sharing with a user or a group could not work by
  itself, and a lost link would be lost content. See [§10](#10-risks).
- **Preventing a viewer from keeping a copy.** What can be displayed can be saved. There is no
  "view only, no download" option, because it would promise something false.
- **API keys and personal access tokens on the API.** All refused. An AI assistant gets in through MCP
  alone, where a room allows it ([§9.3](#93-ai-assistants)).
- **Comments, suggestions, approvals, watching, templates, webhooks.** None apply in a room.
- **Folders inside a room.** A flat list, filterable, is enough for the sizes above.
- **Virus scanning.** The wiki has none today. The interface marks files added by external people.

---

## 4. Storage

One migration: the new tables, and the new settings on every existing site, since a key missing from a
site's stored `config` is not filled in by the code. It adds `features.dataRooms: false` and:

| `config.dataRooms` | Default | Meaning |
| --- | --- | --- |
| `defaultLifetimeDays` | 30 | What the create dialog starts on |
| `maxLifetimeDays` | 90 | The furthest an expiry can be set or extended from today |
| `allowNeverExpire` | `false` | Whether "Never" is offered ([§8.1](#81-expiry)) |
| `maxRoomSize` | 262144000 | Bytes, 250 MB |

They are edited beside the feature switch in **Admin → General**, with `manage:sites`.

### 4.1 Tables

| Table | Holds |
| --- | --- |
| `dataRooms` | `id`, `siteId`, `key` (unique), `name`\*, `wrappedKey`, `instanceKeyId`, `creatorId` (set null), `startFileId` (set null), `allowAssistants`, `expiresAt`, `createdAt`, `lastActivityAt` |
| `dataRoomMembers` | `roomId`, `userId` or `groupId` (CHECK: exactly one), `role`: `viewer`, `editor`, or `manager` for users only |
| `dataRoomPasses` | How external people get in: `roomId`, `label`\*, `secretHash`, `passwordHash` (null when the link alone is enough), `role` (`viewer` or `editor`), `expiresAt`, `creatorId`, `lastUsedAt` |
| `dataRoomGuests` | One row per external person who came in: `roomId`, `passId`, `name`\*, `createdAt`, `lastSeenAt` |
| `dataRoomFiles` | `id`, `roomId`, `kind` (`document` or `upload`), `name`\*, `mimeType`, `size`, `state`\* (a document's Yjs state), `contentId` (which chunks are an upload's bytes now), who added and last changed it, timestamps |
| `dataRoomFileChunks` | An upload's bytes: `contentId`, `index`, `fileId`, `data`\*, 1 MiB each, and `snapshotId` once they are those of a recovery copy. Never changed once written |
| `dataRoomSnapshots` | Recovery copies: `fileId`, a document's `content`\* or an upload's `contentId`, `size` and `digest`\*, `writtenAt`, `createdAt` |
| `dataRoomUploadTokens` | What adds files without being in the room: `roomId`, `name`\* of whom a request was made to (null for a command), `userId` and `guestId` of whoever made it, `secretHash`, `uploadsLeft`, `overwrite` (a command's alone), `via` (`mcp` when an assistant made it), `expiresAt` |
| `dataRoomActivity` | The room's own log: who opened, added, changed or removed what\*, and when |

\* encrypted. Every table hangs off `dataRooms` with `on delete cascade`, so one `DELETE` removes a room.

**Uploads are not assets.** The `assets` table feeds the tree, storage targets, thumbnails and the disk
cache under `<dataPath>/cache/files`, and a room file must reach none of them. A separate table makes
that true by construction, where live note images need a hidden folder and exceptions in `checkAccess`.

**Chunks** are there so that a video or a large PDF can answer a `Range` request without reading the
whole file, and because an encrypted file cannot be decrypted from the middle otherwise.

**File names are unique per room.** A second `report.pdf` becomes `report-1.pdf`. Names are encrypted, so
the model checks this under the room's row lock, not with an index.

### 4.2 Encryption

There are two levels of key:

- **A room key** per room: 32 random bytes, made by the replica that creates the room. It encrypts names,
  documents and file chunks with AES-256-GCM, each bound to its own row. It never changes.
- **An instance key** for the whole installation, shared by every replica. All it encrypts is the room
  keys. `dataRooms` stores each one encrypted (`wrappedKey`) with the id of the instance key that did it
  (`instanceKeyId`, the start of that key's SHA-256).

**Where instance keys come from.** A replica holds every key it can find, and picks the right one for a
room by its id:

- **Supplied**: `DATA_ROOMS_KEY_FILE` names a file with one base64 key of 32 bytes per line. The first
  line is the key to use. Another one after it is only needed during a rotation. If the variable is set and the file is missing or malformed, the
  process exits, as it does for `DB_PASS_FILE`.
- **Stored**: a key in the settings table, generated by the wiki when none was supplied at first boot.

**Which one is in use** is one setting for the whole installation, `dataRooms.activeKeyId`, and new rooms
always use it. A key being present in a file does not make it active. A startup check fills the setting
in once, when it is empty: with the first supplied key, or with a new stored key when there is none. The
checks run under a database lock, so replicas booting together agree. After that, only the rotation
command changes it ([below](#changing-the-instance-key)).

What each setup protects against:

| | Stored key (default) | Supplied key |
| --- | --- | --- |
| Room content in PostgreSQL's query log, `pg_stat_activity`, or the wiki's own `sqlLog` flag | Protected | Protected |
| A full database dump or backup | **Not protected**: the key is in it | Protected |
| Somebody with access to the running server | Not protected | Not protected |
| Losing the key | Only by losing the database | **Every existing room is unreadable, for good** |

The admin screen says which of the two is in use, in those words, and points out a supplied key that is
present but not active. The stored key is never returned by the API.

#### Several replicas

Every replica needs the same keys, and gets them without talking to the others: the stored key from the
database, a supplied one from the same mounted Secret. Restarts, scaling and load balancing need nothing
more. In the Helm chart, `dataRooms.existingSecret` mounts the Secret as a file and sets the variable. The
chart does not generate a key, because a tool that renders it again on every sync, such as Argo CD, would
replace it.

**A replica that lacks a key never makes up for it.** If it does not hold the active key it refuses to
create rooms, and it answers 503 for a room whose key it cannot decrypt, logging the id of the missing
key. Nothing is lost: restarting it with the right Secret fixes it. Expiry and deletion need no key and
keep working. The administrators' list shows such a room by its id instead of its name.

#### Changing the instance key

Used to move from the stored key to a supplied one, and to rotate a supplied one:

1. Add the new key to the Secret as its first line, keeping the current one after it if it is there, and
   restart every replica. During
   the rollout nothing changes, since the active key is still the old one.
2. Run `npm run cli -- rotate-data-rooms-key` in one replica. It makes the first key active, encrypts every
   room key again under it, checks that no room is left on the old one, and deletes the stored key if
   there was one. Content is not touched, so it takes moments, and open rooms are not interrupted. It can
   be run again if it is stopped halfway, and does nothing once every room has moved. That is why the
   order of the file matters: with both keys in it, "the key that is not active" would rotate back.
3. After a rotation, take the old key out of the Secret.

The command changes the active key first. Creating a room reads that setting under a share lock in the
same transaction, so no room can be created under the old key after the command has moved the others.
It is audited, by key id.

**Older backups stay as they were.** A backup taken before the change still holds the old key or room keys
encrypted under it, and room keys themselves do not change. So a room that existed before moving off the
stored key is only as safe as those backups, while a room created afterwards is fully covered. A
production installation should supply its key and activate it before the first room is created.
Conversely, once an old supplied key is destroyed, everything in backups from its time is unreadable, rooms
deleted since then included.

#### The blob format, and relayed edits

The blob format and the helper are the ones designed in [vault.md §4.4](vault.md#44-the-sealed-blob). Whichever
feature is built first writes `helpers/sealedBlob.ts`, and the other uses it.

**Relayed edits are encrypted too.** Instances exchange live edits through `pg_notify`, which is a SQL
statement and can be logged like one. For a data room, the payload is encrypted with the room's key
before it is sent.

### 4.3 Limits

Per file: the wiki's `uploadMaxFileSize`, with no separate limit for rooms. Per room: the site's
`maxRoomSize`, counting uploads and documents. Lowering it removes nothing. A room already over it takes
no more files until it is back under. The room size is checked under the room's row lock, so that parallel uploads cannot
pass it together. Uploads are read into memory and never written to a temporary file, as asset uploads
are now.

An open document has limits of its own, since it grows without an upload: 5 MB with everything Yjs keeps
about its edits, and all documents and snapshots of a room together no more than `maxRoomSize`. A document
keeps at most 200 snapshots or 20 MB of them. Past that no more are taken, and the older ones stay.

Copies of replaced uploads do not count against the room's size, and may come to as much again, at most 200 of
one file. Past that a file is still replaced, and its former bytes are not kept.

### 4.4 Documents and their history

A document is a Yjs document stored by its collaboration room, like a live note. Two differences matter.

**Deleted text must really go.** `liveNotes.persist` combines the stored state with the new one using
`Y.mergeUpdates`, which does not discard deleted content. This was checked against the installed version:
a password typed, stored, then deleted is still readable in the merged state. A data room instead
applies both to a fresh document and stores that document's encoding, which was checked to drop it.
Live notes are not affected by this decision, since they keep full revisions anyway.

**History is short.** A snapshot at most every 10 minutes while a document changes, deleted after 24
hours. Editors can restore one. A manager can clear them all, for when something was pasted that should
not have been. Somebody who came in by a link is shown none whose text is from before that link was
made: it may be what was taken out before anybody outside was let in. That goes by when the text was
written (`writtenAt`), not by when the copy was made, since a copy is made as the text is replaced,
seconds after somebody took it out. So a guest who empties a document last changed before their link
cannot restore it themselves, and a member has to. Members see all of them. A deleted file is gone at once, after a confirmation. There is no recycle bin.

**An uploaded file that is replaced or edited is kept the same way**, for 24 hours, each time it changes. Its
bytes are not copied: new ones are written beside them, so that somebody downloading the file meanwhile gets
the whole of one or the other. Restoring makes the two trade places, so the current version can be had back.
Editors see when each was replaced and its size, not what is in it, since it may be anything.

---

## 5. Access

### 5.1 Creating

`write:datarooms`, granted by group rules and asked per site in the primary locale, the way
`write:notes` is: it joins `PAGE_PERMISSIONS` and `LOCALE_PERMISSIONS`, and never `GUEST_ROLES`. No group
is seeded with it, so only administrators can create rooms until somebody grants it. A page permission
rather than a global one, because the feature is switched on per site.

There is no `read:datarooms`. Who may open a room is that room's business.

Adding a user needs `list:users` or any rung above it, and adding a group `list:groups`
(`LIST_USERS_PERMISSIONS`, `LIST_GROUPS_PERMISSIONS`), through the lookups page owners already use. A
manager with neither can still share by link, and the Share menu says why the search is missing. The group editor mentions both next to `write:datarooms`.

The site switch is `features.dataRooms`, **off** by default, and needs `collaborativeEditing` as live
notes do. Turning it off closes every room without deleting any. Expiry keeps running.

### 5.2 Roles

| | Viewer | Editor | Manager |
| --- | :---: | :---: | :---: |
| Read, download, see who is here | ✓ | ✓ | ✓ |
| Create, upload, edit, rename and delete files, choose the start page | | ✓ | ✓ |
| Share, revoke, rename the room, change its expiry, allow AI assistants, clear history, delete it | | | ✓ |

The creator is the first manager. Others can be added, so that a room does not depend on one account.
Somebody listed twice (by name and through a group) gets the higher role. The Guests group cannot be
added, since that would make the room public. Adding Users warns that it means everybody with an account.

One function, `dataRooms.rightsFor(room, requester)`, answers what a requester may do. Every route and
both sockets ask it, and nothing works it out for itself.

### 5.3 External people

A manager creates a **pass** in the Share menu. It is always a link,
`https://wiki.example.com/p/<key>#<secret>`, and whoever has it gets in.

The manager can tick **Also ask for a password**. The link is then not enough on its own: the password is
needed as well, and is meant to be sent some other way. It is generated by default. A chosen one must have
at least 12 characters. There is no way in with a password alone.

Each pass has a label ("Acme, Jane"), a role and an optional expiry. A room can have any number, so one
contractor can be cut off without disturbing another. Only hashes are stored, so a link and its password are
shown once, like an API key. Making another takes one click.

What happens when a link is opened:

1. The app reads the secret from the fragment and **removes it from the address bar immediately**, before
   any request or redirect. Otherwise the sign-in redirect would copy it into a query string, which
   servers log.
2. The visitor gives the password, if the link has one, and a name. A signed-in user enters under their
   account and is not asked for a name. A guest who is already in is asked for neither.
3. `POST …/enter` checks the secret, then the password, creates the `dataRoomGuests` row and puts its id on the session.
4. Every later request reads that row and its pass. **Revoking a pass deletes both, so access ends with
   the next request**, and open sockets are closed ([§6](#6-live-collaboration)).

Attempts are limited by the counter that already guards the login (`limitAuthAttempts`), and passwords by a
second one per link, 60 in 15 minutes from anywhere. It counts per link so that nobody without the link can
lock its password out. A wrong secret is refused before the password is looked at, so only somebody who has
the link learns that there is one.

A link is as many people as its holder opens browsers, since each one comes in as somebody new. So a
link holds at most 100 entries at a time, the one unused for longest making room once it has been for a
day, and what is limited per person (open sockets, changes over the API) is limited per link as well.

Removing a manager leaves the passes they made in place. The Share menu marks those, since whoever made one
knows how to come back.

An external name is whatever the person typed, so the interface always shows it with the pass's label:
"Jane (guest, Acme)". That is what the manager vouched for. A pass tied to an email address, which sends
a one-time code, would prove more and is the first thing to add later ([§12](#12-later)).

### 5.4 What a stranger learns

Nothing. A wrong key, a deleted room and a room the visitor is not in all give the same answer and the
same screen: "This data room does not exist, or you do not have access", with **Log in** for somebody who is
not signed in. The document served at `/p/…` has the generic title "Data Room", `noindex`, and no name to
appear in a chat preview.

### 5.5 Administrators

A `manage:system` account does not get into a room by virtue of that permission. **Admin → Utilities →
Data Rooms** lists every room with its name, its creator, who has access (users, groups, and passes by
label), size, last activity and expiry. The one action there is **Delete**, which is written to the audit
log.

Not shown: file names, content, the room's activity log, and the links and passwords themselves. An
administrator who is a member of a room has the rights that membership gives, like anybody else.

Two consequences:

- **A room whose last manager is gone cannot be handed to somebody else.** Its members keep working in it
  until it expires, and an administrator can delete it sooner. The Share menu suggests adding a second
  manager, and deleting an account says which rooms it is the only manager of.
- **Access through a group is as strong as the group.** Whoever may change a group's members can add
  themselves and enter. The Share menu says so when a group is added.

This is a safeguard for honest use, not a barrier. An administrator who also controls the server can read
a room some other way, and the documentation must not claim otherwise.

### 5.6 Maintenance mode

Read-only: every room can be read and nothing can be changed. Restricted: closed, external people
included. The API falls under the existing hook. The sockets decide for themselves, as the others do.

---

## 6. Live collaboration

Two kinds of room are added to `core/collab.ts`:

- **`dataRoom:<id>`**, one per data room, for presence and notices: a file was added, renamed or removed,
  the sharing changed, the room was deleted. It holds no document, like the room of a [base](bases.md).
- **`dataRoomFile:<id>`**, one per open document. It persists itself as a live note's does. The note-only
  persistence there becomes an interface (`load`, `persist`) that both implement.

What needs care:

- **The server stamps identities.** Today a browser announces its own name and id, which is acceptable
  among colleagues. In a data room an external person could appear as somebody from the organisation. The
  server overwrites the identity in every awareness update with the one the socket was opened with
  (`modifyAwarenessUpdate` in `y-protocols`).
- **Rights are checked when a socket opens.** Any change to sharing closes the room's sockets on every
  instance with 4409. Browsers reconnect at once and are checked again, as with live notes.
- **Expiry is not a change anybody makes**, so nothing would close a socket that is already open when a
  room or a pass runs out. The keepalive that already runs every 30 seconds checks the expiry each socket
  was opened with.
- **Neither is a change made elsewhere**: a logout, an account disabled, somebody taken out of a group. The
  same keepalive reads the session and the rights again, so such a socket closes within 30 seconds.
- **What one socket may send is bounded**: messages and bytes over time, the size of its presence, and how
  many sockets one person has, and one link.
- **So is what one person may change over the API**: 600 changes a minute, and 30 of those that go
  through every document of the room (renaming a file, restoring a copy). Renaming writes only the
  documents that name the file.
- **Deleting closes everything** with 4404, drops the in-memory documents without a last write, and
  removes them on the other instances.

---

## 7. The interface

### 7.1 The document

`/p/<key>` is served by the app shell with these differences:

- **Its own Content-Security-Policy, always enforced**, regardless of the site's CSP setting: the wiki's
  own requirements (`WIKI_REQUIREMENTS`) and nothing else. Even if a document finds a way to reference an
  outside address, the browser refuses to load it. It has no `report-uri`, because reports carry the URL
  into the `cspReports` table. An HTML file is a document of its own with its own policy, and is the one
  exception ([§7.4](#74-what-each-file-shows)).
- **No analytics tag and no theme HTML or CSS injection.** Session replay in a data room would record the
  content. The site's logo, name and colours are kept.
- `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`.

**Entering and leaving a room is a full page load**, never an in-app navigation. A document keeps the
policy and the scripts it was loaded with, so walking in from a wiki page would bring its analytics along.

**The URL reserves a shape, not a folder.** `/p/` followed by exactly 32 letters and digits (190 bits) is
a room, and anything else under `/p/` is still a page path. That way a site that already has pages under
`p` needs no migration. The test goes in `isPageUrl` (backend) and `isPagePath` (frontend). The server
chooses the document's policy by this shape, so the frontend's route matches it to the letter, case
included: `/P/…` is a page path to both.

### 7.2 Markdown in a room

Rendered in the browser, as live notes are, and sanitised the same way. In addition:

- **Blocks that load from outside the wiki are not available**: Kroki, PlantUML, YouTube, maps, draw.io.
  A placeholder says why. Mermaid, KaTeX, WaveDrom and the others drawn in the browser work.
- **Blocks that show wiki content** (`include`, `index`) are off, so that a room does not depend on what
  each reader may see in the wiki.
- **External images** show a placeholder with their address.
- **Pasted images become files of the room**, written as `![](screenshot.png)` and resolved by name. The
  markdown still works once downloaded next to its files. Renaming a file updates the documents that use
  it.

### 7.3 Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ [logo] Site name │ DATA ROOM       CVE triage, Acme       (●●●) [Share] [◉ ▾] │
├────────────────────┬─────────────────────────────────────────────────────────┤
│ [+ New / Upload ▾] │  findings.md                     Editor | Reader    ⋮    │
│ Filter…            ├────────────────────────────┬────────────────────────────┤
│ ▸ findings.md   ●  │  # Findings                │  Findings                  │
│   fix.patch        │                            │                            │
│   report.pdf       │  The parser accepts…       │  The parser accepts…       │
│   poc.html  guest  │                            │                            │
├────────────────────┤                            │                            │
│ 41 of 250 MB       │                            │                            │
│ Deleted in 12 days │                            │                            │
└────────────────────┴────────────────────────────┴────────────────────────────┘
```

- **Header**: a new layout, not `HeaderNav`. Presence uses `CollabPresence`. The user menu is the normal
  one, and for an external person it holds their name and **Leave**.
- **Sidebar**: files by name, with a dot for each person who has one open. Dropping files anywhere in the
  room uploads them. **New / Upload** offers a new markdown document, an upload, a request for files from
  somebody outside ([§9.2](#92-requesting-files)), or a command that uploads from a server
  ([§9.1](#91-uploading-from-a-command-line)).
- **Footer of the sidebar**: space used and the expiry date. Managers can click it to extend.
- **Start page**: a markdown document or an HTML file can be set as the one shown to whoever enters without
  a link to another file. It is set from the file's menu and marked in the sidebar, and deleting the file
  clears it.
- **Room menu** (managers): rename, expiry, activity, clear history, download everything, delete.
- **Phones**: the sidebar is a drawer, and documents open in the reader.
- The open file is in the URL, `/p/<key>/<fileId>`, so members can link to it.

### 7.4 What each file shows

| File | Shown as |
| --- | --- |
| Markdown, created or uploaded (`.md`) | The editor with split preview, or the reader. Viewers get the reader only |
| Images, including SVG | An `<img>`, where a script inside an SVG cannot run |
| PDF | The pdf.js viewer already in `blocks/block-pdf`. A browser's own viewer cannot run in a sandbox |
| HTML | A sandboxed frame, below |
| Text: `.txt`, `.log`, `.json`, `.csv`, `.patch`, source code | Read-only Monaco with highlighting (*suggested addition: patches and logs are most of what the security case shares*) |
| Audio and video | The browser's player (*suggested addition*) |
| Anything else | Name, type, size, who added it and when, SHA-256, and a download button |

**HTML files.** Two layers keep the file away from the wiki, so that neither is trusted alone:

1. The frame has `sandbox` without `allow-same-origin`, so the file is in an origin of its own. It cannot
   read cookies, storage, the room or the API.
2. The response carries a sandboxing policy of its own, which also covers somebody opening the file's
   address directly in a tab.

That policy is not the `ASSET_CSP` other files get, since an HTML file may load external assets:

| | Default view | After **Run scripts** |
| --- | --- | --- |
| Images, styles, fonts, media | From the file itself or any `https:` address | Same |
| Scripts | None | From the file itself or any `https:` address |
| `fetch`, forms, pop-ups, nested frames, leaving the page | Blocked | Blocked |

- **Run scripts** is a button for that one view and is not remembered. The server allows scripts only
  where the browser says the file is going into a frame (`Sec-Fetch-Dest: iframe`), since `?scripts` is
  part of an address anybody can send: so not over plain HTTP, where browsers do not say.
- The room's own policy (`frame-src 'self'`) stops the frame from navigating to another site.
- The wiki's session cookie is `SameSite=Lax`, so a request the file makes back to the wiki is anonymous.
- `Referrer-Policy: no-referrer` on the response keeps the file's address out of ordinary requests. The
  file can still choose to send it, which only reveals the room's key, and the key opens nothing.

**What the exception costs.** Whoever wrote the file can learn when it is opened and from which IP
address, as with an email that loads images. With scripts running, they can also send out anything
contained in the file itself. Neither reaches the rest of the room. The viewer shows a line saying that
the file may contact other sites.

The wiki sends `X-Frame-Options: DENY` on every response by default, so this route has to set
`SAMEORIGIN` itself. That combination should be checked in a real browser early in phase 1.

### 7.5 Finding rooms again

`/_rooms`, linked from the Library menu, lists the rooms a signed-in user created or was added to, with
role, last activity and expiry. External people are not listed anywhere. Their session remembers the
room, and after that they need their link.

### 7.6 Reusing the editor

`EditorMarkdown.vue` tells a live note from a page with checks on `noteKey` in some 20 places. A third
kind of document should not add a third branch to each. Before phase 2, those become one `source` object
(store, image upload, collaboration target, which toolbar items apply) with a page, a note and a room
implementation. `composables/collab.js` gets the same treatment.

---

## 8. Ending a room

### 8.1 Expiry

Chosen at creation: 7, 30 or 90 days, or a date, starting on the site's default and never past its
maximum. Managers can extend at any time. The room shows a banner during the last week,
and managers get a notification 7 days and 1 day before. An hourly task on `SYSTEM_SCHEDULE` deletes what
has expired, and `rightsFor` refuses an expired room from the exact minute.

**Never** is offered, when creating or extending, only where the site's `allowNeverExpire` is on. Such a
room has a null `expiresAt`, gets no banner and no notification, and its sidebar says "Does not expire".
It is also the one kind that can be forgotten for good, above all once its last manager is gone
([§5.5](#55-administrators)), so the administrators' list can be filtered to rooms that never expire and
sorted by last activity.

**Changing a site's settings does not change existing rooms.** Turning "Never" off or lowering the maximum
applies the next time a room is created or extended.

### 8.2 Deleting

A manager types the room's name to confirm, with **Download everything** offered beside it. Then, in
order: the row is deleted, which cascades to everything else including the room's activity log, every
socket is closed on every instance, and notifications that mention the room are removed.

### 8.3 What remains

"No traces" is true of the running wiki. It is not true of everything around it, and the documentation
and the delete dialog should say so:

| Remains | For how long | Readable? |
| --- | --- | --- |
| Audit entries: created, shared, deleted, by whom, room id | The audit retention (90 days by default) | Yes, but no name and no content |
| Database backups and replicas | Your backup retention | Not without the instance key. With the default setup the key is in the same backup ([§4.2](#42-encryption)) |
| PostgreSQL's write-ahead log and freed disk pages | Until recycled or vacuumed | Same as backups |
| Reverse proxy logs: `/p/<key>` was requested | Your log retention | The address only. It never opened anything by itself |
| What members downloaded or copied | Out of our hands | Yes |

---

## 9. API and code

Routes live under `/_api/sites/:siteId/datarooms`. They declare no route permission and check in the
handler, as live notes do.

| Route | For |
| --- | --- |
| `GET /_access`, `GET /`, `POST /` | May I create one, my rooms, create |
| `POST /:key/enter`, `POST /:key/leave` | Use a pass, or give up guest access |
| `GET`, `PATCH`, `DELETE /:key` | The room and its files, change name, expiry or whether assistants are allowed, delete |
| `GET`, `PUT /:key/members` and `GET`, `POST`, `DELETE /:key/passes[/:id]` | Sharing |
| `POST /:key/files`, `PATCH`, `DELETE /:key/files/:id` | Create or upload (the name in `X-File-Name`, never in the address, which is logged), rename, delete |
| `POST /:key/upload-tokens`, `POST /:key/upload` | Make a token for a command line, and upload with one ([§9.1](#91-uploading-from-a-command-line)) |
| `GET`, `POST`, `DELETE /:key/file-requests[/:id]`, `GET /:key/upload` | Request files from somebody outside, and what they are told ([§9.2](#92-requesting-files)) |
| `PUT /:key/start-page` | Which file is shown on entering, or none |
| `GET /:key/files/:id/content` | The bytes: `Range`, `nosniff`, `no-store`, policy per [§7.4](#74-what-each-file-shows) |
| `GET`, `POST`, `DELETE /:key/files/:id/snapshots` | List, restore, clear |
| `GET /:key/activity` | The room's own log |

New files: `models/dataRooms.ts`, `api/dataRooms.ts`, `helpers/sealedBlob.ts`,
`tasks/simple/purge-expired-data-rooms.ts`, `cli/commands/dataRooms.ts`, `layouts/DataRoomLayout.vue`, `pages/DataRoom.vue`,
`pages/DataRoomList.vue`, `stores/dataRoom.js`, `components/DataRoom*.vue`, and a
`.claude/rules/data-rooms.md`.

Places that are easy to forget:

- `groups.ts` permission lists **and** their copy in `GroupEditOverlay.vue`.
- `req.session.regenerate(['unlockedPages'])` in `models/users.ts` drops everything else at sign-in, so
  an external person who then signs in would lose the room. The guest entry has to be on that list.
- `users.deleteUnboundUsers` should not delete the only manager of a room.
- The app shell's `closedFragments` for a restricted site, and `documentPolicy`, which today knows the
  site and not the path.
- `wkbackup` exports must leave rooms out.
- The `dataRooms` settings row holds the stored key, so whatever returns or exports settings has to leave
  it out.
- The chart: `dataRooms.existingSecret` in `values.yaml`, the mount in `deployment.yaml`, its `README.md`.

### 9.1 Uploading from a command line

For a sensitive file on a server, which should not be downloaded to somebody's computer only to be uploaded
from there. **New / Upload → Upload from Command Line** makes a command to run on the server:

```sh
curl -H "X-Upload-Token: <token>" "https://wiki.example.com/_api/sites/<site>/datarooms/<key>/upload" -F "file=@/path/to/file"
```

- **Anybody who may add files can make one**, for one file or any number, working for 15 minutes, an hour
  or a day. The activity log says so.
- **It can replace files that have the same name**, when whoever makes it says so. The file keeps its links and its
  place as the start page, and what it was before can be restored for 24 hours ([§4.4](#44-documents-and-their-history)).
  Without that, the new file gets a number. The log tells the two kinds of command apart. A document is replaced
  as an edit, and only by text of up to 1 MB.
- **The token sends files and does nothing else.** It acts as whoever made it, whose rights are looked up
  again on every use. Being removed from the room, disabled, or having one's link revoked ends it.
- **The token is in a header and the file's name in the body**, because the address is logged by every proxy
  on the way. It is still in the server's shell history, and in its process list while it runs, which is
  why it expires and is for one file by default.
- **A token for one file is used up by adding it**, in the same transaction. A file that is refused, for lack
  of space for example, leaves the token to try again with.
- The answer is the size and SHA-256 of what was received, to compare with the original. It does not say whether a file was replaced.

### 9.2 Requesting files

For receiving a report from somebody who should not see the rest. **New / Upload → Request Files** asks who
it is for, how many files (1 to 25, or any number) and for how long (1, 7 or 30 days), and makes a link:
`https://wiki.example.com/p/<key>/upload#<secret>`. It opens a page for sending files, and nothing else.

- **The page says nothing of the room**, not even its name: only who the files are sent as, and how many, how
  large and until when. A link that does not work gets one answer, regardless of why.
- **It never replaces a file**, regardless of what the file sent is called.
- **Files are added as an external person with the name that was asked for**, and marked in the sidebar like any
  other from outside. Whoever has the link cannot change the name.
- **It is an upload token** like a command's ([§9.1](#91-uploading-from-a-command-line)): stored as a hash,
  used up in the same transaction as the file, and dead once whoever made it may not add files any more.
- **It can be revoked**, since it lasts longer than a command: by whoever made it, and by any manager. The
  activity log has both, with the name.
- **Any editor can make one**, not only a manager as for a link into the room: it lets nobody see anything.
- The secret is after the `#`, and is taken out of the address at once. It is kept for the tab, so that the
  page can be reloaded.

### 9.3 AI assistants

Somebody in a room can have an AI assistant work on its files over MCP ([mcp.md](mcp.md)): list and read
them, upload, edit, rename and delete. Off until three people have each said yes:

| Who | Where | Default |
| --- | --- | --- |
| An administrator, for the whole wiki | **Admin → MCP**, the Data Rooms tools | Off |
| A manager, for their room | **Allow AI Assistants** in the room menu (`allowAssistants`) | Off |
| The person using the assistant | The `datarooms` scope of their token | Not granted |

- **The room decides, because the others in it are affected.** What an assistant reads is sent to the service
  that runs it, and that is not one member's choice to make for an outside party's files. An administrator
  cannot make it for them either. Everybody in the room sees an icon in its header while it is on.
- **An assistant has the role of whoever it works for**, never more. A viewer's reads. An external person has
  one only by having entered under an account, since a token belongs to an account.
- **It is told the same of a room that lets no assistant in as of one that does not exist.**
- **Editing a document merges with what people are typing.** Replacing a whole text needs the time the
  file was last changed, and leaves a recovery copy. An uploaded text file, an HTML report for one, can be changed
  as well, and leaves one too. A deleted file cannot be brought back, which the tools say.
- **Three sizes apply.** What goes through a tool call, a file or a whole new text, is 3 MB at most, since the
  model has to write all of it. Edits of single passages, and reading, work on an upload as large as
  `uploadMaxFileSize`, up to 25 MB. For anything else an assistant that can run commands asks for one
  ([§9.1](#91-uploading-from-a-command-line)), which works for one file and 15 minutes, up to `uploadMaxFileSize`,
  and stops working as soon as the room lets no assistants in.
- **It cannot** create, share, rename or delete a room, or see links, recovery copies or the activity log.
- The log and a file's details mark what an assistant did, beside the name of whom it was for.

---

## 10. Risks

- **People will trust it with more than it promises.** The server can read a room, and so can whoever
  controls the server. The create dialog says in one sentence what a room is and is not. If protection
  from the server is ever a requirement, that is end-to-end encryption and a different design.
- **A forwarded link works for whoever holds it.** Labels, expiry, presence and the activity log make it
  visible. Only an email code would prevent it ([§12](#12-later)).
- **External people can upload.** Files are never run in the wiki's origin, but a colleague can still
  download and open one. They are marked as coming from a guest.
- **An HTML file can report back to its author** when it is opened ([§7.4](#74-what-each-file-shows)). In
  the security case that author may be the outside party. If that becomes a concern, asking before the
  first external load is a small change.
- **A file can tell an assistant what to do.** External people write in rooms, and an assistant that reads
  a hostile file while it may write could be steered by it. The switch is per room for this reason too, and
  a token with `datarooms:read` alone keeps an assistant from changing anything.
- **A lost supplied key loses every open room.** The documentation says to back it up apart from the
  database. The damage is bounded, since rooms are temporary.
- **Database growth.** Files in PostgreSQL grow its backups. The per-room limit and expiry bound it, and
  the admin list shows the totals.
- **Isolation rots.** A new integration could start reading these tables. The rule file says that nothing
  outside `models/dataRooms.ts` may, and the encrypted columns make a mistake useless.

---

## 11. Suggested order

1. **Rooms and files.** Tables, encryption, the instance key with its rotation command and chart value,
   the model, the permission, the site switch, the served document and its policy, the layout, uploads
   and every viewer, sharing with users and groups, `/_rooms`, delete and expiry.
2. **Live documents.** The editor's `source` refactor first, then the collaboration rooms, presence,
   stamped identities, snapshots, pasted images.
3. **External people.** Passes, the entry screen, guest sessions, revocation, activity log.
4. **Around it.** Admin list, notifications, download everything as a zip, documentation.

Phases 1 to 3 are what the feature needs before it is announced. Phase 1 can be used internally by
itself. A security review belongs at the end of phase 3, when outsiders can first get in.

---

## 12. Later

- **Email passes**: a pass tied to an address, confirmed with a one-time code. The strongest improvement
  to external access, and it only needs mail to be configured.
- **Publish to the wiki**: turn a finished document into a page, as live notes can. For managers only,
  since it takes content out of the room.
- **A side-by-side comparison** of two versions of a text file, for reviewing a revised patch.
