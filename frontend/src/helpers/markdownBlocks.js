import {
  blockAttributes,
  blockFence,
  inlineMarkdownValue,
  snippetAttributes,
  snippetText
} from '@/helpers/blocks'
import { FENCE, isOutsideFences, linesOutsideFences } from '@/helpers/markdownFences'

/**
 * The blocks already in a page's source, read back and rewritten.
 *
 * The counterpart to `blocks.js`, which writes a block out: this finds the ones a page already
 * carries so the editor can offer to edit their parameters, reads what they were given back into the
 * form's shape, and writes the answer over the line it came from.
 *
 * A block's parameters and its body are read and written separately, and nothing here ever rewrites a
 * whole block. Everything a block's props can say is on the OPENING line, so that is all
 * `blockOpeningLine` replaces — what sits between the fences is the author's, page content or the
 * blocks of a tabset, and rebuilding the block from its definition the way inserting one does would
 * throw that away. `findBlockContent` is the other half, for the one shape of body an editor can be
 * offered for: a block that declares a `contentEditor` and holds a single fenced source.
 */

/** The same line, with the info string after it — which for these is the language the body is in. */
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/

/**
 * The line that closes a block component: nothing but colons.
 *
 * MDC closes a block with the fence it was opened with, so the count is compared by the caller rather
 * than baked in here — a `::` inside a `:::` block closes something nested, not the block itself.
 */
const CLOSING = /^ {0,3}(:{2,})[ \t]*$/

/**
 * A block component opening a line: `::block-name`, with its attributes if it was given any.
 *
 * Anchored to the start of the line because that is MDC's own rule for a block — `:block-name{…}`
 * mid-sentence is an inline component, which has no body and is not what the picker writes. Three or
 * more colons is the same block fenced to hold blocks of its own, so the count is captured and put
 * back rather than assumed.
 */
const OPENING = /^(:{2,})block-([a-z0-9-]+)[ \t]*(?:\{(.*)\})?[ \t]*$/

/**
 * One entry in an attribute list: `name`, `name=value`, `name="value"`, or a `.class` / `#id`
 * shorthand. Ordered so a quoted value wins over the unquoted reading, which would stop at the space.
 */
