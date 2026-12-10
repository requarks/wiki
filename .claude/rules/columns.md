---
paths:
  - "frontend/src/renderers/modules/markdown-it-columns.js"
  - "frontend/src/renderers/markdown.js"
  - "frontend/src/renderers/asciidoc.js"
  - "frontend/src/editor/visual/schema.js"
  - "frontend/src/editor/visual/parse.js"
  - "frontend/src/editor/visual/serialize.js"
  - "frontend/src/editor/visual/nodeviews.js"
  - "frontend/src/css/_page-contents.scss"
  - "frontend/src/css/_page-contents-asciidoc.scss"
  - "frontend/src/css/_visual-editor.scss"
  - "frontend/src/helpers/markdownBlocks.js"
  - "frontend/src/composables/blockCompletions.js"
  - "frontend/src/composables/setGuides.js"
  - "frontend/src/components/EditorMarkdown.vue"
  - "frontend/src/components/EditorAsciidoc.vue"
  - "frontend/src/components/EditorVisual.vue"
  - "backend/helpers/htmlToMarkdown.ts"
  - "backend/helpers/confluenceStorage.ts"
---

# Columns

A page, or part of one, laid out side by side. **A layout, not a block**: nothing is loaded to draw
it. Both syntaxes render the same two plain `<div>`s, and `.columns` / `.column` in
`_page-contents.scss` lays them out as a grid of equal tracks, one per column, stacked on a phone.
That is also why the names carry no `block-` prefix, which means "a custom element served from
`/_blocks/`".

```markdown
:::columns
::column{align="center"}

Any markdown.

::
::column

The next column.

::
:::
```

```asciidoc
[.columns]
====
[.column.text-center]
--
Any AsciiDoc.
--

[.column]
--
The next column.
--
====
```

Both render `<div class="columns"><div class="column column-align-center">…</div>…</div>`. The number
of columns is the number of `column` children; there are no widths. `align` (markdown) or
Asciidoctor's own `text-left|center|right|justify` role (AsciiDoc) becomes `column-align-*`, and an
unknown value is ignored rather than refused. An author's own `{#id .class}` / roles ride along.

Things worth knowing before changing any of it:

- **Elsewhere it degrades to one column, in order.** That is the point of the syntax. GitHub shows
  the markdown fences as lines of text. Fences that meet are written on consecutive lines, which
  GitHub runs together into one line of markers, but a column's content is kept a blank line clear
  of its fences on both sides: otherwise GitHub would join `::column` to the column's first
  paragraph. The Visual editor's serializer, the Markdown editor's insert and "Add Column" lens, and
  `htmlToMarkdown` all write it that way. AsciiDoc on GitHub is an ordinary example block.
- **The token stream stays MDC's.** `markdown-it-columns.js` only adds renderer rules for
  `mdc_block_open` / `mdc_block_close` tagged `columns` / `column`, because the Visual editor parses
  with the same markdown-it and tells blocks apart by that tag. It also shows the `<p>` that MDC hides
  when a block's body is one paragraph; a bare-text column would not line up with its neighbours.
- **The Visual editor has nodes of its own** (`columns` holding `column+`, not `block_container`).
  `MarkdownParser` silently drops a node whose content the schema refuses, so `normalizeColumns` in
  `parse.js` wraps loose content between columns in a column of its own, and a stray `::column` in a
  `columns`. Both change the layout, and `verifyRoundTrip` reports it on conversion. Alignment is set
  from the column's own bar (`ColumnView`), not a parameters form.
- **The Markdown editor treats a column like a block where it can.** `::column{` completes its props
  through the same `useBlockCompletions`, from a `layouts` definition the editor passes in
  (`blockAttributeContext` answers `layout: true` for it), since no site lists a layout among its
  blocks. "Add Column" is a lens over each `:::columns` line (`findColumnSets`), writing the new column
  with the fence the set's own columns use, before the set's closing line. Each `::column` line
  carries four more -- Align Left | Center | Right | Justify, the current one marked `$(check)` --
  which rewrite that line alone (`withColumnAlign`), keeping every other attribute as written;
  picking the current one again removes `align`, as the Visual editor's buttons do.
- **The Markdown editor marks which member of a set each line is in** -- a column of a `columns`
  block, and a tab of a tabset, which has the same shape (`SET_MEMBERS` in `markdownBlocks.js`).
  `useSetGuides` draws it from `findSetMembers`: a guide down the line-decoration lane in a hue per
  member of the set, a tooltip on it, and a "column 2 of 3" / "tab 2 of 3" label injected after each
  opening fence. The kind is told by shape -- a column's guide is a solid rounded bar, a tab's a
  bracket -- and nesting by offset, a step per member of EITHER kind the guide sits inside. Each
  member's first and last lines are decorations of their own (`set-guide--start` / `--end`), which
  is what shapes the ends and keeps two members' guides from touching. The label needs
  `showIfCollapsed`, since a decoration at a point is dropped without it, and its colour rule is
  scoped under `.monaco-editor`, or Monaco's token colour wins. The hues are in
  `EditorMarkdown.vue`'s stylesheet, as many as `HUES` in the composable.
- **AsciiDoc recognises the roles on any of the four compound blocks** (`layoutBlock` in
  `asciidoc.js`). An open block cannot hold another open block, so a tabset inside a column (its tabs
  are `--`) needs the column on another delimiter, or the tabs on a longer `======`. A heading inside
  a column has to be `[discrete]`, as in any AsciiDoc delimited block. Asciidoctor's wrappers put a
  column's first block one or two levels down, so `_page-contents-asciidoc.scss` repeats the edge
  margin rule for `.column`.
- **Back to markdown** (`htmlToMarkdown.ts`, so MCP and every importer) only for the exact rendered
  shape: a `div.columns` whose every element child is a `div.column`. Those are ordinary class names
  and HTML from elsewhere may use them for something else. Import from Confluence turns a layout
  section of two or more cells into that shape (`confluenceStorage.ts`), at equal widths.
