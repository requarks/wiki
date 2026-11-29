// Adapted from markdown-it-cjk-friendly by Tatsunori Uchino (MIT)
// Original source https://github.com/tats-u/markdown-cjk-friendly/tree/main/packages/markdown-it-cjk-friendly
// Specification https://github.com/tats-u/markdown-cjk-friendly/blob/main/specification.md

/**
 * Emphasis that works in Chinese, Japanese and Korean text.
 *
 * CommonMark decides whether a `**` may open or close emphasis from the characters on either side of
 * it, and a closing run preceded by punctuation only counts when what follows is whitespace or
 * punctuation too. In English there is nearly always a space there; in CJK text there never is. So
 * `**漢字：**漢字` -- bold ending on a full-width colon, as the Visual editor writes it -- is not
 * emphasis at all, and the page shows the asterisks. Every writer of CJK markdown meets this
 * eventually: a bold ending on `。`, `」` or `）` is as ordinary there as one ending on a word.
 *
 * The extension relaxes the rule for `*` (and every other delimiter that may split a word, which in
 * this renderer is also `~~`, `==`, `~`, `^` and `_` when underline is on), and only when a CJK
 * character is directly next to the run: such a run may then open and close regardless of what
 * punctuation stands on its other side. Text with no CJK character beside a delimiter parses exactly
 * as CommonMark says, which is why it can be switched on for a site without changing what its
 * existing pages mean -- apart from the CJK runs that were broken before.
 *
 * Upstream reaches the same answer through `get-east-asian-width`, a lookup over the whole of
 * Unicode, of which it asks one question: is this code point CJK. `CJK` below is that answer written
 * down once instead -- the code points whose East Asian Width is Wide, Fullwidth or Halfwidth (Unicode
 * 17), less the Ambiguous ones and the emoji, plus Hangul, which Unicode leaves Neutral. Above U+1F000
 * only the Enclosed Ideographic Supplement is kept: everything else wide out there is a pictograph.
 */
const CJK = new RegExp(
  '[' +
    String.raw`\u{1100}-\u{11FF}\u{20A9}\u{2329}-\u{232A}\u{2630}-\u{2637}\u{268A}-\u{268F}` +
    String.raw`\u{2E80}-\u{2E99}\u{2E9B}-\u{2EF3}\u{2F00}-\u{2FD5}\u{2FF0}-\u{303E}\u{3041}-\u{3096}` +
    String.raw`\u{3099}-\u{30FF}\u{3105}-\u{312F}\u{3131}-\u{318E}\u{3190}-\u{31E5}\u{31EF}-\u{321E}` +
    String.raw`\u{3220}-\u{3247}\u{3250}-\u{A48C}\u{A490}-\u{A4C6}\u{A960}-\u{A97C}\u{AC00}-\u{D7A3}` +
    String.raw`\u{D7B0}-\u{D7C6}\u{D7CB}-\u{D7FB}\u{F900}-\u{FAFF}\u{FE10}-\u{FE19}\u{FE30}-\u{FE52}` +
    String.raw`\u{FE54}-\u{FE66}\u{FE68}-\u{FE6B}\u{FF01}-\u{FFBE}\u{FFC2}-\u{FFC7}\u{FFCA}-\u{FFCF}` +
    String.raw`\u{FFD2}-\u{FFD7}\u{FFDA}-\u{FFDC}\u{FFE0}-\u{FFE6}\u{FFE8}-\u{FFEE}\u{16FE0}-\u{16FE4}` +
    String.raw`\u{16FF0}-\u{16FF6}\u{17000}-\u{18CDA}\u{18CFF}-\u{18D20}\u{18D80}-\u{18DF2}` +
    String.raw`\u{18E00}-\u{19191}\u{191A0}-\u{191D2}\u{1AFF0}-\u{1AFF3}\u{1AFF5}-\u{1AFFB}` +
    String.raw`\u{1AFFD}-\u{1AFFE}\u{1B000}-\u{1B128}\u{1B132}\u{1B150}-\u{1B152}\u{1B155}` +
    String.raw`\u{1B164}-\u{1B168}\u{1B170}-\u{1B2FB}\u{1D300}-\u{1D356}\u{1D360}-\u{1D376}` +
    String.raw`\u{1F200}\u{1F202}\u{1F210}-\u{1F219}\u{1F21B}-\u{1F22E}\u{1F230}-\u{1F231}\u{1F237}` +
    String.raw`\u{1F23B}\u{1F240}-\u{1F248}\u{1F260}-\u{1F265}\u{20000}-\u{2FFFD}\u{30000}-\u{3FFFD}` +
    ']',
  'u'
)

