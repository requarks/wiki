---
paths:
  - "backend/api/tags.ts"
  - "backend/models/tags.ts"
  - "backend/helpers/tags.ts"
  - "frontend/src/pages/AdminTags.vue"
  - "frontend/src/components/TagChangeDialog.vue"
---

# Tags

A tag is not a row: it exists because a page carries it in `pages.tags`, and every list of tags is
derived from the pages (the `tags` table is a leftover nothing writes to). Renaming or deleting one is
therefore an edit to every page carrying it. **Admin → Tags** (`manage:sites`) does that; everybody
else tags a page at a time, with `write:tags`.

- **Every page is an ordinary `updatePage`**, as for Check and Fix Content: a version attributed to
  whoever ran it, the storage targets, the search index, under the `bulk` notification origin. Never a
  single `UPDATE`, which would leave the tree, the history and the storage copies behind.
- **The browser drives it a batch at a time** (`POST …/tags/manage`, `changeBatch`): each request works
  for a few seconds and answers `next`. Every batch of one change sends the same `runId`, which is its
  storage batch, so a git target makes one commit of it. Nothing is stored about a run; one stopped
  halfway is finished by asking for the same change again. Pages locked against edits keep the tag and
  are counted.
- **Tags are compared exactly, case included**, everywhere but in a rule: `API` and `api` are two rows
  in the list, and renaming one to the other merges them.
- **Normalizing is `normalizeTag`** from `helpers/contentFixes.ts`, the one Check and Fix Content uses.
  A tag with nothing usable left (`!!!`) is taken off its pages, as that does.
- **`manage:sites` alone may not change a tag a group's page rule names**, nor rename one to it
  (`changesPageRules`, 403 `tagInPageRules`): taking `confidential` off its pages undoes the DENY
  written for it, and renaming a tag to `public` opens its pages. It also takes `write:groups` or
  `manage:groups`, whose holders may write the rule itself. A change of case alone is always allowed,
  since rules ignore case; one of surrounding whitespace is not, since a rule for `vip` does not match
  a page tagged `"vip "`. The names of the rules are listed only for those callers too.
- **What names a tag does not follow it**: page rules, approval rules, banners, a feedback board's
  categories, a lifecycle rule applying it, a block listing pages by it. `TagChangeDialog` warns about
  the first four (`references` in the listing).
