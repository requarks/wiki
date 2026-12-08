# Import from MediaWiki

**Status:** implemented — **Administration → Utilities → Import from MediaWiki**. Built against a
`Special:Export` of mediawiki.org's own Help pages (real wikitext, heavy with templates, tables and the
Translate extension's markup) and a synthetic dump with full history, redirects, subpages, categories
and an embedded upload. It has not yet met a `dumpBackup.php` dump of a whole production wiki.

The flow is the [DokuWiki import](./dokuwiki-import.md)'s, itself the
[Confluence import](./confluence-import.md)'s: nothing is uploaded as a file. The browser opens the
dump, decides every path, and drives the import session routes (`api/import.ts`) a batch at a time. A
session is opened with `source: 'mediawiki'`, and its site streams are written by
`models/importMediawiki.ts`.

| Piece | File |
| --- | --- |
| Overlay | `frontend/src/components/ImportMediawikiOverlay.vue` |
| Reading the dump and the images folder | `frontend/src/helpers/mediawikiSource.js` |
| Planning paths, driving the session | `frontend/src/helpers/mediawikiImport.js` |
| Writing the streams | `backend/models/importMediawiki.ts` |
| Wikitext → HTML, title reading | `backend/helpers/mediawikiSyntax.ts` |
| HTML → markdown (shared) | `backend/helpers/htmlToMarkdown.ts` |
| Index, folders, files (shared) | `backend/models/import.ts` |

