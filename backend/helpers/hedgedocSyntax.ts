import { backtickFenceFor, fencedLines, findFences } from './contentFixes.ts'

import type { Fence } from './contentFixes.ts'

/**
 * HedgeDoc's own syntax, turned into what this wiki writes for the same thing: its diagram fences
 * ({@link convertHedgedocDiagrams}) and its `{%youtube %}` and `{%pdf %}` embeds
 * ({@link convertHedgedocEmbeds}), each into the block that draws it.
 *
 * Every conversion recognises what HedgeDoc 1.x itself recognised and nothing looser, so that what a
 * note showed there is what it shows here — and what HedgeDoc showed as text or as an error stays as
 * it was written.
 */
export function convertHedgedocSyntax(source: string): { text: string; failed: number } {
  const diagrams = convertHedgedocDiagrams(source)
  return { text: convertHedgedocEmbeds(diagrams.text), failed: diagrams.failed }
}

// ----------------------------------------------------------------------------
// DIAGRAMS
// ----------------------------------------------------------------------------

/**
 * HedgeDoc's diagram fences.
 *
 * HedgeDoc 1.x draws a fenced code block as a diagram by the first word of its info string, exactly
 * and case-sensitively, the way its `highlightRender` compares it. All five it draws are converted
 * here.
 *
 * - ```` ```mermaid ```` is already Mermaid, and only needs a `block-diagram` around it.
 * - ```` ```abc ```` is ABC notation, which HedgeDoc engraved with abcjs, and is handed as it is to a
 *   `block-music`, which engraves it with the same library.
 * - ```` ```sequence ```` is js-sequence-diagrams, translated into a Mermaid `sequenceDiagram`
 *   ({@link sequenceToMermaid}) in a `block-diagram`.
 * - ```` ```flow ```` is flowchart.js, translated into a Mermaid `flowchart`
 *   ({@link flowchartToMermaid}) in a `block-diagram`.
 * - ```` ```graphviz ```` is DOT, which HedgeDoc drew with viz.js's default `dot` layout, and is
 *   handed as it is to a `block-kroki` of type `graphviz`, which draws it with the same engine.
 *
 * Both translations read their source the way the library itself did, by a port of its own parser,
 * so a diagram HedgeDoc drew comes across and one it showed an error for is left as the code block it
 * was. What is translated is the diagram's meaning, not its picture: Mermaid lays the result out by
 * its own rules, so a flowchart's arrows may leave a box from a different side than they did. The
 * Mermaid, DOT and ABC sources are not checked, as each block shows the error itself.
 */

