import emoticons from 'markdown-it-emoji/lib/data/shortcuts.mjs'
import { MarkdownSerializer } from 'prosemirror-markdown'
import { TableMap } from 'prosemirror-tables'

import { inlineMarkdownValue } from '@/helpers/blocks'
import { KINDS } from '@/renderers/modules/github-alerts'
import { wikiLinkText } from '@/renderers/modules/markdown-it-wikilinks'

import { schema, writeMdAttrs } from './schema'

/**
 * A ProseMirror document back into markdown.
 *
 * The exacting half. Parsing a construct wrongly shows the author something odd and they can see it;
 * serialising one wrongly writes it into the page, and the mistake only surfaces the next time
 * somebody opens the file. So every rule here is written to produce source that the site's own
 * markdown-it reads back as the document it came from — which is exactly what `verifyRoundTrip` in
 * `convert.js` checks, rather than trusting this file to be right.
 *
 * What is deliberately NOT preserved is spelling: which of `-`, `*` or `+` starts a bullet is kept
 * because a page full of one of them would otherwise become a page full of another, but indentation,
 * table padding and the spacing inside a `{…}` are normalised. That is the cost of the format being a
 * view rather than the storage, and it is why converting a page rewrites its source once, up front,
 * as its own history version.
 */

/** The fence a block component needs: deep enough that nothing inside it closes it early. */
function fenceFor(node) {
  return ':'.repeat(2 + blockDepth(node))
}

/**
 * How deeply block components nest inside this one.
 *
 * MDC closes a block with the fence it was opened with, so a `::block-tabs` holding `::block-tab`
 * children has to be written with three colons or the first child's `::` would close the parent. The
 * depth is counted rather than assumed, so a tabset holding a panel holding a block still comes out
 * right.
 */
function blockDepth(node) {
  let deepest = 0
  node.forEach((child) => {
    const own = FENCED_NODES.has(child.type.name)
    const inner = blockDepth(child) + (own ? 1 : 0)
    deepest = Math.max(deepest, inner)
  })
  return deepest
}

/** The nodes written as MDC blocks, each of which needs a deeper fence round it. */
const FENCED_NODES = new Set(['block_component', 'block_container', 'columns', 'column'])

/** A block's props as MDC writes them, `{a="b"}`, or nothing when it has none. */
function blockAttrSuffix(node) {
  return mdcPropsSuffix(node.attrs.blockAttrs)
}

/** Props as MDC writes them, `{a="b"}`, or nothing when there are none. */
function mdcPropsSuffix(attrs) {
  const written = Object.entries(attrs ?? {})
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    // -> A double quote would close the attribute and MDC has no escape for it, exactly as
    //    `helpers/blocks.js` writes them
    .map(([name, value]) => `${name}="${String(value).replaceAll('"', "'")}"`)
  return written.length > 0 ? `{${written.join(' ')}}` : ''
}

/** `::block-name{a="b"}`, the opening line both block nodes share. */
function blockOpening(node, fence) {
  return `${fence}block-${node.attrs.name}${blockAttrSuffix(node)}`
}

/**
 * A table as the lines of a pipe table: the header row(s), the delimiter row, then the body.
 *
 * Written from the table's grid (`TableMap`) rather than from its rows, because a merged cell leaves
 * its row short: `prosemirror-tables` keeps no node for a position a span covers, while a pipe table
 * needs a slot in every row for every column or what follows shifts left. MultiMarkdown, which the
 * renderer reads with `multimdTable` on, has a mark for both kinds of covered slot -- an empty one,
 * `||` with nothing between the pipes, extends the cell to its left, and `^^` extends the cell above.
 *
 * Two merges have no MultiMarkdown spelling, and are written as an ordinary grid with the covered
 * slots left empty -- the content survives and the columns stay aligned, only the merge is lost:
 *
 * - any merge on a site with `multimdTable` off, where `||` is an empty cell and `^^` is text;
 * - a header cell merged down into the body: the plugin starts its rowspans afresh in each of
 *   `<thead>` and `<tbody>`, so a `^^` in the first body row is read as the text `^^`.
 */
