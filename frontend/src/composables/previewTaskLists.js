import * as monaco from 'monaco-editor'
import { nextTick, watch } from 'vue'

/*
  Where a task's box is written on its source line, per syntax: everything before the box as the
  first group, the character inside it as the second.

  Each is as strict as the renderer it answers for, since a line this matches is a line this writes
  to. Markdown: an item marker (`-`, `*`, `+`, `1.` or `1)`), behind any blockquote markers, then
  `[ ]`, `[x]` or `[X]` and whitespace -- the trailing space `markdown-it-task-lists` asks for. The
  item marker is optional only for the line AFTER a bare one, which is where an item that opens on an
  empty line has its text. AsciiDoc: an unordered marker, then `[ ]`, `[x]` or `[*]` and whitespace,
  which is all Asciidoctor reads as a checklist item.
*/
const BOX = {
  markdown: /^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)\[([ xX])\](?=[ \t])/,
  asciidoc: /^([ \t]*(?:\*{1,5}|-)[ \t]+)\[([ x*])\](?=[ \t])/
}

/** A markdown item marker with nothing after it: the item's text starts on the next line. */
const BARE_MARKDOWN_ITEM = /^(?:[ \t]*>)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]*$/

/**
 * Task list boxes in an editor's preview that tick and untick the source.
 *
 * The renderers write every box `disabled`, and that is what a page keeps: the render string is what
 * a save sends, so it is left exactly as it is, and the boxes are enabled in the preview's DOM instead
 * -- the same footing `enhanceRenderedContent` works on, re-applied after every render because `v-html`
 * rebuilds the preview from that string each time.
 *
 * A click is one character changed in the Monaco model, through `executeEdits`, which is the same
 * path typing takes: it is an undo step of its own, and in a collaborative session (a live note, a
 * page being co-edited) the binding carries it to everybody else. The re-render that follows is the
 * ordinary one, so the box's new state is then the source's.
 *
 * The box is found in the source by its item's `data-line`, which both renderers stamp for the
 * preview's scroll sync. The line is checked before anything is written, at render time and again at
 * the click -- the render is debounced behind typing, and in a shared document somebody else may have
 * moved the line since -- and a box whose line does not say what the box says is left alone. An
 * AsciiDoc item without a box of its own in a checklist is drawn with an empty one; its line has no
 * marker, so it stays disabled as before.
 *
 * Call it during `setup`, then `rendered()` each time a render has landed in the preview.
 *
 * @param {object} opts
 * @param {() => object} opts.getEditor The Monaco editor, once there is one.
 * @param {import('vue').Ref<HTMLElement|null>} opts.previewRef The preview's content element.
 * @param {'markdown'|'asciidoc'} opts.syntax What the source is written in.
 */
export function usePreviewTaskLists({ getEditor, previewRef, syntax }) {
  const box = BOX[syntax]

  /**
   * Where the box of the item drawn by `item` is in the source, or null when it cannot be found there.
   *
   * @returns {{ line: number, column: number, checked: boolean } | null} `column` is the character
   *          inside the brackets, counted from one as Monaco counts it.
   */
  function locate(model, item) {
    let line = Number(item?.dataset.line)
    if (!Number.isInteger(line) || line < 1 || line > model.getLineCount()) {
      return null
    }
    let text = model.getLineContent(line)
    if (syntax === 'markdown' && BARE_MARKDOWN_ITEM.test(text) && line < model.getLineCount()) {
      line += 1
      text = model.getLineContent(line)
    }
    const match = box.exec(text)
    if (!match) {
      return null
    }
    return { line, column: match[1].length + 2, checked: match[2] !== ' ' }
  }

  /** The item a box belongs to: its parent, as both renderers write it. */
  function itemOf(input) {
    const item = input.parentElement
    return item?.classList.contains('task-list-item') ? item : null
  }

  function onClick(ev) {
    const input = ev.target
    if (
      !(input instanceof HTMLInputElement) ||
      !input.classList.contains('task-list-item-checkbox')
    ) {
      return
    }
    const editor = getEditor()
    const model = editor?.getModel()
    // -> By now the click has already flipped the box, so what it said before is the opposite
    const found = model ? locate(model, itemOf(input)) : null
    if (
      !found ||
      found.checked === input.checked ||
      editor.getOption(monaco.editor.EditorOption.readOnly)
    ) {
      // -> Put back: the box says what the source says, and nothing was written
      ev.preventDefault()
      return
    }
    const range = new monaco.Range(found.line, found.column, found.line, found.column + 1)
    editor.pushUndoStop()
    editor.executeEdits('taskList', [{ range, text: input.checked ? 'x' : ' ' }])
    editor.pushUndoStop()
  }

  /** A render has landed in the preview: enable the boxes the source can answer for. */
  function rendered() {
    const container = previewRef.value
    const model = getEditor()?.getModel()
    if (!container || !model) {
      return
    }
    for (const input of container.querySelectorAll('.task-list-item > .task-list-item-checkbox')) {
      const found = locate(model, itemOf(input))
      if (found && found.checked === input.checked) {
        input.disabled = false
      }
    }
  }

  /*
    The preview is created and destroyed as it is opened and closed, and a freshly opened one has the
    last render in it already, from `v-html`, without a render having landed -- so its boxes are
    enabled here as well as after each render.
  */
  watch(
    previewRef,
    (container, previous) => {
      previous?.removeEventListener('click', onClick)
      if (container) {
        container.addEventListener('click', onClick)
        nextTick(rendered)
      }
    },
    { immediate: true }
  )

  return { rendered }
}
