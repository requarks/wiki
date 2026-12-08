---
paths:
  - "backend/models/importMediawiki.ts"
  - "backend/helpers/mediawikiSyntax.ts"
  - "backend/helpers/htmlToMarkdown.ts"
  - "backend/api/import.ts"
  - "backend/models/import.ts"
  - "frontend/src/components/ImportMediawikiOverlay.vue"
  - "frontend/src/helpers/mediawikiSource.js"
  - "frontend/src/helpers/mediawikiImport.js"
---

# Import from MediaWiki

`dev/specs/mediawiki-import.md` is the design. It is the DokuWiki import's arrangement
([Import from DokuWiki](./dokuwiki-import.md)) for an XML dump; the points worth knowing:

- **The source is an XML dump** (`Special:Export`, `dumpBackup.php`), `.xml` or `.xml.gz`, or a ZIP or
  folder holding it beside `images/`. It is **never parsed whole**: `scanDump` in `mediawikiSource.js`
  finds each `<page>` by its byte offsets, a window at a time, and the text is read back from those
  offsets when the page is posted. Keep it that way — a dump can be larger than a tab can hold.
- **Titles are keyed the same on both sides.** `titleReader` in `mediawikiSource.js` and `TitleReader`
  in `mediawikiSyntax.ts` must spell a page identically (`<ns number>:<name>`, underscores as spaces,
  first letter upper case in a `first-letter` namespace): the browser uploads the index under it and
  the converter asks for it. Change one, change both — the canonical namespace table is in both too.
- **The browser decides paths, the server decides content**, as for DokuWiki. A namespace is a folder
  (the main one is the prefix itself), a subpage goes in a folder at its parent's path when the parent
  exists, and a redirect is indexed under its own title with its target's path, so links skip it. The
  index carries one `site` row (name, prefix, namespaces and their folders) that every batch reads
  before converting.
- **Each body is converted twice**: against a recording resolver (`collectMediawikiRefs`), then for
  real, as XWiki's are. A new link rule needs no separate collector.
- **Wikitext → HTML → `htmlToMarkdown`**, never straight to markdown. A rule that only makes sense for
  MediaWiki belongs in `mediawikiSyntax.ts`; the definition-list rule in `htmlToMarkdown` is the
  inverse of `markdown-it-deflist`'s render, which is why it may live there.
- **Templates are not expanded**: a few with an equivalent here are translated by name
  (`ALERT_TEMPLATES`, `SEE_TEMPLATES`, `CITE_TEMPLATES`…), the rest counted, with a note left where one
  stood on a line of its own. A template dropped from the start of a line takes the space after it
  with it, or the line would become preformatted text.
- **Extension tags are named** in `EXTENSION_TAGS`, never matched as "any tag": a pattern that matched
  any tag swallowed an ordinary `<code>` and the `<nowiki>` inside it.
- **Redirects become redirection pages** (editor `redirect`) only with the option on, and never
  overwrite: an existing page's content would become the redirection's JSON.
- **Authors are user names**, mapped in the overlay; a dump has no addresses, so there is no automatic
  match. History ids are `<ns>:<title>@<revision id>` in a namespace of the wiki's `dbname`, the prefix
  and the target site, so re-running is the resume.