function tableLines(state, table) {
  const map = TableMap.get(table)
  const { multimdTable } = state.options.site
  const headerRows = multimdTable ? headerRowCount(table) : 1
  const lines = []

  for (let row = 0; row < map.height; row++) {
    const slots = []
    for (let col = 0; col < map.width;) {
      const pos = map.map[row * map.width + col]
      const rect = map.findCell(pos)
      const own = rect.top === row
      const spanable = multimdTable && (own || rect.top >= headerRows || row < headerRows)
      slots.push({ cell: own ? table.nodeAt(pos) : null, width: rect.right - rect.left, spanable })
      col = rect.right
    }
    lines.push(...rowLines(state, slots))
    /*
      The delimiter row goes under the header rows -- which in markdown is the only place it can go,
      and the only thing that makes the table a table.
    */
    if (row === headerRows - 1) {
      // -> A header whose own last line reads as a delimiter row, `| - |`, would end the header there
      if (/^\|(?: *:?-+:? *\|)+$/.test(lines.at(-1)) && lines.at(-2)?.endsWith('\\')) {
        lines[lines.length - 1] += ' \\'
        lines.push(`|${'  |'.repeat(map.width)}`)
      }
      lines.push(alignmentRow(table, map))
    }
  }
  return lines
}

/**
 * One row, as the one line it usually is -- or as several, when a cell holds what a line cannot.
 *
 * A MultiMarkdown row continues onto the next line when it ends in a backslash after its last pipe.
 * The renderer then joins what each cell has on every line and reads that as a document of its own, so
 * a cell can hold paragraphs, lists, code -- anything a page can (requarks/wiki#8433). All of the row's
 * cells are read that way once one is, so all of them are written that way.
 *
 * @param {Array<{ cell: ?object, width: number, spanable: boolean }>} slots The row's cells from left
 *        to right, `cell` being null where one from a row above reaches down into this row.
 */
function rowLines(state, slots) {
  const isMultiline =
    state.options.site.multimdTable && slots.some(({ cell }) => cell && needsBlocks(state, cell))
  const columns = slots.map(({ cell, spanable }) => {
    if (!cell) {
      return [spanable ? '^^' : '']
    }
    return isMultiline ? cellBlocks(state, cell) : [cellText(state, cell)]
  })

  const height = Math.max(...columns.map((column) => column.length))
  return Array.from({ length: height }, (_, index) => {
    let line = '|'
    for (const [i, { width, spanable }] of slots.entries()) {
      line += ` ${columns[i][index] ?? ''} |`
      // -> The rest of the cell's width: an empty slot extends it, a blank one is a cell of its own
      line += (spanable ? '|' : '  |').repeat(width - 1)
    }
    return index < height - 1 ? `${line} \\` : line
  })
}

/**
 * How many rows the table's header is: the first row, and every row after it made only of header
 * cells.
 *
 * MultiMarkdown allows a header of several rows -- every row above the delimiter -- and a header cell
 * can only span rows inside it, so a header of two rows has to be written as one for its spans to
 * survive. GFM's tables, with the plugin off, have exactly one.
 */
function headerRowCount(table) {
  let count = 1
  for (; count < table.childCount; count++) {
    let headers = true
    table.child(count).forEach((cell) => {
      headers &&= cell.type.name === 'table_header'
    })
    if (!headers) {
      break
    }
  }
  return count
}

/**
 * Whether a cell holds more than the one line of text an ordinary row has room for.
 *
 * A line break alone does not, being a `<br>` on that line -- except on a site that does not allow
 * HTML, where a line of its own is the only way to write one.
 */
function needsBlocks(state, cell) {
  const { allowHTML, lineBreaks } = state.options.site
  const blocks = []
  cell.forEach((child) => {
    // -> An empty paragraph is where the caret was left, not something anybody wrote
    if (child.type.name !== 'paragraph' || child.content.size > 0) {
      blocks.push(child)
    }
  })
  if (blocks.length !== 1) {
    return blocks.length > 1
  }
  const [only] = blocks
  if (only.type.name !== 'paragraph' || only.attrs.mdAttrs) {
    return true
  }
  let hasBreak = false
  only.forEach((child, _offset, index) => {
    hasBreak ||=
      child.type.name === 'hard_break' &&
      index < only.childCount - 1 &&
      (child.attrs.markup === 'hard' || lineBreaks)
  })
  return hasBreak && !allowHTML
}

/** One cell of a multi-line row, as the lines of markdown it holds. */
function cellBlocks(state, cell) {
  const sub = new state.constructor(state.nodes, state.marks, {
    ...state.options,
    inCellBlocks: true
  })
  sub.renderContent(cell)
  return sub.out
    .replace(/^\n+|\s+$/g, '')
    .split('\n')
    .map((line) => escapePipes(state, line.trimEnd()))
}

/**
 * A block that has no spelling inside a cell, as a paragraph of the lines of text in it: a table, whose
 * pipes would be the outer table's, and code that `codeFitsCell` turns away.
 */
