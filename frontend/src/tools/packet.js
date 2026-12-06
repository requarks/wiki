/**
 * RFC-style packet header diagrams, for the packet diagram tool (`ToolPacketDiagram.vue`).
 *
 * The figure every protocol specification draws: a bit ruler, then fields boxed in `+-+` borders and
 * `|` edges, each bit two characters wide -- a corner or edge at even columns, the bit itself at odd
 * ones -- so a row of 32 bits is 65 characters.
 *
 * A field is fixed (`Source Port: 16`) or variable-length (`Options: var`). A variable-length field
 * takes the rest of the row it starts in, then a block of three full-width lines with its name on
 * the middle one, edged with colons; whatever follows it starts on a new row. That is the layout of
 * RFC 4271's Optional Parameters and RFC 9293's Data.
 */

export const VARIABLE = 'var'

/** The largest single field, and the most rows a diagram may come to, before either is refused. */
export const MAX_FIELD_BITS = 65536
export const MAX_ROWS = 1024

/**
 * The fields, from one `Name: bits` per line. The name may be empty (an unnamed field) and may itself
 * hold colons -- the size is after the last one. Blank lines and lines starting with `#` are skipped.
 *
 * @returns {{ fields: Array<{ name: string, bits: number | 'var' }>, errors: Array<{ line: number, error: string, text: string }> }}
 */
export function parseFields(input) {
  const fields = []
  const errors = []
  input.split('\n').forEach((raw, index) => {
    const text = raw.trim()
    if (!text || text.startsWith('#')) {
      return
    }
    const match = /^(.*?)\s*:\s*(\d+|var)$/i.exec(text)
    if (!match) {
      errors.push({ line: index + 1, error: 'syntax', text })
      return
    }
    const bits = match[2].toLowerCase() === VARIABLE ? VARIABLE : Number.parseInt(match[2], 10)
    if (bits !== VARIABLE && (bits < 1 || bits > MAX_FIELD_BITS)) {
      errors.push({ line: index + 1, error: 'size', text })
      return
    }
    fields.push({ name: match[1], bits })
  })
  return { fields, errors }
}

/**
 * The fields laid out in rows of `width` bits. Each row's `cells` holds, per bit, the index of the
 * field there or -1 where the row has ended early. A variable-length field's block is a row of its
 * own, `block: true`, three lines tall.
 */
export function layoutFields(fields, width) {
  const rows = []
  let current = null
  let bit = 0
  const newRow = () => {
    current = { cells: Array.from({ length: width }, () => -1), lines: 1, block: false }
    rows.push(current)
    bit = 0
  }
  fields.forEach((field, index) => {
    if (field.bits === VARIABLE) {
      // -> The rest of a row already begun is the field's too, as RFC 4271 draws it
      if (current && bit > 0) {
        for (let i = bit; i < width; i++) {
          current.cells[i] = index
        }
      }
      rows.push({ cells: Array.from({ length: width }, () => index), lines: 3, block: true })
      current = null
      return
    }
    let left = field.bits
    while (left > 0) {
      if (!current || bit === width) {
        newRow()
      }
      const take = Math.min(left, width - bit)
      for (let i = 0; i < take; i++) {
        current.cells[bit + i] = index
      }
      bit += take
      left -= take
    }
  })
  return rows
}

/**
 * The diagram as text.
 *
 * @param {object} [opts]
 * @param {number} [opts.width] Bits per row.
 * @param {boolean} [opts.ruler] Draw the two-line bit ruler above.
 * @param {number} [opts.indent] Spaces before every line -- three in an RFC's text rendering.
 * @returns {{ text: string, truncated: string[] } | { error: 'tooLarge' }}
 */
