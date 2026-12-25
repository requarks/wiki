# `blocks/`

Self-contained Lit components. Each lives in `blocks/block-<name>/component.js` — the glob in
`rollup.config.mjs` picks up any directory matching `block-*` automatically, so a new block needs no
config change. Output goes to `blocks/compiled/`, which the backend serves under `/_blocks/` —
alongside the blocks a site has imported as packages, see [Distributing a block](../.claude/rules/distributing-blocks.md).
Blocks are loaded dynamically at runtime, which is why `_blocks/**` is excluded from
Vite's `dynamicImportVarsOptions`. A block pulling in a heavy library is fine — nothing is fetched
until its tag turns up in a page — and a library that still ships CommonJS works too, since the
rollup config runs `@rollup/plugin-commonjs` after `resolve()`.

Blocks style themselves off `:host` and read the theme colors via CSS custom properties
(`var(--q-primary)` — the `--q-` prefix is historical; the properties are declared in
`css/tailwind.css` and rewritten at runtime for per-site theming).

**Except where the block's content IS the thing being styled**, which is `block-tab` and
`block-steps`: both leave what they hold in the light DOM, because it is page content and has to be
drawn by the article's own stylesheet. A shadow root cannot reach into it either — `::slotted()`
matches the slotted element and nothing below it, so a slotted `<ol>`'s `<li>` items are already out
of range — so their appearance lives in `frontend/src/css/_page-contents.scss` with the rest of the
content typography, and the component itself is a plain `HTMLElement` carrying the definition. Don't
copy that shape for a block that draws its own furniture; a shadow root is still the default.

**A block whose body is always page content declares `container: true`** — `block-tabs`,
`block-tab`, `block-steps`, `block-spoiler`. The Visual editor otherwise infers it from the body
(`bodyIsContent` in `frontend/src/editor/visual/parse.js`), and a body that is empty or a single code
block reads as a source the block carries: an emptied tab came back from a save as an atom with
nowhere to type. Leave it off a block whose body may be either kind — `block-gallery` takes a list of
images or one fenced source, and the editor treats the two differently.

**A block may bring its own body editor**, for a body that is drawn rather than typed: it names a
`contentEditor` key that is not one of the wiki's (`code`, `drawio`) — by convention its own tag,
`block-xyz` — and its component class defines `static async createEditor(container, options)`, which
loads the editor with a dynamic `import()` so readers never download it. Its body is then a canvas —
folded in the source editors, the editor opened on insert — unless it declares `contentBody: 'text'`
for a body people read. The whole contract, with a worked example, is [§9 of the package spec](../dev/specs/wkblock.md#9-content-editors);
`frontend/src/components/BlockContentCustom.vue` is the wiki's side of it.

**A prop is text, and never reaches anything that parses HTML.** A block's code is trusted (built-in,
or uploaded by an administrator), but its props are written by whoever wrote the page — and the
server sanitizer passes a declared prop's value through as it is: it drops `on*` attribute names and
scheme-checks a `url: true` or `type: 'file'` prop, and that is all. So show a prop's value only through Lit's
`${…}` interpolation, which escapes it, or as a text node / `textContent`. Never hand one to
`unsafeHTML`, `unsafeSVG`, `innerHTML`, `insertAdjacentHTML`, or a **library call that takes a
string as markup** — the hard case, since nothing at the call site says so. Leaflet's `bindPopup` and
`bindTooltip` are that: a string goes to `innerHTML`, which is how `block-map`'s marker label was
stored XSS reachable by any account through a feedback idea, until it was handed a
`document.createTextNode`. Before passing a prop to a library, check what the library does with a
string. A block whose whole point is markup an author wrote (`block-include`, the math blocks) renders
something the server sanitized or a library produced from a non-HTML input, never a prop's raw value.

**A block's body is read as data, never run as code**, for the same reason. Some libraries' own
loaders evaluate their source — WaveDrom's `eva`/`evaSource` hand it to `eval` / `new Function` so a
diagram can be computed — which would run the page author's text in every reader's browser, and the
CSP refuses it anyway. `block-wavedrom` parses with `json5` and calls `renderAny` itself. A library
that draws markup from the body must also drop what could run, by naming what may STAY and never by trusting the library's own
sanitizer: `block-wavedrom` holds WaveDrom's tree to a list of elements (`cleanDrawing`), since
`renderAny` strips a list of dangerous ones that a `<style>` full of markup and an entity-encoded
`javascript:` both got past; `block-music` reads abcjs's HTML warnings back as text.

