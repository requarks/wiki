import { randomInt } from 'node:crypto'

import { pathSegmentFromTitle } from './common.ts'
import { slugifyHeading } from '../models/rendering.ts'

/**
 * MediaWiki's wikitext → HTML this wiki renders, for **Import from MediaWiki**
 * (`models/importMediawiki.ts`).
 *
 * The arrangement of the DokuWiki and XWiki converters (`helpers/dokuwikiSyntax.ts`,
 * `helpers/xwikiSyntax.ts`): the source is rewritten into plain HTML — or into the element of the block
 * that does the same job, an alert for a note template, a page index for a category — and what comes
 * out is handed to `htmlToMarkdown`, or stored as it is. Going through HTML is what makes the escaping
 * someone else's problem: wikitext is full of characters the wiki's markdown reads as markup.
 *
 * MediaWiki's own parser expands templates, then works on lines for the block syntax and on
 * substitutions for the inline syntax. This does the same, in that order, with what must not be
 * looked inside of — `<nowiki>`, `<pre>`, `<syntaxhighlight>`, a link, a URL — lifted out into
 * numbered slots first and put back last:
 *
 * 1. `protect` lifts out the extension tags (`<ref>`, `<gallery>`, `<math>`…) and drops comments.
 * 2. `#expand` replaces every `{{…}}`: the few templates with an equivalent here, the magic words it
 *    can answer, and a counted note or nothing for the rest. A template's body lives on another page
 *    and is not imported, so nothing else can be done with it.
 * 3. The lines are read for headings, lists, tables, preformatted text and paragraphs.
 * 4. Each run of text has its links, URLs and tags lifted out, is escaped, and has its `''` and `'''`
 *    paired up by MediaWiki's own algorithm (`doQuotes`).
 *
 * **What cannot be carried says so.** A template or extension tag this file has no translation for is
 * counted by name; something MediaWiki computed when the page was viewed (`{{CURRENTYEAR}}`,
 * `{{#if:}}`, `<categorytree>`) is dropped and counted. The counts are what the import log reports.
 *
 * **A title is keyed the same on both sides.** `titleKey` here and in
 * `frontend/src/helpers/mediawikiSource.js` must spell a page identically — `<namespace number>:<name>`
 * with the name normalised as MediaWiki normalises a title — since the browser uploads the index under
 * it and the converter asks for it.
 */

/** A namespace of the source wiki, as its `<siteinfo>` lists it and the import placed it. */
export interface MediawikiNamespace {
  key: number
  /** The wiki's own name for it, `''` for the main namespace. */
  name: string
  /** `first-letter` (the first letter of a title is always upper case) or `case-sensitive`. */
  case: string
  /** The folder its pages went into here, or null when it was not imported. */
  folder: string | null
}

/** What the converter knows about the wiki as a whole: the `site` row of the index. */
export interface MediawikiSite {
  sitename: string
  namespaces: MediawikiNamespace[]
  /** Where the wiki went, `''` for the site root. */
  prefix: string
}

/** What the converter asks the import about. Null is "not part of this import". */
export interface MediawikiResolver {
  /** A page by its key, after redirects: where it is here and what it is called. */
  page(key: string): { path: string; title: string } | null
  /** A file by its key (`6:Name.png`): its URL path here. */
  file(key: string): string | null
}

export interface MediawikiContext {
  /** The page being converted, as MediaWiki titles it (`Help:Contents`). */
  title: string
  site: MediawikiSite
  resolve: MediawikiResolver
}

/** What a conversion could not carry, for the log. */
export interface MediawikiLosses {
  /** Template name → how many were left out, a note left where each stood on a line of its own. */
  templates: Map<string, number>
  /** Extension tag name → how many were left as a note, or as code. */
  unsupported: Map<string, number>
  /** Magic word, parser function or extension → how many were dropped, being computed when viewed. */
  dynamic: Map<string, number>
  /** Links and images to files or special pages that are not part of this import; their text was kept. */
  unresolvedLinks: number
  /** Links to pages that did not exist in the dump, pointed at where such a page would be here. */
  missingPages: number
}

export interface MediawikiConversion {
  html: string
  /** The categories the page was in, as tags. */
  tags: string[]
  /** What `{{DISPLAYTITLE:…}}` asked the page to be called, or null. */
  displayTitle: string | null
}

/** What a body refers to, read before it is converted so that a batch can be looked up at once. */
export interface MediawikiRefs {
  pages: string[]
  files: string[]
}

export function newMediawikiLosses(): MediawikiLosses {
  return {
    templates: new Map(),
    unsupported: new Map(),
    dynamic: new Map(),
    unresolvedLinks: 0,
    missingPages: 0
  }
}

// ================================================================================================
// TITLES
// ================================================================================================

/**
 * The names every MediaWiki answers to whatever its language, by namespace number: the canonical
 * English ones, and `Image`, which `File` was called before 1.14 and which old text still says.
 */
const CANONICAL_NAMESPACES: Record<string, number> = {
  media: -2,
  special: -1,
  talk: 1,
  user: 2,
  'user talk': 3,
  project: 4,
  'project talk': 5,
  file: 6,
  image: 6,
  'file talk': 7,
  'image talk': 7,
  mediawiki: 8,
  'mediawiki talk': 9,
  template: 10,
  'template talk': 11,
  help: 12,
  'help talk': 13,
  category: 14,
  'category talk': 15,
  module: 828,
  'module talk': 829
}

/**
 * The interwiki prefixes MediaWiki ships with that point at Wikimedia's projects. A dump does not carry
 * the wiki's interwiki table, so these are the ones that can be followed; `$1` is the page name.
 */
const INTERWIKI: Record<string, string> = {
  wikipedia: 'https://en.wikipedia.org/wiki/$1',
  w: 'https://en.wikipedia.org/wiki/$1',
  wiktionary: 'https://en.wiktionary.org/wiki/$1',
  wikt: 'https://en.wiktionary.org/wiki/$1',
  wikibooks: 'https://en.wikibooks.org/wiki/$1',
  b: 'https://en.wikibooks.org/wiki/$1',
  wikiquote: 'https://en.wikiquote.org/wiki/$1',
  q: 'https://en.wikiquote.org/wiki/$1',
  wikisource: 'https://en.wikisource.org/wiki/$1',
  s: 'https://en.wikisource.org/wiki/$1',
  wikinews: 'https://en.wikinews.org/wiki/$1',
  n: 'https://en.wikinews.org/wiki/$1',
  wikiversity: 'https://en.wikiversity.org/wiki/$1',
  v: 'https://en.wikiversity.org/wiki/$1',
  wikivoyage: 'https://en.wikivoyage.org/wiki/$1',
  voy: 'https://en.wikivoyage.org/wiki/$1',
  commons: 'https://commons.wikimedia.org/wiki/$1',
  meta: 'https://meta.wikimedia.org/wiki/$1',
  m: 'https://meta.wikimedia.org/wiki/$1',
  mediawikiwiki: 'https://www.mediawiki.org/wiki/$1',
  mw: 'https://www.mediawiki.org/wiki/$1',
  wikidata: 'https://www.wikidata.org/wiki/$1',
  d: 'https://www.wikidata.org/wiki/$1',
  phabricator: 'https://phabricator.wikimedia.org/$1',
  phab: 'https://phabricator.wikimedia.org/$1',
  google: 'https://www.google.com/search?q=$1'
}

/** A link target, read. */
interface ParsedTitle {
  ns: number
  /** The title without its namespace, normalised. */
  name: string
  /** `<ns>:<name>` — what the index is keyed by. */
  key: string
  /** After the `#`, as written. */
  fragment: string
  /** An interwiki prefix, lowercased, when the target is one. `name` is then everything after it. */
  interwiki: string | null
}

/**
 * Read a title as MediaWiki does (`Title::newFromText`): underscores are spaces, runs of space are one,
 * a leading colon is dropped, a namespace prefix is matched without regard to case, and in a
 * `first-letter` namespace the first letter is upper case.
 *
 * Mirrored by `titleKey` in `frontend/src/helpers/mediawikiSource.js`, which keys the index by the same
 * rules; a change to one is a change to both.
 */
export class TitleReader {
  readonly #byName = new Map<string, number>()
  readonly #caseOf = new Map<number, string>()

  constructor(namespaces: MediawikiNamespace[]) {
    for (const [name, key] of Object.entries(CANONICAL_NAMESPACES)) {
      this.#byName.set(name, key)
    }
    for (const ns of namespaces) {
      if (ns.name) {
        this.#byName.set(normalizeSpaces(ns.name).toLowerCase(), ns.key)
      }
      this.#caseOf.set(ns.key, ns.case)
    }
  }

