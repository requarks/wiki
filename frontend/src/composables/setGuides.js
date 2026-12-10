import { Range } from 'monaco-editor'
import { debounce } from 'es-toolkit/function'

/**
 * How many colours a set's members cycle through, which `set-guide--hue-*` in the source editor's
 * stylesheet has to define. Six, so that no set a page could reasonably hold repeats one.
 */
const HUES = 6

/** How many levels of nesting get a guide of their own before the deeper ones share the last. */
const DEPTHS = 3

/**
 * Which member of a set a line of source is in, for a source editor built on Monaco -- which column
 * of a `columns` block, which tab of a tabset. A guide down the gutter from each member's opening
 * fence to its closing one, a colour per member of the set, and the member's place in its set after
 * its opening line: "column 2 of 3", "tab 1 of 4".
 *
 * The two kinds are told apart by shape, which the stylesheet draws from the kind's class
 * (`set-guide--column`, `set-guide--tab`): a column's guide is a solid bar, a tab's a bracket. Both
 * take their colour from the member's place in its set.
 *
 * The guide is a line decoration, the lane between the line numbers and the text that a diff's
 * markers are drawn in, so it sits beside the folding control rather than in its way. A member
 * written inside another member draws its guide a step further in, so both stay visible. Hovering a
 * guide says which member it is, as the label does.
 *
 * Recomputed shortly after the text stops changing rather than on every keystroke. Between the two
 * the decorations move with the text, as any decoration does, so they never sit visibly wrong.
 *
 * Call `register()` once the editor exists and `dispose()` with it.
 *
 * @param {object} opts
 * @param {() => object} opts.getEditor The Monaco editor, once there is one.
 * @param {(text: string) => Array<{ kind: string, line: number, closeLine: number, index: number,
 *        count: number, depth: number }>} opts.findSetMembers Every member of every set in the source
 *        -- see `findSetMembers` in `helpers/markdownBlocks.js`.
 * @param {(member: { kind: string, index: number, count: number }) => string} opts.label What a
 *        member is called, for the label and the tooltip.
 */
export function useSetGuides({ getEditor, findSetMembers, label }) {
  let collection = null
  let listener = null

  const refreshSoon = debounce(refresh, 150)

  function register() {
    const editor = getEditor()
    collection = editor.createDecorationsCollection()
    listener = editor.onDidChangeModelContent(refreshSoon)
    refresh()
  }

  function dispose() {
    refreshSoon.cancel()
    listener?.dispose()
    listener = null
    collection?.clear()
    collection = null
  }

  function refresh() {
    const model = getEditor()?.getModel()
    if (!model || !collection) {
      return
    }
    const decorations = []
    for (const member of findSetMembers(model.getValue())) {
      const hue = `set-guide--hue-${member.index % HUES}`
      const name = label(member)
      const guide = `set-guide set-guide--${member.kind} set-guide--depth-${Math.min(member.depth, DEPTHS - 1)} ${hue}`
      /*
        The guide is drawn a line at a time, so its two ends are decorations of their own: the class
        on each is what shapes that end and stops it a pixel short, which keeps the end of one
        member's guide from running straight into the start of the next one's.
      */
      const segments = [
        [member.line, member.line, 'set-guide--start'],
        [member.line + 1, member.closeLine - 1, ''],
        [member.closeLine, member.closeLine, 'set-guide--end']
      ]
      for (const [from, to, edge] of segments) {
        if (from > to) {
          continue
        }
        decorations.push({
          range: new Range(from, 1, to, 1),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: `${guide} ${edge}`.trim(),
            linesDecorationsTooltip: name
          }
        })
      }
      const end = model.getLineMaxColumn(member.line)
      decorations.push({
        range: new Range(member.line, end, member.line, end),
        options: {
          // -> A label at a point rather than over text, which Monaco drops without this
          showIfCollapsed: true,
          after: { content: `  ${name}`, inlineClassName: `set-guide-label ${hue}` }
        }
      })
    }
    collection.set(decorations)
  }

  return { register, dispose }
}