function asLines(node) {
  const { hard_break: lineBreak, paragraph } = schema.nodes
  const lines = []
  const collect = (child) => {
    if (child.type.name === 'code_block') {
      for (const text of child.textContent.split('\n')) {
        lines.push(text ? [schema.text(text)] : [])
      }
    } else if (child.isTextblock) {
      lines.push(child.content.content)
    } else {
      child.forEach(collect)
    }
  }
  collect(node)
  return paragraph.create(
    null,
    lines.flatMap((line, i) => (i > 0 ? [lineBreak.create({ markup: 'hard' }), ...line] : line))
  )
}

/**
 * Whether code can be written as code in a multi-line row.
 *
 * The row is split into cells before anything in it is read as markdown, so a pipe in code ends the
 * cell -- and escaping it, which works in text, would put a backslash in the code. A backtick with no
 * partner on its line is as bad: the plugin takes it for the start of a code span, and stops looking
 * for the pipes after it.
 */
function codeFitsCell(text) {
  return text.split('\n').every((line) => {
    const runs = line.match(/`+/g) ?? []
    const isPaired =
      runs.every((run) => run.length > 1) ||
      (runs.length % 2 === 0 && runs.every((run) => run.length === 1))
    return !/(?<!\\)\|/.test(line) && !line.includes('\\`') && isPaired
  })
}

/**
 * A line of a cell with its pipes escaped, since a bare one would end the cell.
 *
 * Done here rather than by the text rule, which has no idea it is inside a table. A pipe that is
 * already escaped is left alone. So is one in a single-backtick code span on a site with
 * `multimdTable`: its plugin steps over those, and draws the backslash of an escaped one on the page.
 * It does not step over a span with longer delimiters, where a backslash is the lesser harm. GFM's
 * tables want every pipe escaped, and take the backslash back out.
 */
function escapePipes(state, line) {
  const escaped = (text) => text.replace(/\\?\|/g, '\\|')
  if (!state.options.site.multimdTable) {
    return escaped(line)
  }
  return line.replace(
    /(`{2,})(?!`).*?(?<!`)\1(?!`)|(?<![\\`])`(?!`)[^`]*`(?!`)|\\?\|/g,
    (match, longRun) => (longRun || !match.startsWith('`') ? escaped(match) : match)
  )
}

/**
 * One cell as inline markdown, for a row of one line.
 *
 * With `multimdTable` on, only a cell that `needsBlocks` turned away gets here. With it off this is all
 * a cell can be: its paragraphs are each written as a line of the cell instead, joined with the `<br>`
 * that draws a break between them, or with a space on a site that does not allow HTML, where nothing
 * can. A list or a quote gives up its marker the same way and keeps its lines, which is why the editor
 * does not offer either in a cell there -- see `flatCells` in `commands.js`.
 */
function cellText(state, cell) {
  const lineBreak = state.options.site.allowHTML ? '<br>' : ' '
  const lines = cellLines(state, cell)
  // -> An empty paragraph at either end is where the caret was left, not a line anybody wrote
  while (lines.length > 1 && lines.at(-1) === '') {
    lines.pop()
  }
  while (lines.length > 1 && lines[0] === '') {
    lines.shift()
  }
  /*
    Nothing above writes a newline -- `hard_break` does not inside a cell -- but a code block's text
    has its own, and any newline that got through would end the row and push the rest of the cell
    into the next.
  */
  return escapePipes(state, lines.join(lineBreak).replace(/\n/g, lineBreak)).trim()
}

/** Every textblock in a cell, in order, as one line each -- however deeply it is nested. */
function cellLines(state, node) {
  const lines = []
  node.forEach((child) => {
    if (child.isTextblock) {
      lines.push(inlineOf(state, child))
    } else if (child.isLeaf) {
      // -> A rule or a raw block says nothing a cell can show, and an empty line for it would be a gap
      if (child.textContent) {
        lines.push(child.textContent)
      }
    } else {
      lines.push(...cellLines(state, child))
    }
  })
  return lines
}

/**
 * One textblock's inline content as a string, rendered through a throwaway serializer state.
 *
 * `MarkdownSerializerState` writes into an accumulator it owns, and a table cell has to be turned
 * into text before the row it belongs to can be written at all — so the cell is rendered on a state
 * of its own and the result taken out of it. The state is told it is inside a cell, which is what
 * `hard_break` asks.
 */
function inlineOf(state, node) {
  const sub = new state.constructor(state.nodes, state.marks, {
    ...state.options,
    inTableCell: true
  })
  sub.renderInline(node)
  return sub.out.trim()
}

/**
 * The delimiter row, which is also where a pipe table says how each column is set.
 *
 * One delimiter per column of the grid, not per cell of the first row, which a merge leaves short. A
 * column's alignment is read off the first cell that starts in it, which is the cell the renderer
 * gave that column's alignment to.
 */
function alignmentRow(table, map) {
  const delimiters = []
  for (let col = 0; col < map.width; col++) {
    let align = null
    for (let row = 0; row < map.height; row++) {
      const pos = map.map[row * map.width + col]
      if (map.findCell(pos).left === col) {
        align = table.nodeAt(pos).attrs.align
        break
      }
    }
    delimiters.push(
      align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---'
    )
  }
  return `| ${delimiters.join(' | ')} |`
}

/*
  An INLINE node writes through `state.text(…, false)`, never `state.write()`.

  prosemirror-markdown (1.14 on) gathers a textblock's inline content in a buffer and writes it out
  as a whole at the end, closing the block before it and putting a quote's or list's prefix on each
  of its lines then. `write()` does both of those itself, on the spot -- so from inside an inline node
  it put the previous block's blank line, or a `> `, in the middle of the paragraph:
  `Para.\n\nText :smile: more` came back as `Para.Text \n\n:smile: more`, the words before an emoji,
  image or inline block joined onto the paragraph above (requarks/wiki#8400). `text()` with escaping
  off only appends to the buffer.
*/
const nodes = {
  paragraph(state, node) {
    state.renderInline(node)
    writeAttrsSuffix(state, node)
    state.closeBlock(node)
  },

  heading(state, node) {
    state.write(`${state.repeat('#', node.attrs.level)} `)
    state.renderInline(node, false)
    writeAttrsSuffix(state, node)
    state.closeBlock(node)
  },

  /**
   * `> [name=John Doe]` on a line of its own when the quote carries an attribution, then the body —
   * written inside the quote for the reason the alert's marker is.
   */
  blockquote(state, node) {
    state.wrapBlock('> ', null, node, () => {
      if (node.attrs.author) {
        state.write(`[name=${node.attrs.author}]`)
        state.ensureNewLine()
      }
      state.renderContent(node)
    })
  },

  /**
   * `> [!NOTE] Title`, then the body.
   *
   * The marker is written as the first line INSIDE the quote, which is what makes it the alert's own
   * line rather than a paragraph of the body — `wrapBlock` puts the `> ` in front of everything it
   * writes, the marker included.
   */
  alert(state, node) {
    const kind = KINDS.has(node.attrs.kind) ? node.attrs.kind : 'note'
    state.wrapBlock('> ', null, node, () => {
      state.write(`[!${kind.toUpperCase()}]${node.attrs.title ? ` ${node.attrs.title}` : ''}`)
      state.ensureNewLine()
      state.renderContent(node)
    })
  },

  code_block(state, node) {
    if (state.options.inCellBlocks && !codeFitsCell(node.textContent)) {
      state.render(asLines(node), node, 0)
      return
    }
    // -> Always fenced in a cell, where the space after the pipe would become part of indented code
    if (node.attrs.indented && !state.options.inCellBlocks) {
      state.wrapBlock('    ', null, node, () => state.text(node.textContent, false))
      return
    }
    // -> Long enough to survive any run of backticks in the code itself
    const runs = node.textContent.match(/`{3,}/gm)
    const fence = runs ? `${runs.sort().at(-1)}\`` : '```'
    state.write(fence + (node.attrs.params || '') + '\n')
    state.text(node.textContent, false)
    state.write('\n')
    state.write(fence)
    state.closeBlock(node)
  },

  horizontal_rule(state, node) {
    state.write(node.attrs.markup || '---')
    state.closeBlock(node)
  },

  bullet_list(state, node) {
    state.renderList(node, '  ', () => `${node.attrs.markup || '-'} `)
    writeListAttrs(state, node)
  },

  ordered_list(state, node) {
    const start = node.attrs.order ?? 1
    const width = String(start + node.childCount - 1).length
    const space = state.repeat(' ', width + 2)
    state.renderList(node, space, (index) => {
      const number = String(start + index)
      return `${state.repeat(' ', width - number.length)}${number}${node.attrs.markup || '.'} `
    })
    writeListAttrs(state, node)
  },

  /**
   * One item, with the `[x]` marker in front of it when it is a task.
   *
   * Written by hand rather than folded into the list's own delimiter, because `renderList` gives every
   * item the same one and whether an item is ticked is a property of the item.
   */
  list_item(state, node) {
    if (node.attrs.checked !== null) {
      state.write(node.attrs.checked ? '[x] ' : '[ ] ')
    }
    state.renderContent(node)
  },

  /**
   * A definition list.
   *
   * Written by hand rather than through `renderContent`, which closes every child as its own block and
   * so puts a blank line everywhere. Two different gaps are needed: a term starts a new group and must
   * be separated from the definition above it, or markdown reads it as another line of that
   * definition — while a definition follows its own term directly, which is what keeps the list tight.
   */
  definition_list(state, node) {
    node.forEach((child, _offset, index) => {
      if (index > 0) {
        const startsGroup = child.type.name === 'definition_term'
        state.flushClose(startsGroup || !node.attrs.tight ? 2 : 1)
      }
      state.render(child, node, index)
    })
    state.closeBlock(node)
  },

  definition_term(state, node) {
    state.renderInline(node)
    state.closeBlock(node)
  },
  definition_description(state, node) {
    // -> `: ` opens the definition and everything under it is indented to clear the marker
    state.wrapBlock('  ', ': ', node, () => state.renderContent(node))
  },

  table(state, node) {
    if (state.options.inCellBlocks) {
      state.render(asLines(node), node, 0)
      return
    }
    for (const line of tableLines(state, node)) {
      state.write(line)
      state.ensureNewLine()
    }
    writeTableAttrs(state, node)
    state.closeBlock(node)
  },

  block_container(state, node) {
    const fence = fenceFor(node)
    state.write(blockOpening(node, fence))
    state.ensureNewLine()
    state.renderContent(node)
    state.ensureNewLine()
    state.write(fence)
    state.closeBlock(node)
  },

  /*
    A page in columns -- see `renderers/modules/markdown-it-columns.js`.

    Fence lines that meet are written on consecutive lines -- `:::columns` straight into the first
    `::column`, one column's `::` straight into the next one's opening, the last into `:::` -- but a
    column's CONTENT is set apart from its fences by a blank line either side. MDC reads the block the
    same either way. Anywhere that does not know MDC -- GitHub showing a synced repository -- fence
    lines that touch only run on into each other, while a fence touching the content would run on into
    the column's first paragraph and become part of it.
  */
  columns(state, node) {
    const fence = fenceFor(node)
    state.write(`${fence}columns${mdcPropsSuffix(node.attrs.blockAttrs)}`)
    state.ensureNewLine()
    state.renderContent(node)
    state.write(fence)
    state.closeBlock(node)
  },

  /*
    Ends on its fence with no `closeBlock`, which is what would put a blank line after it: the next
    thing written is the next column's opening, or the set's own fence.
  */
  column(state, node) {
    const fence = fenceFor(node)
    // -> `align` first, where an author writes it; the rest after
    const props = { align: node.attrs.align, ...node.attrs.blockAttrs }
    state.write(`${fence}column${mdcPropsSuffix(props)}`)
    // -> An empty column is its two fences, rather than two blank lines between them
    const only = node.childCount === 1 ? node.firstChild : null
    const empty = only?.type.name === 'paragraph' && only.content.size === 0 && !only.attrs.mdAttrs
    if (empty) {
      state.ensureNewLine()
    } else {
      state.closeBlock(node)
      state.renderContent(node)
    }
    state.write(fence)
    state.ensureNewLine()
  },

  block_component(state, node) {
    const fence = fenceFor(node)
    state.write(blockOpening(node, fence))
    state.ensureNewLine()
    if (node.attrs.body) {
      state.text(node.attrs.body, false)
      state.ensureNewLine()
    }
    state.write(fence)
    state.closeBlock(node)
  },

  footnote_definition(state, node) {
    state.wrapBlock('    ', `[^${node.attrs.label}]: `, node, () => state.renderContent(node))
  },

  abbreviation(state, node) {
    state.write(`*[${node.attrs.label}]: ${node.attrs.title}`)
    state.closeBlock(node)
  },

  /** Kept exactly as it was read — the whole point of the node. */
  raw_block(state, node) {
    state.text(node.attrs.source, false)
    state.closeBlock(node)
  },

  image(state, node) {
    // -> A space would end the destination, so such an address goes in angle brackets
    const src = /\s/.test(node.attrs.src)
      ? `<${node.attrs.src.replace(/[<>]/g, '\\$&')}>`
      : node.attrs.src.replace(/[()]/g, '\\$&')
    const title = node.attrs.title ? ` "${node.attrs.title.replace(/"/g, '\\"')}"` : ''
    /*
      `markdown-it-imsize`'s own syntax, which is a suffix on the destination. Either half may be
      missing -- `=300x`, `=x200` -- and both are written, because a height on its own is a size the
      plugin reads and dropping it would resize the picture on a save nobody asked to resize it in.

      It goes AFTER the title. The plugin reads the title first and the size second, so the other order
      is not an image at all: `![a](x.png =300x "t")` renders as the literal text.
    */
    const size =
      node.attrs.width || node.attrs.height
        ? ` =${node.attrs.width ?? ''}x${node.attrs.height ?? ''}`
        : ''
    state.text(
      `![${state.esc(node.attrs.alt || '')}](${src}${title}${size})${writeMdAttrs(node.attrs.mdAttrs)}`,
      false
    )
  },

  /**
   * A line break, as whichever of the kinds it was.
   *
   * A `<br>` the author wrote is written back as they wrote it, wherever it is. Otherwise a trailing break is
   * dropped: markdown has nowhere to put one, and writing it would leave a stray backslash at the end
   * of a paragraph.
   *
   * In a table row of one line neither newline can be written — and with `multimdTable` on, a row
   * ending in the backslash of a hard break is a MultiMarkdown multi-line row, which moved the rest of
   * the cell into the first column. So a break that draws as a `<br>` is written as one; where it
   * cannot be (a site that does not allow HTML), or where it would not have drawn as one (a soft break
   * without `lineBreaks`), it is a space.
   *
   * A row written as several lines (`rowLines`) has room for the newline, so a soft break keeps it and
   * a hard one falls back to the backslash without HTML. With it a hard break is the `<br>` it is in
   * the other rows, so that adding a list to one cell does not respell the breaks in the rest.
   */
  hard_break(state, node, parent, index) {
    const { markup } = node.attrs
    if (markup === 'html') {
      state.text(node.attrs.source, false)
      return
    }
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        if (state.options.inTableCell) {
          const { allowHTML, lineBreaks } = state.options.site
          const drawn = markup === 'hard' || lineBreaks
          state.text(drawn && allowHTML ? '<br>' : ' ', false)
        } else if (
          state.options.inCellBlocks &&
          markup === 'hard' &&
          state.options.site.allowHTML
        ) {
          state.text('<br>', false)
        } else {
          state.text(markup === 'soft' ? '\n' : '\\\n', false)
        }
        return
      }
    }
  },

  emoji(state, node) {
    state.text(`:${node.attrs.shortcode}:`, false)
  },

  icon(state, node) {
    state.text(`:${node.attrs.reference}:`, false)
  },

  footnote_ref(state, node) {
    state.text(`[^${node.attrs.label}]`, false)
  },

  raw_inline(state, node) {
    state.text(node.attrs.source, false)
  },

  // -> `:block-color[#ff6600]{…}`, the value escaped the way the picker writes one
  inline_block(state, node) {
    state.text(
      `:block-${node.attrs.name}[${inlineMarkdownValue(node.attrs.value)}]${blockAttrSuffix(node)}`,
      false
    )
  },

  /**
   * Text, escaped -- and escaped as the start of a line where it is one.
   *
   * `esc()` only knows the first line of a block, so what follows a line break inside a paragraph is
   * told apart here: `- x` typed after Shift-Enter came back as a list, with the break's backslash left
   * on the line above. A table row of one line is left out, having no line starts in it.
   */
  text(state, node) {
    const written = state.inlineContext?.text ?? ''
    const isFirst = Boolean(state.inlineContext?.start) && written === ''
    if (state.inAutolink || state.options.inTableCell || !(isFirst || written.endsWith('\n'))) {
      state.text(node.text, !state.inAutolink)
      return
    }
    state.text(escapeLineStart(state.esc(node.text, isFirst), isFirst), false)
  }
}

const marks = {
  em: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
  underline: { open: '_', close: '_', mixable: true, expelEnclosingWhitespace: true },
  strong: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  mark: { open: '==', close: '==', mixable: true, expelEnclosingWhitespace: true },
  sub: { open: '~', close: '~', mixable: true, expelEnclosingWhitespace: true },
  sup: { open: '^', close: '^', mixable: true, expelEnclosingWhitespace: true },

  /** MDC's inline span, whose attributes hang off the closing bracket. */
  span: {
    open: '[',
    close: (_state, mark) => `]${writeMdAttrs(mark.attrs.mdAttrs)}`,
    mixable: false
  },

  /**
   * An abbreviation at the point of use, which has no source of its own.
   *
   * The mark exists so the editor can show what a `*[X]: …` line elsewhere is doing; the definition is
   * what gets written, by the `abbreviation` node. Emitting anything here would invent markup the
   * author never typed — and it would be re-applied on the next parse, so it would grow every time.
   */
  abbr: { open: '', close: '', mixable: true },

  /**
   * A link, written back in whichever syntax it arrived in.
   *
   * A wikilink whose text is still exactly what it shows by default is `[[Target]]` -- the target
   * itself, or for `[[Glossary:REST]]` the term, so the bare form opens with the namespace and the
   * text supplies the rest. One whose text differs, or carries any other formatting, is
   * `[[Target|text]]`. The piped form is also what a run that is
   * partly bold needs, since the bare form's text is a name and is not parsed as markdown. A title has
   * nowhere to go in either, so a wikilink that gained one is written as an ordinary link.
   */
  link: {
    open: (_state, mark, parent, index) => {
      if (!mark.attrs.wikilink || mark.attrs.title) {
        return '['
      }
      if (!isBareWikiLink(mark, parent, index)) {
        return `[[${mark.attrs.wikilink}|`
      }
      const target = mark.attrs.wikilink
      return `[[${target.slice(0, target.length - wikiLinkText(target).length)}`
    },
    close: (_state, mark) =>
      mark.attrs.wikilink && !mark.attrs.title
        ? `]]${writeMdAttrs(mark.attrs.mdAttrs)}`
        : `](${mark.attrs.href.replace(/[()"]/g, '\\$&')}${
            mark.attrs.title ? ` "${mark.attrs.title.replace(/"/g, '\\"')}"` : ''
          })${writeMdAttrs(mark.attrs.mdAttrs)}`,
    mixable: true
  },

  code: {
    open: (_state, _mark, parent, index) => backticksFor(parent.child(index), -1),
    close: (_state, _mark, parent, index) => backticksFor(parent.child(index - 1), 1),
    escape: false
  }
}

/**
 * Whether a wikilink can be written as `[[Target]]`: its run of the paragraph is nothing but text
 * that says exactly what the link shows by default, with no mark on it besides the link itself.
 */
function isBareWikiLink(mark, parent, index) {
  let text = ''
  for (let i = index; i < parent.childCount; i++) {
    const child = parent.child(i)
    if (!mark.isInSet(child.marks)) {
      break
    }
    if (!child.isText || child.marks.length > 1) {
      return false
    }
    text += child.text
  }
  return text === wikiLinkText(mark.attrs.wikilink)
}

/** A run of backticks long enough to delimit a code span containing backticks of its own. */
function backticksFor(node, side) {
  const pattern = /`+/g
  let length = 0
  if (node.isText) {
    let match
    while ((match = pattern.exec(node.text))) {
      length = Math.max(length, match[0].length)
    }
  }
  let result = length > 0 && side > 0 ? ' `' : '`'
  for (let i = 0; i < length; i++) {
    result += '`'
  }
  if (length > 0 && side < 0) {
    result += ' '
  }
  return result
}

