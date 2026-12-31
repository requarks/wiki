import * as cheerio from 'cheerio'
import { isValidTag } from './tags.ts'

/**
 * Check and Fix Content: what each fix does to a page, as pure functions of its source and tags.
 *
 * The admin area's utility drives the run (see `models/contentFixes.ts`), but what a fix MEANS is
 * decided here and only here: the browser is handed the result to render, and the save that follows
 * works it out again from the page as it stands rather than taking the browser's word for it. So the
 * same source must always come out the same — nothing here may depend on anything but its input.
 *
 * Every fix but the tags brings over something Wiki.js 2.x wrote with a CSS class, a fence or a
 * renderer of its own, and which 3.x writes as a block or as syntax: the admonition, the tabset, math
 * and the diagram languages. Each leaves alone whatever it does not recognise, since a page that is
 * not converted can still be converted by hand, and one that is converted wrongly has lost something.
 */

/**
 * The fixes a run may apply, in the order they are applied. Everything that makes a block comes before
 * `tabsets`, which fences each tab longer than any block inside it and so has to see them all.
 */
export const CONTENT_FIXES = [
  'tags',
  'drawio',
  'katex',
  'kroki',
  'mermaid',
  'plantuml',
  'admonitions',
  'tabsets'
] as const

export type ContentFix = (typeof CONTENT_FIXES)[number]

/** The fixes that rewrite the source, and so apply only to a page whose source is markdown. */
const SOURCE_FIXES = new Set<ContentFix>(CONTENT_FIXES.filter((fix) => fix !== 'tags'))

/** The editors whose source is markdown, which the source fixes read and write. */
const MARKDOWN_EDITORS = new Set(['markdown', 'visual'])

/** Whether a fix applies to a page of this editor at all. Tags apply to every page. */
export function fixAppliesTo(fix: ContentFix, editor: string): boolean {
  return !SOURCE_FIXES.has(fix) || MARKDOWN_EDITORS.has(editor)
}

/** A page as the fixes read it. */
export interface FixablePage {
  editor: string
  content: string
  tags: string[]
}

/** What the fixes made of a page. `applied` is empty when none of them changed anything. */
export interface FixResult {
  content: string
  tags: string[]
  applied: ContentFix[]
}

/**
 * Apply the selected fixes to a page, each one in `CONTENT_FIXES` order.
 *
 * A fix is reported as applied only when it changed something, which is what the page's reason for
 * change lists — a page that already had kebab-case tags was not "normalized".
 */
export function applyContentFixes(page: FixablePage, fixes: ContentFix[]): FixResult {
  const selected = new Set(fixes)
  let content = page.content
  let tags = page.tags
  const applied: ContentFix[] = []
  for (const fix of CONTENT_FIXES) {
    if (!selected.has(fix) || !fixAppliesTo(fix, page.editor)) {
      continue
    }
    if (fix === 'tags') {
      const next = normalizeTags(tags)
      if (next.length !== tags.length || next.some((tag, idx) => tag !== tags[idx])) {
        tags = next
        applied.push(fix)
      }
      continue
    }
    const next = SOURCE_CONVERTERS[fix](content)
    if (next !== content) {
      content = next
      applied.push(fix)
    }
  }
  return { content, tags, applied }
}

/** What each fix that rewrites the source does to it. */
const SOURCE_CONVERTERS: Record<Exclude<ContentFix, 'tags'>, (source: string) => string> = {
  drawio: convertDrawio,
  katex: convertMath,
  kroki: convertKroki,
  mermaid: convertMermaid,
  plantuml: convertPlantuml,
  admonitions: convertAdmonitions,
  tabsets: convertTabsets
}

// ----------------------------------------------------------------------------
// TAGS
// ----------------------------------------------------------------------------

