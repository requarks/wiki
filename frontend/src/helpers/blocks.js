/**
 * The markup for a block, as an editor writes it into a page.
 *
 * Shared rather than living in the block picker, because the picker is not the only way a block gets
 * inserted — the toolbar has a shortcut for the tabset, which has to produce exactly what picking
 * Tabs from the list would have produced, and the "Edit Block Parameters" lens rewrites the opening
 * line of a block already in the page.
 *
 * Both syntaxes end at the same element. `::block-name{prop="value"}` in markdown and
 * `[block-name, prop="value"]` over a delimited block in AsciiDoc are each turned by their own
 * renderer into `<block-name prop="value">`, which is what the component registers itself as — so
 * which props are worth writing out is one question with one answer here, and only the punctuation
 * around them differs.
 */

import { isValidPathSegment, normalizePagePath } from '@/helpers/pagePaths'

/**
 * A value as MDC has to write it: quoted, with any quote of its own turned into an apostrophe.
 *
 * Lossy, and unavoidably so — MDC has no escape for a double quote inside an attribute, so one left
 * in would close the attribute and spill the rest of the value into the page as markup. AsciiDoc
 * does have one, which is why this is an argument rather than the only way values are written; see
 * `quoteValue` in `helpers/asciidocBlocks.js`.
 */
function mdcQuoteValue(value) {
  return `"${String(value).replaceAll('"', "'")}"`
}

/**
 * What an author filled in, as attributes — one `name="value"` per prop worth writing out.
 *
 * Separate from `blockMarkdown` because editing an existing block reuses only this half: its body is
 * whatever the author has since written between the two fences, and rebuilding the whole block from
 * the definition would throw that away.
 *
 * @param {{ props?: Array }} block A block as the API describes it.
 * @param {Record<string, unknown>} [values] What the author filled in, by prop name.
 * @param {(value: unknown) => string} [quote] How to write one value, for a syntax that quotes
 *        differently. Defaults to MDC's way; AsciiDoc passes its own.
 * @returns {string[]} The attributes, in the order the block declares its props.
 */
export function blockAttributes(block, values = {}, quote = mdcQuoteValue) {
  return Object.entries(writtenProps(block, values)).map(
    ([name, value]) => `${name}=${quote(value)}`
  )
}

/**
 * The props worth writing out, by name: anything given a value that is not already the block's own
 * default. A block reading its default from its own code does not need to be told it in every page.
 *
 * A prop the site's administrator locked is written with the locked value whatever `values` says, so
 * that every path that writes a block -- inserting one, editing one, a toolbar shortcut -- agrees with
 * what the server will force onto it anyway (`sanitizeRender`).
 *
 * The values as they are, for a caller that keeps attributes as an object rather than as markup --
 * the Visual editor's nodes.
 *
 * @param {{ props?: Array, config?: object }} block A block as the API describes it.
 * @param {Record<string, unknown>} [values] What the author filled in, by prop name.
 * @returns {Record<string, unknown>} In the order the block declares its props.
 */
export function writtenProps(block, values = {}) {
  const given = { ...values, ...lockedValues(block) }
  return Object.fromEntries(
    (block.props ?? [])
      .filter((prop) => {
        const value = given[prop.name]
        if (value === undefined || value === null || value === '') {
          return false
        }
        return String(value) !== String(prop.default ?? '')
      })
      .map((prop) => [prop.name, given[prop.name]])
  )
}

/**
 * What a new block's form starts on, by prop name: what the site's administrator set for a prop, or
 * else the block's own default -- so the form shows what the block would do if left alone, here.
 *
 * Also what `blockMarkdown` and `blockAsciidoc` write when given no values, which is how a block put
 * in by a shortcut rather than the picker still arrives configured the way this site wants it.
 *
 * @param {{ props?: Array, config?: object }} block A block as the API describes it.
 * @returns {Record<string, unknown>}
 */