/** The `{…}` suffix a block carries, written on the end of its last line. */
function writeAttrsSuffix(state, node) {
  const suffix = writeMdAttrs(node.attrs.mdAttrs)
  if (suffix) {
    state.write(` ${suffix}`)
  }
}

/**
 * The same, for a list — which wears its attributes on a line of its own underneath.
 *
 * `markdown-it-attrs` reads a brace at the start of the line after a list as belonging to the list,
 * and there is nowhere else to put it: the end of the last item's line is that ITEM's attributes.
 */
function writeListAttrs(state, node) {
  const suffix = writeMdAttrs(node.attrs.mdAttrs)
  if (suffix) {
    state.write(suffix)
    state.closeBlock(node)
  }
}

/**
 * The same, for a table, which also wears them on a line of its own underneath.
 *
 * Where that line goes depends on how the site reads tables. With `multimdTable` on it goes directly
 * under the last row, which is where the Markdown editor's table editor writes it and the only place
 * that editor finds it. With it off tables are GFM, where a line directly under is one more row, so it
 * goes after a blank line instead: `markdown-it-attrs` hands a paragraph holding nothing but braces to
 * the table before it either way. `closeBlock` writes that blank line so it carries the prefix of a
 * quote or list around the table, as every other line does.
 */
function writeTableAttrs(state, node) {
  const suffix = writeMdAttrs(node.attrs.mdAttrs)
  if (suffix) {
    if (!state.options.site.multimdTable) {
      state.closeBlock(node)
    }
    state.write(suffix)
    state.ensureNewLine()
  }
}