/**
 * A tag in kebab-case: lowercase, with every run of anything that is not a letter, a number or a
 * combining mark made one hyphen, and none at either end — `Getting Started` and `getting_started`
 * both become `getting-started`, and `Node.js` becomes `node-js`.
 *
 * Words run together are left together: `JavaScript` is `javascript`, not `java-script`. Splitting on
 * a change of case would take `OAuth` and `iOS` apart, and a tag is a name rather than an identifier.
 * Lowercasing loses nothing a page rule could see, since rules compare tags case-insensitively.
 *
 * @returns The tag, or an empty string when there is nothing left of it (`!!!`)
 */
export function normalizeTag(tag: string): string {
  return tag
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

/** A page's tags in kebab-case, in the order they were in, without the duplicates that makes. */
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const tag of tags) {
    const next = normalizeTag(tag)
    if (next && isValidTag(next) && !seen.has(next)) {
      seen.add(next)
      out.push(next)
    }
  }
  return out
}

// ----------------------------------------------------------------------------
// FENCES
// ----------------------------------------------------------------------------

/** A fenced code block, by its line numbers (0-based, both fence lines included). */
export interface Fence {
  start: number
  end: number
  indent: string
  marker: string
  info: string
  /** False for a fence that runs to the end of the document for want of a closing line */
  closed: boolean
}

const FENCE_OPENING = /^(\s*)(`{3,}|~{3,})(.*)$/
const FENCE_CLOSING = /^\s*(`{3,}|~{3,})\s*$/

/**
 * Every fenced code block in a source. Nothing a fix looks for counts inside one — a `{.tabset}` in a
 * code sample is an example of the syntax, not a use of it — so each fix asks this first.
 *
 * Any indentation is allowed, which is looser than CommonMark at the top level and what a fence inside
 * a list item needs. A fence never closed runs to the end of the document, as it renders.
 */
export function findFences(lines: string[]): Fence[] {
  const fences: Fence[] = []
  let open: { start: number; indent: string; marker: string; info: string } | null = null
  for (const [idx, line] of lines.entries()) {
    if (!open) {
      const m = FENCE_OPENING.exec(line)
      // -> A backtick fence's info string may not hold a backtick, which is what makes ``` `x` ``` code
      if (m && !(m[2]![0] === '`' && m[3]!.includes('`'))) {
        open = { start: idx, indent: m[1]!, marker: m[2]!, info: m[3]!.trim() }
      }
      continue
    }
    const m = FENCE_CLOSING.exec(line)
    if (m && m[1]![0] === open.marker[0] && m[1]!.length >= open.marker.length) {
      fences.push({ ...open, end: idx, closed: true })
      open = null
    }
  }
  if (open) {
    fences.push({ ...open, end: lines.length - 1, closed: false })
  }
  return fences
}

/** The first word of a fence's info string, which names its language. */
function fenceLanguage(fence: Fence): string {
  return fence.info.split(/\s+/, 1)[0]!.toLowerCase()
}

/** A line opening a component, `::block-x` or `:::block-x`: what decides how a block holding it is fenced. */
const COMPONENT_OPENING = /^\s*(:{2,})[a-z]/i

/**
 * Whether a fence is already the body of a block — `::block-diagram` on the line above it, as 3.x
 * writes one. Which is what keeps a fix from wrapping a block it made, or one an author wrote, again.
 */
function isBlockBody(lines: string[], fence: Fence): boolean {
  return fence.start > 0 && COMPONENT_OPENING.test(lines[fence.start - 1]!)
}

/**
 * A fence 2.x read as a diagram of its own: three backticks and the language, exactly, since its
 * renderers matched the opening line against ```` ```plantuml ```` and ```` ```kroki ```` as strings.
 * One never closed is left alone, as there is no telling where its source was meant to end.
 */
function isLegacyDiagramFence(lines: string[], fence: Fence, language: string): boolean {
  return (
    fence.closed &&
    fence.marker === '```' &&
    fenceLanguage(fence) === language &&
    !isBlockBody(lines, fence)
  )
}

/** A value as an MDC attribute, which has no escape for a double quote. */
function attributeValue(text: string): string {
  return text.replaceAll('"', "'")
}

