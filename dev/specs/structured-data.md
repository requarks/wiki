# Structured Data

**Status:** a proposal. Nothing here is implemented. Names, payload shapes and the query syntax are
illustrative until [§19](#19-open-questions) is settled.
**Built on bases:** [`bases.md`](bases.md) is built first, and its field types, view configuration and
view components are written to be shared with this feature ([bases §19](bases.md#19-built-for-structured-data-later)).
Where the two drafts disagree on a field type's shape, follow bases, and bring this file in line when it
is picked up.
**Covers:** what a data schema is, how a page carries data, how the data is stored, validated, versioned
and written to storage targets, who may define and edit it, how it is queried and embedded in other
pages, what changing a schema does to the data already written, and the order to build it in.

A wiki usually holds many pages of the same kind: one per working group, product, service, person, RFC
or meeting. Each of them carries the same handful of facts, such as a start date, a status, an area or a
chair. Today those facts are prose or a hand-made table at the top of each page. Every group lays them
out a little differently, nothing checks them, and the only way to see "every active working group" is
for somebody to keep a second page up to date by hand.

Structured data gives those facts a shape. An administrator defines a **schema**, for example *Working
Group*, with typed fields such as `status`, `startDate`, `area` and `chairs`. A page that follows the
schema fills the fields in through a form rather than in its body. Any other page can then **query**
those pages and show the result as a table that is always up to date.

The constraints this is written against:

- **The data is the page's.** It is written by the page's editors, saved with the page, recorded in
  its versions, held up by the same approval and edit lock, and exported with it to storage targets.
  It is not a second store with rules of its own. A status change is an edit to the page and leaves the
  same trail as any other edit.
- **A query never tells a reader more than opening the pages would.** Page rules can be regular
  expressions and tag sets, so who may read a page is decided per row and not in SQL (see
  `models/search.ts`). Rows are filtered **before** anything is counted, summed, sorted or paged. A
  total is content too.
- **A query result is drawn when the page is read, not when it is saved.** Rendering happens in the
  browser at save time and the HTML is stored (`models/rendering.ts`). A table baked into that HTML
  would go stale the moment any page it lists changed. So the embedding is a block that fetches the
  result when the page is read, the way `block-index` does.
- **One shape for a value.** Every field type has exactly one stored encoding, and "empty" is the key
  being absent, never `null` or `""`. A schema change converts what is stored; it does not teach the
  reader code about the old encoding.

---

## 1. Goals and non-goals

**Goals**

- **Schemas per site**, defined in the admin area: a name, a key, an icon, and an ordered list of
  typed fields ([§3](#3-storage), [§4](#4-field-types)).
- **One schema per page**, chosen in the page's properties, suggested by where the page is created,
  and carried by page templates ([§5](#5-how-a-page-gets-a-schema)).
- **A form for the data**, in the editor, validated on the client and again on the server
  ([§6](#6-validation), [§9](#9-editing-data)).
- **The page's own data shown on the page**, in a data card the schema places ([§10](#10-showing-a-pages-own-data)).
- **Queries**: filter, sort, limit and aggregate the pages of a schema, including on the page's own
  properties (title, tags, updated date) and relative to the reading page (`$this`) or the reader
  (`$user`) ([§11](#11-queries)).
- **`block-data-table`**, which embeds a query result in any page, and **`block-data-value`**, an
  inline block for one value ([§12](#12-blocks)).
- **Front matter in storage targets**: a page's schema and data are written into its file and read
  back on import ([§13](#13-storage-targets-and-front-matter)).
- **Schema changes that carry the data along**: adding, removing and retyping fields and remapping
  select options, previewed and then applied by a job ([§7](#7-changing-a-schema)).
- **The REST API and the MCP server** can read schemas, query data and write it ([§14](#14-everything-else-it-touches)).
- **A per-site switch**, `features.structuredData`.

**Non-goals for the first version** (most are listed again as additions in [§17](#17-suggestions-and-additions))

- **More than one schema on a page**, and schema inheritance.
- **Computed fields and rollups**, such as a duration worked out from two dates or a count of related
  pages.
- **Views other than a table or list**: no kanban, calendar, timeline or chart.
- **Field-level read permissions.** Whoever may read the page may read all of its data ([§8.3](#83-no-field-level-reading)).
- **Queries across sites**, and a query across several schemas at once.
- **Data shared across translations.** Each locale's page has its own data.
- **A form for people who may not edit the page**, for example one that submits a new working group
  for approval.
- **Schemas written to storage targets.** Pages are; the definitions live in the database only.

---

## 2. Vocabulary

| Term | Meaning |
| --- | --- |
| **Schema** | A named definition of the facts a kind of page carries: *Working Group*. Belongs to one site. Code calls it `dataSchema` to stay clear of `api/schemas/` and `db/schema.ts`. |
| **Field** | One fact in a schema: `status`, a select. Has an immutable **key** and a **label** that can be changed. |
| **Data** | The values one page holds for its schema's fields. |
| **System field** | A property every page already has, readable by a query under `page.*`: `page.title`, `page.path`, `page.tags`, `page.updatedAt`, `page.createdAt`, `page.author`, `page.publishState`. |
| **Query** | Which pages of a schema to return, in what order, with which columns. Written in a block's body. |

Data fields are written bare (`status`) and system fields always take the `page.` prefix. A field key
therefore can never collide with a system field, and nothing has to reserve names.

---

## 3. Storage

### 3.1 `dataSchemas`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | |
| `siteId` | uuid → `sites` | |
| `key` | varchar(64) | `working-group`. Unique per site. The name a query, a front matter file and an API caller use. |
| `name` | varchar(255) | *Working Group* |
| `description` | text | Shown in the schema picker |
| `icon` | varchar(255) | Same reference form as a page icon |
| `fields` | jsonb | An ordered array of field definitions ([§4](#4-field-types)) |
| `display` | jsonb | How the page's own data is shown: card placement and which fields ([§10](#10-showing-a-pages-own-data)) |
| `paths` | text[] | Folders a new page is offered this schema in ([§5](#5-how-a-page-gets-a-schema)) |
| `revision` | integer | Incremented on every change. A save names the revision it edited and gets a 409 if it is stale, as glossary terms do. |
| `createdAt`, `updatedAt` | timestamp | |

The fields live in a jsonb array rather than a table of their own. A schema is always read and written
as a whole, it is small, and its order matters. Schemas are read on every page view that shows data,
so they are cached in memory per site. **Production runs two replicas**, so a schema change has to be
announced on the event bus (`helpers/pubsub.ts`) for the other instance to drop its copy. Without that,
the second instance validates against the old fields until it restarts.

### 3.2 On the page: `pages.schemaId` and `pages.data`

Two new columns on `pages`:

- `schemaId uuid NULL REFERENCES dataSchemas(id) ON DELETE RESTRICT`. A schema cannot be deleted while
  pages use it, so deleting one is a flow that detaches them first ([§7.4](#74-deleting-a-schema)).
- `data jsonb NOT NULL DEFAULT '{}'`, keyed by field key.

Indexes:

- `pages_schemaId_idx ON (siteId, locale, schemaId) WHERE schemaId IS NOT NULL`. Every query starts
  from "the pages of this schema in this site and locale".
- `pages_data_idx USING gin (data jsonb_path_ops)`, for containment filters (`data @> '{"status":"active"}'`).

**No index per field.** Fields are user-defined, and creating indexes from an admin screen means
running DDL at runtime, which this codebase never does. The candidate set of one schema in one locale
is small (tens to a few thousand rows), and the per-row access check in [§11.3](#113-execution) already
bounds a query to that set. If that turns out to be too slow, the fallback is a derived, typed table
(`pageDataIndex(pageId, key, text, number, date)`) rebuilt on save. Don't build it until it has been
measured.

**Why on the page row.** Three alternatives were considered:

| Option | Why not |
| --- | --- |
| A `pageData` table, 1:1 with pages | It would need its own versioning, its own export to storage and its own place in every save path. On the page row, `pageHistory.meta` records it with no change, because `meta` holds every page column not in `EXCLUDED_FROM_META`. |
| Entity-attribute-value rows (`pageId, key, value…`) | Typed columns are easy to index, but a save writes N rows, a version has to reassemble them, and the shape is awkward everywhere else. Keep it as the derived index above, if it is ever needed. |
| Parsing the facts out of the body, like Confluence's Page Properties macro | Fragile, cannot be validated, and a reformatted table silently drops out of every report. |

### 3.3 Versions

`schemaId` and `data` are ordinary page fields:

- **Saved with the page.** A change to data alone is a new version whose `changedFields` names
  `data`. The history view diffs it field by field, using labels from the current schema, and shows
  the raw key for a field that has since been removed.
- **`contentUpdatedAt` moves on a data change.** That date is what lifecycle rules count from. Setting
  a group's status to *concluded* is a statement that the page is current, so it should reset a
  "review after 180 days" rule. This is a decision for the maintainer to confirm; the alternative is
  that only the body counts.
- **No re-render** when only the data changed, since the render does not contain it ([§10](#10-showing-a-pages-own-data)).
- **Restoring a version** puts its data back through the current schema's validator
  ([§7.3](#73-old-versions-and-the-recycle-bin)).

---

## 4. Field types

A field definition is
`{ key, label, type, description?, required?, default?, options?, min?, max?, maxLength?, pattern?, unit?, multiple? }`.
Keys match `^[a-z][a-zA-Z0-9_]{0,63}$`, are unique within the schema, and **never change after
creation**. The label can be changed at any time.

| Type | Stored as | Notes |
| --- | --- | --- |
| `text` | string | One line. `maxLength` (default 255), `pattern`. |
| `longtext` | string | A restricted markdown subset, rendered with `createProseMarkdown` as glossary definitions are. Never HTML. |
| `number` | JSON number | `min`, `max`, `step`, `unit` (display only). Sorted with `(data->>key)::numeric`. |
| `boolean` | `true` / `false` | A missing key means "not answered", not `false`. |
| `date` | `"YYYY-MM-DD"` | A `Temporal.PlainDate`, with no time and no time zone. Never stored as an instant ([§16](#16-gotchas)). Sorts correctly as a string. |
| `datetime` | ISO instant, millisecond precision, `Z` | Shown in the reader's time zone. |
| `select` | choice id | `choices: [{ id, name, color? }]`. The id is stored, so renaming a choice rewrites nothing. `multiple: true` stores an array of ids. An administrator picks a readable id (`active`), since queries name it. The shape is the one bases use ([bases §19.1](bases.md#191-what-is-built-shared-from-the-start)). |
| `url` | string | Scheme-checked (`http`, `https`, `mailto`) on save and again when drawn. |
| `email` | string | |
| `user` | user id | Chosen through `GET /users/lookup` (`list:users`). `multiple: true` stores an array. |
| `page` | page id | Chosen with the File Manager's page picker. `multiple: true` stores an array. Optionally restricted to pages of one schema (`schema: 'area'`). |

Notes on the reference types:

- **A page reference is stored as an id, not a path**, unlike links in a page body (`pageLinks`), which
  store the address. A body link is text that says a path. A data reference is a relation, and it should
  survive the target being moved without anything being rewritten. A reference to a deleted page is
  drawn as *missing*, and restoring the page from the recycle bin brings it back.
- **A reference is only drawn as far as the reader may see it.** A page reference the reader may not
  read is drawn as a neutral "restricted page" and not as its title. Showing the title would leak it,
  as the search spec warns. A user reference shows the display name and avatar `users/lookup` already
  gives out, never the email.
- **Disabled and deleted users** are drawn as the name they had, greyed out. A deleted user's id is
  left in the data. Rewriting every page an account was named on is not the user-deletion flow's job.

`relation` fields that dereference into another page's data, such as an area's *director* shown in a
working-group table, are left to [§17](#17-suggestions-and-additions).

---

## 5. How a page gets a schema

A page has a schema when its `schemaId` is set. There are three ways it gets one:

1. **Chosen in the properties panel**, in a new **Data** section with a schema picker. Changing the
   schema of a page that already holds data asks before discarding the values of fields the new schema
   does not have. Values whose key and type match are kept.
2. **Suggested by where the page is created.** A schema's `paths` lists folders such as
   `working-groups`. A page created directly in one of them starts with that schema selected, and the
   author can clear it. This is a default, not a rule: nothing stops a page elsewhere from using the
   schema, and nothing forces a page in the folder to. Blogs and feedback boards make membership a
   matter of where a page sits; data does not, because a working group page may well be filed under its
   area rather than in one flat folder.
3. **Carried by a page template.** `schemaId` and `data` join `TEMPLATE_PAGE_PROPS`, so *New Page →
   From Template → Working Group* opens a form that is already set up. `DUPLICATED_PAGE_PROPS` carries
   both too.

Bodyless editors: a **redirect** never has a schema, and saving one with a `schemaId` is refused. A
**blog post** or **feedback idea** may have one; an event blog with a date and location is a reasonable
use. A **blog** or **feedback board** page itself may have one too, since nothing about it argues
otherwise.

---

## 6. Validation

**One validator, on the server.** Each schema compiles to a JSON Schema, cached with the schema and run
by Ajv (already used by the MCP tool registry). Every write path calls it: the editor's save, the REST
API, MCP, duplicating, restoring, page templates, the storage import and the schema-change job. The
validator:

- refuses a key the schema does not have,
- refuses a value of the wrong type or outside its constraints,
- refuses a `required` field that is missing, **on a save that changed the page**. A page saved before
  the field became required is not blocked from being read ([§7.1](#71-what-a-change-does)),
- normalizes: trims strings, drops empty values (so "empty" is always the key being absent), sorts and
  removes duplicates from multi-value arrays, and lowercases emails.

The frontend form is generated from the same field definitions and checks the same constraints so the
author gets errors while typing. The server's answer is the one that counts: a page can be written by
the API, MCP or git without ever seeing the form.

**Invalid data from a storage import is not refused.** A file hand-edited in git with
`startDate: next week` must not stop the rest of the tree from importing. The page is imported, the
invalid fields are dropped, and a new `dataInvalid` check in `PAGE_PROBLEM_CHECKS`
(`models/pageProblems.ts`) reports what was dropped and why. See [§13.3](#133-reading-it-back).

---

## 7. Changing a schema

This is the hardest part of the feature. A schema in use has data written against it, in hundreds of
pages and in every version of them.

### 7.1 What a change does

| Change | Effect on stored data |
| --- | --- |
| Add a field | Nothing. Existing pages lack the key, which means empty. A `default` is not written back into existing pages; it only pre-fills the form for new ones. |
| Change a label, description, order, placement or help text | Nothing. |
| Make a field required | Nothing is written. Pages missing it are listed in the change preview, reported as `dataIncomplete` page problems, and their next save asks for the value. |
| Tighten a constraint (`max`, `maxLength`, `pattern`) | The preview counts the values that now fail. They are kept until the page is next saved, when the author has to fix them, and are listed as page problems. |
| Remove a select option | The admin picks another option to move its values to, or clears them. The job rewrites the pages. |
| Change a field's type | Only along conversions that are defined, below. The job rewrites the pages. |
| Remove a field | The job deletes the key from every page. |
| Rename a key | Not offered in the first version. Keys are immutable because queries in other pages' bodies name them ([§16](#16-gotchas)). Adding a field, copying the values across and removing the old one is the workaround. |

Defined type conversions: `text → longtext`, `text → select` (the admin maps distinct values to
options; unmapped values are cleared or kept as a new option), `select → text` (the label is written),
`number → text`, `date → datetime` (midnight in the site's time zone), `datetime → date`, single to
`multiple` (wrap in an array), and `multiple` to single (keep the first value, after a warning). Any other
change is refused.

### 7.2 Applying a change

1. The admin edits the schema. Saving shows a **preview**: how many pages each change touches, how many
   values convert, how many are cleared, and which pages become incomplete. Nothing is written yet.
2. On confirmation, the schema row is updated and its `revision` incremented in one transaction, and a
   `migrateDataSchema` job is queued. The job runs in-process (a worker has one database connection and
   no models) and rewrites pages in batches, checking its abort signal between batches as `renderPages`
   does.
3. **The rewrite does not create page versions.** Each version keeps the data as it was when it was
   saved, and a restore goes through the validator ([§7.3](#73-old-versions-and-the-recycle-bin)).
   Hundreds of "schema changed" versions in every page's history would bury the edits people made. The
   audit log records the change, who made it and how many pages it touched.
4. **Storage targets are told.** The rewritten pages are exported, as **one commit per run** on git
   (as Check and Fix Content does) rather than one per page.
5. **An editor open on an old revision.** A save validated against fields that no longer exist is
   refused with a clear "the schema changed while you were editing" error. The editor reloads the form
   from the new definition and keeps the values that still fit.

The data is in a mixed state while the job runs: some pages are converted and some are not. Queries on
a field whose type changed answer with a "schema update in progress" notice and no rows until the job
finishes, rather than returning a mix of old and new encodings. Every other field keeps answering.

### 7.3 Old versions and the recycle bin

Restoring a version, or a page from the recycle bin, puts back data written against an older revision
of the schema. It goes through the validator with the import's leniency: values that still fit are
kept, those that do not are dropped, and the restore reports which fields it could not bring back. If
the version's schema has been deleted, the page is restored without a schema and its old data is shown
in the restore dialog so it can be copied out.

### 7.4 Deleting a schema

Refused while any page uses it (`ON DELETE RESTRICT`). The admin screen offers **Detach all pages**,
which clears `schemaId` and `data` on every page using it (through the same job, with no versions, in
one storage commit), and then deletes the schema. The confirmation dialog states the number of pages
affected. Blocks that query the deleted key draw an "unknown schema" notice, visible only to people who
may edit the page they are on.

---

## 8. Permissions

### 8.1 Defining schemas

A schema is site configuration, so the first version puts it under **`manage:sites`**, alongside
Comments, Editors and Navigation, at **Admin → Data Schemas**.

That may be too coarse. The person who designs the *Working Group* schema is often a process
coordinator who should not be able to change the site's login settings. A dedicated global permission
(say `manage:schemas`) would fix that, but **adding a global permission is the maintainer's
decision**, so it is raised in [§19](#19-open-questions) and not assumed here.

### 8.2 Writing a page's data

**`write:pages` on the page**, as for its body. The data is content. The page's edit lock
(`assertEditable`), approval flow and live-or-not rules all apply to it unchanged. A personal access
token writes it with the `pages:write` scope.

### 8.3 No field-level reading

Whoever may read the page may read all of its data: `read:pages`, and for a page that is not live,
`write:pages` or `manage:pages` as `helpers/publishing.ts` decides.

A per-field rule such as "budget visible only to editors" is a common request and is left out on
purpose. It cannot be done just by hiding a column. A reader who can **filter or sort** on a field they
cannot see learns its values one comparison at a time. Field-level reading would need the query engine
to refuse every filter, sort and aggregate on a field the reader cannot see, for each row separately.
That is a design of its own ([§17](#17-suggestions-and-additions)).

### 8.4 What a query may return

- **Only pages the reader may read** (`groups.checkAccess(actor, 'read:pages', ref)`, which also applies
  the feedback-board rule), decided before aggregation and paging.
- **Only live pages**, unless the reader may see this one unpublished (`unpublishedFor(req)`).
- **No password-protected page.** Its data is behind the password as its body is, and a query cannot
  know whether this reader has unlocked it. Search takes the same position by matching such a page on
  title and description only.
- **Guests** are the guests group, as everywhere. A public site exposes the data of every page the
  guests group may read.

### 8.5 Field-level editing (later)

A field that only `manage:pages` or `review:pages` may set, such as a status only the area director
may move to *chartered*, would reuse an existing page permission name (`editableWith: 'manage:pages'`).
As with `templateFlagFor`, an author without it would have the field **ignored, not refused**, because
the editor sends every field on every save. Listed in [§17](#17-suggestions-and-additions).

---

## 9. Editing data

- **The Data section of the properties panel** holds the schema picker and a form generated from the
  fields. It is shown in the editor's side pane rather than only in a dialog, because data is edited
  often and next to the body.
- **Creating a page** with a schema whose fields are required opens the form along with the title, so a
  new working group page cannot be saved half-described.
- **Live collaboration.** A room holds the header fields as a `Y.Map` (`core/collab.ts`). The data goes
  in a `Y.Map` of its own in the same document. Otherwise two people in one room each save the form as
  they last saw it, and the second save silently undoes the first.
- **Inputs by type.** Date pickers produce a `PlainDate`, user and page pickers use the existing lookup
  routes, select fields show their option colors, and `longtext` uses the restricted markdown input
  that glossary definitions use.
- **Bulk editing** — a grid of every page of one schema, one row per page and one cell per field,
  for updating the status of thirty groups after a meeting — is the obvious next step and is described
  in [§17](#17-suggestions-and-additions). It is not in the first version because each changed row is a
  page save, with everything that implies: a version, an approval if the site requires one, watcher
  notifications and a storage commit.

---

## 10. Showing a page's own data

The page's data is drawn **by the app, not baked into the render**, in a **data card**
(`PageDataCard.vue`) the schema places:

- `display.placement`: `top` (a box above the body), `aside` (an infobox floated right on wide screens,
  above the body on narrow ones), `sidebar` (in the page sidebar, under the table of contents) or
  `hidden`.
- `display.fields`: which fields, in which order. A field can be data for queries and still not be
  worth showing on the page.

Because it is drawn from the page payload, a data-only change needs no re-render, and a schema label
change shows up on every page immediately.

**`block-data-value`**, an inline block, prints one value in a line of prose:
`Chartered on :block-data-value[startDate].` Following the inline-block rule, the value between the
brackets is the element's text and is what is left if the component never loads. Here it names the
field. An optional `page` prop reads another page's value ("the area director is …"), subject to the
same read check. The value is not in the stored render, so it is not in that page's search text. The
page's own data is indexed separately ([§14](#14-everything-else-it-touches)).

**The app shell** (`helpers/appShell.ts`) writes the data card into the HTML served to clients that do
not run the app, as a definition list, so crawlers and link previews see it.

---

## 11. Queries

### 11.1 Where a query lives

**In the body of the block that shows it**, as YAML:

```markdown
::block-data-table{pageSize="25" export="csv"}
schema: working-group
where:
  status: { in: [active, chartered] }
  startDate: { gte: today-2y }
  page.tags: { has: routing }
columns: [page.title, area, status, chairs, startDate]
sort: [-startDate, page.title]
limit: 200
::
```

This means that:

- **The query is versioned with the page** that shows it, visible in git, and written by whoever may
  edit that page. It needs no permission model of its own.
- **It survives the page being exported, duplicated or turned into a template.**
- **An author does not have to write YAML.** The block's **Edit Content** overlay
  (`BlockContentEditorOverlay.vue`) is a visual query builder: pick a schema, add filters from the field
  list with operators that suit each type, pick and order columns, and see a live preview. It writes
  the YAML above. The source editors complete field keys and operators inside the block.

Saved, reusable **views** stored as rows of their own and referenced by name were considered. They make
it easy for many pages to share one query, but they add a second object with its own permissions,
history and export. They can be added later ([§17](#17-suggestions-and-additions)) without changing how
queries are written.

### 11.2 The query language

| Key | Meaning |
| --- | --- |
| `schema` | Required. A schema key in this site. |
| `locale` | Defaults to the reading page's locale. `any` queries every locale. |
| `path` | Restrict to a folder and below (`working-groups/routing`), matched with the tree's `lquery`. |
| `where` | Field → condition. Several fields are ANDed. `or: [ … ]` and `not: { … }` nest. |
| `columns` | Fields to return, data and `page.*`. Defaults to the schema's `display.fields`. |
| `sort` | Fields in order, `-` for descending. Missing values sort last in both directions. |
| `limit` | At most 1000. Defaults to 100. |
| `group` | One select, boolean, user or page field to group rows by. |
| `aggregate` | `count`, and `sum` / `avg` / `min` / `max` of a number or date field, per group or overall. |

Operators, each valid only for the types it suits: `eq` (the bare value is shorthand), `ne`, `in`,
`nin`, `lt`, `lte`, `gt`, `gte`, `between`, `contains` (case-insensitive, text), `has` / `hasAll` /
`hasAny` (multiple values, tags), `empty`, `notEmpty`.

Special values:

- **`$this`**: the page the block sits on. `area: $this`, placed on an area's page, lists the working
  groups that name that area. This reverse lookup is what makes data references pay for themselves.
- **`$user`**: the reader. `chairs: { has: $user }` gives "my working groups". A guest matches nothing.
- **Relative dates**: `today`, `today-30d`, `today+1y`, `startOfMonth`, `startOfYear`. "Today" is
  computed in the **reader's** time zone (from their profile, else the site's), so a table of "starting
  today" does not change at midnight UTC for a reader in Tokyo.

The query is parsed and validated against the schema: an unknown field, an operator that does not suit
the field's type, or a value of the wrong type is an error naming the problem. The block shows that
error to whoever may edit the page and a plain "this table could not be loaded" to anyone else.

### 11.3 Execution

`POST /sites/:siteId/data/query` with the query, and the reading page's id when it uses `$this`.

1. **Candidates in SQL.** Rows of `pages` for the site, locale and schema, plus `path` and every
   `where` condition compiled to SQL. **A field key is never interpolated into SQL.** It is checked
   against the schema and passed as a bound parameter (`data ->> $1`). Casts follow the field's type
   (`::numeric`, plain string comparison for dates). Only the columns access checking needs are read:
   id, path, locale, tags, liveness and password.
2. **Access, per row, in JS**: [§8.4](#84-what-a-query-may-return).
3. **Sort, aggregate, page** over the readable ids, either in JS or as a second SQL statement with
   `id = ANY($readable)`, which also fetches only the columns asked for.
4. **Resolve references** in one batch per type: page titles and paths (each checked for `read:pages`),
   user display names, and select labels and colors. This avoids a query per row per reference.
5. **Answer** with column definitions (key, label, type, unit) and typed values. Dates are formatted in
   the browser with the reader's locale, not on the server.

Limits: a candidate cap (for example 10,000 rows) beyond which the query is refused with a message asking
for a narrower filter, a statement timeout, and a per-requester rate limit like the search route's.
There is **no result cache in the first version**. One would have to be keyed by everything that
changes the answer (the reader's groups, whether they may see unpublished pages, their time zone for
relative dates) and dropped on every save to a page of the schema, on both replicas. Measure first.

---

## 12. Blocks

### 12.1 `block-data-table`

A Lit block in `blocks/block-data-table/`. The query is the block's body; presentation is its props:

| Prop | |
| --- | --- |
| `layout` | `table` (default), `list` or `cards` |
| `pageSize` | Rows per page in the browser, over the result already fetched |
| `filter` | Show a search box that filters the rows already fetched |
| `export` | `csv`: a download button for the result as the reader sees it |
| `emptyText` | What to say when nothing matches |
| `showCount` | A row count in the footer |

Column headers can be clicked to re-sort locally. Select values are drawn as badges in their option
colors (`shared/tones.js`), page references as links, and users as avatar and name.

Rules it has to follow (from `blocks/CLAUDE.md`):

- **Every value is text.** It is drawn through Lit's escaping, never `unsafeHTML`. A `url` value is
  scheme-checked again before it becomes an `href`. A `longtext` value is drawn from the server's
  sanitized markdown rendering, never from its raw text.
- **Dark mode through `DarkMode`**, not `:host-context()`.
- **`container: false`**: the body is a source the block carries, like `block-diagram`'s, not page
  content.
- **The YAML body must not reach the search index.** It is text inside the stored render, and the
  extraction that builds `searchContent` would otherwise index `schema: working-group where: status:`
  as words of the page.

### 12.2 For clients that do not run the block

As `block-index` is today, `appShell.ts` runs the query **as the public** (`actorForPublic()`) and writes
the result into the served HTML as a plain table. A crawler sees what a guest would see and nothing
more. On a site closed to guests it sees an empty table.

### 12.3 `block-data-value`

Covered in [§10](#10-showing-a-pages-own-data).

---

## 13. Storage targets and front matter

A page's schema and data go in the **front matter** of its file on `disk`, `git` and `sftp`, and at
the top level of the JSON document for a JSON page. That is how a page file already carries its title,
tags and published flag (`pageMeta` in `helpers/storageFiles.ts`), and the format static site
generators, Obsidian and most other tools read.

### 13.1 Shape

```yaml
---
title: Routing Area Working Group
tags: [routing]
published: true
editor: markdown
schema: working-group
data:
  status: active
  startDate: '2024-03-01'
  area: routing/area-overview        # a page reference, by path
  chairs: ['@jdoe', '@asmith']       # user references, by handle
  website: https://example.org/rtgwg
---
```

- **Under one `data:` key, not flattened into the top level.** Flattened data would read nicely to
  Hugo or Obsidian, but a field called `title`, `tags` or `date` would collide with the wiki's own keys.
  Nesting means no field key ever has to be refused because of front matter.
- **`schema:` is the schema's key**, not its id, so the file means something when read by a person or
  imported into another wiki that defines the same schema.
- **The object store targets** (`s3`, `azure`, `gcs`) write the same file and so carry the same front
  matter. Only the targets that can be imported from read it back.

### 13.2 Portable references

The database stores ids, which mean nothing outside this instance. The file is meant to survive being
read elsewhere and imported into a fresh wiki, so references are written in the form a person
would use:

| Type | In the file | Read back as |
| --- | --- | --- |
| `page` | The page's path, locale-relative (`routing/area-overview`). A reference to another locale is written `fr/…`. | The page at that path, if one exists, at import time. |
| `user` | `@handle` when the account has one, otherwise its id. **Never the email**: a git remote is often public, and the API never gives an email out either. | The account with that handle or id. |
| `select` | The choice id | |
| everything else | Its stored value | |

Because a page reference is written as a path, **moving a page changes the files of the pages that
reference it**, even though nothing in the database changed. The export after a move rewrites those
files, all in the same commit as the move itself.

### 13.3 Reading it back

- **YAML turns `2024-03-01` into a `Date`.** `js-yaml`'s default schema resolves an unquoted timestamp,
  so a date field read back from a hand-edited file arrives as a JS `Date` at midnight UTC. Depending on
  the conversion it can come out as the previous day. The writer quotes date strings (as above). The
  reader either loads front matter with `JSON_SCHEMA`/`CORE_SCHEMA`, which never resolve timestamps,
  or converts a `Date` found in a `date` field back to its UTC calendar date. Pick one and test it with
  a file written by hand, not just one written by the wiki.
- **References are resolved at import.** A path with no page or a handle with no account is dropped,
  with a `dataInvalid` page problem naming it. Pages in one import may reference each other, so
  references are resolved **after** every page of the import exists, as a second pass. Otherwise a
  page reference to a page later in the walk is always missing.
- **An unknown `schema:` key** imports the page without a schema and records a problem. It does not
  create a schema from the data: guessing types from a single file gets them wrong.
- **Invalid values** are dropped and recorded ([§6](#6-validation)). The import is never refused.
- **The edit lock does not stop an import**, as for the body (see the storage rule).

---

## 14. Everything else it touches

| Area | What changes |
| --- | --- |
| **REST API** | `GET/POST/PUT/DELETE /sites/:siteId/data-schemas` (`manage:sites`); `POST /sites/:siteId/data/query` (`config.scope` `pages:read`); `schemaId` and `data` on the page payloads and `PageInput`. Swagger schemas in `api/schemas/`. |
| **MCP** | `list_data_schemas`, and `query_data` taking the same query object, both read tools. `create_page` and `update_page` accept `schema` and `data`. Structured queries are a much better fit for an agent than full-text search when the question is "which groups are past their completion date". |
| **Search** | Text, select labels and long text are added to the page's `ts` vector at weight B. Field-filtered search (facets) is later. |
| **Page history** | Field-by-field diff of `data`. Comes from `meta` with no schema change. |
| **Audit log** | Schema created, changed (with the change summary and pages affected), deleted; pages detached. |
| **Webhooks** | The page-updated payload carries `schema` and `data`, and `changedFields` names the fields that changed, so an integration can react to "status changed". |
| **Duplicating a page** | Copies `schemaId` and `data`. |
| **Moving a page** | Nothing to rewrite in the database (references are ids); storage files are rewritten ([§13.2](#132-portable-references)). |
| **Deleting a page** | Leaves the page out of every query. References to it are drawn as missing until it is restored or they are changed. |
| **Locale groups** | Each translation has its own data. Changing data on one does not touch the others. |
| **Backups** (`wkbackup`) | `dataSchemas` rows must be in a backup, and restored before pages, since `pages.schemaId` references them. |
| **Importers** | Confluence Page Properties, XWiki objects (from the XAR's classes) and DokuWiki's `struct` plugin all hold this kind of data. Mapping them is a later step, but the importers should not throw it away in the meantime. |
| **Page problems** | `dataInvalid` and `dataIncomplete` checks. |
| **Locale strings** | `admin.dataSchemas.*`, `editor.data.*`, `blocks.dataTable.*` in `backend/locales/en.json`. |
| **Site setting** | `features.structuredData`, off by default. Off hides the admin screen, the properties section and the data card, and the query route answers 404. Existing data is kept. |

---

## 15. Architecture

| Piece | Where |
| --- | --- |
| Tables | `dataSchemas`; `pages.schemaId`, `pages.data` in `db/schema.ts`. One generated migration (`--name=structured-data`). |
| Model | `models/dataSchemas.ts` (definitions, cache, validation, change preview); `models/dataQuery.ts` (parse, compile, execute). |
| Job | `tasks/simple/migrate-data-schema.ts` |
| API | `api/dataSchemas.ts`, `api/data.ts`, schemas in `api/schemas/` |
| Storage | `pageMeta` / `deserializePage` and the import's second pass, in `helpers/storageFiles.ts` |
| Admin | `frontend/src/pages/AdminDataSchemas.vue`, `components/DataSchemaFieldDialog.vue`, `components/DataSchemaChangePreview.vue` |
| Editor | `components/PageDataForm.vue` in the properties panel and the editor side pane; the collab `Y.Map` |
| Page | `components/PageDataCard.vue` |
| Blocks | `blocks/block-data-table/`, `blocks/block-data-value/`; the query builder in the block content overlay |
| Rule | `.claude/rules/structured-data.md`, with `paths:` covering all of the above |

---

## 16. Gotchas

Consolidated from the sections above, plus a few that do not fit any one of them.

- **Aggregates leak if access is checked afterwards.** `count` over a schema must count readable rows
  only. Filter first, always ([§8.4](#84-what-a-query-may-return)).
- **References leak titles.** A page reference to a page the reader may not open is drawn as
  "restricted", in the table, the data card and `block-data-value` alike.
- **Dates are calendar dates.** `startDate` is a `PlainDate`, not midnight UTC. Converting one through
  `Date` or an `Instant` shifts it by a day for half the world. The same mistake can be made in four
  places: the form, the API, YAML and the query's relative dates.
- **YAML timestamps** ([§13.3](#133-reading-it-back)).
- **Field keys are an API.** Queries in other pages' bodies, front matter in git, webhook consumers and
  MCP agents all name them. That is why they are immutable. A key rename, if ever offered, has to
  rewrite every query block too, which means re-rendering those pages, so it is not a small feature.
- **A schema change in a two-replica deployment.** The schema cache must be dropped on both instances
  through the event bus, or one validates against stale fields.
- **The schema-change job and a concurrent save.** A page saved between the job reading it and writing
  it must not be overwritten. Rewrite with a conditional update on `updatedAt` and retry the rows that
  moved.
- **Collaborative editing** has to carry the form ([§9](#9-editing-data)).
- **Empty has one meaning.** `false`, `0` and "not answered" are different. A missing key is the only
  "empty", and the validator removes `null` and `""` on the way in.
- **Number precision.** JSON numbers are doubles. A currency field should declare a `step` and be
  displayed rounded. Sums are computed with `numeric` in SQL, not by adding doubles in JS.
- **Query text in the search index** ([§12.1](#121-block-data-table)).
- **Performance on popular pages.** A home page with three data tables runs three queries per view,
  each with a per-row access check. Watch it before adding a cache, and if one is added, key it
  correctly ([§11.3](#113-execution)).
- **Approvals.** On a site that requires approval, a data change waits for approval like a body change.
  Queries see the approved data, not the pending draft.

---

## 17. Suggestions and additions

Roughly in order of value for the working-group case:

1. **Bulk edit grid.** A spreadsheet view of one schema's pages (from the Tools overlay or the schema's
   admin page) with inline editing. Saves are batched: one version per changed page, one storage commit
   per batch, and notifications grouped. This is likely the feature that makes maintainers adopt the
   rest.
2. **Lifecycle triggers on date fields.** "When `completionDate` has passed, add a banner and move the
   page to `working-groups/concluded`" is the existing lifecycle model (`models/pageLifecycle.ts`) with
   one new trigger kind that counts from a data field.
3. **More views**: `block-data-calendar` and `block-data-timeline` for date fields (a working group's
   start to completion), `block-data-board` (kanban by a select field), and `block-data-chart` (count
   per group, as bars or a pie).
4. **Field-level edit permission** ([§8.5](#85-field-level-editing-later)).
5. **Dereferenced columns**: `area.director` in a working-group table, reading one step into a
   referenced page's data, checked for access per step.
6. **Rollups and computed fields**: "number of active groups" on an area page as a field, and
   `duration = completionDate - startDate`. Computed at query time, never stored.
7. **Submission forms.** A public "propose a working group" form that creates a draft page from the
   schema's template, for people who may not create pages directly, along the lines of feedback idea
   submission.
8. **Watching a field.** Notify me when this page's `status` changes, as a notification category.
9. **CSV import into a schema**: create or update many pages from a spreadsheet, matched on a key
   field, with a dry-run preview.
10. **Schemas in git.** Write definitions to `_schemas/<key>.yml` in the storage target and read them
    back, so a site's whole structure can be managed as code.
11. **Saved views.** Named queries stored once and embedded by name, for a query used on many pages.
12. **Shared fields across translations.** A per-field flag that keeps a value the same across a locale
    group, for facts that are not language-specific, such as dates.
13. **Search facets.** Filter search results by schema and field values.
14. **"Referenced by" on a page**, beside backlinks: the pages whose data points at this one.
15. **Importer mappings** for Confluence Page Properties, XWiki objects and DokuWiki `struct`.

---

## 18. Prior art

| System | Model | Takeaway |
| --- | --- | --- |
| **Confluence** Page Properties + Page Properties Report | A two-column table in the body, labelled; a report macro collects them across pages with a label | The closest match to the working-group use case, and fragile because the data is body formatting. Validates keeping data out of the body. |
| **Semantic MediaWiki** | Typed properties annotated inline in prose; `#ask` queries | Very powerful, and hard to edit: the data is buried in wikitext. A form-based layer (Page Forms) had to be added on top. |
| **Obsidian Dataview** | Free-form front matter; a query language in code blocks | Proves front matter plus an in-body query reads well. The lack of a schema makes data inconsistent across pages, which is the problem described here. |
| **Notion databases** | Every page is a row; views (table, board, calendar) over a database | The view types worth copying. Pages there exist only inside the database; here they are ordinary pages first. |
| **DokuWiki struct** | Admin-defined schemas assigned to pages, edited in a form, aggregated by a syntax block | Architecturally the closest to this proposal. Its handling of schema changes through versioned schemas shows how hard [§7](#7-changing-a-schema) is. |
| **XWiki App Within Minutes / Live Data** | Classes with typed properties, objects attached to pages, Live Data tables | The most complete model. The XAR import already in this repo meets these objects. |

---

## 19. Open questions

1. **Who defines schemas?** `manage:sites` for now. Would the maintainer accept a new global
   permission for it (`manage:schemas` or similar)? See [§8.1](#81-defining-schemas).
2. **Naming in the UI.** "Data Schema", "Page Type" or "Template"? "Schema" is accurate but technical.
   "Page type" reads naturally ("this page is a Working Group") but is already used informally for
   blogs and feedback boards. "Template" is taken by page templates.
3. **Does a data change count as fresh content** for lifecycle rules ([§3.3](#33-versions))?
4. **Schema per site or per locale?** This proposal says per site, with a single label per field.
   A multilingual site would want labels per locale, `{ en: 'Start date', fr: 'Date de début' }`,
   which is easy to add to the field definition later if the shape allows for it now.
5. **Should data changes from the schema-change job create versions?** Proposed: no ([§7.2](#72-applying-a-change)).
   The cost is that an old version's data can differ from what the page showed at that time if a select
   option was remapped since.
6. **Query in the block body or in props?** The body is proposed, since a query has nested structure
   that an HTML attribute carries badly. Does that sit well with the Visual editor's treatment of block
   bodies?
7. **Should a schema be able to require a folder**, so pages of that schema can only live under certain
   paths? This was rejected here in favour of a suggestion only ([§5](#5-how-a-page-gets-a-schema)), but
   some sites will want the stricter rule.

---

## 20. Suggested order

Each phase is useful and shippable on its own.

1. **Storage and validation.** `dataSchemas`, `pages.schemaId` / `pages.data`, the migration, the
   validator, the page save paths, and the version diff. The REST API for schemas and page data. No UI
   yet beyond the API docs.
2. **Admin and editor.** Admin → Data Schemas (without schema changes beyond add, relabel and reorder),
   the Data section and form, the collab `Y.Map`, page templates carrying a schema, and the
   `features.structuredData` switch.
3. **The page's own data.** `PageDataCard`, its placements, and the app shell's copy.
4. **Queries and `block-data-table`.** The query language and route, access filtering, reference
   resolution, the block, its app-shell rendering, and the query builder overlay. This is the phase that
   delivers "all active working groups in a table".
5. **Storage targets.** Front matter out and in, portable references, the import's second pass, YAML
   dates, and the page problems.
6. **Schema changes.** The preview, the job, the conversions, select remapping, and deleting with
   detach.
7. **Integrations.** `block-data-value`, search indexing, MCP tools, webhooks, audit entries, backups.
8. **Additions** from [§17](#17-suggestions-and-additions), starting with the bulk edit grid and the
   lifecycle date trigger.
