/**
 * Code point inspection, for the Unicode inspector (`ToolUnicode.vue`).
 *
 * Everything comes from the platform -- general category and script from `\p{...}` property escapes,
 * encodings from `TextEncoder` and the string itself, graphemes from `Intl.Segmenter` -- so no
 * Unicode database ships with the tool. The one thing that would need one, a character's name, is
 * given only for the invisible characters flagged below, whose names are the point of flagging them.
 */

/** The general categories, two-letter codes of UAX #44, tested in this order. */
const GENERAL_CATEGORIES = [
  'Lu',
  'Ll',
  'Lt',
  'Lm',
  'Lo',
  'Mn',
  'Mc',
  'Me',
  'Nd',
  'Nl',
  'No',
  'Pc',
  'Pd',
  'Ps',
  'Pe',
  'Pi',
  'Pf',
  'Po',
  'Sm',
  'Sc',
  'Sk',
  'So',
  'Zs',
  'Zl',
  'Zp',
  'Cc',
  'Cf',
  'Cs',
  'Co',
  'Cn'
].map((code) => ({ code, test: new RegExp(`^\\p{gc=${code}}$`, 'u') }))

/**
 * The scripts worth telling apart where text is checked for look-alikes. `Common` and `Inherited`
 * are the values for punctuation, digits and combining marks shared by every script; anything not
 * listed is reported as `Other` rather than guessed at.
 */
const SCRIPTS = [
  'Latin',
  'Greek',
  'Cyrillic',
  'Armenian',
  'Hebrew',
  'Arabic',
  'Syriac',
  'Thaana',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Thai',
  'Lao',
  'Tibetan',
  'Myanmar',
  'Georgian',
  'Hangul',
  'Ethiopic',
  'Cherokee',
  'Khmer',
  'Mongolian',
  'Hiragana',
  'Katakana',
  'Bopomofo',
  'Han',
  'Common',
  'Inherited'
].map((name) => ({ name, test: new RegExp(`^\\p{Script=${name}}$`, 'u') }))

/**
 * The invisible characters a reader most needs pointed out, with their Unicode names and the short
 * form drawn in place of the character. `bidi` marks the directional controls, the ones that can make
 * text read differently from the order it is stored in.
 */
const INVISIBLES = new Map([
  [0x00a0, { name: 'NO-BREAK SPACE', abbr: 'NBSP' }],
  [0x00ad, { name: 'SOFT HYPHEN', abbr: 'SHY' }],
  [0x034f, { name: 'COMBINING GRAPHEME JOINER', abbr: 'CGJ' }],
  [0x061c, { name: 'ARABIC LETTER MARK', abbr: 'ALM', bidi: true }],
  [0x180e, { name: 'MONGOLIAN VOWEL SEPARATOR', abbr: 'MVS' }],
  [0x200b, { name: 'ZERO WIDTH SPACE', abbr: 'ZWSP' }],
  [0x200c, { name: 'ZERO WIDTH NON-JOINER', abbr: 'ZWNJ' }],
  [0x200d, { name: 'ZERO WIDTH JOINER', abbr: 'ZWJ' }],
  [0x200e, { name: 'LEFT-TO-RIGHT MARK', abbr: 'LRM', bidi: true }],
  [0x200f, { name: 'RIGHT-TO-LEFT MARK', abbr: 'RLM', bidi: true }],
  [0x202a, { name: 'LEFT-TO-RIGHT EMBEDDING', abbr: 'LRE', bidi: true }],
  [0x202b, { name: 'RIGHT-TO-LEFT EMBEDDING', abbr: 'RLE', bidi: true }],
  [0x202c, { name: 'POP DIRECTIONAL FORMATTING', abbr: 'PDF', bidi: true }],
  [0x202d, { name: 'LEFT-TO-RIGHT OVERRIDE', abbr: 'LRO', bidi: true }],
  [0x202e, { name: 'RIGHT-TO-LEFT OVERRIDE', abbr: 'RLO', bidi: true }],
  [0x202f, { name: 'NARROW NO-BREAK SPACE', abbr: 'NNBSP' }],
  [0x2060, { name: 'WORD JOINER', abbr: 'WJ' }],
  [0x2061, { name: 'FUNCTION APPLICATION', abbr: 'FA' }],
  [0x2062, { name: 'INVISIBLE TIMES', abbr: 'IT' }],
  [0x2063, { name: 'INVISIBLE SEPARATOR', abbr: 'IS' }],
  [0x2064, { name: 'INVISIBLE PLUS', abbr: 'IP' }],
  [0x2066, { name: 'LEFT-TO-RIGHT ISOLATE', abbr: 'LRI', bidi: true }],
  [0x2067, { name: 'RIGHT-TO-LEFT ISOLATE', abbr: 'RLI', bidi: true }],
  [0x2068, { name: 'FIRST STRONG ISOLATE', abbr: 'FSI', bidi: true }],
  [0x2069, { name: 'POP DIRECTIONAL ISOLATE', abbr: 'PDI', bidi: true }],
  [0xfeff, { name: 'ZERO WIDTH NO-BREAK SPACE (BYTE ORDER MARK)', abbr: 'BOM' }]
])