export function initialValues(block) {
  return Object.fromEntries(
    (block.props ?? []).map((prop) => [prop.name, configuredValue(block, prop)])
  )
}

/**
 * What the site's administrator set for one prop, or the block's own default where they set nothing
 * -- or set it empty, which is how a prop is locked to the value the block would take anyway.
 */
function configuredValue(block, prop) {
  const value = block.config?.[prop.name]?.value
  return value === undefined || value === '' ? (prop.default ?? '') : value
}

/**
 * The props the site's administrator locked, with the value each is locked to.
 *
 * Child blocks have no row and so no settings, and neither does a definition an editor made up for a
 * block the site does not list -- which is why `config` may be absent here.
 *
 * @param {{ props?: Array, config?: object }} block A block as the API describes it.
 * @returns {Record<string, unknown>}
 */
export function lockedValues(block) {
  return Object.fromEntries(
    (block.props ?? [])
      .filter((prop) => block.config?.[prop.name]?.locked)
      .map((prop) => [prop.name, configuredValue(block, prop)])
  )
}

/**
 * The colons a block is fenced with. One holding blocks of its own is fenced with three rather than
 * two, since against a two-colon fence the first `::` inside it would read as the end of this one.
 *
 * @param {{ template?: string }} block A block as the API describes it.
 * @returns {string}
 */
export function blockFence(block) {
  return /^::/m.test(block.template ?? '') ? ':::' : '::'
}

/**
 * Text to put in a Monaco snippet as it stands: `$`, `}` and `\` are its syntax, and are escaped.
 *
 * For a block's starter body, which the editors' block-name completion writes as part of a snippet.
 */
export function snippetText(value) {
  return value.replace(/[\\$}]/g, '\\$&')
}

/**
 * The attributes a block-name completion writes, as pieces of a Monaco snippet.
 *
 * Every prop the block insists on gets a tab stop, holding what the site's administrator set for it
 * if they set anything; every other prop the site set, or locked, is written out as it is -- the same
 * attributes the picker would have written for a block left alone. A locked prop is never a tab stop,
 * since there is nothing to type into it.
 *
 * @param {{ props?: Array, config?: object }} block A block as the API describes it.
 * @param {number} first The number of the first tab stop.
 * @param {(value: unknown) => string} [quote] How to write one value -- see `blockAttributes`.
 * @returns {string[]} One `name="value"` per attribute, in the order the block declares its props.
 */
export function snippetAttributes(block, first, quote = mdcQuoteValue) {
  const preset = writtenProps(block, initialValues(block))
  const locked = lockedValues(block)
  let stop = first
  return (block.props ?? []).flatMap((prop) => {
    if (prop.required && !(prop.name in locked)) {
      const n = stop++
      const value = preset[prop.name]
      // -> The quotes are the attribute's and the value goes between them, so only the inside of
      //    what `quote` writes is a placeholder's default
      return [
        `${prop.name}="${value === undefined ? `$${n}` : `\${${n}:${snippetText(quote(value).slice(1, -1))}}`}"`
      ]
    }
    return prop.name in preset ? [snippetText(`${prop.name}=${quote(preset[prop.name])}`)] : []
  })
}

/**
 * A block, opening and closing lines included.
 *
 * @param {{ block: string, props?: Array, template?: string }} block A block as the API describes it.
 * @param {Record<string, unknown>} [values] What the author filled in, by prop name. Defaults to
 *        what a new block starts on -- see `initialValues`.
 * @returns {string} The markup, opening and closing lines included.
 */
export function blockMarkdown(block, values = initialValues(block)) {
  const attributes = blockAttributes(block, values).join(' ')
  const suffix = attributes ? `{${attributes}}` : ''

  // -> An inline block is one run of text, its template the value between the brackets
  if (block.inline) {
    return `:block-${block.block}[${inlineMarkdownValue(block.template ?? '')}]${suffix}`
  }

  // -> A block that comes with a body to start from writes it between the two lines
  if (block.template) {
    const fence = blockFence(block)
    return `${fence}block-${block.block}${suffix}\n${block.template}\n${fence}`
  }
  return `::block-${block.block}${suffix}\n::`
}