/** A run of backticks longer than any in the text, to fence it with. */
export function backtickFenceFor(lines: string[]): string {
  const longest = Math.max(
    2,
    ...lines.flatMap((line) => (line.match(/`+/g) ?? []).map((run) => run.length))
  )
  return '`'.repeat(longest + 1)
}

/** The lines inside a fenced code block, fence lines included. */
export function fencedLines(lines: string[]): Set<number> {
  const inside = new Set<number>()
  for (const fence of findFences(lines)) {
    for (let idx = fence.start; idx <= fence.end; idx++) {
      inside.add(idx)
    }
  }
  return inside
}

// ----------------------------------------------------------------------------
// DRAW.IO
// ----------------------------------------------------------------------------

/** What base64 is made of, once the line breaks it was wrapped with are gone. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/**
 * The draw.io document a 2.x diagram fence holds, or null when it holds nothing recognisable.
 *
 * 2.x stored the SVG draw.io exported, base64-encoded, and rendered it by decoding it into the page.
 * That export carries the editable drawing in its `content` attribute, which is the part worth keeping:
 * `block-drawio` draws from the XML and the picture is only what it looked like when it was saved. A
 * fence that decodes straight to the XML is taken as it is.
 */
export function decodeDiagram(encoded: string): string | null {
  const compact = encoded.replace(/\s+/g, '')
  if (!compact || !BASE64.test(compact)) {
    return null
  }
  const decoded = Buffer.from(compact, 'base64').toString('utf8').trim()
  if (/^(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<svg\b/i.test(decoded)) {
    const $ = cheerio.load(decoded, { xml: true })
    const content = ($('svg').first().attr('content') ?? '').trim()
    return /^<mxfile\b/.test(content) ? content : null
  }
  return /^(?:<\?xml[^>]*>\s*)?<(?:mxfile|mxGraphModel)\b/.test(decoded) ? decoded : null
}

/**
 * Every ```` ```diagram ```` fence — 2.x's draw.io — turned into a `block-drawio` holding the drawing as
 * XML.
 *
 * The block keeps the fence's indentation, so a diagram inside a list item stays in it. A fence whose
 * content will not decode is left as it was.
 */
export function convertDrawio(source: string): string {
  const lines = source.split('\n')
  const fences = findFences(lines).filter((fence) => fence.info.toLowerCase() === 'diagram')
  // -> From the bottom up, so that each replacement leaves the line numbers above it as they were
  for (const fence of fences.reverse()) {
    const xml = decodeDiagram(lines.slice(fence.start + 1, fence.end).join('\n'))
    if (xml === null) {
      continue
    }
    // -> Longer than any run of backticks in the drawing, which would otherwise close it early
    const marker = backtickFenceFor([xml])
    const block = ['::block-drawio', `${marker}xml`, ...xml.split(/\r?\n/), marker, '::'].map(
      (line) => (line ? `${fence.indent}${line}` : line)
    )
    lines.splice(fence.start, fence.end - fence.start + 1, ...block)
  }
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// MATH (KATEX)
// ----------------------------------------------------------------------------

/** A line opening a 2.x display formula, `$$` first on it. */
const MATH_BLOCK_OPENING = /^(\s*)\$\$(.*)$/

/** The ASCII punctuation a backslash escapes in markdown, which is what `\$` is. */
const ESCAPABLE = /[!-/:-@[-`{-~]/

/**
 * Every 2.x formula turned into the form 3.x draws: `$$ … $$` into a `block-katex` around a ```` ```latex ````
 * fence, and `$…$` into `` $`…`$ ``, which 3.x reads as inline math.
 *
 * What counts as a formula is what 2.x's KaTeX renderer counted, so that a page converted shows math
 * exactly where it used to. A display formula opens on a line starting with `$$` and closes at the end
 * of the first line ending with `$$` — the same line, or a later one; one never closed is left as it
 * is. Inline, a `$` opens when it is not followed by a space, and closes at the next `$` that is not
 * escaped, has no space before it and no digit after it — which is what leaves `$5 and $10` as text.
 * Inside a code span or a fence nothing is math.
 *
 * A `$` already followed by a backtick is taken as 3.x's own inline form and left alone, so running the
 * fix again over a page it has converted changes nothing.
 */
export function convertMath(source: string): string {
  const lines = convertMathBlocks(source.split('\n'))
  const fenced = fencedLines(lines)
  return lines
    .map((line, idx) =>
      fenced.has(idx) || COMPONENT_OPENING.test(line) ? line : convertInlineMath(line)
    )
    .join('\n')
}

function convertMathBlocks(lines: string[]): string[] {
  const fenced = fencedLines(lines)
  const ends = mathBlockEnds(lines, fenced)
  const out: string[] = []
  for (let idx = 0; idx < lines.length; idx++) {
    const opening = fenced.has(idx) ? null : MATH_BLOCK_OPENING.exec(lines[idx]!)
    const formula = opening
      ? mathBlockAt(lines, idx, opening[1]!, opening[2]!, ends[idx] ?? null)
      : null
    if (!formula) {
      out.push(lines[idx]!)
      continue
    }
    const indent = opening![1]!
    const marker = backtickFenceFor(formula.body)
    out.push(
      ...['::block-katex', `${marker}latex`, ...formula.body, marker, '::'].map((line) =>
        line ? `${indent}${line}` : line
      )
    )
    idx = formula.end
  }
  return out
}

/**
 * For each line, the one a formula opening on it and not closing there would end at: the first after it
 * ending with `$$`. Null when there is none, or when a fence or a line indented less than it (the end of
 * the list item it sits in) comes first.
 *
 * Worked out for every line at once, from the last up. Looked for from each opening in turn, a page of
 * nothing but openings has every one of them read the whole rest of the page.
 */
function mathBlockEnds(lines: string[], fenced: Set<number>): Array<number | null> {
  const ends: Array<number | null> = Array.from({ length: lines.length }, () => null)
  // -> The lines below that are each indented less than the one before it here, the nearest last
  const outer: { idx: number; indent: number }[] = []
  let close = Infinity
  let fence = Infinity
  for (let idx = lines.length - 1; idx >= 0; idx--) {
    const line = lines[idx]!
    const trimmed = line.trim()
    const indent = line.length - line.trimStart().length
    if (trimmed) {
      while (outer.length > 0 && outer.at(-1)!.indent >= indent) {
        outer.pop()
      }
      if (close < fence && close < (outer.at(-1)?.idx ?? Infinity)) {
        ends[idx] = close
      }
      outer.push({ idx, indent })
    }
    if (fenced.has(idx)) {
      fence = idx
    } else if (trimmed.endsWith('$$')) {
      close = idx
    }
  }
  return ends
}

/**
 * The formula opening at a `$$` line, as 2.x's block rule reads it: what follows the `$$`, every line
 * after it, and what precedes the `$$` its last line ends with. Null when it never closes, or when it
 * holds nothing.
 *
 * @param closing Where it ends when that is not on its own line. See {@link mathBlockEnds}.
 */
function mathBlockAt(
  lines: string[],
  start: number,
  indent: string,
  firstLine: string,
  closing: number | null
): { body: string[]; end: number } | null {
  const leading = new RegExp(`^[ \\t]{0,${indent.length}}`)
  let body: string[]
  let end = start
  if (firstLine.trim().endsWith('$$')) {
    body = [firstLine.trim().slice(0, -2)]
  } else {
    if (closing === null) {
      return null
    }
    end = closing
    body = firstLine.trim() ? [firstLine.trim()] : []
    for (const line of lines.slice(start + 1, end)) {
      body.push(line.replace(leading, ''))
    }
    const last = lines[end]!.trim().slice(0, -2)
    if (last.trim()) {
      body.push(last)
    }
  }
  body = trimBlankLines(body.map((line) => line.trimEnd()))
  return body.length > 0 ? { body, end } : null
}

/** A line's 2.x inline formulas, `$x^2$`, written as 3.x's `` $`x^2`$ ``. */
export function convertInlineMath(line: string): string {
  let out = ''
  let pos = 0
  while (pos < line.length) {
    const ch = line[pos]!
    // -> An escaped character is text, `\$` included
    if (ch === '\\' && ESCAPABLE.test(line[pos + 1] ?? '')) {
      out += line.slice(pos, pos + 2)
      pos += 2
      continue
    }
    // -> A code span is copied whole; a run of backticks with no match is text
    if (ch === '`') {
      let run = pos
      while (line[run] === '`') {
        run++
      }
      const close = closingBacktickRun(line, run, run - pos)
      const to = close < 0 ? run : close + (run - pos)
      out += line.slice(pos, to)
      pos = to
      continue
    }
    if (ch !== '$') {
      out += ch
      pos++
      continue
    }
    const next = line[pos + 1]
    if (next === undefined || next === ' ' || next === '\t' || next === '`') {
      out += '$'
      pos++
      continue
    }
    const close = closingDollar(line, pos + 1)
    if (close < 0) {
      out += '$'
      pos++
      continue
    }
    if (close === pos + 1) {
      out += '$$'
      pos += 2
      continue
    }
    const before = line[close - 1]!
    const after = line[close + 1] ?? ''
    if (before === ' ' || before === '\t' || /[0-9]/.test(after)) {
      out += '$'
      pos++
      continue
    }
    out += inlineMath(line.slice(pos + 1, close))
    pos = close + 1
  }
  return out
}

/** Where a code span opened by `length` backticks closes: the next run of exactly that many. */
function closingBacktickRun(line: string, from: number, length: number): number {
  let pos = from
  while (pos < line.length) {
    if (line[pos] !== '`') {
      pos++
      continue
    }
    const runStart = pos
    while (line[pos] === '`') {
      pos++
    }
    if (pos - runStart === length) {
      return runStart
    }
  }
  return -1
}

/** The next `$` that an even number of backslashes (none included) stands before. */
function closingDollar(line: string, from: number): number {
  let match = from
  for (;;) {
    match = line.indexOf('$', match)
    if (match < 0) {
      return -1
    }
    let backslash = match - 1
    while (line[backslash] === '\\') {
      backslash--
    }
    if ((match - backslash) % 2 === 1) {
      return match
    }
    match++
  }
}

/**
 * A formula in 3.x's inline form, fenced with one backtick more than the longest run in it, and with a
 * space either side when it starts or ends with one — the code span rules the form follows.
 */
function inlineMath(tex: string): string {
  const longest = Math.max(0, ...(tex.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = '`'.repeat(longest + 1)
  const pad = tex.startsWith('`') || tex.endsWith('`') ? ' ' : ''
  return `$${ticks}${pad}${tex}${pad}${ticks}$`
}

// ----------------------------------------------------------------------------
// KROKI
// ----------------------------------------------------------------------------

/**
 * The languages `block-kroki` draws — its `TYPES`, which a block in `blocks/` cannot share with the
 * backend. A type it does not know it draws as Graphviz instead, so a fence naming one is left alone
 * rather than turned into a block that draws the wrong thing.
 */
const KROKI_TYPES = new Set([
  'actdiag',
  'blockdiag',
  'bpmn',
  'bytefield',
  'c4plantuml',
  'd2',
  'dbml',
  'ditaa',
  'erd',
  'excalidraw',
  'graphviz',
  'mermaid',
  'nomnoml',
  'nwdiag',
  'packetdiag',
  'pikchr',
  'plantuml',
  'rackdiag',
  'seqdiag',
  'structurizr',
  'svgbob',
  'symbolator',
  'tikz',
  'umlet',
  'vega',
  'vegalite',
  'wavedrom',
  'wireviz'
])

/** Other names Kroki answers to for one of those. */
const KROKI_ALIASES: Record<string, string> = { dot: 'graphviz' }

/**
 * Every 2.x Kroki diagram turned into a `block-kroki`.
 *
 * 2.x named the language on the first line inside the fence and drew the rest, where 3.x names it as
 * the block's `type`:
 *
 *     ```kroki
 *     graphviz
 *     digraph G { Hello -> World }
 *     ```
 *
 * becomes
 *
 *     ::block-kroki{type="graphviz"}
 *     ```kroki
 *     digraph G { Hello -> World }
 *     ```
 *     ::
 *
 * Anything after `kroki` on the opening line was the picture's alt text, and is kept as its caption.
 */
export function convertKroki(source: string): string {
  const lines = source.split('\n')
  const fences = findFences(lines).filter((fence) => isLegacyDiagramFence(lines, fence, 'kroki'))
  // -> From the bottom up, for the reason `convertDrawio` gives
  for (const fence of fences.reverse()) {
    const named = (lines[fence.start + 1] ?? '').trim().toLowerCase()
    const type = KROKI_ALIASES[named] ?? named
    const body = lines.slice(fence.start + 2, fence.end)
    if (
      !KROKI_TYPES.has(type) ||
      fence.start + 1 >= fence.end ||
      !body.some((line) => line.trim())
    ) {
      continue
    }
    const props = [`type="${type}"`, ...captionProp(fence, 'kroki')].join(' ')
    lines.splice(
      fence.start,
      fence.end - fence.start + 1,
      `${fence.indent}::block-kroki{${props}}`,
      `${fence.indent}\`\`\`kroki`,
      ...body,
      lines[fence.end]!,
      `${fence.indent}::`
    )
  }
  return lines.join('\n')
}

/** The alt text 2.x read off a diagram fence's opening line, as a `caption` prop, when there is one. */
function captionProp(fence: Fence, language: string): string[] {
  const caption = fence.info.slice(language.length).trim()
  return caption ? [`caption="${attributeValue(caption)}"`] : []
}

// ----------------------------------------------------------------------------
// MERMAID
// ----------------------------------------------------------------------------

/**
 * Every ```` ```mermaid ```` fence turned into a `block-diagram`. 2.x drew any code block in that
 * language as a diagram, and 3.x draws one only inside the block, so the fence itself is kept as it is
 * and the block put around it. A fence already inside a block is left alone.
 */
export function convertMermaid(source: string): string {
  const lines = source.split('\n')
  const fences = findFences(lines).filter(
    (fence) => fence.closed && fenceLanguage(fence) === 'mermaid' && !isBlockBody(lines, fence)
  )
  // -> From the bottom up, for the reason `convertDrawio` gives
  for (const fence of fences.reverse()) {
    lines.splice(fence.end + 1, 0, `${fence.indent}::`)
    lines.splice(fence.start, 0, `${fence.indent}::block-diagram`)
  }
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// PLANTUML
// ----------------------------------------------------------------------------

/**
 * Every 2.x ```` ```plantuml ```` fence turned into a `block-plantuml`.
 *
 * 2.x wrapped the source in `@startuml` and `@enduml` before drawing it, so it was written without
 * them; `block-plantuml` draws the source as it stands, which is what lets it draw a `@startmindmap`.
 * So a source that does not open with an `@start…` line of its own is given the pair 2.x supplied.
 * Anything after `plantuml` on the opening line was the picture's alt text, and is kept as its caption.
 */
export function convertPlantuml(source: string): string {
  const lines = source.split('\n')
  const fences = findFences(lines).filter((fence) => isLegacyDiagramFence(lines, fence, 'plantuml'))
  // -> From the bottom up, for the reason `convertDrawio` gives
  for (const fence of fences.reverse()) {
    const body = lines.slice(fence.start + 1, fence.end)
    if (!body.some((line) => line.trim())) {
      continue
    }
    const wrapped = body
      .find((line) => line.trim())!
      .trim()
      .startsWith('@start')
      ? body
      : [`${fence.indent}@startuml`, ...body, `${fence.indent}@enduml`]
    const props = captionProp(fence, 'plantuml')
    lines.splice(
      fence.start,
      fence.end - fence.start + 1,
      `${fence.indent}::block-plantuml${props.length > 0 ? `{${props.join(' ')}}` : ''}`,
      `${fence.indent}\`\`\`plantuml`,
      ...wrapped,
      lines[fence.end]!,
      `${fence.indent}::`
    )
  }
  return lines.join('\n')
}

// ----------------------------------------------------------------------------
// ADMONITIONS
// ----------------------------------------------------------------------------

/**
 * The 2.x admonition classes, and the alert marker each is written as in 3.x — the same pairs as
 * `KINDS` in the frontend's `renderers/modules/github-alerts.js`, which draws the marker with the class.
 */
const ADMONITION_MARKERS: Record<string, string> = {
  'is-info': 'NOTE',
  'is-success': 'TIP',
  'is-important': 'IMPORTANT',
  'is-warning': 'WARNING',
  'is-danger': 'CAUTION'
}

/** A line holding nothing but an attribute list: `{.is-info}`. */
const ATTRIBUTE_LINE = /^(\s*)\{([^{}]*)\}\s*$/

/** An alert marker opening a quote already, `[!NOTE]`. */
const ALERT_MARKER = /^\s*>\s*\[![a-z]+\]/i

/**
 * Every 2.x admonition turned into a GitHub-style alert.
 *
 * 2.x wrote one as a blockquote with its class on the line after it:
 *
 *     > Back up the database first.
 *     {.is-warning}
 *
 * and 3.x writes the kind as the quote's first line:
 *
 *     > [!WARNING]
 *     > Back up the database first.
 *
 * Any other attribute on that line is kept, on a line of its own as before. A quote that already
 * opens with a marker only loses the class, which by then says nothing the marker does not.
 */
export function convertAdmonitions(source: string): string {
  const lines = source.split('\n')
  const fenced = fencedLines(lines)
  // -> From the bottom up, for the reason `convertDrawio` gives
  for (let idx = lines.length - 1; idx > 0; idx--) {
    if (fenced.has(idx)) {
      continue
    }
    const attrs = ATTRIBUTE_LINE.exec(lines[idx]!)
    if (!attrs) {
      continue
    }
    const indent = attrs[1]!
    const tokens = attrs[2]!.trim().split(/\s+/)
    const kindIdx = tokens.findIndex(
      (token) => ADMONITION_MARKERS[token.slice(1)] && token[0] === '.'
    )
    const quoteLine = new RegExp(`^${escapeRegExp(indent)}>`)
    if (kindIdx < 0 || !quoteLine.test(lines[idx - 1]!) || fenced.has(idx - 1)) {
      continue
    }
    const marker = ADMONITION_MARKERS[tokens[kindIdx]!.slice(1)]!
    let first = idx - 1
    while (first > 0 && quoteLine.test(lines[first - 1]!) && !fenced.has(first - 1)) {
      first--
    }

    const rest = tokens.filter((_token, tokenIdx) => tokenIdx !== kindIdx)
    if (rest.length > 0) {
      lines[idx] = `${indent}{${rest.join(' ')}}`
    } else {
      lines.splice(idx, 1)
    }
    if (!ALERT_MARKER.test(lines[first]!)) {
      lines.splice(first, 0, `${indent}> [!${marker}]`)
    }
    idx = first
  }
  return lines.join('\n')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ----------------------------------------------------------------------------
// TABSETS
// ----------------------------------------------------------------------------

/** An ATX heading, with any trailing hashes and attribute list taken off its text. */
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/

/** The attribute list a heading may end with. */
const HEADING_ATTRIBUTES = /[ \t]*\{([^{}]*)\}[ \t]*$/

interface Heading {
  level: number
  text: string
  classes: string[]
}

function headingAt(line: string): Heading | null {
  const m = HEADING.exec(line)
  if (!m) {
    return null
  }
  let text = (m[2] ?? '').replace(/[ \t]+#+$/, '')
  let classes: string[] = []
  const attrs = HEADING_ATTRIBUTES.exec(text)
  if (attrs) {
    classes = attrs[1]!
      .trim()
      .split(/\s+/)
      .filter((token) => token.startsWith('.'))
      .map((token) => token.slice(1))
    text = text.slice(0, attrs.index)
  }
  return { level: m[1]!.length, text: text.trim(), classes }
}

/** Blank lines off both ends of a run of lines. */
function trimBlankLines(lines: string[]): string[] {
  let start = 0
  let end = lines.length
  while (start < end && !lines[start]!.trim()) {
    start++
  }
  while (end > start && !lines[end - 1]!.trim()) {
    end--
  }
  return lines.slice(start, end)
}

/**
 * Every 2.x tabset turned into `block-tabs`.
 *
 * 2.x made a tabset of a heading carrying `{.tabset}`: each heading one level below it became a tab,
 * labelled with its text, holding what followed it up to the next, and the set ended at the next
 * heading as high as the tabset's own. The tabset's heading itself was never shown — the tabs took its
 * place — so it is dropped here too. What sat between it and the first tab was dropped by 2.x as well;
 * that is kept, ahead of the tabs, rather than lost.
 *
 *     # Install {.tabset}
 *     ## npm
 *     npm install
 *
 * becomes
 *
 *     :::block-tabs
 *     ::block-tab{label="npm"}
 *     npm install
 *     ::
 *     :::
 *
 * A component's fence has to be longer than that of any component inside it, or the inner one's
 * closing line ends the outer. So a tab holding a block — a converted diagram, another tabset —
 * is fenced longer than that block, and its set longer again.
 *
 * A `{.tabset}` heading with no heading below it to make a tab of is left as it is.
 */
export function convertTabsets(source: string): string {
  return convertTabsetLines(source.split('\n')).join('\n')
}

function convertTabsetLines(lines: string[]): string[] {
  const fenced = fencedLines(lines)
  const headingOf = (idx: number) => (fenced.has(idx) ? null : headingAt(lines[idx]!))

  for (let idx = 0; idx < lines.length; idx++) {
    const heading = headingOf(idx)
    if (!heading?.classes.includes('tabset')) {
      continue
    }
    let end = idx + 1
    while (end < lines.length && !((headingOf(end)?.level ?? 7) <= heading.level)) {
      end++
    }
    const tabStarts: number[] = []
    for (let line = idx + 1; line < end; line++) {
      if (headingOf(line)?.level === heading.level + 1) {
        tabStarts.push(line)
      }
    }
    if (tabStarts.length < 1) {
      continue
    }

    const tabs = tabStarts.map((start, tabIdx) => ({
      label: headingAt(lines[start]!)!.text,
      // -> Converted first, so that a tabset inside a tab is already a block when the fences are counted
      body: trimBlankLines(convertTabsetLines(lines.slice(start + 1, tabStarts[tabIdx + 1] ?? end)))
    }))
    const intro = trimBlankLines(lines.slice(idx + 1, tabStarts[0]))
    const innerFence = (body: string[]) => {
      const bodyFenced = fencedLines(body)
      return Math.max(
        0,
        ...body.map((line, lineIdx) =>
          bodyFenced.has(lineIdx) ? 0 : (COMPONENT_OPENING.exec(line)?.[1]!.length ?? 0)
        )
      )
    }
    const tabFence = ':'.repeat(Math.max(2, ...tabs.map((tab) => innerFence(tab.body) + 1)))
    const setFence = `${tabFence}:`

    const block: string[] = [...(intro.length > 0 ? [...intro, ''] : []), `${setFence}block-tabs`]
    for (const [tabIdx, tab] of tabs.entries()) {
      if (tabIdx > 0) {
        block.push('')
      }
      block.push(
        `${tabFence}block-tab{label="${attributeValue(tab.label)}"}`,
        ...tab.body,
        tabFence
      )
    }
    block.push(setFence)
    // -> A blank line after, unless the document ends there or already has one
    if (end < lines.length && lines[end]!.trim()) {
      block.push('')
    }

    const rest = convertTabsetLines(lines.slice(end))
    return [...lines.slice(0, idx), ...block, ...rest]
  }
  return lines
}
