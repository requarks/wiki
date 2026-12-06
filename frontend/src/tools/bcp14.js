/**
 * BCP 14 keyword analysis, for the BCP 14 checker (`ToolBcp14.vue`).
 *
 * RFC 2119 defines the requirement keywords; RFC 8174 adds that they carry that meaning only in
 * capitals, and gives the boilerplate paragraph that says so. So a lowercase "must" is ordinary
 * English -- not a mistake, only worth knowing about -- and a mixed form ("MUST not") is the one
 * worth a second look. A few forms in capitals look like keywords and are not: "NOT REQUIRED",
 * "MAY NOT", "MUSTN'T".
 */

/** In the order RFC 8174's boilerplate lists them. */
export const KEYWORDS = [
  'MUST',
  'MUST NOT',
  'REQUIRED',
  'SHALL',
  'SHALL NOT',
  'SHOULD',
  'SHOULD NOT',
  'RECOMMENDED',
  'NOT RECOMMENDED',
  'MAY',
  'OPTIONAL'
]

/** RFC 8174, Section 2, verbatim. */
export const BOILERPLATE =
  'The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 [RFC2119] [RFC8174] when, and only when, they appear in all capitals, as shown here.'

// -> The two-word keywords first, so that "MUST NOT" is one occurrence rather than a MUST
const KEYWORD_PATTERN =
  /\b(?:must\s+not|shall\s+not|should\s+not|not\s+recommended|must|required|shall|should|recommended|may|optional)\b/gi