/** A source holding no fence in one of the languages, which is most of them, needs no closer look. */
const MAY_HOLD_DIAGRAM =
  /^[ \t]*(?:`{3,}|~{3,})[ \t]*(?:mermaid|sequence|flow|graphviz|abc)(?:\s|$)/m

/**
 * Every HedgeDoc diagram fence in a note turned into the block that draws it.
 *
 * The block keeps the fence's indentation, so a diagram in a list item stays in it. A fence never
 * closed, which markdown-it runs to the end of the note and HedgeDoc drew all the same, is closed.
 *
 * @returns The note converted, and how many sequence diagrams and flowcharts were left as code
 *   because their source could not be read.
 */
function convertHedgedocDiagrams(source: string): { text: string; failed: number } {
  if (!MAY_HOLD_DIAGRAM.test(source)) {
    return { text: source, failed: 0 }
  }
  const lines = source.split('\n')
  let failed = 0
  // -> From the bottom up, so that each replacement leaves the line numbers above it as they were
  for (const fence of findFences(lines).reverse()) {
    const language = fence.info.split(/\s+/, 1)[0]
    const bodyEnd = fence.closed ? fence.end : fence.end + 1
    const body = lines.slice(fence.start + 1, bodyEnd)
    let block: string[]
    if (language === 'mermaid') {
      block = wrap(fence, '::block-diagram', 'mermaid', body)
    } else if (language === 'graphviz') {
      block = wrap(fence, '::block-kroki{type="graphviz"}', 'kroki', body)
    } else if (language === 'abc') {
      block = wrap(fence, '::block-music', 'abc', body)
    } else if (language === 'sequence' || language === 'flow') {
      const text = dedent(body, fence.indent.length).join('\n')
      const translated =
        language === 'sequence' ? sequenceToMermaid(text) : flowchartToMermaid(text)
      if (translated === null) {
        failed++
        continue
      }
      const mermaid = translated.split('\n').map((line) => `${fence.indent}${line}`)
      block = wrap(fence, '::block-diagram', 'mermaid', mermaid)
    } else {
      continue
    }
    lines.splice(fence.start, bodyEnd - fence.start + (fence.closed ? 1 : 0), ...block)
  }
  return { text: lines.join('\n'), failed }
}

/**
 * A fence's body as the body of a block, indented as the fence it replaces was: the block's opening
 * line, then the body fenced in the language the block reads. The fence is longer than any run of
 * backticks in the body, which a label or a DOT string can hold.
 */
function wrap(fence: Fence, opening: string, language: string, body: string[]): string[] {
  const marker = backtickFenceFor(body)
  return [
    `${fence.indent}${opening}`,
    `${fence.indent}${marker}${language}`,
    ...body,
    `${fence.indent}${marker}`,
    `${fence.indent}::`
  ]
}

/** The lines of a fence's body with the fence's own indentation taken off, as markdown-it does. */
function dedent(lines: string[], width: number): string[] {
  if (width === 0) {
    return lines
  }
  return lines.map((line) => line.replace(new RegExp(`^ {0,${width}}`), ''))
}

/**
 * Text as Mermaid shows it in a label, a message or a note: on one line, with what Mermaid would read
 * as syntax written as its entity code. A `#` and a `;` end a sequence diagram's text, `%%` opens a
 * comment, `"` closes a quoted label, and `<` would reach the sanitizer as the start of a tag. Mermaid
 * decodes `#name;` before it draws, so each still shows as the character it was.
 */
function mermaidText(text: string): string {
  return text
    .replaceAll('\r', '')
    .trim()
    .replace(/[#;%"<>\n]/g, (char) => MERMAID_ENTITIES[char]!)
}

const MERMAID_ENTITIES: Record<string, string> = {
  '#': '#35;',
  ';': '#59;',
  '%': '#37;',
  '"': '#quot;',
  '<': '#lt;',
  '>': '#gt;',
  '\n': '<br>'
}

// ----------------------------------------------------------------------------
// SEQUENCE DIAGRAMS (js-sequence-diagrams)
// ----------------------------------------------------------------------------

type SequenceTokenType =
  | 'NL'
  | 'participant'
  | 'left_of'
  | 'right_of'
  | 'over'
  | 'note'
  | 'title'
  | ','
  | 'ACTOR'
  | 'DOTLINE'
  | 'LINE'
  | 'OPENARROW'
  | 'ARROW'
  | 'MESSAGE'

interface SequenceToken {
  type: SequenceTokenType
  text: string
}

/**
 * The lexer of js-sequence-diagrams (`src/grammar.jison`), rule for rule and in its order. Jison takes
 * the FIRST rule that matches rather than the longest, which is why an actor named `Overview` reads as
 * `over` and `view` there, and so here: the same source has to fail where HedgeDoc failed. `null`
 * types are what the lexer skips.
 */
const SEQUENCE_RULES: [RegExp, SequenceTokenType | null][] = [
  [/[\r\n]+/y, 'NL'],
  [/\s+/y, null],
  [/#[^\r\n]*/y, null],
  [/participant/iy, 'participant'],
  [/left of/iy, 'left_of'],
  [/right of/iy, 'right_of'],
  [/over/iy, 'over'],
  [/note/iy, 'note'],
  [/title/iy, 'title'],
  [/,/y, ','],
  [/[^\->:,\r\n"]+/y, 'ACTOR'],
  [/"[^"]+"/y, 'ACTOR'],
  [/--/y, 'DOTLINE'],
  [/-/y, 'LINE'],
  [/>>/y, 'OPENARROW'],
  [/>/y, 'ARROW'],
  [/:[^\r\n]+/y, 'MESSAGE']
]

/** A source as js-sequence-diagrams tokenizes it, or null where its lexer would have given up. */
function sequenceTokens(source: string): SequenceToken[] | null {
  const tokens: SequenceToken[] = []
  let position = 0
  // -> After `title` the lexer is in a state of its own, where the rest of the line is the message
  let inTitle = false
  while (position < source.length) {
    if (inTitle) {
      const match = /[^\r\n]+/y
      match.lastIndex = position
      const found = match.exec(source)
      if (!found) {
        return null
      }
      tokens.push({ type: 'MESSAGE', text: found[0] })
      position += found[0].length
      inTitle = false
      continue
    }
    let matched = false
    for (const [pattern, type] of SEQUENCE_RULES) {
      pattern.lastIndex = position
      const found = pattern.exec(source)
      if (!found) {
        continue
      }
      if (type) {
        tokens.push({ type, text: found[0] })
      }
      inTitle = type === 'title'
      position += found[0].length
      matched = true
      break
    }
    if (!matched) {
      return null
    }
  }
  return tokens
}

/** `Diagram.unescape`: trimmed, out of its quotes, and with `\n` written as a line break. */
function sequenceUnescape(text: string): string {
  return text
    .trim()
    .replace(/^"(.*)"$/m, '$1')
    .replace(/\\n/gm, '\n')
}

type SequenceStatement =
  | { type: 'signal'; from: number; to: number; arrow: string; message: string }
  | { type: 'note'; actors: number[]; placement: 'left of' | 'right of' | 'over'; message: string }

/**
 * A js-sequence-diagrams source as a Mermaid `sequenceDiagram`, or null when it does not parse.
 *
 * The grammar is small enough to follow by hand: a `participant`, a `title`, a note, or a signal
 * between two actors, on lines of their own. Actors are numbered in the order they first appear,
 * which is the order both libraries draw them in, and declared up front with their names as labels,
 * since a js-sequence name may hold spaces and words Mermaid would read as its own syntax.
 *
 * The four arrows map one to one — the line solid or dashed, the head filled or open:
 * `->` is Mermaid's `->>`, `-->` its `-->>`, `->>` its `-)` and `-->>` its `--)`.
 */
export function sequenceToMermaid(source: string): string | null {
  const tokens = sequenceTokens(source)
  if (!tokens) {
    return null
  }

  // -> `Diagram.getActor`: by alias, created on first sight with the alias as its name
  const actors: { alias: string; name: string }[] = []
  const actorOf = (alias: string, name?: string): number => {
    const trimmed = alias.trim()
    const existing = actors.findIndex((actor) => actor.alias === trimmed)
    if (existing >= 0) {
      return existing
    }
    return actors.push({ alias: trimmed, name: name ?? trimmed }) - 1
  }

  let title: string | null = null
  const statements: SequenceStatement[] = []
  let index = 0
  const peek = () => tokens[index]
  const take = (type: SequenceTokenType): SequenceToken | null =>
    tokens[index]?.type === type ? tokens[index++]! : null
  const message = (): string | null => {
    const token = take('MESSAGE')
    return token ? sequenceUnescape(token.text.substring(1)) : null
  }
  const actor = (): number | null => {
    const token = take('ACTOR')
    return token ? actorOf(sequenceUnescape(token.text)) : null
  }

  while (index < tokens.length) {
    const token = peek()!
    if (token.type === 'NL') {
      index++
    } else if (take('participant')) {
      const name = take('ACTOR')
      if (!name) {
        return null
      }
      // -> `Diagram.getActorWithAlias`: `Long Name as A`, or the name alone
      const input = sequenceUnescape(name.text).trim()
      const aliased = /([\s\S]+) as (\S+)$/im.exec(input)
      if (aliased) {
        actorOf(aliased[2]!.trim(), aliased[1]!.trim())
      } else {
        actorOf(input)
      }
    } else if (take('title')) {
      const text = message()
      if (text === null) {
        return null
      }
      title = text
    } else if (take('note')) {
      if (take('over')) {
        const first = actor()
        if (first === null) {
          return null
        }
        const noteActors = [first]
        if (take(',')) {
          const second = actor()
          // -> `Diagram.Note` refuses a note over the same actor twice
          if (second === null || second === first) {
            return null
          }
          noteActors.push(second)
        }
        const text = message()
        if (text === null) {
          return null
        }
        statements.push({ type: 'note', actors: noteActors, placement: 'over', message: text })
      } else {
        const placement = take('left_of') ? 'left of' : take('right_of') ? 'right of' : null
        const noted = placement ? actor() : null
        const text = noted === null ? null : message()
        if (placement === null || noted === null || text === null) {
          return null
        }
        statements.push({ type: 'note', actors: [noted], placement, message: text })
      }
    } else if (token.type === 'ACTOR') {
      const from = actor()!
      const line = take('LINE') ? 'solid' : take('DOTLINE') ? 'dotted' : null
      if (!line) {
        return null
      }
      // -> No head at all reads as a filled one: the grammar leaves the arrow bits at 0, which is
      //    `ARROWTYPE.FILLED`
      const open = take('OPENARROW') !== null
      if (!open) {
        take('ARROW')
      }
      const to = actor()
      const text = to === null ? null : message()
      if (to === null || text === null) {
        return null
      }
      const arrow = line === 'solid' ? (open ? '-)' : '->>') : open ? '--)' : '-->>'
      statements.push({ type: 'signal', from, to, arrow, message: text })
    } else {
      return null
    }
  }

  const id = (actorIndex: number) => `a${actorIndex + 1}`
  const lines = ['sequenceDiagram']
  if (title !== null && mermaidText(title)) {
    lines.push(`  title ${mermaidText(title)}`)
  }
  for (const [actorIndex, { name }] of actors.entries()) {
    lines.push(`  participant ${id(actorIndex)} as ${mermaidText(name) || ' '}`)
  }
  for (const statement of statements) {
    if (statement.type === 'signal') {
      lines.push(
        `  ${id(statement.from)}${statement.arrow}${id(statement.to)}: ${mermaidText(statement.message)}`
      )
    } else {
      lines.push(
        `  Note ${statement.placement} ${statement.actors.map(id).join(',')}: ${mermaidText(statement.message)}`
      )
    }
  }
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// FLOWCHARTS (flowchart.js)
// ----------------------------------------------------------------------------

/** The symbol types flowchart.js draws, and the Mermaid node shape each becomes. */
const FLOW_SHAPES: Record<string, [string, string]> = {
  start: ['([', '])'],
  end: ['([', '])'],
  operation: ['[', ']'],
  subroutine: ['[[', ']]'],
  condition: ['{', '}'],
  inputoutput: ['[/', '/]'],
  input: ['[/', '/]'],
  output: ['[/', '/]'],
  parallel: ['[', ']']
}

/** The paths flowchart.js follows out of a symbol, by its type; every other one is set and ignored. */
function flowPathsOf(type: string): string[] {
  if (type === 'condition') {
    return ['yes', 'no']
  }
  if (type === 'parallel') {
    return ['path1', 'path2', 'path3']
  }
  return ['next']
}

interface FlowSymbol {
  key: string
  type: string
  text: string
  /** Where each path leads. A path set to a symbol that does not exist leads nowhere. */
  paths: Map<string, FlowSymbol | undefined>
  /** A path's label, from `cond(yes@Label)`. */
  annotations: Map<string, string>
}

/**
 * The lines of a flowchart.js source, the way its `parse` cuts them: on every line break not escaped
 * with a backslash, and with every line that is neither a definition (`=>`) nor a flow (`->`) nor a
 * line style (`@>`) joined to the one before — which is how a symbol's text runs over several lines,
 * and why a blank line ends up at the end of the text above it.
 */
function flowLines(input: string): string[] {
  const lines: string[] = []
  let previousBreak = 0
  for (let index = 1; index < input.length; index++) {
    if (input[index] === '\n' && input[index - 1] !== '\\') {
      lines.push(input.substring(previousBreak, index).replace(/\\\n/g, '\n'))
      previousBreak = index + 1
    }
  }
  if (previousBreak < input.length) {
    lines.push(input.substring(previousBreak))
  }
  for (let index = 1; index < lines.length;) {
    const line = lines[index]!
    if (!line.includes('->') && !line.includes('=>') && !line.includes('@>')) {
      lines[index - 1] += `\n${line}`
      lines.splice(index, 1)
    } else {
      index++
    }
  }
  return lines
}

/** A symbol definition, `key=>type: text|flowstate:>link[target]`, as flowchart.js reads one. */
function flowDefinition(line: string): FlowSymbol {
  const parts = line.split('=>')
  let type = parts[1]!
  let text = ''
  if (type.includes(': ')) {
    const sub = type.split(': ')
    type = sub.shift()!
    text = sub.join(': ')
  }
  // -> A callback (`:$fn`) or a link (`:>url[target]`) is cut off the text and goes nowhere: the
  //    diagram block draws with Mermaid's strict security level, which runs neither
  if (text.includes(':$')) {
    text = text.split(':$')[0]!
  } else if (type.includes(':$')) {
    type = type.split(':$')[0]!
  } else if (text.includes(':>')) {
    text = text.split(':>')[0]!
  } else if (type.includes(':>')) {
    type = type.split(':>')[0]!
  }
  if (type.includes('\n')) {
    type = type.split('\n')[0]!
  }
  // -> A flowstate (`|past`) colours a symbol only through options HedgeDoc never passed
  if (text.includes('|')) {
    text = text.split('|').slice(0, -1).join('|')
  }
  return {
    key: parts[0]!.replace(/\(.*\)/, ''),
    type,
    text,
    paths: new Map(),
    annotations: new Map()
  }
}

/**
 * A flowchart.js source as a Mermaid `flowchart`, or null when flowchart.js could not have drawn it.
 *
 * Read as its `parse` reads it, quirks included, and drawn as its `drawSVG` walks it: from the first
 * symbol any flow line names, along `yes` and `no` out of a condition, `path1` to `path3` out of a
 * parallel and `next` out of anything else, so a symbol nothing reaches is not drawn. Keys are taken
 * exactly as written — `st -> e` names a symbol `st ` that `st=>start` did not define, and failed in
 * HedgeDoc for it — and every symbol gets an id of its own here, since a key such as `end` is Mermaid
 * syntax.
 *
 * Not carried over, as a Mermaid flowchart has nothing to say it with: the side an arrow leaves a box
 * from (`cond(no, right)`), the line styles (`@>`), links and callbacks on a symbol, and flowstates.
 * The one deliberate difference from what HedgeDoc drew: flowchart.js silently drops an arrow back
 * into the start symbol, which is here drawn as written.
 */
export function flowchartToMermaid(source: string): string | null {
  const symbols = new Map<string, FlowSymbol>()
  let start: FlowSymbol | undefined

  for (const raw of flowLines(source.replaceAll('\r', '').trim())) {
    const line = raw.trim()
    if (line.includes('=>')) {
      const symbol = flowDefinition(line)
      symbols.set(symbol.key, symbol)
    } else if (line.includes('->')) {
      const segments = line.split('->')
      for (const [index, segment] of segments.entries()) {
        const { key, path, annotation } = flowSegment(segment)
        const symbol = symbols.get(key)
        start ??= symbol
        if (index + 1 === segments.length) {
          break
        }
        // -> flowchart.js sets a property on the symbol here, and throws on one never defined
        if (!symbol) {
          return null
        }
        symbol.paths.set(path, symbols.get(flowSegment(segments[index + 1]!).key))
        if (annotation) {
          symbol.annotations.set(path, annotation)
        }
      }
    }
  }
  if (!start) {
    return null
  }

  // -> Walked as `drawSVG` walks it, each arrow before what lies past it, which is also the order
  //    Mermaid is handed them in: it places what it is told about first
  const ids = new Map<FlowSymbol, string>()
  const links: { from: FlowSymbol; path: string; to: FlowSymbol }[] = []
  const visit = (symbol: FlowSymbol): boolean => {
    // -> A type flowchart.js does not know is drawn as an error there
    if (!FLOW_SHAPES[symbol.type]) {
      return false
    }
    ids.set(symbol, `n${ids.size + 1}`)
    for (const path of flowPathsOf(symbol.type)) {
      const target = symbol.paths.get(path)
      if (!target) {
        continue
      }
      links.push({ from: symbol, path, to: target })
      if (!ids.has(target) && !visit(target)) {
        return false
      }
    }
    return true
  }
  if (!visit(start)) {
    return null
  }

  const lines = ['flowchart TB']
  for (const [symbol, id] of ids) {
    const [open, close] = FLOW_SHAPES[symbol.type]!
    lines.push(`  ${id}${open}"${mermaidText(symbol.text) || ' '}"${close}`)
  }
  for (const { from, path, to } of links) {
    const label = from.annotations.get(path) ?? (from.type === 'condition' ? path : '')
    lines.push(`  ${ids.get(from)} -->${label ? `|"${mermaidText(label)}"|` : ''} ${ids.get(to)}`)
  }
  return lines.join('\n')
}

/**
 * One step of a flow line — `op`, `cond(yes)`, `cond(no, right)`, `para(path1, bottom)`,
 * `cond(yes@Label)` — as the symbol it names, the path it leaves by and that path's label.
 *
 * A bare direction, `op(right)`, is the `next` path leaving that way, and `true` and `false` stand for
 * `yes` and `no`. The key is everything before the parenthesis, untrimmed, as flowchart.js looks it up.
 */
function flowSegment(segment: string): { key: string; path: string; annotation: string } {
  const open = segment.indexOf('(')
  const close = segment.indexOf(')')
  if (open < 0 || close < 0) {
    return { key: segment, path: 'next', annotation: '' }
  }
  const inner = segment.substring(open + 1, close)
  const [first, ...rest] = inner.split(',')
  const [named, ...annotation] = first!.split('@')
  let path = named!.trim()
  if (path === 'true') {
    path = 'yes'
  } else if (path === 'false') {
    path = 'no'
  }
  if (rest.length === 0 && path !== 'yes' && path !== 'no') {
    path = 'next'
  }
  return { key: segment.substring(0, open), path, annotation: annotation.join('@').trim() }
}

// ----------------------------------------------------------------------------
// EMBEDS
// ----------------------------------------------------------------------------

/**
 * The two HedgeDoc embeds this wiki has a block for, as HedgeDoc's markdown-it-regexp rules match
 * them: `{%youtube <id> %}` with an id of exactly 11 characters, and `{%pdf <address> %}` with the
 * address running to the first `%}`. Kept to one line, which is where they are written.
 */
const EMBED = /\{%(?:youtube[ \t]*([\w-]{11})|pdf[ \t]*([^\n]*?))[ \t]*%\}/g

/** The line a GFM table's header is separated from its rows by, which is what makes it a table. */
const TABLE_DELIMITER =
  /^[ \t]*(?:>[ \t]*)*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/

/**
 * What a line opens with that every line split off it has to carry too: the blockquote markers, the
 * indentation, and a list item's marker — which the lines after it carry as spaces, so that they stay
 * in the item.
 */
const LINE_LEAD = /^(?:[ \t]*>)*[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?/

interface Embed {
  start: number
  end: number
  /** The block's opening line. */
  block: string
  /** The video's or the document's address, which is what a table cell gets instead. */
  address: string
}

/**
 * Every `{%youtube %}` and `{%pdf %}` in a note turned into a `block-youtube` or a `block-pdf`.
 *
 * In HedgeDoc both are inline: they are drawn wherever they stand in a line of text, a list item or a
 * quote included. A block stands on lines of its own, so the line is split around each one — the text
 * before it, the block, the text after it — and every line split off keeps the quote markers and the
 * indentation of the one it came from, which keeps the block in the list item or the quote. A table
 * cell cannot hold a block at all, so there the embed becomes a link to what it showed.
 *
 * Skipped where HedgeDoc never saw one: inside a fenced code block, inside a code span, and after a
 * backslash. A `{%pdf %}` whose address is not http(s) HedgeDoc showed as written, and so is it left.
 */
function convertHedgedocEmbeds(source: string): string {
  if (!source.includes('{%')) {
    return source
  }
  const lines = source.split('\n')
  const fenced = fencedLines(lines)
  const rows = tableRows(lines, fenced)
  const converted: string[] = []
  for (const [index, line] of lines.entries()) {
    const embeds = fenced.has(index) || !line.includes('{%') ? [] : embedsIn(line)
    if (embeds.length === 0) {
      converted.push(line)
    } else if (rows.has(index)) {
      converted.push(
        embeds.reduceRight(
          (text, embed) =>
            `${text.slice(0, embed.start)}<${embed.address}>${text.slice(embed.end)}`,
          line
        )
      )
    } else {
      converted.push(...splitAround(line, embeds))
    }
  }
  return converted.join('\n')
}

/** The embeds in one line that HedgeDoc would have drawn. */
function embedsIn(line: string): Embed[] {
  const spans = codeSpans(line)
  const embeds: Embed[] = []
  for (const match of line.matchAll(EMBED)) {
    const start = match.index
    const end = start + match[0].length
    const before = line.slice(0, start)
    // -> `\{` is an escaped brace, and an even run of backslashes is escaped backslashes
    const backslashes = before.length - before.replace(/\\+$/, '').length
    if (backslashes % 2 === 1 || spans.some(([from, to]) => start < to && end > from)) {
      continue
    }
    if (match[1]) {
      const address = `https://www.youtube.com/watch?v=${match[1]}`
      embeds.push({ start, end, address, block: `::block-youtube{url="${address}"}` })
      continue
    }
    // -> HedgeDoc's `isValidURL`. The address is written as the URL parser gives it back, which has
    //    percent-encoded any `"` that would otherwise end the prop
    let address: string
    try {
      const url = new URL(match[2]!)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        continue
      }
      address = url.href
    } catch {
      continue
    }
    embeds.push({ start, end, address, block: `::block-pdf{src="${address}"}` })
  }
  return embeds
}

/** Where a line's code spans are, as `[start, end)` — a backtick run up to the next one as long. */
function codeSpans(line: string): [number, number][] {
  const runs = [...line.matchAll(/`+/g)]
  const spans: [number, number][] = []
  for (let index = 0; index < runs.length; index++) {
    const open = runs[index]!
    const close = runs.findIndex((run, other) => other > index && run[0].length === open[0].length)
    if (close < 0) {
      continue
    }
    spans.push([open.index, runs[close]!.index + runs[close]![0].length])
    index = close
  }
  return spans
}

/** The lines of a note that are rows of a table: a paragraph holding a delimiter line, from its header. */
function tableRows(lines: string[], fenced: Set<number>): Set<number> {
  const rows = new Set<number>()
  let runStart = 0
  for (let index = 0; index <= lines.length; index++) {
    if (index < lines.length && !fenced.has(index) && lines[index]!.trim()) {
      continue
    }
    for (let line = runStart + 1; line < index; line++) {
      if (lines[line]!.includes('|') && TABLE_DELIMITER.test(lines[line]!)) {
        for (let row = line - 1; row < index; row++) {
          rows.add(row)
        }
        break
      }
    }
    runStart = index + 1
  }
  return rows
}

/**
 * A line as the text and the blocks it holds, each on a line of its own. The first line keeps the
 * line's lead as it was, so that a list item whose text was only the embed opens on the block; the
 * rest carry it with the list marker as spaces. A heading left with no text is dropped.
 */
function splitAround(line: string, embeds: Embed[]): string[] {
  const lead = LINE_LEAD.exec(line)![0]
  const continuation = lead.replace(/(?:[-+*]|\d{1,9}[.)])(?=[ \t]+$)/, (marker) =>
    ' '.repeat(marker.length)
  )
  const result: string[] = []
  const emit = (text: string) => {
    result.push(`${result.length === 0 ? lead : continuation}${text}`)
  }
  const first = line.slice(lead.length, embeds[0]!.start).trim()
  if (first && !/^#{1,6}$/.test(first)) {
    emit(first)
  }
  for (const [index, embed] of embeds.entries()) {
    emit(embed.block)
    // -> Closed, always: an open block takes whatever follows it as its content
    emit('::')
    const after = line.slice(embed.end, embeds[index + 1]?.start ?? line.length).trim()
    if (after) {
      emit(after)
    }
  }
  return result
}