  /** The namespace a prefix names, or null. */
  namespaceOf(prefix: string): number | null {
    return this.#byName.get(normalizeSpaces(prefix).toLowerCase()) ?? null
  }

  /** A name as it is spelt in a namespace. */
  normalizeName(ns: number, name: string): string {
    const spaced = normalizeSpaces(name)
    if ((this.#caseOf.get(ns) ?? 'first-letter') !== 'first-letter' || !spaced) {
      return spaced
    }
    const [first, ...rest] = spaced
    return first.toUpperCase() + rest.join('')
  }

  read(raw: string): ParsedTitle {
    let text = decodeEntities(raw)
    if (/%[0-9a-f]{2}/i.test(text)) {
      try {
        text = decodeURIComponent(text)
      } catch {
        // -> A lone `%` is a character like any other
      }
    }
    const hash = text.indexOf('#')
    const fragment = hash < 0 ? '' : text.slice(hash + 1)
    let rest = normalizeSpaces(hash < 0 ? text : text.slice(0, hash)).replace(/^:\s*/, '')
    let ns = 0
    let interwiki: string | null = null
    const colon = rest.indexOf(':')
    if (colon > 0) {
      const prefix = rest.slice(0, colon)
      const found = this.namespaceOf(prefix)
      if (found !== null) {
        ns = found
        rest = rest.slice(colon + 1).trim()
      } else if (INTERWIKI[prefix.trim().toLowerCase()]) {
        interwiki = prefix.trim().toLowerCase()
        rest = rest.slice(colon + 1).trim()
      }
    }
    const name = interwiki ? rest : this.normalizeName(ns, rest)
    return { ns, name, key: `${ns}:${name}`, fragment, interwiki }
  }
}

function normalizeSpaces(text: string): string {
  return text.replaceAll('_', ' ').replace(/\s+/g, ' ').trim()
}

/**
 * A category as a tag: tags here are letters, numbers, spaces and `._-` (`helpers/tags.ts`), where a
 * category may be called anything, so anything else becomes a space.
 */
export function categoryTag(name: string): string {
  return name
    .replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ================================================================================================
// TABLES OF NAMES
// ================================================================================================

/** File extensions MediaWiki shows as a picture rather than a link. */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp', 'ico'])

/** Templates commonly written for a boxed notice, onto this wiki's alerts. Matched lowercased. */
const ALERT_TEMPLATES: Record<string, string> = {
  note: 'is-info',
  notice: 'is-info',
  info: 'is-info',
  information: 'is-info',
  tip: 'is-success',
  hint: 'is-success',
  important: 'is-important',
  warning: 'is-warning',
  caution: 'is-danger',
  danger: 'is-danger'
}

/** Templates that only wrap their first argument in some styling; the argument is kept. */
const PASSTHROUGH_TEMPLATES = new Set([
  'nowrap',
  'nobr',
  'small',
  'smaller',
  'big',
  'larger',
  'resize',
  'abbr',
  'lang',
  'nobold',
  'noitalic'
])

/** Templates that are layout or MediaWiki's own furniture, and are dropped without a word. */
const SILENT_TEMPLATES = new Set([
  'clear',
  'clr',
  '-',
  'toc',
  'toc right',
  'toc left',
  'toclimit',
  'compact toc',
  'anchor',
  'reflist',
  'references',
  'notelist',
  'clear left',
  'clear right',
  'pp-protected',
  'pp-semi-protected',
  'short description'
])

/** `{{Main|…}}` and its relatives, with the words they print before their links. */
const SEE_TEMPLATES: Record<string, string> = {
  main: 'Main article',
  'main article': 'Main article',
  details: 'Details',
  further: 'Further information',
  'see also': 'See also',
  seealso: 'See also'
}

/** The citation templates, written out as a line of text with the source linked. */
const CITE_TEMPLATES = new Set([
  'cite',
  'citation',
  'cite web',
  'cite book',
  'cite news',
  'cite journal',
  'cite magazine',
  'cite paper',
  'cite report',
  'cite conference',
  'cite encyclopedia',
  'cite av media',
  'cite video'
])

/** Magic words MediaWiki answers about the page itself, which the import can answer too. */
const PAGE_VARIABLES = new Set([
  'PAGENAME',
  'PAGENAMEE',
  'FULLPAGENAME',
  'FULLPAGENAMEE',
  'BASEPAGENAME',
  'ROOTPAGENAME',
  'SUBPAGENAME',
  'NAMESPACE',
  'SITENAME'
])

/** Magic words MediaWiki works out when the page is viewed, which nothing here can. */
const DYNAMIC_VARIABLES = new Set([
  'CURRENTYEAR',
  'CURRENTMONTH',
  'CURRENTMONTHNAME',
  'CURRENTMONTHABBREV',
  'CURRENTDAY',
  'CURRENTDAY2',
  'CURRENTDOW',
  'CURRENTDAYNAME',
  'CURRENTTIME',
  'CURRENTHOUR',
  'CURRENTWEEK',
  'CURRENTTIMESTAMP',
  'LOCALYEAR',
  'LOCALMONTH',
  'LOCALMONTHNAME',
  'LOCALDAY',
  'LOCALDAYNAME',
  'LOCALTIME',
  'LOCALHOUR',
  'LOCALTIMESTAMP',
  'NUMBEROFPAGES',
  'NUMBEROFARTICLES',
  'NUMBEROFFILES',
  'NUMBEROFEDITS',
  'NUMBEROFUSERS',
  'NUMBEROFACTIVEUSERS',
  'NUMBEROFADMINS',
  'REVISIONID',
  'REVISIONDAY',
  'REVISIONMONTH',
  'REVISIONYEAR',
  'REVISIONTIMESTAMP',
  'REVISIONUSER',
  'PAGEID',
  'SERVER',
  'SERVERNAME',
  'SCRIPTPATH',
  'STYLEPATH',
  'CURRENTVERSION',
  'CONTENTLANGUAGE',
  'DIRECTIONMARK',
  'PAGESIZE'
])

/** Parser functions written `{{name:…}}` that only steer MediaWiki's rendering, dropped silently. */
const SILENT_FUNCTIONS = new Set([
  'defaultsort',
  'defaultsortkey',
  'defaultcategorysort',
  'noexternallanglinks'
])

/** Extension tags showing what MediaWiki works out when the page is viewed. Dropped and counted. */
const DYNAMIC_TAGS = new Set([
  'categorytree',
  'dynamicpagelist',
  'dpl',
  'inputbox',
  'rss',
  'feed',
  'templatedata',
  'charinsert',
  'section',
  'indicator',
  'languages',
  'mapframe',
  'maplink'
])

/** Extension tags with no equivalent here, which leave a note where they stood. */
const UNSUPPORTED_TAGS = new Set(['score', 'timeline', 'graph', 'hiero', 'imagemap', 'quiz'])

/**
 * The tags `protect` lifts out, with their content: the ones this file handles, and the extensions it
 * counts. Named rather than matched as any tag, so that an ordinary `<code>…</code>` is left for the
 * inline pass and a `<nowiki>` inside it is still found.
 */
const EXTENSION_TAGS = new RegExp(
  `<(${[
    'nowiki',
    'pre',
    'syntaxhighlight',
    'source',
    'math',
    'chem',
    'ce',
    'gallery',
    'poem',
    'references',
    'ref',
    ...DYNAMIC_TAGS,
    ...UNSUPPORTED_TAGS
  ].join('|')})(\\s[^>]*?)?(?:\\/>|>([\\s\\S]*?)<\\/\\1\\s*>)`,
  'gi'
)

/** `<syntaxhighlight lang>` names that are not the highlighter's. Everything else is kept. */
const CODE_LANGUAGES: Record<string, string> = {
  html4strict: 'html',
  html5: 'html',
  xhtml: 'html',
  js: 'javascript',
  sh: 'bash',
  shell: 'bash',
  console: 'bash',
  apache: 'apacheconf',
  dos: 'batch',
  text: '',
  txt: '',
  plain: '',
  none: ''
}

/** HTML MediaWiki lets an author write inline, with the tag it is written as here (`''` drops the tag). */
const INLINE_TAGS: Record<string, string> = {
  b: 'strong',
  strong: 'strong',
  i: 'em',
  em: 'em',
  u: 'u',
  ins: 'u',
  s: 's',
  strike: 's',
  del: 'del',
  sub: 'sub',
  sup: 'sup',
  code: 'code',
  tt: 'code',
  kbd: 'kbd',
  samp: 'samp',
  var: 'var',
  mark: 'mark',
  abbr: 'abbr',
  cite: 'cite',
  q: 'q',
  dfn: 'dfn',
  br: 'br',
  wbr: '',
  span: '',
  font: '',
  small: '',
  big: '',
  bdi: '',
  bdo: '',
  time: '',
  data: '',
  ruby: '',
  rb: '',
  rt: '',
  rp: ''
}

/** HTML MediaWiki lets an author write as a block, with the tag it is written as here. */
const BLOCK_TAGS: Record<string, string> = {
  div: 'div',
  center: 'div',
  blockquote: 'blockquote',
  p: 'p',
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h4',
  h5: 'h5',
  h6: 'h6',
  hr: 'hr',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  dl: 'dl',
  dt: 'dt',
  dd: 'dd',
  table: 'table',
  caption: 'caption',
  thead: 'thead',
  tbody: 'tbody',
  tfoot: 'tfoot',
  tr: 'tr',
  td: 'td',
  th: 'th',
  details: 'details',
  summary: 'summary',
  figure: 'div',
  figcaption: 'p'
}

/** Elements that have no closing tag. */
const VOID_TAGS = new Set(['br', 'hr', 'wbr'])

/** Attributes worth keeping on the tags that carry them; the rest is styling. */
const KEPT_ATTRIBUTES: Record<string, string[]> = {
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan'],
  ol: ['start'],
  abbr: ['title']
}

/** A line the reader passes through as HTML rather than wrapping in a paragraph. */
const BLOCK_TAG_LINE = new RegExp(`^\\s*</?(?:${Object.keys(BLOCK_TAGS).join('|')})\\b`, 'i')

/**
 * A slot: lifted-out HTML that the substitutions must not look inside, put back last. Marked with
 * private-use characters, which no wiki text holds and no substitution here matches.
 */
const INLINE_SLOT = /\uE001(\d+)\uE002/g
/** A slot standing on a line of its own, which the block reader passes through untouched. */
const BLOCK_SLOT_LINE = /^[ \t]*\uE000(\d+)\uE000[ \t]*$/

const URL_PATTERN = /\b(?:https?|ftps?):\/\/[^\s<>"[\]{}|\\^`\uE000-\uE002]+/gi

/** The protocols `[url label]` is written with. A protocol-relative `//host` is one too. */
const EXTERNAL_LINK =
  /\[((?:https?:|ftps?:|mailto:|news:|irc:|\/\/)[^\s\]\uE000-\uE002]+)(?:[ \t]+([^\]\n]*))?\]/gi

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  bull: '•',
  times: '×',
  deg: '°',
  euro: '€'
}