export const serializer = new MarkdownSerializer(nodes, marks)

/**
 * What a line opens with that would make it something other than the text it is, one character to
 * escape per pattern, after what stands in front of it. Only what is really read as markup: a line
 * starting `-5` or `2024.` in the middle of a paragraph is left as the author wrote it.
 */
const LINE_STARTS = [
  // -> A bullet, or the `---` that rules a line off or makes a heading of the one above
  /^([ \t]*)([-+])(?=[ \t]|$)/,
  /^([ \t]*)(-)(?=[-:| \t]*$)/,
  // -> A lone `=`, the other heading underline (`==` is escaped already, as a highlight)
  /^([ \t]*)(=)(?=[ \t]*$)/,
  // -> A quote, and a heading
  /^([ \t]*)(>)/,
  /^([ \t]*)(#)(?=#{0,5}(?:[ \t]|$))/,
  // -> A numbered list, which in the middle of a paragraph has to start at 1
  /^([ \t]*0*1)([.)])(?=[ \t]|$)/,
  // -> A table's delimiter row, which makes a table of the line above it
  /^(?=.*\|)([ \t]*\|?[ \t]*:?)([-=])(?=[-=:+| \t]*$)/
]
const FIRST_LINE_STARTS = [...LINE_STARTS, /^([ \t]*\d{1,9})([.)])(?=[ \t]|$)/]