**A prop that addresses a file is `type: 'file'`**, not a `string` flagged `url: true` —
`block-pdf`, `block-media-player` and `block-asciinema`'s `src`, `block-infobox`'s `image`. The form
puts a File Manager button on the end of the field, which writes the picked file's `/_files/` URL, and
refuses anything that is not a path from the site root or an `http(s)` URL (`fileAddressProblem` in
`frontend/src/helpers/blocks.js`, and `isFileAddress` in `backend/models/blocks.ts` for an
administrator's default). The type implies `url: true`, so it is scheme-checked without saying so.
Give one an `accept` — HTML's syntax: `application/pdf`, `image/*`, or an extension such as `.cast`
for a format with no registered MIME type — and the picker dims every other file and refuses it.
Only a pick is held to it; a typed web address need not name a file by extension.

**A prop that names a page is `type: 'page'`** — `block-include`'s `path`. Its value is the page's
path without a leading slash (`guides/setup`); the same button opens the File Manager to pick a page,
and a typed value is checked as a page path. A block that also takes the page's locale names that prop
in `localeProp`: a pick fills it with the locale the page was picked in, or empties it for a page in
the editing page's own locale, which is what the block falls back to. **`type: 'folder'`** is the same
for a folder — `block-index`'s `path` — with empty meaning the site root; the File Manager picks the
folder it has open, through its Select This Folder button.
A prop that is an address but never one of the wiki's files — a draw.io, PlantUML or Kroki `server`,
a YouTube link — stays a `string` with `url: true`, since a file picker there offers nothing that
could work. Nothing resolves a block prop the way the renderer resolves an image in markdown, which
is why the picker writes `/_files/…` rather than the bare path the editors insert.

**Dark mode goes through `blocks/shared/theme.js`, never `:host-context()`.** The app's source of
truth is the `body--dark` class on `<body>`, which CSS in a shadow root cannot see; `:host-context()`
is the selector for exactly that and is what every block used to use, but only Chromium ever shipped
it — MDN has it deprecated, Firefox and Safari never implemented it, and there it silently never
matches, so the block stayed light on a dark page. Instead construct a `DarkMode` controller
(`this._darkMode = new DarkMode(this)`) in the block's constructor and write `:host([dark])`; the
controller keeps that attribute in step, sharing one MutationObserver across every block on the page.
A block that must *act* on the change rather than restyle for it passes `onChange`, or reads
`.isDark` — `block-diagram` redraws mermaid in its own dark theme, `block-map` resolves a per-block
`theme` prop that can pin a map light on a dark page.

**An inline block sits in a line of text** — `block-badge`, `block-color`, `block-kbd`,
`block-progress`, `block-timestamp`, `block-unit`. It declares
`inline: true` in its `static definition`, and is written `:block-color[#ff6600]{…}` in markdown
(`renderers/modules/markdown-it-inline-blocks.js`) and `block-color:[#ff6600, …]` in AsciiDoc (the
`wikiblock` macro in `renderers/asciidoc.js`); both render `<block-color …>#ff6600</block-color>`.
The value between the brackets is the element's TEXT, never a prop: that is what is left if the
component never loads (`.page-contents` hides every undefined block for a few seconds first), in the
search index, and on a site that switched the block off (the sanitiser drops the tag and keeps the
text). So the component reads its value from `textContent` before its first
render (`willUpdate` with `!this.hasUpdated`), renders it in a shadow root with no `<slot>`, and is
`display: inline`. Its `template` is the starting value an editor puts between the brackets. The
picker sends it as `insertInlineBlock`, inserted at the caret rather than on a line of its own; the
Visual editor draws one as its component (an `inline_block` node, `InlineBlockView`), and a
double-click opens `BlockParamsDialog` over its value and its props together. The source editors complete
its name after `:block-` (markdown) or `block-` (AsciiDoc) anywhere in a line, and its props inside
the `{…}` or after the value's comma — only inline blocks there, and never one after `::block-`.
A block tinted from the theme (`block-badge`, `block-progress`) takes a `color` select and paints
it with `toneColor` from `shared/tones.js`; the options are still listed in each definition, which
has to stay plain literals for the manifest.