/** HTML entities to characters: the numeric ones, and the named ones wikitext is written with. */
function decodeEntities(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match
  })
}

/** Text with its markup taken off: what an `alt` or a title says. */
function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

function count(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

/** An attribute's value out of a tag's attribute text, or null. */
function attributeOf(attrs: string, name: string): string | null {
  const match = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>/]+))`,
    'i'
  ).exec(attrs)
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : null
}

/**
 * Split on `separator` where it is not inside a `[[link]]` or a `{{template}}` — how MediaWiki reads a
 * template's arguments, a link's options and a table row's cells.
 */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = []
  let depthLink = 0
  let depthTemplate = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('[[', i)) {
      depthLink++
      i++
    } else if (text.startsWith(']]', i) && depthLink > 0) {
      depthLink--
      i++
    } else if (text.startsWith('{{', i)) {
      depthTemplate++
      i++
    } else if (text.startsWith('}}', i) && depthTemplate > 0) {
      depthTemplate--
      i++
    } else if (depthLink === 0 && depthTemplate === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(start, i))
      start = i + separator.length
      i += separator.length - 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

/** Where the `close` matching the `open` at `start` ends, counting nested pairs, or -1. */
function matchingEnd(text: string, start: number, open: string, close: string): number {
  let depth = 0
  for (let i = start; i < text.length; i++) {
    if (text.startsWith(open, i)) {
      depth++
      i += open.length - 1
    } else if (text.startsWith(close, i)) {
      depth--
      i += close.length - 1
      if (depth === 0) {
        return i + 1
      }
    }
  }
  return -1
}

/**
 * Whether nothing but spaces stands between a place and the start (`step` -1) or the end (1) of its line.
 * Walked rather than cut out of the text, which for each of many templates on one line is the whole line.
 */
function isBlankTo(text: string, from: number, step: 1 | -1): boolean {
  let i = from
  while (i >= 0 && i < text.length && text[i] !== '\n' && /\s/.test(text[i])) {
    i += step
  }
  return i < 0 || i >= text.length || text[i] === '\n'
}

// ================================================================================================
// CONVERSION
// ================================================================================================

/**
 * Everything a body may point at, so that the import can look a whole batch's worth up in one query per
 * kind rather than one per link. Found by converting the body against a resolver that knows nothing and
 * writes down what it is asked, which is exact where a pattern would only be close: a link is resolved
 * after templates are expanded and relative to the page, by the same code that will resolve it for real.
 */
export function collectMediawikiRefs(
  text: string,
  ctx: Omit<MediawikiContext, 'resolve'>
): MediawikiRefs {
  const pages = new Set<string>()
  const files = new Set<string>()
  mediawikiToHtml(
    text,
    {
      ...ctx,
      resolve: {
        page: (key) => {
          pages.add(key)
          return null
        },
        file: (key) => {
          files.add(key)
          return null
        }
      }
    },
    newMediawikiLosses()
  )
  return { pages: [...pages], files: [...files] }
}

/**
 * Convert a page or an old revision of one.
 *
 * Wikitext has no fixed outer structure, so nothing here can fail on malformed input: an unclosed
 * `<pre>` is text, a `'''` with no partner is closed at the end of its line, as MediaWiki closes it.
 */
export function mediawikiToHtml(
  text: string,
  ctx: MediawikiContext,
  losses: MediawikiLosses
): MediawikiConversion {
  const converter = new Converter(ctx, losses)
  const source = converter.protect(text.replace(/\r\n?/g, '\n'))
  const html = converter.blocks(source) + converter.footnotesHtml()
  return {
    html: converter.restore(html),
    tags: [...new Set(converter.tags)].filter(Boolean),
    displayTitle: converter.displayTitle
  }
}

interface ListItem {
  tag: 'li' | 'dt' | 'dd'
  html: string
  children: ListNode[]
}

interface ListNode {
  tag: 'ul' | 'ol' | 'dl'
  items: ListItem[]
}

interface Footnote {
  html: string
  defined: boolean
}

/**
 * How deep a block may sit inside others before what it holds is kept as text. Each level reads
 * everything inside it again, so an unbounded depth is time without end and then the call stack.
 */
const MAX_NESTING = 20

class Converter {
  readonly #ctx: MediawikiContext
  readonly #losses: MediawikiLosses
  readonly #titles: TitleReader
  readonly #page: ParsedTitle
  /** Lifted-out HTML, by number. */
  readonly #slots: string[] = []
  /**
   * What slots are numbered from, unguessable: a body can hold the marking characters itself, and one
   * that could name its own slots would have them written out inside each other over and over.
   */
  readonly #firstSlot = randomInt(2 ** 47)
  /** How many blocks what is being read sits in. See {@link MAX_NESTING}. */
  #nesting = 0
  /** Slots that hold a block, which a paragraph of nothing else must not wrap. */
  readonly #blockSlots = new Set<number>()
  readonly #footnotes: Footnote[] = []
  /** A named `<ref>`'s number, so that the same source cited twice is one note. */
  readonly #refNames = new Map<string, number>()
  /** `[http://x]` with no label is numbered, as MediaWiki numbers it. */
  #bareLinks = 0
  tags: string[] = []
  displayTitle: string | null = null

  constructor(ctx: MediawikiContext, losses: MediawikiLosses) {
    this.#ctx = ctx
    this.#losses = losses
    this.#titles = new TitleReader(ctx.site.namespaces)
    this.#page = this.#titles.read(ctx.title)
  }

  #slot(html: string, { block = false } = {}): string {
    this.#slots.push(html)
    const n = this.#firstSlot + this.#slots.length - 1
    if (block) {
      this.#blockSlots.add(n)
    }
    return `\uE001${n}\uE002`
  }

  #blockSlot(html: string): string {
    this.#slots.push(html)
    return `\n\uE000${this.#firstSlot + this.#slots.length - 1}\uE000\n`
  }

  /**
   * Put every slot back, including the ones a slot was built around. It ends, since a slot holds only
   * ones made before it, and none that the body named itself (`#firstSlot`).
   */
  restore(html: string): string {
    let out = html
    while (/\uE000\d+\uE000|\uE001\d+\uE002/.test(out)) {
      out = out
        .replace(INLINE_SLOT, (_, n) => this.#slots[Number(n) - this.#firstSlot] ?? '')
        .replace(/\uE000(\d+)\uE000/g, (_, n) => this.#slots[Number(n) - this.#firstSlot] ?? '')
    }
    return out
  }

  // ----------------------------------------------------------------------------------------------
  // What nothing else may look inside
  // ----------------------------------------------------------------------------------------------

  /**
   * Drop comments and what only a transclusion would show, and lift out the extension tags — in one
   * left-to-right pass, so a `<ref>` inside a `<nowiki>` stays text.
   */
  protect(text: string): string {
    const source = text
      // -> The Translate extension's unit markers, and the space after one, which it strips as well.
      //    None of these tags is read past the next `<`, so that one left open costs only itself
      .replace(/<!--T:[^<>]*-->[ \t]?/g, '')
      .replace(/<translate\b[^<>]*>[ \t]*/gi, '')
      .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
      .replace(/<includeonly>[\s\S]*?(?:<\/includeonly>|$)/gi, '')
      .replace(/<\/?(?:noinclude|onlyinclude|translate|tvar)\b[^<>]*>/gi, '')
    return source.replace(
      EXTENSION_TAGS,
      (match, rawName: string, rawAttrs: string | undefined, body: string | undefined) => {
        const name = rawName.toLowerCase()
        const attrs = rawAttrs ?? ''
        const content = body ?? ''
        switch (name) {
          case 'nowiki':
            return this.#slot(escapeHtml(decodeEntities(content)))
          case 'pre':
            return this.#blockSlot(
              `<pre><code>${escapeHtml(decodeEntities(content.replace(/^\n|\n$/g, '')))}</code></pre>`
            )
          case 'syntaxhighlight':
          case 'source':
            return this.#code(attrs, content)
          case 'math':
          case 'chem':
          case 'ce':
            return this.#math(name, attrs, content)
          case 'gallery':
            return this.#blockSlot(this.#gallery(content))
          case 'poem':
            return this.#blockSlot(this.#poem(content))
          case 'references':
            // -> List-defined references: the notes are written here and cited elsewhere by name
            for (const ref of content.matchAll(/<ref(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/ref\s*>)/gi)) {
              this.#ref(ref[1] ?? '', ref[2])
            }
            return ''
          case 'ref':
            return this.#ref(attrs, body)
          default:
            if (DYNAMIC_TAGS.has(name)) {
              count(this.#losses.dynamic, `<${name}>`)
              return ''
            }
            if (UNSUPPORTED_TAGS.has(name)) {
              count(this.#losses.unsupported, `<${name}>`)
              return this.#blockSlot(
                `<p><em>[The MediaWiki extension tag &lt;${escapeHtml(name)}&gt; could not be imported.]</em></p>`
              )
            }
            return match
        }
      }
    )
  }

  /** `<syntaxhighlight lang="x">`: a code block, or a code span when it is `inline`. */
  #code(attrs: string, body: string): string {
    const raw = (attributeOf(attrs, 'lang') ?? '').toLowerCase()
    const language = (CODE_LANGUAGES[raw] ?? raw).replace(/[^a-z0-9+#-]/g, '')
    if (attributeOf(attrs, 'inline') !== null || /(?:^|\s)inline(?:\s|$)/i.test(attrs)) {
      return this.#slot(`<code>${escapeHtml(body)}</code>`)
    }
    const code = body.replace(/^[ \t]*\n/, '').replace(/\n[ \t]*$/, '')
    const cls = language ? ` class="language-${language}"` : ''
    return this.#blockSlot(`<pre><code${cls}>${escapeHtml(code)}</code></pre>`)
  }

  /**
   * `<math>`, and the chemistry tags: the TeX as code — a block for `display="block"`, a span
   * otherwise. Whether a site typesets TeX is its own setting, and not one the import can assume.
   */
  #math(name: string, attrs: string, body: string): string {
    count(this.#losses.unsupported, `<${name}>`)
    const tex = body.trim()
    if ((attributeOf(attrs, 'display') ?? '').toLowerCase() === 'block') {
      return this.#blockSlot(`<pre><code class="language-latex">${escapeHtml(tex)}</code></pre>`)
    }
    return this.#slot(`<code>${escapeHtml(tex)}</code>`)
  }

  /** `<poem>`: its lines kept as lines. */
  #poem(body: string): string {
    const lines = body.replace(/^\n+|\n+$/g, '').split('\n')
    return `<p>${lines.map((line) => this.#inline(this.#expand(line))).join('<br>')}</p>`
  }

  /** `<gallery>`: one picture per line, `File:Name.png|caption`, the `File:` optional. */
  #gallery(body: string): string {
    const out: string[] = []
    for (const line of body.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) {
        continue
      }
      const [target, ...rest] = splitTop(trimmed, '|')
      const parsed = this.#titles.read(target)
      const name = parsed.ns === 6 ? parsed.name : this.#titles.normalizeName(6, target)
      const caption = rest.filter((part) => !/^\s*(?:alt|link|page|class)=/i.test(part)).at(-1)
      const image = this.#imageHtml(name, { width: '200', height: '', caption: caption ?? '' })
      if (image) {
        out.push(`<p>${this.restore(image)}</p>`)
      }
    }
    return out.join('\n')
  }

  // ----------------------------------------------------------------------------------------------
  // References
  // ----------------------------------------------------------------------------------------------

  /**
   * `<ref>`, numbered in order and written the way `markdown-it-footnote` renders one, so that
   * `htmlToMarkdown` writes it back as `[^n]`. A named one cited again is the same note; one cited by
   * name before it is written takes its number there.
   */
  #ref(attrs: string, body: string | undefined): string {
    const name = attributeOf(attrs, 'name')
    let n = name ? this.#refNames.get(name) : undefined
    if (n === undefined) {
      n = this.#footnotes.push({ html: '', defined: false })
      if (name) {
        this.#refNames.set(name, n)
      }
    }
    const note = this.#footnotes[n - 1]
    if (body !== undefined && body.trim() && !note.defined) {
      note.html = this.#inline(this.#expand(body.trim()))
      note.defined = true
    }
    return this.#slot(`<sup class="footnote-ref"><a href="#fn${n}" id="fnref${n}">[${n}]</a></sup>`)
  }

  footnotesHtml(): string {
    if (this.#footnotes.length < 1) {
      return ''
    }
    const items = this.#footnotes
      .map(
        (note, i) =>
          `<li id="fn${i + 1}" class="footnote-item"><p>${note.html || '…'} <a href="#fnref${i + 1}" class="footnote-backref">↩︎</a></p></li>`
      )
      .join('')
    return `\n<hr class="footnotes-sep"><section class="footnotes"><ol class="footnotes-list">${items}</ol></section>`
  }

  // ----------------------------------------------------------------------------------------------
  // Templates
  // ----------------------------------------------------------------------------------------------

  /**
   * Replace every `{{…}}` in the text, outermost first. What one is replaced by is wikitext, read by
   * everything after as if the author had written it, or a slot.
   */
  #expand(text: string, depth = 0): string {
    if (!text.includes('{{') || depth > 8) {
      return text
    }
    let out = ''
    let at = 0
    for (let start = text.indexOf('{{'); start >= 0; start = text.indexOf('{{', at)) {
      const end = matchingEnd(text, start, '{{', '}}')
      if (end < 0) {
        break
      }
      out += text.slice(at, start)
      at = end
      const inner = text.slice(start + 2, end - 2)
      // -> `{{{1}}}` is a template's own parameter, which on a page is text as it stands
      if (inner.startsWith('{')) {
        out += text.slice(start, end)
        continue
      }
      const startsLine = isBlankTo(text, start - 1, -1)
      const block = startsLine && isBlankTo(text, end, 1)
      const replacement = this.#expand(this.#template(inner, block), depth + 1)
      out += replacement
      // -> Gone from the start of a line, it must not leave the space after it there: that would make
      //    the line preformatted text, which a template that drew something did not
      if (!replacement && startsLine) {
        while (text[at] === ' ' || text[at] === '\t') {
          at++
        }
      }
    }
    return out + text.slice(at)
  }

  /** One `{{name|arg|key=value}}`, by what its name is. */
  #template(inner: string, block: boolean): string {
    const [head, ...args] = splitTop(inner, '|')
    const rawName = head.trim()
    if (!rawName) {
      return ''
    }
    if (rawName === '!') {
      return '|'
    }
    if (rawName === '=') {
      return '='
    }
    if (rawName === '!!') {
      return '||'
    }
    if (PAGE_VARIABLES.has(rawName)) {
      return this.#pageVariable(rawName)
    }
    if (DYNAMIC_VARIABLES.has(rawName)) {
      count(this.#losses.dynamic, rawName)
      return ''
    }
    if (rawName.startsWith('#')) {
      count(this.#losses.dynamic, `{{${rawName.split(':')[0].toLowerCase()}}}`)
      return ''
    }

    const colon = rawName.indexOf(':')
    if (colon > 0) {
      const fn = rawName.slice(0, colon).trim().toLowerCase()
      const value = [rawName.slice(colon + 1), ...args].join('|').trim()
      switch (fn) {
        case 'displaytitle':
          this.displayTitle = plainText(this.restore(this.#inline(value))) || null
          return ''
        case 'lc':
          return value.toLowerCase()
        case 'uc':
          return value.toUpperCase()
        case 'lcfirst':
          return value.charAt(0).toLowerCase() + value.slice(1)
        case 'ucfirst':
          return value.charAt(0).toUpperCase() + value.slice(1)
        case 'formatnum':
          return value
        case 'subst':
        case 'safesubst':
        case 'msgnw':
        case 'msg':
        case 'raw':
          // -> Every one of them at once, since they can be written in front of each other
          return this.#template(
            [rawName, ...args]
              .join('|')
              .replace(/^(?:\s*(?:safesubst|subst|msgnw|msg|raw)\s*:)+/i, ''),
            block
          )
        default:
          if (SILENT_FUNCTIONS.has(fn)) {
            return ''
          }
          // -> `{{Template:Foo}}` names a template the long way; anything else is a function
          if (this.#titles.namespaceOf(fn) === null) {
            count(this.#losses.dynamic, `{{${fn}:}}`)
            return ''
          }
      }
    }

    const name = this.#templateName(rawName)
    const lower = name.toLowerCase()
    const positional = args.filter((arg) => !/^\s*[^=[\]{}|]+=/.test(arg)).map((arg) => arg.trim())
    const named = new Map<string, string>()
    for (const arg of args) {
      const match = /^\s*([^=[\]{}|]+?)\s*=([\s\S]*)$/.exec(arg)
      if (match) {
        named.set(match[1].toLowerCase(), match[2].trim())
      }
    }

    if (ALERT_TEMPLATES[lower]) {
      const body = named.get('text') ?? named.get('content') ?? positional[0] ?? ''
      const title = named.get('title') ?? named.get('heading') ?? ''
      const inner = this.blocks(body)
      return this.#blockSlot(
        `<blockquote class="${ALERT_TEMPLATES[lower]}">${title ? `<p class="alert-title">${this.#inline(title)}</p>` : ''}${inner}</blockquote>`
      )
    }
    if (SEE_TEMPLATES[lower]) {
      const targets = positional.filter(Boolean)
      if (targets.length < 1) {
        return ''
      }
      const line = `''${SEE_TEMPLATES[lower]}: ${targets.map((target) => `[[${target}]]`).join(', ')}''`
      // -> A hatnote is a line of its own in MediaWiki, whatever is written either side of it
      return block ? this.#blockSlot(`<p>${this.#inline(line)}</p>`) : line
    }
    if (CITE_TEMPLATES.has(lower)) {
      return this.#citation(named, positional)
    }
    if (PASSTHROUGH_TEMPLATES.has(lower)) {
      return positional.at(lower === 'lang' ? 1 : 0) ?? ''
    }
    if (lower === 'code' || lower === 'tt' || lower === 'mono') {
      return `<code>${positional[0] ?? named.get('code') ?? ''}</code>`
    }
    if (lower === 'kbd' || lower === 'key press' || lower === 'keypress') {
      return positional.map((key) => `<kbd>${key}</kbd>`).join(' + ')
    }
    if (lower === 'quote' || lower === 'quotation' || lower === 'blockquote') {
      const body = named.get('text') ?? named.get('quote') ?? positional[0] ?? ''
      const by = named.get('author') ?? named.get('sign') ?? positional[1] ?? ''
      return this.#blockSlot(
        `<blockquote>${this.blocks(body)}${by ? `<p>— ${this.#inline(by)}</p>` : ''}</blockquote>`
      )
    }
    if (SILENT_TEMPLATES.has(lower)) {
      return ''
    }

    count(this.#losses.templates, name)
    return block
      ? this.#blockSlot(
          `<p><em>[The MediaWiki template "${escapeHtml(name)}" could not be imported.]</em></p>`
        )
      : ''
  }

  /** A template's name as MediaWiki reads it: no `Template:`, spaced, its first letter upper case. */
  #templateName(raw: string): string {
    const parsed = this.#titles.read(raw)
    return parsed.ns === 10 ? parsed.name : this.#titles.normalizeName(10, raw)
  }

  #pageVariable(name: string): string {
    const page = this.#page
    const parts = page.name.split('/')
    switch (name) {
      case 'SITENAME':
        return this.#ctx.site.sitename
      case 'NAMESPACE':
        return this.#ctx.site.namespaces.find((ns) => ns.key === page.ns)?.name ?? ''
      case 'FULLPAGENAME':
      case 'FULLPAGENAMEE':
        return this.#ctx.title
      case 'BASEPAGENAME':
        return parts.length > 1 ? parts.slice(0, -1).join('/') : page.name
      case 'ROOTPAGENAME':
        return parts[0]
      case 'SUBPAGENAME':
        return parts.at(-1) ?? page.name
      default:
        return page.name
    }
  }

  /** `{{cite web|title=…|url=…}}` and the rest, as a line: the title linked, then where and when. */
  #citation(named: Map<string, string>, positional: string[]): string {
    const title = named.get('title') ?? named.get('chapter') ?? positional[0] ?? ''
    const url = named.get('url') ?? named.get('chapter-url') ?? ''
    const author =
      named.get('author') ??
      [named.get('last') ?? named.get('last1'), named.get('first') ?? named.get('first1')]
        .filter(Boolean)
        .join(', ')
    const parts = [
      author,
      url && title ? `[${url} ${title}]` : title ? `''${title}''` : url,
      named.get('website') ??
        named.get('work') ??
        named.get('journal') ??
        named.get('newspaper') ??
        named.get('magazine') ??
        '',
      named.get('publisher') ?? '',
      named.get('date') ?? named.get('year') ?? ''
    ].filter(Boolean)
    return parts.join('. ')
  }

  // ----------------------------------------------------------------------------------------------
  // Blocks
  // ----------------------------------------------------------------------------------------------

  /** Read what sits inside a block, or keep it as the text it is where it is nested too deep. */
  #nested(text: string, read: () => string): string {
    if (this.#nesting >= MAX_NESTING) {
      return escapeHtml(text)
    }
    this.#nesting++
    try {
      return read()
    } finally {
      this.#nesting--
    }
  }

  /** Convert block-level text: templates first, then line by line. */
  blocks(text: string): string {
    return this.#nested(text, () => this.#readBlocks(text))
  }

  #readBlocks(text: string): string {
    const source = this.#expand(text).replace(/__[A-Z]+__/g, '')
    const lines = source.split('\n')
    const out: string[] = []
    let paragraph: string[] = []
    const flush = () => {
      if (paragraph.length > 0) {
        const html = this.#paragraph(paragraph)
        if (html) {
          out.push(html)
        }
        paragraph = []
      }
    }

    for (let i = 0; i < lines.length;) {
      const line = lines[i]
      if (!line.trim()) {
        flush()
        i++
        continue
      }
      const slot = BLOCK_SLOT_LINE.exec(line)
      if (slot) {
        flush()
        out.push(`\uE000${slot[1]}\uE000`)
        i++
        continue
      }
      const heading = /^(={1,6})(.+?)(={1,6})[ \t]*$/.exec(line)
      if (heading && heading[2].trim()) {
        flush()
        const level = Math.min(heading[1].length, heading[3].length)
        const textOf =
          '='.repeat(heading[1].length - level) + heading[2] + '='.repeat(heading[3].length - level)
        out.push(`<h${level}>${this.#inline(textOf.trim())}</h${level}>`)
        i++
        continue
      }
      if (/^-{4,}/.test(line)) {
        flush()
        out.push('<hr>')
        const rest = line.replace(/^-+/, '').trim()
        if (rest) {
          paragraph.push(rest)
        }
        i++
        continue
      }
      if (/^[*#:;]/.test(line)) {
        flush()
        const items: string[] = []
        while (i < lines.length && /^[*#:;]/.test(lines[i])) {
          items.push(lines[i++])
        }
        out.push(this.#list(items))
        continue
      }
      if (/^[ \t]*\{\|/.test(line)) {
        flush()
        const rows = [line]
        let depth = 1
        i++
        while (i < lines.length && depth > 0) {
          if (/^[ \t]*\{\|/.test(lines[i])) {
            depth++
          } else if (/^[ \t]*\|\}/.test(lines[i])) {
            depth--
          }
          rows.push(lines[i++])
        }
        out.push(this.#table(rows))
        continue
      }
      if (line.startsWith(' ') && !BLOCK_TAG_LINE.test(line)) {
        flush()
        const code: string[] = []
        while (i < lines.length && lines[i].startsWith(' ') && lines[i].trim()) {
          code.push(this.#plain(lines[i++].slice(1)))
        }
        out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`)
        continue
      }
      if (BLOCK_TAG_LINE.test(line)) {
        flush()
        out.push(this.#inline(line))
        i++
        continue
      }
      paragraph.push(line)
      i++
    }
    flush()
    return out.join('\n')
  }

  /**
   * A paragraph. A block that turned up inside one — a framed picture, a note template written in the
   * middle of a sentence — ends it there and starts another after, as MediaWiki's own `<div>` does.
   */
  #paragraph(lines: string[]): string {
    const html = this.#inline(lines.join('\n')).trim()
    if (!html) {
      return ''
    }
    return html
      .split(/(\uE000\d+\uE000)/)
      .map((part, i) => {
        const text = part.trim()
        if (!text || i % 2 === 1) {
          return text
        }
        // -> A block written on a line of its own is a block once converted, which a paragraph cannot hold
        const only = /^\uE001(\d+)\uE002$/.exec(text)
        return only && this.#blockSlots.has(Number(only[1])) ? text : `<p>${text}</p>`
      })
      .filter(Boolean)
      .join('\n')
  }

  /** What a line shows, without its markup: for preformatted text, which is drawn as it is. */
  #plain(line: string): string {
    return plainText(this.restore(this.#inline(line, { keepNewlines: true })))
  }

  /**
   * A run of list lines. Each line's prefix is the whole path to its item — `*` an unordered item, `#`
   * a numbered one, `;` a term and `:` a definition — and a line shares as much of the list above as
   * its prefix has in common with that line's. MediaWiki's `doBlockLevels`, as a tree.
   */
  #list(lines: string[]): string {
    const roots: ListNode[] = []
    let path: Array<{ list: ListNode; item: ListItem }> = []
    const typeOf = (char: string): ListNode['tag'] =>
      char === '*' ? 'ul' : char === '#' ? 'ol' : 'dl'
    const itemOf = (char: string): ListItem['tag'] =>
      char === ';' ? 'dt' : char === ':' ? 'dd' : 'li'

    const add = (prefix: string, text: string) => {
      let common = 0
      while (
        common < prefix.length &&
        common < path.length &&
        path[common].list.tag === typeOf(prefix[common])
      ) {
        common++
      }
      // -> The last level is always a new item; only the levels above it can be carried on
      if (common === prefix.length) {
        common--
      }
      path = path.slice(0, common)
      for (let level = common; level < prefix.length; level++) {
        const char = prefix[level]
        const item: ListItem = { tag: itemOf(char), html: '', children: [] }
        const parent = level === 0 ? null : path[level - 1].item
        const siblings = parent ? parent.children : roots
        const last = siblings.at(-1)
        const list =
          level === common && level < path.length + 1 && last && last.tag === typeOf(char)
            ? last
            : { tag: typeOf(char), items: [] }
        if (list !== last) {
          siblings.push(list)
        }
        list.items.push(item)
        path.push({ list, item })
      }
      path.at(-1)!.item.html = this.#inline(text)
    }

    for (const line of lines) {
      const match = /^([*#:;]+)[ \t]*(.*)$/.exec(line)!
      const prefix = match[1]
      const text = match[2]
      if (prefix.endsWith(';')) {
        // -> `; term : definition` on one line
        const colon = definitionColon(text)
        if (colon >= 0) {
          add(prefix, text.slice(0, colon).trim())
          add(`${prefix.slice(0, -1)}:`, text.slice(colon + 1).trim())
          continue
        }
      }
      add(prefix, text)
    }
    return roots.map((list) => this.#listHtml(list, null)).join('')
  }

  /**
   * A list as HTML. A definition list keeps its shape where it has both terms and definitions, which
   * `htmlToMarkdown` writes as one. A run of `:` alone is how MediaWiki indents — a quote here, or a
   * paragraph of the item above it — and a run of `;` alone is a line in bold.
   */
  #listHtml(list: ListNode, parent: ListItem | null): string {
    const children = (item: ListItem) =>
      item.children.map((child) => this.#listHtml(child, item)).join('')
    if (list.tag !== 'dl') {
      return `<${list.tag}>${list.items.map((item) => `<li>${item.html}${children(item)}</li>`).join('')}</${list.tag}>`
    }
    const hasTerms = list.items.some((item) => item.tag === 'dt')
    const hasDefinitions = list.items.some((item) => item.tag === 'dd')
    if (hasTerms && hasDefinitions) {
      return `<dl>${list.items
        .map((item) => `<${item.tag}>${item.html}${children(item)}</${item.tag}>`)
        .join('')}</dl>`
    }
    const body = list.items
      .map((item) => {
        const html = item.tag === 'dt' && item.html ? `<strong>${item.html}</strong>` : item.html
        return `${html ? `<p>${html}</p>` : ''}${children(item)}`
      })
      .join('')
    return hasTerms || parent?.tag === 'li' ? body : `<blockquote>${body}</blockquote>`
  }

  /**
   * A table: `{|` to `|}`, `|-` between rows, `!` and `|` starting header and data cells, `!!` and
   * `||` between cells on one line, and `attributes |` before a cell's content. A line that starts none
   * of these goes on in the cell above it, which is how a cell holds a list or a second paragraph.
   *
   * Written as a plain HTML table with its spans: `htmlToMarkdown` makes it a markdown table when it can
   * be one, and keeps it as HTML when it cannot.
   */
  #table(lines: string[]): string {
    interface Cell {
      header: boolean
      attrs: string
      text: string
    }
    const rows: Cell[][] = []
    let row: Cell[] | null = null
    let caption = ''
    let nested = 0
    const cellOf = (header: boolean, raw: string): Cell => {
      const parts = splitTop(raw, '|')
      if (parts.length > 1 && !/[[{]/.test(parts[0])) {
        return { header, attrs: parts[0], text: parts.slice(1).join('|') }
      }
      return { header, attrs: '', text: raw }
    }
    const current = () => {
      if (!row) {
        row = []
        rows.push(row)
      }
      return row
    }

    for (const line of lines.slice(1)) {
      const trimmed = line.trimStart()
      const last = row ? (row as Cell[]).at(-1) : undefined
      if (nested > 0) {
        if (trimmed.startsWith('{|')) {
          nested++
        } else if (trimmed.startsWith('|}')) {
          nested--
        }
        if (last) {
          last.text += `\n${line}`
        }
        continue
      }
      if (trimmed.startsWith('{|')) {
        nested++
        if (last) {
          last.text += `\n${line}`
        }
        continue
      }
      if (trimmed.startsWith('|}')) {
        break
      }
      if (trimmed.startsWith('|+')) {
        caption = cellOf(false, trimmed.slice(2)).text.trim()
      } else if (trimmed.startsWith('|-')) {
        row = null
      } else if (trimmed.startsWith('!')) {
        for (const raw of splitTop(trimmed.slice(1), '!!').flatMap((part) =>
          splitTop(part, '||')
        )) {
          current().push(cellOf(true, raw))
        }
      } else if (trimmed.startsWith('|')) {
        for (const raw of splitTop(trimmed.slice(1), '||')) {
          current().push(cellOf(false, raw))
        }
      } else if (last) {
        last.text += `\n${line}`
      } else if (caption) {
        caption += ` ${trimmed}`
      }
    }

    const cellHtml = (cell: Cell) => {
      const tag = cell.header ? 'th' : 'td'
      const text = cell.text.trim()
      const html = text.includes('\n') ? this.blocks(text) : this.#inline(text)
      const attrs = ['colspan', 'rowspan']
        .map((name) => {
          const value = attributeOf(cell.attrs, name)
          return value && /^\d+$/.test(value) && value !== '1' ? ` ${name}="${value}"` : ''
        })
        .join('')
      const align =
        attributeOf(cell.attrs, 'align') ??
        /text-align\s*:\s*(left|right|center)/i.exec(cell.attrs)?.[1] ??
        ''
      return `<${tag}${attrs}${align ? ` align="${align.toLowerCase()}"` : ''}>${html}</${tag}>`
    }
    const filled = rows.filter((cells) => cells.length > 0)
    const rowHtml = (cells: Cell[]) => `<tr>${cells.map(cellHtml).join('')}</tr>`
    const captionHtml = caption ? `<p><strong>${this.#inline(caption)}</strong></p>` : ''
    const [first, ...others] = filled
    if (first && first.every((cell) => cell.header)) {
      return `${captionHtml}<table><thead>${rowHtml(first)}</thead><tbody>${others.map(rowHtml).join('')}</tbody></table>`
    }
    return `${captionHtml}<table><tbody>${filled.map(rowHtml).join('')}</tbody></table>`
  }

  // ----------------------------------------------------------------------------------------------
  // Inline
  // ----------------------------------------------------------------------------------------------

  /**
   * Inline text: whatever must not be looked inside is lifted out first — links, external links,
   * entities, the HTML MediaWiki allows, URLs (whose `//` and `''` would otherwise be read) — then the
   * rest is escaped and its apostrophes paired, a line at a time as MediaWiki pairs them.
   */
  #inline(text: string, { inLink = false, keepNewlines = false } = {}): string {
    let s = text
    if (!inLink) {
      s = this.#links(s)
      s = s.replace(EXTERNAL_LINK, (_, url: string, label: string | undefined) => {
        const href = url.startsWith('//') ? `https:${url}` : url
        const text = label?.trim()
          ? this.#inline(label.trim(), { inLink: true })
          : `[${++this.#bareLinks}]`
        return this.#slot(`<a href="${escapeHtml(href)}">${text}</a>`)
      })
    }
    s = s.replace(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (entity) => this.#slot(entity))
    s = s.replace(/<(\/?)([a-z][a-z0-9]*)\b([^>]*?)(\/?)>/gi, (match, close, rawName, attrs) =>
      this.#tag(match, close === '/', rawName.toLowerCase(), attrs)
    )
    if (!inLink) {
      s = s.replace(URL_PATTERN, (match: string) => {
        // -> Punctuation ending a sentence is not part of the address before it
        const url = match.replace(/[.,:;!?)'"]+$/, '')
        const tail = match.slice(url.length)
        return this.#slot(`<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`) + tail
      })
    }
    s = escapeHtml(s)
    const lines = s.split('\n').map(doQuotes)
    return keepNewlines ? lines.join('\n') : lines.join(' ').replace(/[ \t]{2,}/g, ' ')
  }

  /** An HTML tag MediaWiki lets an author write, as it is written here; anything else stays text. */
  #tag(match: string, close: boolean, name: string, attrs: string): string {
    const tag = INLINE_TAGS[name] ?? BLOCK_TAGS[name]
    if (tag === undefined) {
      return match
    }
    if (!tag) {
      return this.#slot('')
    }
    if (VOID_TAGS.has(tag)) {
      return close ? this.#slot('') : this.#slot(`<${tag}>`)
    }
    if (close) {
      return this.#slot(`</${tag}>`)
    }
    const kept = (KEPT_ATTRIBUTES[tag] ?? [])
      .map((attr) => {
        const value = attributeOf(attrs, attr)
        return value ? ` ${attr}="${escapeHtml(value)}"` : ''
      })
      .join('')
    return this.#slot(`<${tag}${kept}>`)
  }

  /** Every `[[…]]` in the text, a link's trailing letters joined to its label as MediaWiki joins them. */
  #links(text: string): string {
    if (!text.includes('[[')) {
      return text
    }
    let out = ''
    let at = 0
    for (let start = text.indexOf('[['); start >= 0; start = text.indexOf('[[', at)) {
      const end = matchingEnd(text, start, '[[', ']]')
      if (end < 0) {
        break
      }
      const trail = /^[a-z]+/.exec(text.slice(end))?.[0] ?? ''
      out += text.slice(at, start) + this.#link(text.slice(start + 2, end - 2), trail)
      at = end + trail.length
    }
    return out + text.slice(at)
  }

  /**
   * `[[target|label]]` — a page, a section, a file, a category, an interwiki link. What it returns is
   * a slot, or text for the inline pass to escape.
   */
  #link(inner: string, trail: string): string {
    const [rawTarget, ...options] = splitTop(inner, '|')
    const forced = /^\s*:/.test(rawTarget)
    let written = rawTarget.trim().replace(/^:\s*/, '')
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(written)) {
      // -> Not a link in MediaWiki either, which shows the brackets
      return `[[${inner}]]${trail}`
    }
    const subpage = this.#subpage(written)
    if (subpage) {
      written = subpage.target
    }
    const target = this.#titles.read(written)
    const labelHtml = () => {
      if (options.length > 0) {
        const label = options.join('|')
        if (label.trim()) {
          return this.#inline(label.trim(), { inLink: true }) + escapeHtml(trail)
        }
        // -> The pipe trick: `[[Help:Foo (bar)|]]` reads "Foo"
        return escapeHtml(target.name.replace(/\s*\([^)]*\)\s*$/, '').replace(/,.*$/, '') + trail)
      }
      return escapeHtml((subpage?.label ?? rawTarget.trim().replace(/^:\s*/, '')) + trail)
    }

    if (target.interwiki) {
      const url = INTERWIKI[target.interwiki].replace(
        '$1',
        encodeURIComponent(target.name.replaceAll(' ', '_'))
          .replaceAll('%2F', '/')
          .replaceAll('%3A', ':')
      )
      const fragment = target.fragment ? `#${encodeURIComponent(target.fragment)}` : ''
      return this.#slot(`<a href="${escapeHtml(url + fragment)}">${labelHtml()}</a>`)
    }
    if (target.ns === -1) {
      this.#losses.unresolvedLinks++
      return this.#slot(labelHtml())
    }
    if (target.ns === 14 && !forced) {
      this.tags.push(categoryTag(target.name))
      return trail
    }
    if (target.ns === 6 && !forced) {
      return this.#image(target.name, options) + trail
    }
    if (target.ns === 6 || target.ns === -2) {
      const href = this.#ctx.resolve.file(`6:${target.name}`)
      if (!href) {
        this.#losses.unresolvedLinks++
        return this.#slot(labelHtml())
      }
      return this.#slot(`<a href="${escapeHtml(href)}">${labelHtml()}</a>`)
    }

    const fragment = target.fragment
      ? `#${slugifyHeading(decodeEntities(target.fragment).replaceAll('_', ' '))}`
      : ''
    if (!target.name) {
      return this.#slot(`<a href="${fragment || '#'}">${labelHtml()}</a>`)
    }
    const found = this.#ctx.resolve.page(target.key)
    let path: string
    if (found) {
      path = found.path
    } else if (target.ns === 14) {
      // -> A category whose page did not come over is still a list of pages: the tag browser's
      return this.#slot(
        `<a href="/_tags?t=${encodeURIComponent(categoryTag(target.name))}">${labelHtml()}</a>`
      )
    } else {
      path = this.#missingPath(target)
    }
    return this.#slot(
      `<a href="${escapeHtml(`/${path === 'home' ? '' : path}${fragment}`)}">${labelHtml()}</a>`
    )
  }

  /**
   * `[[/Sub]]` and `[[../Sibling]]`, relative to the page they are on, and what the link reads when it
   * has no label: `[[/Sub/]]` drops the page's own name from it.
   */
  #subpage(written: string): { target: string; label: string } | null {
    if (!written.startsWith('/') && !written.startsWith('../')) {
      return null
    }
    const parts = this.#ctx.title.split('/')
    let rest = written
    while (rest.startsWith('../')) {
      parts.pop()
      rest = rest.slice(3)
    }
    const hideBase = rest.endsWith('/')
    const tail = rest.replace(/^\/|\/$/g, '')
    const target = tail ? `${parts.join('/')}/${tail}` : parts.join('/')
    return { target, label: hideBase ? tail : written }
  }

  /**
   * Where a page that is not part of the import would be: the folder of its namespace, plus its name.
   * Following the link then offers to create it there, as MediaWiki's red links do.
   */
  #missingPath(target: ParsedTitle): string {
    this.#losses.missingPages++
    const site = this.#ctx.site
    const ns = site.namespaces.find((entry) => entry.key === target.ns)
    const folder =
      ns?.folder ??
      [site.prefix, target.ns === 0 ? '' : pathSegmentFromTitle(ns?.name ?? '') || 'namespace']
        .filter(Boolean)
        .join('/')
    const segments = target.name.split('/').map((part) => pathSegmentFromTitle(part) || 'page')
    return [folder, ...segments].filter(Boolean).join('/') || 'home'
  }

  /**
   * `[[File:Name.png|thumb|200px|caption]]` — a picture where MediaWiki would show one, a link to the
   * file otherwise. Where it floats and how it is framed is MediaWiki's layout and is not kept; a
   * framed picture's caption is written under it.
   */
  #image(name: string, options: string[]): string {
    let width = ''
    let height = ''
    let framed = false
    let caption = ''
    let alt = ''
    let link: string | null = null
    for (const option of options) {
      const value = option.trim()
      const size = /^(\d*)(?:x(\d+))?\s*px$/i.exec(value)
      if (size) {
        width = size[1]
        height = size[2] ?? ''
      } else if (/^(?:thumb|thumbnail|frame|framed)$/i.test(value)) {
        framed = true
      } else if (
        /^(?:frameless|border|left|right|center|centre|none|baseline|sub|super|top|text-top|middle|bottom|text-bottom)$/i.test(
          value
        ) ||
        /^upright\b/i.test(value) ||
        /^(?:page|class|lang|lossy|thumbtime|start|end|loop|muted|thumb|thumbnail|upright)\s*=/i.test(
          value
        )
      ) {
        continue
      } else if (/^alt\s*=/i.test(value)) {
        alt = value.replace(/^alt\s*=\s*/i, '')
      } else if (/^link\s*=/i.test(value)) {
        link = value.replace(/^link\s*=\s*/i, '')
      } else {
        caption = option
      }
    }
    const html = this.#imageHtml(name, {
      width,
      height,
      caption: framed ? caption : '',
      alt: alt || caption,
      link
    })
    if (html) {
      return html
    }
    this.#losses.unresolvedLinks++
    return caption ? this.#slot(this.#inline(caption.trim())) : name
  }

  /** The picture (or the link, for a file that is not one), or null when the file is not in the import. */
  #imageHtml(
    name: string,
    {
      width,
      height,
      caption,
      alt,
      link = null
    }: { width: string; height: string; caption: string; alt?: string; link?: string | null }
  ): string | null {
    const href = this.#ctx.resolve.file(`6:${name}`)
    if (!href) {
      return null
    }
    const extension = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()
    const captionHtml = caption.trim() ? this.#inline(caption.trim()) : ''
    if (!IMAGE_EXTENSIONS.has(extension)) {
      return this.#slot(`<a href="${escapeHtml(href)}">${captionHtml || escapeHtml(name)}</a>`)
    }
    const altText = plainText(
      this.restore(
        this.#inline(
          (alt ?? caption)
            .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
            .replace(/\[(?:[a-z]+:)?\/\/\S+\s+([^\]]*)\]/gi, '$1'),
          { inLink: true }
        )
      )
    )
    // -> A height alone is not something `markdown-it-imsize` keeps the aspect of, so it is sized by width
    let img = `<img src="${escapeHtml(href)}" alt="${escapeHtml(altText)}"${width ? ` width="${width}"` : ''}${width && height ? ` height="${height}"` : ''}>`
    if (link && /^(?:https?:)?\/\//i.test(link)) {
      img = `<a href="${escapeHtml(link)}">${img}</a>`
    }
    if (!captionHtml) {
      return this.#slot(img)
    }
    // -> A framed picture is a block of its own in MediaWiki, its caption under it
    this.#slots.push(`<p>${img}<br><em>${captionHtml}</em></p>`)
    return `\uE000${this.#firstSlot + this.#slots.length - 1}\uE000`
  }
}

/**
 * Where a `; term : definition` line divides: the first colon that is not inside a link, a tag or an
 * address's `://`.
 */
function definitionColon(text: string): number {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('[[', i) || text.startsWith('{{', i)) {
      depth++
      i++
    } else if ((text.startsWith(']]', i) || text.startsWith('}}', i)) && depth > 0) {
      depth--
      i++
    } else if (text[i] === '<') {
      const close = text.indexOf('>', i)
      i = close < 0 ? i : close
    } else if (depth === 0 && text[i] === ':' && !text.startsWith('://', i)) {
      return i
    }
  }
  return -1
}

/**
 * `''italic''`, `'''bold'''` and `'''''both'''''` on one line, paired as MediaWiki pairs them
 * (`Parser::doQuotes`), including its guess at which `'''` was meant as an apostrophe and a pair of
 * italics when the counts do not add up, and closing whatever is still open at the end of the line.
 */
function doQuotes(line: string): string {
  const arr = line.split(/(''+)/)
  if (arr.length < 2) {
    return line
  }
  let italics = 0
  let bolds = 0
  for (let i = 1; i < arr.length; i += 2) {
    let len = arr[i].length
    if (len === 4) {
      arr[i - 1] += "'"
      arr[i] = "'''"
    } else if (len > 5) {
      arr[i - 1] += "'".repeat(len - 5)
      arr[i] = "'''''"
    }
    len = arr[i].length
    if (len === 2) {
      italics++
    } else if (len === 3) {
      bolds++
    } else if (len === 5) {
      italics++
      bolds++
    }
  }
  if (italics % 2 === 1 && bolds % 2 === 1) {
    let singleLetter = -1
    let multiLetter = -1
    let space = -1
    for (let i = 1; i < arr.length; i += 2) {
      if (arr[i].length !== 3) {
        continue
      }
      const before = arr[i - 1]
      const x1 = before.slice(-1)
      const x2 = before.slice(-2, -1)
      if (x1 === ' ') {
        if (space < 0) {
          space = i
        }
      } else if (x2 === ' ' || x2 === '') {
        singleLetter = i
        break
      } else if (multiLetter < 0) {
        multiLetter = i
      }
    }
    const pick = singleLetter >= 0 ? singleLetter : multiLetter >= 0 ? multiLetter : space
    if (pick >= 0) {
      arr[pick] = "''"
      arr[pick - 1] += "'"
    }
  }

  let out = ''
  let buffer = ''
  let state = ''
  for (let i = 0; i < arr.length; i++) {
    const part = arr[i]
    if (i % 2 === 0) {
      if (state === 'both') {
        buffer += part
      } else {
        out += part
      }
      continue
    }
    if (part.length === 2) {
      if (state === 'i') {
        out += '</em>'
        state = ''
      } else if (state === 'bi') {
        out += '</em>'
        state = 'b'
      } else if (state === 'ib') {
        out += '</strong></em><strong>'
        state = 'b'
      } else if (state === 'both') {
        out += `<strong><em>${buffer}</em>`
        state = 'b'
      } else {
        out += '<em>'
        state += 'i'
      }
    } else if (part.length === 3) {
      if (state === 'b') {
        out += '</strong>'
        state = ''
      } else if (state === 'bi') {
        out += '</em></strong><em>'
        state = 'i'
      } else if (state === 'ib') {
        out += '</strong>'
        state = 'i'
      } else if (state === 'both') {
        out += `<em><strong>${buffer}</strong>`
        state = 'i'
      } else {
        out += '<strong>'
        state += 'b'
      }
    } else if (part.length === 5) {
      if (state === 'b') {
        out += '</strong><em>'
        state = 'i'
      } else if (state === 'i') {
        out += '</em><strong>'
        state = 'b'
      } else if (state === 'bi') {
        out += '</em></strong>'
        state = ''
      } else if (state === 'ib') {
        out += '</strong></em>'
        state = ''
      } else if (state === 'both') {
        out += `<em><strong>${buffer}</strong></em>`
        state = ''
      } else {
        buffer = ''
        state = 'both'
      }
    }
  }
  if (state === 'b' || state === 'ib') {
    out += '</strong>'
  }
  if (state === 'i' || state === 'bi' || state === 'ib') {
    out += '</em>'
  }
  if (state === 'bi') {
    out += '</strong>'
  }
  if (state === 'both' && buffer) {
    out += `<strong><em>${buffer}</em></strong>`
  }
  return out
}