/** @param {boolean} isFirst Whether the line starts its block, rather than following a line break. */
function escapeLineStart(text, isFirst) {
  // -> The first that matches is the last needed: escaped, the line no longer opens with any of them
  const pattern = (isFirst ? FIRST_LINE_STARTS : LINE_STARTS).find((entry) => entry.test(text))
  return pattern ? text.replace(pattern, '$1\\$2') : text
}

/** Where the emoji plugin lets an emoticon start or end: not against a letter or a digit. */
const EMOTICON_EDGE = String.raw`(?:^|$|[\p{Z}\p{P}\p{Cc}])`

/**
 * An emoticon, as the one character in it to escape: the last punctuation, which leaves no shorter
 * emoticon on either side of the backslash. An escaped character before it counts as an edge, since
 * markdown-it ends the text token there — and its own boundary rule is what keeps the `:/` in
 * `https://` a URL.
 */
function emoticonPattern(emoticon) {
  const at = emoticon.search(/[^\p{L}\p{N}][\p{L}\p{N}]*$/u)
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (
    String.raw`(?<=(?:${EMOTICON_EDGE}|\\[!-/:-@[-${'`'}{-~])${quote(emoticon.slice(0, at))})` +
    `${quote(emoticon[at])}(?=${quote(emoticon.slice(at + 1))}${EMOTICON_EDGE})`
  )
}