/**
 * The delimiters a wiki block may be written between in AsciiDoc, outermost first.
 *
 * AsciiDoc nests delimited blocks by ALTERNATING the delimiter rather than by growing it the way MDC
 * grows a fence, so which one a block gets depends on how deep it sits: a tabset takes `====` and
 * each tab inside it takes `--`. Four of them, which is the ceiling -- a fifth level of blocks inside
 * blocks has nothing left to alternate to, and nothing in this wiki goes near it.
 */
const ASCIIDOC_DELIMITERS = ['====', '--', '****', '____']

/**
 * A block's starter body, carried across from the markdown it is declared in.
 *
 * A block declares one `template` (see `BlockDefinition`), written in markdown because that is the
 * syntax the block system grew up in. Three shapes occur, and only two of them differ between the
 * syntaxes:
 *
 * - **A fenced source** -- every block with a `contentEditor`, which is most of the ones that have a
 *   template at all. Rewritten to `[source,lang]` over a `----` fence.
 * - **Plain prose** -- `block-spoiler`, `block-gallery`. The same text in both syntaxes; left alone.
 * - **Nested blocks or a list** -- `block-tabs`, `block-steps`. Not mechanically translatable, and
 *   not guessed at: a block declares an `asciidocTemplate` for this case and it is used verbatim.
 *
 * A custom block that declares neither an `asciidocTemplate` nor a fenced body gets its markdown
 * template as it stands, which is right for prose and visibly wrong for anything else -- the preview
 * shows it immediately, which is the failure worth having over a translator quietly mangling a shape
 * it was never shown.
 */
function asciidocTemplate(block, depth) {
  if (block.asciidocTemplate) {
    return block.asciidocTemplate
  }
  const template = block.template ?? ''
  const fenced = /^```(\S*)\n([\s\S]*)\n```$/.exec(template.trim())
  if (!fenced) {
    return template
  }
  /*
    The fence is four hyphens or more, and never the delimiter this block is being written between:
    `--` opens an open block, so a two-hyphen fence inside one would close it. Lengthened past any
    run of hyphens the body itself carries, exactly as `writeBlockContent` does.
  */
  const longest = Math.max(0, ...[...fenced[2].matchAll(/-{4,}/g)].map((match) => match[0].length))
  const fence = '-'.repeat(Math.max(4, longest + 1, ASCIIDOC_DELIMITERS[depth]?.length ?? 0))
  return `[source${fenced[1] ? `,${fenced[1]}` : ''}]\n${fence}\n${fenced[2]}\n${fence}`
}

/**
 * A block in AsciiDoc: its attribute line, its delimiters, and whatever body it starts with.
 *
 * The counterpart of `blockMarkdown`. A block with no template still gets a delimited body rather
 * than an empty attribute line, because an attribute line with nothing under it is a styled paragraph
 * as far as AsciiDoc is concerned and would not be a block at all.
 *
 * @param {{ block: string, props?: Array, template?: string, asciidocTemplate?: string }} block A
 *        block as the API describes it.
 * @param {Record<string, unknown>} [values] What the author filled in, by prop name. Defaults to
 *        what a new block starts on -- see `initialValues`.
 * @param {number} [depth] How deeply this block is being inserted, which decides its delimiter. Zero
 *        at the top level, which is every insertion the editor makes -- a nested block comes from a
 *        parent's own template and carries the delimiter written into it.
 * @returns {string} The markup, attribute line and delimiters included.
 */