/** The normalization forms, in the order shown. */
export const NORMALIZATION_FORMS = ['NFC', 'NFD', 'NFKC', 'NFKD']

/** How many code points the table lists; the counts cover the whole text regardless. */
export const ROW_LIMIT = 2000

const encoder = new TextEncoder()

/** `U+0041`: at least four hexadecimal digits, uppercase. */
export function codePointLabel(cp) {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
}

function generalCategory(char) {
  return GENERAL_CATEGORIES.find((category) => category.test.test(char))?.code ?? 'Cn'
}

function script(char) {
  return SCRIPTS.find((entry) => entry.test.test(char))?.name ?? 'Other'
}

/**
 * What a cell shows for the character: itself where it can be seen, a dotted circle carrying a
 * combining mark, a control picture for a C0 control, and the short name for the invisible rest.
 */
function displayOf(char, cp, category, invisible) {
  if (invisible) return invisible.abbr
  if (category === 'Cc') {
    if (cp < 0x20) return String.fromCodePoint(0x2400 + cp)
    if (cp === 0x7f) return '␡'
    return ''
  }
  if (category.startsWith('M')) return `◌${char}`
  if (category === 'Zs' || category === 'Zl' || category === 'Zp') return '␣'
  if (category === 'Cf' || category === 'Cs' || category === 'Cn' || category === 'Co') return ''
  return char
}

/**
 * The flags a row carries, keys of `tools.unicode.flag.*`. A character outside ASCII is the mildest
 * of them and is listed only where nothing more specific applies.
 */
function flagsOf(cp, category, invisible) {
  const flags = []
  if (invisible?.bidi) flags.push('bidi')
  else if (invisible || category === 'Cf') flags.push('invisible')
  if (category.startsWith('M')) flags.push('combining')
  if (category === 'Cc' && cp !== 0x0a && cp !== 0x0d && cp !== 0x09) flags.push('control')
  if (category === 'Zs' && cp !== 0x20 && !invisible) flags.push('space')
  if (category === 'Co') flags.push('privateUse')
  if (category === 'Cn') flags.push('unassigned')
  if (category === 'Cs') flags.push('surrogate')
  if (flags.length === 0 && cp > 0x7f) flags.push('nonAscii')
  return flags
}

/**
 * Every code point of `text`, up to `ROW_LIMIT` of them, and its lengths counted four ways.
 * A lone surrogate is its own row, flagged, rather than an error: finding one is a reason to look.
 */
export function inspect(text) {
  const rows = []
  const flagCounts = {}
  let codePoints = 0
  let utf8Bytes = 0
  for (const char of text) {
    const cp = char.codePointAt(0)
    const category = generalCategory(char)
    const invisible = INVISIBLES.get(cp)
    const flags = flagsOf(cp, category, invisible)
    for (const flag of flags) {
      flagCounts[flag] = (flagCounts[flag] ?? 0) + 1
    }
    // -> A lone surrogate is written as U+FFFD by TextEncoder: three bytes, as a decoder will see it
    const utf8 = encoder.encode(char)
    utf8Bytes += utf8.length
    codePoints++
    if (rows.length < ROW_LIMIT) {
      rows.push({
        index: codePoints,
        cp,
        label: codePointLabel(cp),
        display: displayOf(char, cp, category, invisible),
        name: invisible?.name ?? '',
        category,
        script: script(char),
        // -> None for a lone surrogate, which has no UTF-8 form: the bytes counted are U+FFFD's
        utf8:
          category === 'Cs'
            ? ''
            : Array.from(utf8, (byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(
                ' '
              ),
        utf16: Array.from({ length: char.length }, (_, i) =>
          char.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
        ).join(' '),
        flags
      })
    }
  }
  return {
    rows,
    truncated: codePoints > rows.length,
    codePoints,
    utf16Units: text.length,
    utf8Bytes,
    graphemes: countGraphemes(text),
    flagCounts
  }
}

/** User-perceived characters, where the platform can segment them; null where it cannot. */
function countGraphemes(text) {
  if (typeof Intl.Segmenter !== 'function') {
    return null
  }
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length
}

/** The text as a run of `U+XXXX`, the notation RFCs name characters in. */
export function toCodePointNotation(text) {
  return Array.from(text, (char) => codePointLabel(char.codePointAt(0))).join(' ')
}