/**
 * Characters in typed text that the site's renderer would read as markup, beyond what `esc()` covers,
 * one character per match — `esc()` puts a backslash before each.
 *
 * Kept in step with `WIKI_MARKUP` in `backend/helpers/htmlToMarkdown.ts`, which escapes the same text
 * the same way when a 2.x page is converted: the page it writes is edited here, and saving it must not
 * undo what the conversion escaped. Each rule is limited to the cases that would be read as markup,
 * so `a < b` or `10:30` is left alone rather than littering the source with backslashes, and none
 * matches a character `esc()` has escaped already, which escaping again would leave bare.
 */
const ESCAPE_EXTRA = new RegExp(
  String.raw`(?<!(?<!\\)\\(?:\\\\)*)(?:` +
    [
      // -> Raw HTML (`zpool replace <pool>`, `</div>`, a comment) and autolinks, which would be
      //    rendered as such and vanish from the page
      '<(?=[a-z0-9/!?])',
      // -> An entity (`&copy;`), which would be shown as the character it names
      '&(?=#?[a-z0-9]+;)',
      // -> Every colon that opens an `:emoji:` or `:set:icon:` shortcode, since `:mdi\:home:` still
      //    holds the `:home:` emoji — and a MAC address is a row of them
      String.raw`:(?=[\w+-]+:)`,
      // -> `~sub~` and `~~strike~~`, `^sup^`, `==mark==`
      '[~^]',
      '=(?==)',
      // -> A `{.class}` / `{#id}` attribute block, for `markdown-it-attrs`
      String.raw`\{(?=[^{}]*\})`,
      // -> An MDC block (`::name`, `:::`) or a definition list's `: `, at the start of a line
      String.raw`(?<=^\s*):(?=:|\s)`,
      ...Object.values(emoticons).flat().map(emoticonPattern)
    ].join('|') +
    ')',
  'giu'
)

/**
 * @param {import('prosemirror-model').Node} doc
 * @param {object} config The site's markdown editor config, the one the parser was built with. What
 *        a table can say depends on it: `multimdTable` decides whether a merge can be written, and
 *        `allowHTML` / `lineBreaks` whether a line break in a cell can.
 * @returns {string} The page source, with the single trailing newline a file ends on.
 */
export function serialize(doc, config) {
  const text = serializer.serialize(doc, {
    tightLists: true,
    escapeExtraCharacters: ESCAPE_EXTRA,
    site: {
      allowHTML: Boolean(config.allowHTML),
      lineBreaks: Boolean(config.lineBreaks),
      multimdTable: Boolean(config.multimdTable)
    }
  })
  return text.endsWith('\n') ? text : `${text}\n`
}