export function renderDiagram(fields, { width = 32, ruler = true, indent = 0 } = {}) {
  const rows = layoutFields(fields, width)
  if (rows.length > MAX_ROWS) {
    return { error: 'tooLarge' }
  }
  if (rows.length < 1) {
    return { text: '', truncated: [] }
  }
  const columns = 2 * width + 1
  const blank = () => Array.from({ length: columns }, () => ' ')

  /** Whether a row has an edge at boundary `i` (0 to width): the fields either side differ. */
  const edgeAt = (row, i) => {
    if (!row) {
      return false
    }
    const left = i > 0 ? row.cells[i - 1] : -1
    const right = i < width ? row.cells[i] : -1
    return left !== right
  }

  /** The line between two rows (either may be null, above the first or below the last). */
  const border = (above, below) => {
    const line = blank()
    for (let i = 0; i < width; i++) {
      const a = above ? above.cells[i] : -1
      const b = below ? below.cells[i] : -1
      if (a !== b) {
        line[2 * i + 1] = '-'
      }
    }
    for (let i = 0; i <= width; i++) {
      if (line[2 * i - 1] === '-' || line[2 * i + 1] === '-') {
        line[2 * i] = '+'
      } else if (edgeAt(above, i) || edgeAt(below, i)) {
        // -> An edge running on through a line with no border here, as beside a field spanning rows
        line[2 * i] = '|'
      }
    }
    return line
  }

  // NAMES -- placed first, since a name wrapped onto several lines makes its row that much taller

  const truncated = []
  const placements = []
  fields.forEach((field, index) => {
    if (!field.name) {
      return
    }
    const runs = []
    rows.forEach((row, r) => {
      for (let i = 0; i < width; i++) {
        if (row.cells[i] !== index) {
          continue
        }
        const run = runs.at(-1)
        if (run && run.row === r && run.end === i - 1) {
          run.end = i
        } else {
          runs.push({ row: r, start: i, end: i })
        }
      }
    })
    if (runs.length < 1) {
      return
    }

    const blockRun = runs.find((run) => rows[run.row].block)
    if (blockRun) {
      placements.push({ field, mode: 'block', row: blockRun.row, start: 0, end: width - 1 })
    } else if (runs.length > 1 && runs.every((run) => run.start === 0 && run.end === width - 1)) {
      placements.push({
        field,
        mode: 'rows',
        row: runs[0].row,
        last: runs.at(-1).row,
        start: 0,
        end: width - 1
      })
    } else {
      const widest = runs.reduce((best, run) =>
        run.end - run.start > best.end - best.start ? run : best
      )
      placements.push({ field, mode: 'run', row: widest.row, start: widest.start, end: widest.end })
    }
  })
  for (const place of placements) {
    const room = 2 * (place.end - place.start) + 1
    const wrapped = place.mode === 'run' ? wrapName(place.field.name, room) : [place.field.name]
    place.text = wrapped.map((line) => line.slice(0, room))
    // -> Only a line over the room was cut: `wrapName` leaves the last one long when it gives up
    if (wrapped.some((line) => line.length > room)) {
      truncated.push(place.field.name)
    }
    if (place.mode === 'run') {
      rows[place.row].lines = Math.max(rows[place.row].lines, place.text.length)
    }
  }

  // LINES

  const lines = [border(null, rows[0])]
  const rowStart = []
  rows.forEach((row, r) => {
    rowStart.push(lines.length)
    for (let j = 0; j < row.lines; j++) {
      const line = blank()
      for (let i = 0; i <= width; i++) {
        if (edgeAt(row, i)) {
          line[2 * i] = row.block && j === 1 ? ':' : '|'
        }
      }
      lines.push(line)
    }
    lines.push(border(row, rows[r + 1] ?? null))
  })

  for (const place of placements) {
    let first
    if (place.mode === 'block') {
      first = rowStart[place.row] + 1
    } else if (place.mode === 'rows') {
      // -> Whole rows: the name sits midway down them, on a border line where their count is even
      first = Math.floor(
        (rowStart[place.row] + rowStart[place.last] + rows[place.last].lines - 1) / 2
      )
    } else {
      // -> Centred down a row made taller by a neighbour's wrapped name
      first = rowStart[place.row] + Math.floor((rows[place.row].lines - place.text.length) / 2)
    }
    const room = 2 * (place.end - place.start) + 1
    place.text.forEach((text, j) => {
      const from = 2 * place.start + 1 + Math.floor((room - text.length) / 2)
      const line = lines[first + j]
      for (let i = 0; i < text.length; i++) {
        line[from + i] = text[i]
      }
    })
  }

  // RULER

  if (ruler) {
    const tens = blank()
    const units = blank()
    for (let i = 0; i < width; i++) {
      units[2 * i + 1] = String(i % 10)
      if (i % 10 === 0) {
        tens[2 * i + 1] = String(Math.floor(i / 10) % 10)
      }
    }
    lines.unshift(tens, units)
  }

  const pad = ' '.repeat(indent)
  return {
    // -> Trailing spaces trimmed: a draft's own checks flag them
    text: lines.map((line) => `${pad}${line.join('')}`.trimEnd()).join('\n'),
    truncated
  }
}

/** The most lines a name is wrapped onto before what is left of it is cut off. */
const MAX_NAME_LINES = 4

/**
 * A name broken into lines no wider than `room`: at spaces where it can be, and a word too long for
 * the room cut into pieces -- so a one-bit flag reads downwards a letter a line, as RFC 9293's do.
 * Past `MAX_NAME_LINES` the last line is kept too long, for the caller to see it was cut.
 */
export function wrapName(name, room) {
  const words = name
    .trim()
    .split(/\s+/)
    .flatMap((word) => {
      const pieces = []
      for (let i = 0; i < word.length; i += room) {
        pieces.push(word.slice(i, i + room))
      }
      return pieces
    })
  const lines = []
  for (const word of words) {
    const last = lines.at(-1)
    if (last !== undefined && last.length + 1 + word.length <= room) {
      lines[lines.length - 1] = `${last} ${word}`
    } else {
      lines.push(word)
    }
  }
  if (lines.length > MAX_NAME_LINES) {
    return [...lines.slice(0, MAX_NAME_LINES - 1), lines.slice(MAX_NAME_LINES - 1).join(' ')]
  }
  return lines
}

/** The fixed bits, and whether any field is variable-length. */
export function totalsOf(fields) {
  return {
    bits: fields.reduce((sum, field) => sum + (field.bits === VARIABLE ? 0 : field.bits), 0),
    variable: fields.some((field) => field.bits === VARIABLE)
  }
}
