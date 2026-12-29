/**
 * Ranges of cells as text, the way spreadsheets put them on the clipboard: TSV, one row per line, a
 * cell holding a tab, a line break or a quote written in double quotes with its own quotes doubled.
 * Excel, Google Sheets, LibreOffice and Numbers all read and write it, which is what makes copying
 * between a base and any of them work in both directions.
 *
 * And CSV, for the import and export, which is the same grammar with a comma.
 */

/** Text as rows of cells. A trailing line break — every spreadsheet copies one — makes no empty row. */
export function parseDelimited(text, delimiter = '\t') {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  let i = 0
  const source = text.replace(/\r\n?/g, '\n')
  while (i < source.length) {
    const char = source[i]
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      cell += char
      i++
      continue
    }
    if (char === '"' && cell === '') {
      quoted = true
      i++
      continue
    }
    if (char === delimiter) {
      row.push(cell)
      cell = ''
      i++
      continue
    }
    if (char === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
      continue
    }
    cell += char
    i++
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/** What separates the cells of a text: whichever of the usual three its first line has most of. */
export function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  return [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0]
}

/** Rows of cells as text, quoting a cell only where it has to be. */
export function toDelimited(rows, delimiter = '\t') {
  const needsQuotes = new RegExp(`["\\n\\r${delimiter === '\t' ? '\\t' : delimiter}]`)
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const text = cell ?? ''
          return needsQuotes.test(text) ? `"${text.replace(/"/g, '""')}"` : text
        })
        .join(delimiter)
    )
    .join(delimiter === '\t' ? '\n' : '\r\n')
}

/** Save some text as a file, as a download. */
export function downloadText(text, fileName, type = 'text/csv') {
  // -> A byte order mark, so that Excel reads UTF-8 as UTF-8 rather than as its own code page
  const blob = new Blob(['﻿', text], { type: `${type};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
