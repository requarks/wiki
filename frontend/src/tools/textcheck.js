/**
 * Plain-text checks and reflow for draft text, for the text check tool (`ToolTextCheck.vue`).
 *
 * The quick, local half of what an Internet-Draft's text is held to -- line length, tabs, characters
 * outside ASCII, trailing whitespace, control characters -- on whatever is pasted. It is not idnits:
 * it knows nothing of a draft's sections, boilerplate or references.
 */

/** The most lines with a problem shown, past which only the counts grow. */
export const SHOWN_LINES_LIMIT = 500

const TAB_STOP = 8

/** Characters that draw nothing, shown by code point rather than left invisible in the view. */
const INVISIBLE = /[\p{Cf}\p{Zs}\p{Zl}\p{Zp}]/u

export function codePointOf(char) {
  return `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`
}

/** How a character is drawn in the view of a line: tabs, controls and invisibles made visible. */
function shown(char, kind) {
  const code = char.codePointAt(0)
  if (kind === 'tab') {
    return '→'
  }
  if (kind === 'control') {
    // -> The Control Pictures block, which has a glyph for each C0 control and for DEL
    return String.fromCodePoint(code === 0x7f ? 0x2421 : 0x2400 + code)
  }
  if (kind === 'nonAscii' && INVISIBLE.test(char)) {
    return `⟨${codePointOf(char)}⟩`
  }
  return char
}

/**
 * The text's problems.
 *
 * Columns and lengths count code points, so one character outside ASCII is one column, and a tab is
 * one -- it is reported as a tab anyway.
 *
 * @returns {{
 *   counts: { long: number, tab: number, nonAscii: number, trailing: number, control: number },
 *   crlf: boolean,
 *   characters: Array<{ char: string, codePoint: string, count: number, line: number, column: number }>,
 *   lines: Array<{ number: number, segments: Array<{ text: string, kind: string | null, title?: string }> }>,
 *   moreLines: number
 * }}
 */
export function checkText(input, { maxWidth = 72 } = {}) {
  const crlf = input.includes('\r\n')
  const lines = input.replace(/\r\n/g, '\n').split('\n')
  // -> A final newline ends the last line rather than starting an empty one
  if (lines.length > 1 && lines.at(-1) === '') {
    lines.pop()
  }

  const counts = { long: 0, tab: 0, nonAscii: 0, trailing: 0, control: 0 }
  const characters = new Map()
  const shownLines = []
  let moreLines = 0

  lines.forEach((line, index) => {
    const chars = Array.from(line)
    // -> In code points, as the columns are
    const trailingLength = /\s*$/u.exec(line)[0].length
    const trailingStart = Array.from(line.slice(0, line.length - trailingLength)).length
    let problem = false

    if (chars.length > maxWidth) {
      counts.long++
      problem = true
    }
    if (trailingStart < chars.length) {
      counts.trailing++
      problem = true
    }

    const kinds = chars.map((char, column) => {
      const code = char.codePointAt(0)
      if (code === 9) {
        counts.tab++
        problem = true
        return 'tab'
      }
      if (code < 0x20 || code === 0x7f) {
        counts.control++
        problem = true
        return 'control'
      }
      if (code > 0x7e) {
        counts.nonAscii++
        problem = true
        const seen = characters.get(char)
        if (seen) {
          seen.count++
        } else {
          characters.set(char, {
            char,
            codePoint: codePointOf(char),
            count: 1,
            line: index + 1,
            column: column + 1
          })
        }
        return 'nonAscii'
      }
      if (column >= trailingStart) {
        return 'trailing'
      }
      return column >= maxWidth ? 'long' : null
    })

    if (!problem) {
      return
    }
    if (shownLines.length >= SHOWN_LINES_LIMIT) {
      moreLines++
      return
    }
    const segments = []
    chars.forEach((char, column) => {
      const kind = kinds[column]
      const text = shown(char, kind)
      const title = kind === 'nonAscii' || kind === 'control' ? codePointOf(char) : undefined
      const last = segments.at(-1)
      // -> One run per kind, except characters with a code point of their own to show on hover
      if (last && last.kind === kind && !title && !last.title) {
        last.text += text
      } else {
        segments.push({ text, kind, title })
      }
    })
    shownLines.push({ number: index + 1, length: chars.length, segments })
  })

  return {
    counts,
    crlf,
    characters: [...characters.values()].sort((a, b) => b.count - a.count),
    lines: shownLines,
    moreLines
  }
}

// REFLOW

