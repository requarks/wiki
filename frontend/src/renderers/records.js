import { createProseMarkdown } from './comment.js'

/**
 * The markdown a base's Markdown field may be written in: a comment's feature set, as a glossary
 * definition has it.
 *
 * The same security boundary (`html: false` -- see `renderers/comment.js`), so what is stored is the
 * source and never HTML, and it is rendered here, in the reader's browser, each time it is drawn.
 * Links lose `nofollow ugc`: a cell is written by somebody holding `write:pages` on the base, who may
 * put the same link in any page they can edit.
 */
const md = createProseMarkdown({ rel: 'noopener' })

/**
 * Render one value.
 *
 * @param {string} source Markdown as it was typed
 * @returns {string} HTML, safe to hand to `v-html`: nothing in it came from the source unescaped
 */
export function renderRecordMarkdown(source) {
  return md.render(source ?? '')
}

/**
 * What a value says without its markup, one line per block: for a cell one line high, where the
 * first line of the source would show its asterisks and backticks rather than its words.
 *
 * Read off the parser's tokens rather than the render, so there is no HTML to take apart again.
 *
 * @param {string} source Markdown as it was typed
 * @returns {string}
 */
export function recordMarkdownText(source) {
  const lines = []
  for (const token of md.parse(source ?? '', {})) {
    if (token.type === 'inline') {
      const text = token.children
        .map((child) =>
          child.type === 'softbreak' || child.type === 'hardbreak' ? ' ' : child.content
        )
        .join('')
        .trim()
      if (text) {
        lines.push(text)
      }
    } else if ((token.type === 'fence' || token.type === 'code_block') && token.content.trim()) {
      lines.push(token.content.trim())
    }
  }
  return lines.join('\n')
}
