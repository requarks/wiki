// ------------------------------------
// Markdown - Columns
// ------------------------------------

/**
 * A page laid out in columns, written as two MDC blocks:
 *
 *     :::columns
 *     ::column{align="center"}
 *     Any markdown at all.
 *     ::
 *     ::column
 *     The next column.
 *     ::
 *     :::
 *
 * A layout and not a component. Nothing is loaded to draw it: the blocks render as two plain `<div>`s
 * that the content stylesheet lays out as a grid (`.columns` in `css/_page-contents.scss`), so a page
 * in columns costs the reader exactly what the same page in one column does. That is also why neither
 * name carries the `block-` prefix, which means "a custom element served from `/_blocks/`".
 *
 * There are as many columns as there are `column` blocks, so there is no count to keep in step with
 * them. Elsewhere -- GitHub, a plain markdown viewer -- the fences are lines of text and the content
 * reads top to bottom as one column, in order.
 *
 * The token stream is left as MDC made it, `mdc_block_open` / `mdc_block_close` tagged `columns` and
 * `column`, because the Visual editor parses with this very markdown-it and tells blocks apart by that
 * tag (`editor/visual/parse.js`). Only the rendering is this plugin's.
 */

/**
 * How a column's text may be aligned, as its `align` prop names it. Anything else is ignored rather
 * than refused, so a typo costs the alignment and not the content.
 */
export const COLUMN_ALIGNMENTS = ['left', 'center', 'right', 'justify']

/** The class an alignment puts on its column, which is what the stylesheet aligns by. */
export function columnAlignClass(align) {
  return COLUMN_ALIGNMENTS.includes(align) ? `column-align-${align}` : null
}

/** The two block names this plugin draws. */
const LAYOUT_TAGS = new Set(['columns', 'column'])

/**
 * The attributes a layout block keeps of what its props and the renderer put on it.
 *
 * `id` and `class` are the author's, through MDC's `{#id .class}` shorthand; `data-line` and
 * `data-line-end` are the preview's scroll sync (see `source_lines` in `renderers/markdown.js`).
 * Anything else would only be stripped by the sanitizer, and `align` is a class by the time it renders.
 */
function layoutAttrs(token) {
  const kept = (token.attrs ?? []).filter(
    ([name]) => name === 'id' || name === 'class' || name.startsWith('data-line')
  )
  const own = [token.tag, token.tag === 'column' ? columnAlignClass(token.attrGet('align')) : null]
  const authored = kept.find(([name]) => name === 'class')?.[1]
  const classes = [...own, authored].filter(Boolean).join(' ')
  return [['class', classes], ...kept.filter(([name]) => name !== 'class')]
}

export default (md) => {
  /*
    MDC unwraps a block whose whole body is one paragraph, rendering its text with no `<p>` around it,
    so that `::badge` / `New` / `::` reads as a word rather than as a paragraph. A column is not that:
    a one-paragraph column rendered bare would sit flush against the margins every other column's
    paragraphs keep, and line up with none of them. So the paragraph is shown again -- only that one,
    directly inside a column, which is the only shape MDC hides.
  */
  md.core.ruler.after('block', 'columns', (state) => {
    const { tokens } = state
    for (const [index, token] of tokens.entries()) {
      if (token.type !== 'mdc_block_open' || token.tag !== 'column') {
        continue
      }
      for (const offset of [1, 3]) {
        const inner = tokens[index + offset]
        if (inner?.level === token.level + 1 && inner.tag === 'p') {
          inner.hidden = false
        }
      }
    }
  })

  const renderToken = (tokens, idx, options, env, slf) => slf.renderToken(tokens, idx, options)
  const renderOpen = md.renderer.rules.mdc_block_open ?? renderToken
  const renderClose = md.renderer.rules.mdc_block_close ?? renderToken

  md.renderer.rules.mdc_block_open = (tokens, idx, options, env, slf) => {
    const token = tokens[idx]
    if (!LAYOUT_TAGS.has(token.tag)) {
      return renderOpen(tokens, idx, options, env, slf)
    }
    return `<div${slf.renderAttrs({ attrs: layoutAttrs(token) })}>\n`
  }

  md.renderer.rules.mdc_block_close = (tokens, idx, options, env, slf) => {
    if (!LAYOUT_TAGS.has(tokens[idx].tag)) {
      return renderClose(tokens, idx, options, env, slf)
    }
    return '</div>\n'
  }
}