/** Typographic characters a word processor puts in, and the ASCII an RFC writes instead. */
const ASCII_REPLACEMENTS = [
  [/[‘’‚‛′]/g, "'"],
  [/[“”„‟″]/g, '"'],
  [/[‐‑‒–−]/g, '-'],
  [/[—―]/g, '--'],
  [/…/g, '...'],
  // -> No-break and typographic spaces
  [/[  -   ]/g, ' '],
  // -> Zero-width space, soft hyphen, byte order mark
  [/[​­﻿]/g, '']
]

export function toAscii(text) {
  return ASCII_REPLACEMENTS.reduce(
    (out, [pattern, replacement]) => out.replace(pattern, replacement),
    text
  )
}

export function expandTabs(line) {
  let out = ''
  for (const char of line) {
    if (char === '\t') {
      out += ' '.repeat(TAB_STOP - (out.length % TAB_STOP))
    } else {
      out += char
    }
  }
  return out
}

/** Whether a line holds a control character other than a tab -- a form feed, say. */
function hasControl(line) {
  for (const char of line) {
    const code = char.codePointAt(0)
    if ((code < 0x20 && code !== 9) || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Whether a line is part of a figure, a table or code rather than prose: runs of spaces inside it,
 * box edges, rules, arrows, or a control character. One such line keeps its whole block verbatim,
 * since a diagram's label lines look like prose on their own.
 */
function looksLikeArtwork(line) {
  const body = line.trimStart()
  return (
    /\S {3,}\S/.test(body) ||
    /[+|]-|-[+|]|^[|+:]|[|+]$/.test(body) ||
    /[-=_~*.]{4,}|<-|->/.test(body) ||
    hasControl(line)
  )
}

/** A list item's marker and the spaces after it: `o`, `*`, `-`, `1.`, `(a)`, `[RFC2119]`. */
const LIST_MARKER = /^(?:[o*•-]|\d+\.|\(\w+\)|\[[^\]\s]+\])\s+/

function wrap(firstPrefix, restPrefix, words, width) {
  const out = []
  let line = firstPrefix
  let empty = true
  for (const word of words) {
    if (!empty && line.length + 1 + word.length > width) {
      out.push(line)
      line = restPrefix + word
    } else {
      line += (empty ? '' : ' ') + word
    }
    empty = false
  }
  out.push(line)
  return out
}

/** One block between blank lines, its paragraphs rewrapped -- or as it was, if it is artwork. */
function reflowBlock(lines, width) {
  if (lines.some(looksLikeArtwork)) {
    return lines
  }
  const paragraphs = []
  for (const line of lines) {
    const indent = /^ */.exec(line)[0].length
    const body = line.slice(indent)
    const marker = LIST_MARKER.exec(body)
    const current = paragraphs.at(-1)
    let words = body.trim().split(/\s+/)

    if (marker) {
      paragraphs.push({
        first: ' '.repeat(indent) + marker[0],
        rest: indent + marker[0].length,
        words: body.slice(marker[0].length).trim().split(/\s+/).filter(Boolean)
      })
      continue
    }
    if (!current || (current.rest !== null && indent !== current.rest)) {
      // -> A change of indentation without a blank line starts a paragraph of its own
      paragraphs.push({ first: ' '.repeat(indent), rest: null, words })
      continue
    }
    if (current.rest === null) {
      // -> The second line sets the indent the rest follow, which may hang below the first
      current.rest = indent
    }
    // -> A line broken after a hyphen in a compound word joins up again without a space
    const last = current.words.at(-1)
    if (last && /[A-Za-z]-$/.test(last)) {
      current.words[current.words.length - 1] = last + words[0]
      words = words.slice(1)
    }
    current.words.push(...words)
  }
  return paragraphs.flatMap((paragraph) =>
    wrap(
      paragraph.first,
      ' '.repeat(paragraph.rest ?? paragraph.first.length - paragraph.first.trimStart().length),
      paragraph.words,
      width
    )
  )
}

/**
 * The text rewrapped to `width` columns: tabs expanded to stops of eight, trailing whitespace
 * removed, line endings made LF, and -- with `ascii` -- typographic quotes, dashes and spaces
 * replaced. Blank lines, indentation and list items are kept, and so is every block that looks like
 * artwork, line for line. A word longer than the width stays whole on a line of its own.
 */
export function reflow(input, { width = 72, ascii = true } = {}) {
  let text = input.replace(/\r\n?/g, '\n')
  if (ascii) {
    text = toAscii(text)
  }
  const out = []
  let block = []
  const flush = () => {
    if (block.length > 0) {
      out.push(...reflowBlock(block, width))
      block = []
    }
  }
  for (const raw of text.split('\n')) {
    const line = expandTabs(raw).replace(/[ \t]+$/, '')
    if (line === '') {
      flush()
      out.push('')
    } else {
      block.push(line)
    }
  }
  flush()
  return out.join('\n')
}