// -> Case-sensitive: only in capitals do these read as a keyword someone meant
const NONSTANDARD_PATTERN =
  /\b(?:NOT\s+REQUIRED|MAY\s+NOT|NOT\s+OPTIONAL|MUSTN['’]T|SHOULDN['’]T|SHAN['’]T)\b/g

/** Quotes straightened, `<bcp14>` tags dropped and whitespace collapsed, for comparing paragraphs. */
function normalize(str) {
  return str
    .replace(/<\/?bcp14>/gi, '')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Where the boilerplate is, and which it is: `rfc8174` (the text as RFC 8174 gives it), `kramdown`
 * (kramdown-rfc's `bcp14-tagged` boilerplate, which writes that text), `modified` (cites RFC 8174
 * but reads differently), `rfc2119` (the older paragraph, without RFC 8174) or `other`.
 *
 * The paragraph runs from "The key words" to the first full stop: it holds none before its end.
 */
export function findBoilerplate(text) {
  const kramdown = /\{::boilerplate\s+bcp14/i.exec(text)
  if (kramdown) {
    return { start: kramdown.index, end: kramdown.index + kramdown[0].length, kind: 'kramdown' }
  }
  const start = text.search(/the\s+key\s*words\b/i)
  if (start < 0) {
    return null
  }
  const stop = /\.(?=\s|$)/.exec(text.slice(start))
  const end = stop ? start + stop.index + 1 : text.length
  const paragraph = normalize(text.slice(start, end))
  let kind = 'other'
  if (paragraph === BOILERPLATE) {
    kind = 'rfc8174'
  } else if (/RFC\s?8174/i.test(paragraph)) {
    kind = 'modified'
  } else if (/RFC\s?2119/i.test(paragraph)) {
    kind = 'rfc2119'
  }
  return { start, end, kind }
}

/**
 * `keyword` in capitals; `plain` in lowercase, or capitalised where a sentence starts ("May be
 * used."); `mixed` for anything else, a capital in mid-sentence included.
 */
function classify(str, sentenceStart) {
  const words = str.split(/\s+/)
  if (words.every((word) => word === word.toUpperCase())) {
    return 'keyword'
  }
  const rest = words.slice(1).every((word) => word === word.toLowerCase())
  const first = words[0]
  const capitalised = sentenceStart && first === first[0] + first.slice(1).toLowerCase()
  if (rest && (first === first.toLowerCase() || capitalised)) {
    return 'plain'
  }
  return 'mixed'
}

/** Whether `index` begins a sentence: the text's start, a new paragraph, or after a full stop. */
function startsSentence(text, index) {
  const before = text.slice(Math.max(0, index - 40), index)
  return (
    text.slice(0, index).trim() === '' ||
    /[.!?:]["')\]]?\s+$/.test(before) ||
    /\n[ \t]*\n\s*$/.test(before)
  )
}

/**
 * Every keyword occurrence in the text, outside the boilerplate paragraph itself.
 *
 * @returns {{
 *   occurrences: Array<{ start: number, end: number, text: string, keyword?: string, kind: 'keyword' | 'plain' | 'mixed' | 'nonstandard', line: number, column: number }>,
 *   boilerplate: { start: number, end: number, kind: string } | null,
 *   counts: Record<string, { keyword: number, plain: number }>
 * }}
 */
export function analyse(text) {
  const boilerplate = findBoilerplate(text)
  const inBoilerplate = (index) =>
    boilerplate !== null && index >= boilerplate.start && index < boilerplate.end

  const nonstandard = []
  for (const match of text.matchAll(NONSTANDARD_PATTERN)) {
    if (!inBoilerplate(match.index)) {
      nonstandard.push({
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        kind: 'nonstandard'
      })
    }
  }

  const found = []
  for (const match of text.matchAll(KEYWORD_PATTERN)) {
    const start = match.index
    const end = start + match[0].length
    // -> Inside a non-standard form, which is reported as that instead
    if (inBoilerplate(start) || nonstandard.some((n) => start < n.end && end > n.start)) {
      continue
    }
    found.push({
      start,
      end,
      text: match[0],
      keyword: match[0].replace(/\s+/g, ' ').toUpperCase(),
      kind: classify(match[0], startsSentence(text, start))
    })
  }

  const occurrences = [...found, ...nonstandard].sort((a, b) => a.start - b.start)

  // -> Line and column, in one pass over the text since the occurrences are in order
  let line = 1
  let lineStart = 0
  let cursor = 0
  for (const occurrence of occurrences) {
    for (; cursor < occurrence.start; cursor++) {
      if (text[cursor] === '\n') {
        line++
        lineStart = cursor + 1
      }
    }
    occurrence.line = line
    occurrence.column = occurrence.start - lineStart + 1
  }

  const counts = Object.fromEntries(KEYWORDS.map((keyword) => [keyword, { keyword: 0, plain: 0 }]))
  for (const occurrence of found) {
    if (occurrence.kind === 'keyword' || occurrence.kind === 'plain') {
      counts[occurrence.keyword][occurrence.kind]++
    }
  }

  return { occurrences, boilerplate, counts }
}

/**
 * What to say about the boilerplate: `ok`, `unused` (present, with no keyword in capitals to need
 * it), `missing` (keywords in capitals and no boilerplate), `old` (RFC 2119's paragraph alone),
 * `modified` (differs from RFC 8174's text) or `none` (neither keywords nor boilerplate).
 */
export function boilerplateStatus(boilerplate, keywordCount) {
  if (!boilerplate) {
    return keywordCount > 0 ? 'missing' : 'none'
  }
  switch (boilerplate.kind) {
    case 'rfc8174':
    case 'kramdown':
      return keywordCount > 0 ? 'ok' : 'unused'
    case 'rfc2119':
      return 'old'
    default:
      return 'modified'
  }
}

/** The text cut into runs, each either plain (`kind` null) or one occurrence, for highlighting. */
export function segmentsOf(text, occurrences) {
  const segments = []
  let cursor = 0
  for (const occurrence of occurrences) {
    if (occurrence.start > cursor) {
      segments.push({ text: text.slice(cursor, occurrence.start), kind: null })
    }
    segments.push({ text: occurrence.text, kind: occurrence.kind })
    cursor = occurrence.end
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), kind: null })
  }
  return segments
}