const SPACE_SEPARATOR = /\p{Zs}/u

/** The quotation marks a CJK font draws full-width when VS2 follows them: `‘` `’` `“` `”`. */
const QUOTATION_MARKS = new Set([0x2018, 0x2019, 0x201c, 0x201d])

function isCjk(code) {
  return code >= 0x1100 && CJK.test(String.fromCodePoint(code))
}

/** VS1 to VS15: a variation selector that is not the emoji one (VS16). */
function isTextVariationSelector(code) {
  return code >= 0xfe00 && code <= 0xfe0e
}

/** An ideographic variation selector, which only ever follows a CJK ideograph. */
function isIdeographicVariationSelector(code) {
  return code >= 0xe0100 && code <= 0xe01ef
}

/**
 * The code point that ends at `pos`, and where it starts. A space before the start of the source, as
 * markdown-it itself reads it.
 *
 * @returns {[number, number]}
 */
function codePointBefore(src, pos) {
  if (pos <= 0) {
    return [0x20, -1]
  }
  const code = src.charCodeAt(pos - 1)
  if ((code & 0xfc00) !== 0xdc00) {
    return [code, pos - 1]
  }
  const pair = src.codePointAt(pos - 2)
  return pair > 0xffff ? [pair, pos - 2] : [code, pos - 1]
}

export default function cjkFriendly(md) {
  const { isMdAsciiPunct, isPunctCharCode, isWhiteSpace } = md.utils
  const isPunct = (code) => isMdAsciiPunct(code) || isPunctCharCode(code)

  /*
    `scanDelims` is the one place every delimiter rule asks whether a run may open or close -- the
    core's emphasis and strikethrough, and the plugins' `==`, `~`, `^` and `_` alike -- and the state
    class is per instance (`md.inline.State`), so subclassing it here changes this renderer and no
    other markdown-it in the app.
  */
  class CjkFriendlyState extends md.inline.State {
    scanDelims(start, canSplitWord) {
      const max = this.posMax
      const marker = this.src.charCodeAt(start)

      /*
        A variation selector is not what the reader sees, so the character it modifies is the one the
        rules ask about -- unless that is a space, which a selector cannot modify. Which form of the
        character it asks for matters to the CJK test below, through `twoBack`.
      */
      const [lastChar, lastCharPos] = codePointBefore(this.src, start)
      let lastMainChar = lastChar
      let twoBack = null
      if (isTextVariationSelector(lastChar)) {
        twoBack = codePointBefore(this.src, lastCharPos)[0]
        if (!SPACE_SEPARATOR.test(String.fromCodePoint(twoBack))) {
          lastMainChar = twoBack
        }
      }

      let pos = start
      while (pos < max && this.src.charCodeAt(pos) === marker) {
        pos++
      }
      const count = pos - start
      const nextChar = pos < max ? this.src.codePointAt(pos) : 0x20

      const isLastWhiteSpace = isWhiteSpace(lastMainChar)
      const isNextWhiteSpace = isWhiteSpace(nextChar)
      if (isLastWhiteSpace || isNextWhiteSpace) {
        return { can_open: !isNextWhiteSpace, can_close: !isLastWhiteSpace, length: count }
      }

      /*
        With whitespace out of the way, CommonMark's flanking rules come down to these two lines
        (`_`, which may not split a word, stops here); the extension is the CJK term for the rest.
      */
      const isLastPunctChar = isPunct(lastMainChar)
      const isNextPunctChar = isPunct(nextChar)
      let leftFlanking = isLastPunctChar
      let rightFlanking = isNextPunctChar
      if (canSplitWord) {
        const isPreviousCjk =
          twoBack !== null
            ? isCjk(twoBack) || (lastChar === 0xfe01 && QUOTATION_MARKS.has(twoBack))
            : isCjk(lastChar) || isIdeographicVariationSelector(lastChar)
        const isEitherCjk = isPreviousCjk || isCjk(nextChar)
        leftFlanking ||= isEitherCjk || !isNextPunctChar
        rightFlanking ||= isEitherCjk || !isLastPunctChar
      }
      return { can_open: leftFlanking, can_close: rightFlanking, length: count }
    }
  }

  md.inline.State = CjkFriendlyState
}
