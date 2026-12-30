/**
 * A text on one line and with nothing unprintable in it: each control character, line breaks and form
 * feeds included, becomes a space. For a value shown in many places, not all of them HTML.
 */
export function withoutControls(text: string): string {
  return text.replaceAll(/\p{Cc}/gu, ' ')
}

/**
 * Whether `at` falls between the two halves of a surrogate pair — an emoji, or anything else outside
 * the BMP. Text cut there holds half a character, which has no UTF-8 encoding, which strict JSON
 * parsers and Postgres's json types refuse, and which matches nothing it is later looked for in.
 */
export function splitsPair(text: string, at: number): boolean {
  if (at <= 0 || at >= text.length) {
    return false
  }
  const before = text.charCodeAt(at - 1)
  const after = text.charCodeAt(at)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
}

/**
 * Where to cut a text so that no character is split: `at`, or one back from it when it falls inside a
 * surrogate pair. Back rather than forward, so that a text cut to a limit never goes over it.
 */
export function cutPoint(text: string, at: number): number {
  return splitsPair(text, at) ? at - 1 : at
}