export function blockAsciidoc(block, values = initialValues(block), depth = 0) {
  const attributes = blockAttributes(block, values, asciidocQuoteValue)

  // -> An inline block is a macro, `block-color:[#ff6600, a="1"]`, the value its first positional
  if (block.inline) {
    const value = inlineAsciidocValue(block.template ?? '')
    return `block-${block.block}:[${[value, ...attributes].join(', ')}]`
  }

  const head = `[block-${block.block}${attributes.length > 0 ? `, ${attributes.join(', ')}` : ''}]`
  const delimiter = ASCIIDOC_DELIMITERS[depth] ?? ASCIIDOC_DELIMITERS.at(-1)
  const body = asciidocTemplate(block, depth)
  return `${head}\n${delimiter}\n${body}\n${delimiter}`
}

/**
 * A value as AsciiDoc writes one: quoted, with a quote or a backslash inside it escaped.
 *
 * Unlike MDC, which has to mangle a double quote -- see `mdcQuoteValue`. Exported because the "Edit
 * Block Parameters" lens rewrites an attribute line without going through `blockAsciidoc`, and the
 * two must agree about quoting or an edit would change a value it was only meant to move.
 */
export function asciidocQuoteValue(value) {
  return `"${String(value).replace(/(["\\])/g, '\\$1')}"`
}

/**
 * An inline block's value as markdown writes it between the brackets: a `]` or a backslash of its
 * own escaped, which is all `markdown-it-inline-blocks.js` reads specially there.
 */
export function inlineMarkdownValue(value) {
  return value.replace(/[\\\]]/g, '\\$&')
}

/**
 * An inline block's value as AsciiDoc writes it, the first positional attribute of `block-x:[…]`.
 *
 * Quoted only when it has to be -- a comma or an `=` would otherwise split it or make it a named
 * attribute -- since `block-color:["#ff6600"]` is noise to everyone who reads the source. A `]` is
 * escaped either way, quoted or not: the macro ends at the first one that is not.
 */