Pandoc's MediaWiki reader was considered and not used. It misreads a reused named `<ref>`, `; term :
definition` and `__NOTOC__`, turns categories into links, drops every template without a trace, and
would still have needed a pass of its own for links, files and footnotes — and it is an optional
binary an install may not have.

---

## 1. The source

The XML dump `Special:Export` or `maintenance/dumpBackup.php` writes (export format 0.10 / 0.11), as
`.xml` or `.xml.gz`, or a ZIP or a folder holding one or more dumps beside the wiki's `images/`
directory. bzip2 and 7z, which Wikimedia publishes its dumps in, have no decoder in a browser and are
refused with a message saying so.

```
<siteinfo>   sitename, dbname, base (the main page's URL), namespaces with their case rule
<page>       title, ns, redirect title="…", revision* (id, timestamp, contributor, comment, model, text),
             upload* (timestamp, contributor, filename, contents encoding="base64" with --include-files)
images/a/ab/Name.png      a file ($wgHashedUploadDirectory, the default); images/Name.png without it
images/thumb|archive|temp|deleted/…   ignored
```

- **A dump is never parsed whole.** `scanDump` walks its bytes in 8 MB windows looking for `<page>` and
  `</page>` (which only ever appear as tags), and keeps each page's offsets and its revisions' metadata.
  Text is read back from the offsets as each page is posted, a page's revisions together. A gzip dump
  is decompressed once into a `Blob`. A 37 MB dump of 20,000 pages indexes in about a quarter of a
  second.
- **A dump split in parts** (several XML files) is read as one; a page in two of them has its revisions
  merged by id.
- **A file's bytes** come from `images/` when it came along, from the dump's `<upload>` otherwise. A
  file in `images/` with no description page in the dump still comes over.

## 2. Decisions

| Question | Answer |
| --- | --- |
| What goes | Content namespaces, ticked in the overlay: the main namespace, the project namespace (unticked when it holds only MediaWiki's stock pages), Help, Category, and any custom even-numbered one. Talk, User, File, MediaWiki, Template and Module pages are never imported, and are counted in the log. |
| Where | Under one path for the whole wiki, empty for the site root. The main namespace is that path; every other namespace is a folder under it, named after the namespace. |
| Home | The page `<base>` names — the main page — is the site's home page, or the page at the prefix. |
| Subpages | `A/B` goes in a folder at `A`'s own path when the page `A` exists, so `A` is the page AT that folder. A title with a slash and no page above it (`AC/DC`) is one name. |
| Page names | `pathSegmentFromTitle` of the title (relative to its parent), `-2`, `-3`… on a collision. |
| Title | The title, relative to the page it is a subpage of; `{{DISPLAYTITLE:…}}` when the page sets one. |
| Redirects | A link to a redirect goes straight to its target (followed through up to five redirects). With **Import redirects** on (the default) each also becomes a redirection page at its own path; one is never written over an existing page. A redirect to a page not in the import is counted. |
| Categories | Tags, characters a tag cannot hold made spaces. A category page comes over with an index of the pages carrying its tag under it. A link to a category whose page did not come over goes to the tag browser. |
| Authors | User names, mapped in the overlay onto accounts here. A dump has no addresses, so nobody is matched automatically. IP edits and unmapped users are the importer's. |
| History | Every revision but the current one, with its author, date and summary. A revision whose text is hidden (`deleted`) is skipped. |
| Files | Latest version only, all in one folder named after the file namespace. |
| Rights | Not imported; the log says so before anything is written. |
| Format | The session's `htmlConversion`: markdown under the chosen editor (default), or HTML under the markdown editor. |
| Re-running | Pages are matched by path, revisions keyed by `<ns>:<title>@<revision id>` in a namespace of the wiki's database name, the prefix and the target site, so a second run upserts. |

## 3. The syntax

`mediawikiSyntax.ts` follows MediaWiki's own order: extension tags are lifted out, templates expanded,
lines read for the block syntax, and each run of text has its links and tags lifted out, is escaped,
and has its apostrophes paired by MediaWiki's own `doQuotes`. It writes HTML, which `htmlToMarkdown`
escapes for the wiki's markdown.

**Titles are keyed alike on both sides**: `<namespace number>:<name>`, the name with underscores as
spaces and, in a `first-letter` namespace, its first letter upper case — `TitleReader` in the backend,
`titleReader` in `mediawikiSource.js`. A link is converted twice: once against a resolver that records
what it is asked (`collectMediawikiRefs`), so that a batch is looked up in one query per kind, and once
for real.

| MediaWiki | Here |
| --- | --- |
| `''i''` `'''b'''` `'''''both'''''` | italic, bold, both, paired per line as MediaWiki pairs them |
| `= H =` to `====== H ======` | `#` to `######` |
| `*`, `#` lists, any nesting | lists |
| `; term : definition` | a definition list (`htmlToMarkdown` writes `markdown-it-deflist`'s syntax); `;` alone a line in bold; `:` alone a quote, or a paragraph of the item above |
| `{\| \|- \| \|\| ! !! \|+ \|}` | a table, with `colspan` / `rowspan` / alignment; a caption in bold above it |
| a line starting with a space, `<pre>` | a code block |
| `<syntaxhighlight lang>`, `<source>` | fenced code; `inline` a code span |
| `<nowiki>` | literal text |
| `[[Page\|label]]`, `[[Page#Section]]`, `[[/Sub]]`, `[[../Sib]]`, pipe trick, link trail | a link to the path here; a section through `slugifyHeading` |
| `[[File:x.png\|thumb\|200px\|caption]]`, `<gallery>` | an image sized with `=Wx`, a framed one's caption under it; a non-image file a link |
| `[[Media:x]]`, `[[:File:x]]` | a link to the file |
| `[[Category:X]]` / `[[:Category:X]]` | a tag / a link to the category |
| `[[w:Foo]]` and Wikimedia's other interwiki prefixes | the external link |
| `[[Special:…]]` | its label, counted |
| `[url label]`, `[url]`, bare URLs | links; an unlabelled one numbered |
| `<ref>`, `<ref name/>`, `<references>` with list-defined refs | `[^n]`, a reused name the same note |
| `{{Note}}`, `{{Warning}}`, `{{Tip}}`… | alerts |
| `{{Main}}`, `{{See also}}`, `{{Further}}` | a line in italics with the links |
| `{{cite web}}` and the other citations | a line: author, linked title, work, publisher, date |
| `{{Quote}}`, `{{code}}`, `{{kbd}}`, `{{nowrap}}` and other wrappers | a quote, code, keys, their text |
| `{{PAGENAME}}`, `{{SITENAME}}`… | the value |
| `{{lc:}}`, `{{uc:}}`, `{{ucfirst:}}`, `{{DISPLAYTITLE:}}` | applied |
| `{{CURRENTYEAR}}`, `{{#if:}}` and other parser functions | dropped and counted |
| any other template | dropped and counted; a note where it stood on a line of its own |
| `<math>`, `<chem>`, `<ce>` | the TeX as code, a block for `display="block"`, counted |
| `<categorytree>`, `<inputbox>`, `<DynamicPageList>`… | dropped and counted |
| `<score>`, `<timeline>`, `<graph>`… | a note, counted |
| HTML MediaWiki allows | kept, attributes dropped but `colspan`, `rowspan`, `start`; `<span>` / `<font>` unwrapped |
| `<!-- -->`, `__TOC__`, `<includeonly>`, the Translate extension's markup | dropped |

## 4. Known gaps

- Templates are not expanded, since their bodies are pages of their own: an infobox or a navbox leaves
  a note, and what a template would have said inline is gone. The log names each one and how often.
- A redirect to a section goes to the page: the dump's `<redirect>` names no section.
- Talk pages are not imported as comments: they are free text, not threads.
- A file's earlier versions are not imported; a file here has one.
- Two file names that sanitise to the same file (`A_b.png`, `A-b.png`) keep the first.
- A code block inside a table cell comes out as a code span in a markdown table (`htmlToMarkdown`'s
  table rule), which only pages documenting wikitext itself tend to have.
- Interwiki prefixes other than Wikimedia's are read as part of the title; the dump does not carry the
  wiki's interwiki table.
- Interlanguage links (`[[fr:Page]]`) are read as links to pages that do not exist.