const ATTRIBUTE = /([.#][^\s"'=]+)|([^\s"'=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s}]*)))?/g

/**
 * Split an attribute list into what it says.
 *
 * `name` is null for a `.class` or `#id`, which belongs to no prop; `value` is null for a bare name,
 * which MDC reads as true. `raw` is what was written, kept so that anything this block does not
 * declare survives a rewrite untouched — see `blockOpeningLine`.
 *
 * @param {string} source The inside of the braces.
 * @returns {Array<{ name: string|null, value: string|null, raw: string }>}
 */
function parseAttributes(source) {
  return [...source.matchAll(ATTRIBUTE)].map((match) => ({
    name: match[1] ? null : match[2],
    value: match[1] ? null : (match[3] ?? match[4] ?? match[5] ?? null),
    raw: match[0]
  }))
}

/**
 * Every block in the source, in the order they appear. Line numbers are 1-based, to be handed
 * straight to the editor.
 *
 * Blocks inside a fenced code block are skipped (see `linesOutsideFences`). Nesting needs no tracking
 * of its own: every opening line stands on its own, whatever it is written inside.
 *
 * @param {string} text The page source.
 * @returns {Array<{ block: string, line: number, fence: string, attributes: Array }>}
 */
export function findBlocks(text) {
  const lines = text.split('\n')
  const blocks = []

  for (const index of linesOutsideFences(lines)) {
    const opening = OPENING.exec(lines[index])
    if (opening) {
      blocks.push({
        block: opening[2],
        line: index + 1,
        fence: opening[1],
        attributes: parseAttributes(opening[3] ?? '')
      })
    }
  }
  return blocks
}

/** A component's opening line with its name: `::name`, `:::name{…}`. */
const COMPONENT_NAME = /^ {0,3}(:{2,})([a-z][a-z0-9-]*)/

/**
 * The blocks that hold a set of members, and what each member is called: a `columns` block's
 * `column`s, and a tabset's tabs.
 */
const SET_MEMBERS = {
  columns: { member: 'column', kind: 'column' },
  'block-tabs': { member: 'block-tab', kind: 'tab' }
}

/**
 * The sets in the source -- `columns` blocks and tabsets -- and the members of each, in one walk over
 * the fences: the stack `findBlockRegions` keeps. Only what has a closing line: a set still being
 * typed has no extent yet, and nor do its members. A member outside its kind of set is not one.
 */
function walkSets(text) {
  const lines = text.split('\n')
  const open = []
  const sets = []
  const members = []

  for (const index of linesOutsideFences(lines)) {
    const component = COMPONENT_NAME.exec(lines[index])
    if (component) {
      const [, fence, name] = component
      const parent = open.at(-1)
      const entry = { name, line: index + 1, fence, childFence: null, count: 0, members: [] }
      const set = parent && SET_MEMBERS[parent.name]
      if (set && name === set.member) {
        parent.childFence = fence
        entry.set = parent
        entry.kind = set.kind
        entry.index = parent.count++
        // -> Every member it is written inside, of either kind, so its guide steps in past theirs
        entry.depth = open.filter((outer) => outer.set).length
      }
      open.push(entry)
      continue
    }
    const closing = CLOSING.exec(lines[index])
    if (closing && open.length > 0 && closing[1].length >= open.at(-1).fence.length) {
      const found = open.pop()
      if (found.set) {
        found.set.members.push({
          kind: found.kind,
          line: found.line,
          closeLine: index + 1,
          index: found.index,
          depth: found.depth
        })
      } else if (SET_MEMBERS[found.name]) {
        sets.push({
          name: found.name,
          line: found.line,
          closeLine: index + 1,
          count: found.count,
          fence: found.fence,
          childFence: found.childFence ?? ':'.repeat(Math.max(2, found.fence.length - 1))
        })
        members.push(...found.members.map((member) => ({ ...member, count: found.count })))
      }
    }
  }
  return {
    sets: sets.sort((a, b) => a.line - b.line),
    members: members.sort((a, b) => a.line - b.line)
  }
}

/**
 * Every `columns` block in the source with a closing line, for the editor to offer adding a column to.
 *
 * `childFence` is the fence the set's own columns are written with, so that a column added to it is
 * written the same way; for a set with none yet, one colon fewer than the set's, and never fewer than
 * MDC's two.
 *
 * @param {string} text The page source.
 * @returns {Array<{ line: number, closeLine: number, count: number, fence: string,
 *          childFence: string }>} 1-based lines; `count` is how many columns the set holds.
 */
export function findColumnSets(text) {
  return walkSets(text).sets.filter((set) => set.name === 'columns')
}

/**
 * Every member of every set in the source -- each column of a `columns` block, each tab of a tabset --
 * for the editor to mark which lines are in which.
 *
 * @param {string} text The page source.
 * @returns {Array<{ kind: 'column'|'tab', line: number, closeLine: number, index: number,
 *          count: number, depth: number }>} 1-based lines, the fences included. `index` is the
 *          member's place in its set, from 0, and `count` how many the set holds; `depth` is how many
 *          members, of either kind, it is written inside.
 */
export function findSetMembers(text) {
  return walkSets(text).members
}

/** A column's opening line, whole: its indent, fence and attribute list. */
const COLUMN_OPENING = /^( {0,3})(:{2,})column[ \t]*(?:\{(.*)\})?[ \t]*$/

/**
 * The alignment a column's opening line gives it, or null for none -- what the editor's lenses over
 * the line mark as current.
 *
 * @param {string} line The opening line, `::column{align="center"}`.
 * @returns {string|null}
 */
export function columnAlign(line) {
  const opening = COLUMN_OPENING.exec(line)
  if (!opening) {
    return null
  }
  return parseAttributes(opening[3] ?? '').find((attr) => attr.name === 'align')?.value ?? null
}

/**
 * A column's opening line with its alignment set, or taken away with `null`.
 *
 * Every other attribute stays exactly as it was written -- a `.class`, an `#id` -- since only the
 * one prop is being changed; `align` goes first, where the Visual editor writes it. Null when the
 * line is not a column's opening line.
 *
 * @param {string} line The opening line.
 * @param {string|null} align
 * @returns {string|null}
 */
export function withColumnAlign(line, align) {
  const opening = COLUMN_OPENING.exec(line)
  if (!opening) {
    return null
  }
  const [, indent, fence, attributes] = opening
  const kept = parseAttributes(attributes ?? '')
    .filter((attr) => attr.name !== 'align')
    .map((attr) => attr.raw)
  const written = [...(align ? [`align="${align}"`] : []), ...kept]
  return `${indent}${fence}column${written.length > 0 ? `{${written.join(' ')}}` : ''}`
}

/**
 * Any component opening a line, a block or not: `::name`, three or more colons for one holding others.
 *
 * Looser than `OPENING`, because what it is for is matching closing lines -- and a component that is
 * not a block still takes the `::` that closes it, which would otherwise close the block around it.
 */
const COMPONENT_OPENING = /^ {0,3}(:{2,})[a-z]/

/**
 * Where every block's body runs, for the editor to fold it away.
 *
 * `start` is the opening line and `end` the last line BEFORE the closing one, which is how Monaco
 * reads a folding range: the first line stays and the rest up to `end` is hidden. So a folded block
 * still shows both of its fences --
 *
 *     ::block-drawio
 *     ::
 *
 * -- and nothing between them, which is the point for a body nobody reads as text.
 *
 * Nested blocks are matched with a stack, a closing line closing the innermost component still open
 * when it is at least as long as that one's fence -- the same rule `findBlockContent` keeps. One whose
 * fence it falls short of closes nothing: a `::` cannot end a `:::` block. A block still being typed
 * has no closing line and so no region, and one with nothing between its fences has nothing to hide.
 *
 * @param {string} text The page source.
 * @returns {Array<{ block: string, start: number, end: number }>} 1-based, by opening line.
 */
export function findBlockRegions(text) {
  const lines = text.split('\n')
  const open = []
  const regions = []

  for (const index of linesOutsideFences(lines)) {
    const line = lines[index]
    const component = COMPONENT_OPENING.exec(line)
    if (component) {
      open.push({ block: OPENING.exec(line)?.[2] ?? null, line: index + 1, fence: component[1] })
      continue
    }
    const closing = CLOSING.exec(line)
    if (closing && open.length > 0 && closing[1].length >= open.at(-1).fence.length) {
      const found = open.pop()
      // -> `index` is the closing line's 0-based index, and so the 1-based line above it
      if (found.block && index > found.line) {
        regions.push({ block: found.block, start: found.line, end: index })
      }
    }
  }
  return regions.sort((a, b) => a.start - b.start)
}

/**
 * The block whose body a line sits in, for the editor to write what it inserts there in the form that
 * block reads -- an image dropped into a gallery is an address on a line, not an image.
 *
 * The innermost component open at that line, by the same stack `findBlockRegions` keeps, so a block
 * nested in a gallery is not taken for the gallery. `block` is null when that component is not a
 * block. The opening and closing lines are not the body. `fenced` says the line is inside a fenced
 * code block -- which, with a block open around it, is a fence in that block's body, the form in which
 * a block is handed its body exactly as written.
 *
 * @param {string} text The page source.
 * @param {number} line 1-based.
 * @returns {{ block: string|null, fenced: boolean } | null} Null outside every block's body.
 */
export function blockBodyAt(text, line) {
  const lines = text.split('\n')
  const open = []

  for (const index of linesOutsideFences(lines)) {
    if (index >= line - 1) {
      break
    }
    const component = COMPONENT_OPENING.exec(lines[index])
    if (component) {
      open.push({ block: OPENING.exec(lines[index])?.[2] ?? null, fence: component[1] })
      continue
    }
    const closing = CLOSING.exec(lines[index])
    if (closing && open.length > 0 && closing[1].length >= open.at(-1).fence.length) {
      open.pop()
    }
  }
  if (open.length < 1) {
    return null
  }
  const fenced = !isOutsideFences(lines, line - 1)
  // -> A line of its own that closes the component is its edge, not its body
  const closing = CLOSING.exec(lines[line - 1] ?? '')
  if (!fenced && closing && closing[1].length >= open.at(-1).fence.length) {
    return null
  }
  return { block: open.at(-1).block, fenced }
}

/** A block's opening line up to the end of its name, which may be partly typed or not typed at all. */
const OPENING_NAME = /^(:{2,})block-([a-z0-9-]*)/

/**
 * Whether the caret is in a block's NAME, for the editor to offer the blocks it could be.
 *
 * `prefix` is the line up to the name. `startColumn` and `endColumn` span the whole name, the part after the caret included, so that picking
 * a block replaces the name rather than splicing into it. `bare` says the line holds nothing past the
 * name — a block being started rather than one being renamed, which is what decides whether picking one
 * writes a whole block or only its name.
 *
 * @param {string} text The page source.
 * @param {number} line 1-based.
 * @param {number} column 1-based, as Monaco counts it.
 * Failing that, whether it is in an INLINE block's name, `:block-col` mid-sentence -- see
 * `inlineNameContext`.
 *
 * @returns {{ fence: string, prefix: string, startColumn: number, endColumn: number, bare: boolean }
 *          | { inline: true, prefix: string, markupColumn: number, startColumn: number,
 *              endColumn: number, bare: boolean }
 *          | null}
 */
export function blockNameContext(text, line, column) {
  const lines = text.split('\n')
  const source = lines[line - 1] ?? ''
  const opening = OPENING_NAME.exec(source)
  if (!opening) {
    return isOutsideFences(lines, line - 1) ? inlineNameContext(source, column) : null
  }
  const start = opening[1].length + 'block-'.length
  const end = opening[0].length
  if (column - 1 < start || column - 1 > end || !isOutsideFences(lines, line - 1)) {
    return null
  }
  return {
    fence: opening[1],
    prefix: source.slice(0, start),
    startColumn: start + 1,
    endColumn: end + 1,
    bare: source.slice(end).trim() === ''
  }
}

/**
 * An inline block's name, up to the caret or past it: `:block-` and whatever of the name follows.
 *
 * The same boundary the renderer's rule keeps (`markdown-it-inline-blocks.js`): not glued to a word
 * or to another colon, so `a:block-` is text and `::block-` is the block on its own line above.
 */
const INLINE_NAME = /(?<![\p{L}\p{N}:]):block-([a-z0-9-]*)/gu

/**
 * Whether the caret is in an inline block's name, anywhere on the line.
 *
 * `bare` says no `[` follows the name yet, so the block is being started rather than renamed: picking
 * one then writes all of it, from the colon -- which is `markupColumn`, since unlike a block on its own
 * line it does not own the line.
 *
 * @param {string} source The line.
 * @param {number} column 1-based.
 */
function inlineNameContext(source, column) {
  for (const match of source.matchAll(INLINE_NAME)) {
    const start = match.index + ':block-'.length
    const end = match.index + match[0].length
    if (column - 1 >= start && column - 1 <= end) {
      return {
        inline: true,
        prefix: ':block-',
        markupColumn: match.index + 1,
        startColumn: start + 1,
        endColumn: end + 1,
        bare: source[end] !== '['
      }
    }
  }
  return null
}

/**
 * A whole new block as a Monaco snippet: what picking a block from the name list writes, when the line
 * holds nothing else yet.
 *
 * The same markup as `blockMarkdown` with somewhere to type. Each REQUIRED prop is written with a tab
 * stop in it — the block cannot draw without them — and every prop the site's administrator set or
 * locked as the picker would write it (`snippetAttributes`), while the rest are left for the
 * parameter list, which is where the caret ends up: inside the braces after them, or at the end of the
 * name where there are none. The fence is whichever is longer of the one typed and the one the block
 * needs, since an author who typed three colons did so to fit it inside something.
 *
 * An inline block is `:block-x[value]`, its starting value selected to be typed over, any required
 * props after it in braces, and the caret past the end -- where the sentence carries on.
 *
 * @param {{ block: string, props?: Array, template?: string, inline?: boolean }} definition The block
 *        as the API describes it.
 * @param {{ fence?: string, inline?: boolean }} context Where it is being typed, from
 *        `blockNameContext`.
 * @returns {string}
 */
export function blockSnippet(definition, context) {
  if (context.inline) {
    const value = snippetText(inlineMarkdownValue(definition.template ?? ''))
    const attributes = snippetAttributes(definition, 2).join(' ')
    return `:block-${definition.block}[\${1:${value}}]${attributes ? `{${attributes}}` : ''}$0`
  }
  const attributes = snippetAttributes(definition, 1).join(' ')
  const needed = blockFence(definition)
  const fence = context.fence.length > needed.length ? context.fence : needed
  const body = definition.template ? `\n${snippetText(definition.template)}` : ''
  return `${fence}block-${definition.block}${attributes ? `{${attributes}$0}` : '$0'}${body}\n${fence}`
}

/**
 * A block's opening line up to the brace its attributes start at.
 *
 * Looser than `OPENING` on purpose: that one wants the whole line, closing brace included, while this
 * is asked about a line still being typed — where the brace may not be closed yet.
 */
const OPENING_BRACE = /^:{2,}block-([a-z0-9-]+)[ \t]*\{/

/**
 * A column's opening line up to its brace, `::column{`, which takes props as a block's does but is a
 * layout rather than a block -- see `renderers/modules/markdown-it-columns.js`. `columns` itself has
 * none to offer, but is matched so its list is not mistaken for nothing at all.
 */
const LAYOUT_BRACE = /^:{2,}(columns|column)[ \t]*\{/

/**
 * An inline block up to the brace its props start at: `:block-x[value]{`, the value's `\]` included.
 */
const INLINE_BRACE = /(?<![\p{L}\p{N}:]):block-([a-z0-9][a-z0-9-]*)\[(?:\\.|[^\\\]])*\]\{/gu

/**
 * The inline block on the line whose props are open nearest before the caret, if one is.
 *
 * The LAST one opening before it rather than the first, since a line can hold several; whether the
 * caret is still inside that one's braces is the caller's question, answered as for any block.
 */
function inlineOpeningBefore(source, column) {
  return [...source.matchAll(INLINE_BRACE)]
    .filter((match) => match.index + match[0].length <= column - 1)
    .at(-1)
}

/**
 * Where an attribute list ends: the first `}` not inside a quoted value, or the end of the line for
 * one still being typed. An inline block's line goes on past it, and none of that is its attributes.
 */
function closingBrace(inside) {
  let quote = null
  for (let index = 0; index < inside.length; index++) {
    const char = inside[index]
    if (quote) {
      quote = char === quote ? null : quote
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '}') {
      return index
    }
  }
  return inside.length
}

/**
 * Where the caret sits in a block's attribute list, for the editor to offer what can be written there.
 * A block on its own line or an inline one, `:block-x[value]{…}` -- the list is the same either way.
 *
 * Two places are worth answering for. Where a NAME goes — straight after the brace, or after the
 * whitespace that ends the attribute before — and inside a VALUE, after `name=`, quoted or not. Anywhere
 * else is null: outside the braces, past the closing one, in a `.class` or `#id`, or butted up against
 * the quote that closes the previous value, where a name would run on from it.
 *
 * `written` is the props the list already gives, less the one under the caret, so a name is not
 * offered twice — and a name being retyped is still offered.
 *
 * @param {string} text The page source.
 * @param {number} line 1-based.
 * @param {number} column 1-based, as Monaco counts it: the caret is before the character here.
 * @returns {{ block: string, layout: boolean, written: Set<string>, kind: 'name', startColumn: number }
 *          | { block: string, layout: boolean, written: Set<string>, kind: 'value', name: string,
 *              quoted: boolean, startColumn: number }
 *          | null} `startColumn` is where what is being typed began, for the range to replace.
 *          `layout` says `block` names a layout (`column`) rather than one of the site's blocks.
 */
export function blockAttributeContext(text, line, column) {
  const lines = text.split('\n')
  const source = lines[line - 1] ?? ''
  // -> A block written inside a fenced code block is a code sample
  if (!isOutsideFences(lines, line - 1)) {
    return null
  }
  const layoutOpening = LAYOUT_BRACE.exec(source)
  const opening = OPENING_BRACE.exec(source) ?? layoutOpening ?? inlineOpeningBefore(source, column)
  const layout = layoutOpening !== null && opening === layoutOpening
  const base = opening && opening.index + opening[0].length
  if (!opening || column - 1 < base) {
    return null
  }

  const inside = source.slice(base)
  const caret = column - 1 - base
  let quote = null
  let valueStart = 0
  // -> Where the token under the caret began, or -1 right after a closing quote
  let tokenStart = 0
  for (let index = 0; index < caret; index++) {
    const char = inside[index]
    if (quote) {
      if (char === quote) {
        quote = null
        tokenStart = -1
      }
    } else if (char === '"' || char === "'") {
      quote = char
      valueStart = index + 1
    } else if (char === '}') {
      return null
    } else if (char === ' ' || char === '\t') {
      tokenStart = index + 1
    }
  }
  if (tokenStart < 0) {
    return null
  }

  const block = opening[1]
  const written = new Set(
    [...inside.slice(0, closingBrace(inside)).matchAll(ATTRIBUTE)]
      .filter((match) => !match[1] && match.index !== tokenStart)
      .map((match) => match[2])
  )
  const token = inside.slice(tokenStart, caret)
  const equals = token.indexOf('=')
  if (token.startsWith('.') || token.startsWith('#')) {
    return null
  }
  if (equals < 0) {
    return quote
      ? null
      : { block, layout, written, kind: 'name', startColumn: base + tokenStart + 1 }
  }
  return {
    block,
    layout,
    written,
    kind: 'value',
    name: token.slice(0, equals),
    quoted: Boolean(quote),
    startColumn: base + (quote ? valueStart : tokenStart + equals + 1) + 1
  }
}

/**
 * What the form should open on: the block's props, filled in from what the page gave them.
 *
 * A prop the source says nothing about starts at the block's own default, which is what the block
 * will do if left alone — the same footing the picker starts a new block on.
 *
 * @param {{ attributes: Array }} found A block from `findBlocks`.
 * @param {{ props?: Array }} definition The same block as the API describes it.
 * @returns {Record<string, unknown>} Values by prop name.
 */
export function blockValues(found, definition) {
  const written = new Map(
    found.attributes.filter((attribute) => attribute.name).map((a) => [a.name, a.value])
  )
  return Object.fromEntries(
    (definition.props ?? []).map((prop) => {
      if (!written.has(prop.name)) {
        return [prop.name, prop.default ?? '']
      }
      const value = written.get(prop.name)
      switch (prop.type) {
        /*
          -> A bare `hideToolbar` is true, and so is any value but the word false — which is exactly
             how the blocks themselves read a boolean attribute, since MDC writes every prop as a
             string and an attribute that is merely present would otherwise be true whatever it says.
        */
        case 'boolean':
          return [prop.name, value === null ? true : value !== 'false']
        case 'number': {
          const number = Number(value)
          return [prop.name, Number.isFinite(number) ? number : (prop.default ?? '')]
        }
        default:
          return [prop.name, value ?? '']
      }
    })
  )
}

/**
 * The opening line to write back, from what the form now holds.
 *
 * Anything in the original list that the block does not declare is carried over as it was written:
 * a `.class`, or an attribute belonging to a version of the block that had a prop this one has not.
 * None of them survive being saved — the renderer allows a block exactly the attributes its
 * definition declares — but dropping them here would edit a line the author is still writing.
 *
 * @param {{ block: string, fence: string, attributes: Array }} found A block from `findBlocks`.
 * @param {{ props?: Array }} definition The same block as the API describes it.
 * @param {Record<string, unknown>} values What the form holds, by prop name.
 * @returns {string} The line, with no trailing newline.
 */
export function blockOpeningLine(found, definition, values) {
  const declared = new Set((definition.props ?? []).map((prop) => prop.name))
  const kept = found.attributes
    .filter((attribute) => !attribute.name || !declared.has(attribute.name))
    .map((attribute) => attribute.raw)
  const attributes = [...blockAttributes(definition, values), ...kept].join(' ')
  return `${found.fence}block-${found.block}${attributes ? `{${attributes}}` : ''}`
}

/**
 * The fenced source in a block's body, for a block that declares a `contentEditor`.
 *
 * That kind of block holds one fenced code block and nothing else — a diagram, a drawing — which is
 * how every source block in this wiki is written: the fence is what keeps markdown off the text, so
 * `-->` stays two dashes and a line opening with `#` stays a line and not a heading.
 *
 * The whole fenced block is reported, its two fence lines included, and `writeBlockContent` puts one
 * back the same way. Editing only the lines BETWEEN them cannot express an empty body — there are no
 * lines there to replace — and would have to reach for an insert at a position instead.
 *
 * @param {string} text The page source.
 * @param {{ line: number, fence: string }} found The block, from `findBlocks`.
 * @returns {{ language: string, fence: string, source: string, startLine: number, endLine: number }|null}
 *          The fenced body, or null for a block that does not hold exactly one.
 */
export function findBlockContent(text, found) {
  const lines = text.split('\n')
  let opening = null

  for (let index = found.line; index < lines.length; index++) {
    const line = lines[index]
    if (!opening) {
      // -> The block ended before any fence began: its body is prose, which this cannot edit
      const closing = CLOSING.exec(line)
      if (closing && closing[1].length >= found.fence.length) {
        return null
      }
      const edge = FENCE_OPENING.exec(line)
      if (edge) {
        opening = { fence: edge[1], language: edge[2] ?? '', startLine: index + 1 }
      }
      continue
    }
    /*
      A closing fence is the same character and at least as long. `FENCE` alone is too loose here,
      since it would also match a second opening -- the character has to be compared.
    */
    const edge = FENCE.exec(line)
    if (edge && edge[1][0] === opening.fence[0] && edge[1].length >= opening.fence.length) {
      return {
        language: opening.language,
        fence: opening.fence,
        source: lines.slice(opening.startLine, index).join('\n'),
        startLine: opening.startLine,
        endLine: index + 1
      }
    }
  }
  // -> An unterminated fence is a block still being written; there is nothing whole to hand an editor
  return null
}

/**
 * The fenced body to write back, from what an editor now holds.
 *
 * The fence character and the language are the ones that were there, so nothing about the block moves
 * except the text an editor was given. The fence is LENGTHENED where the new text contains a run of
 * that character as long as it — otherwise a body carrying its own fence would close this one early
 * and the rest of it would land in the page as markdown.
 *
 * @param {{ language: string, fence: string }} content The body, from `findBlockContent`.
 * @param {string} source What the editor produced.
 * @returns {string} The lines to put back, fences included and no trailing newline.
 */
export function writeBlockContent(content, source) {
  const marker = content.fence[0]
  const longest = Math.max(
    0,
    ...[...source.matchAll(new RegExp(`\\${marker}{3,}`, 'g'))].map((match) => match[0].length)
  )
  const fence = marker.repeat(Math.max(content.fence.length, longest + 1))
  return `${fence}${content.language}\n${source}\n${fence}`
}