export function inlineAsciidocValue(value) {
  return (/[,="]/.test(value) ? asciidocQuoteValue(value) : value).replace(/\]/g, '\\]')
}

/**
 * Whether every prop the block insists on has been given something, and every file address in the
 * form is one a block could load.
 *
 * Asked by the picker's Insert button, the parameters dialog's Apply and the administrator's OK: a
 * required prop left empty is a block that cannot draw anything, and so is a document at `docs/a b.pdf`.
 *
 * @param {{ props?: Array }} block A block as the API describes it.
 * @param {Record<string, unknown>} values What the author filled in, by prop name.
 * @returns {boolean}
 */
export function blockPropsValid(block, values) {
  return (block.props ?? []).every((prop) => {
    const value = String(values[prop.name] ?? '')
    if (prop.required && value.length < 1) {
      return false
    }
    return propValueProblem(prop, value) === null
  })
}

/** What `fileAddressProblem` answers, as the message that says it. */
const FILE_ADDRESS_MESSAGES = {
  chars: 'editor.blockPicker.fileAddress.chars',
  escape: 'editor.blockPicker.fileAddress.escape',
  path: 'editor.blockPicker.fileAddress.path',
  relative: 'editor.blockPicker.fileAddress.relative',
  url: 'editor.blockPicker.fileAddress.url'
}

/**
 * What is wrong with a prop's value, as the locale key of the message that says so -- or null for
 * nothing, an empty value included, which is `required`'s question.
 *
 * Only the kinds that address something are checked: a `file` prop's address
 * (`fileAddressProblem`) and a `page` or `folder` prop's path (`isPagePathValue`). Asked by the form under each
 * field, and by everything that decides whether the form may be applied.
 *
 * @param {{ type: string }} prop A prop as the API describes it.
 * @param {unknown} value
 * @returns {?string}
 */
export function propValueProblem(prop, value) {
  if (prop.type === 'file') {
    const problem = fileAddressProblem(value)
    return problem ? FILE_ADDRESS_MESSAGES[problem] : null
  }
  if (prop.type === 'page') {
    return isPagePathValue(value) ? null : 'editor.blockPicker.pagePath'
  }
  if (prop.type === 'folder') {
    return isPagePathValue(value) ? null : 'editor.blockPicker.folderPath'
  }
  return null
}

/**
 * Whether a `page` or `folder` prop's value is a path, or empty -- which for a folder is the site
 * root.
 *
 * Asked of the path as it is LOOKED UP (`normalizePagePath`: wrapping slashes dropped, lowercased,
 * spaces as hyphens), since that is what the block does with it -- so `/Guides/Setup` passes and
 * `guides/../setup`, `guides//setup` or a whole URL do not. An underscore is let through: a page
 * written before underscores became hyphens keeps its own, and is still a page to include. The backend
 * asks the same of an administrator's default (`isPagePath` in `backend/models/blocks.ts`).
 */
function isPagePathValue(value) {
  if (String(value ?? '') === '') {
    return true
  }
  const path = normalizePagePath(String(value))
  return (
    path.length > 0 &&
    path.split('/').every((segment) => isValidPathSegment(segment.replaceAll('_', '-')))
  )
}

/** What an address may not carry unescaped: whitespace, control characters, and `<>"`{}|\^`. */
const FILE_ADDRESS_FORBIDDEN = /[\s\p{Cc}<>"`{}|\\^]/u

/**
 * What is wrong with the value of a `file` prop, or null for nothing -- an empty one included, which
 * is `required`'s question rather than this one's.
 *
 * Two shapes are an address a block can load: a path from the site root (`/_files/docs/a.pdf`, what
 * the File Manager button writes), or an `http(s)` URL with a host. A path relative to the page is
 * refused rather than resolved: nothing rewrites a block prop the way the renderer rewrites an image
 * in markdown, so `docs/a.pdf` would load from beside whichever URL the page happened to be read at.
 * So is a protocol-relative `//host/a.pdf`, which is a web address written without saying which one.
 *
 * Non-ASCII letters are fine -- a wiki file name may be in any script, and a browser encodes them on
 * the way out. A space is not: it has to be written `%20`, and a `%` has to start an escape.
 *
 * The backend asks the same thing of an administrator's default (`isFileAddress` in
 * `backend/models/blocks.ts`); the two are separate workspaces, so a change here is a change there.
 *
 * @param {unknown} value
 * @returns {'chars'|'escape'|'path'|'relative'|'url'|null} The `editor.blockPicker.fileAddress.*`
 *          message that says what is wrong.
 */
export function fileAddressProblem(value) {
  const text = String(value ?? '')
  if (text === '') {
    return null
  }
  if (FILE_ADDRESS_FORBIDDEN.test(text)) {
    return 'chars'
  }
  if (/%(?![0-9a-f]{2})/i.test(text)) {
    return 'escape'
  }
  if (text.startsWith('//')) {
    return 'url'
  }
  if (text.startsWith('/')) {
    // -> An empty segment is `//` mid-path, or a trailing slash: a folder, not a file
    const segments = text.split(/[?#]/)[0].slice(1).split('/')
    return segments.some((segment) => segment === '' || segment === '.' || segment === '..')
      ? 'path'
      : null
  }
  const url = URL.parse(text)
  if (!url) {
    return /^[a-z][a-z\d+.-]*:/i.test(text) ? 'url' : 'relative'
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? null : 'url'
}

/**
 * Whether a block's body is a drawing, edited on a canvas and never read as text.
 *
 * The API's `contentBody`, which the server resolves from the block's definition: `canvas` for
 * `block-drawio` and, unless it says otherwise, for any block bringing an editor of its own
 * (`dev/specs/wkblock.md` § Content editors). Such a body is source nobody reads or types, so the
 * source editors fold it away from the start (`useBlockFolding`) and every editor opens the canvas
 * the moment the block is inserted: an empty drawing has nothing to show until it is drawn, and "Edit
 * Content" would be the next click anyway. A `text` body -- a formula, a Mermaid chart, anything under
 * the `code` editor -- is meant to be read and typed in place.
 *
 * @param {{ contentBody?: string }|undefined} block A block as the API describes it.
 * @returns {boolean}
 */
export function isCanvasBlock(block) {
  return block?.contentBody === 'canvas'
}
