/**
 * Punycode (RFC 3492) and the domain names built on it, for the Punycode tool (`ToolPunycode.vue`)
 * and the URI parser's Unicode host.
 *
 * The encoder and decoder are the RFC's reference algorithm, section 6, over code points. A whole
 * domain name is turned to ASCII by the browser's own `URL`, which applies the UTS #46 mapping IDNA
 * needs (case folding, width mapping, the disallowed characters) -- a table nothing here should
 * carry a copy of. Back to Unicode is the decoder, label by label.
 */

const BASE = 36
const TMIN = 1
const TMAX = 26
const SKEW = 38
const DAMP = 700
const INITIAL_BIAS = 72
const INITIAL_N = 128
const DELIMITER = '-'
const MAX_INT = 0x7fffffff

/** The prefix marking a label as Punycode, the ACE prefix of IDNA. */
export const ACE_PREFIX = 'xn--'

/** The full stops UTS #46 treats as label separators: ASCII, ideographic, fullwidth, halfwidth. */
const LABEL_SEPARATORS = /[.。．｡]/

/** RFC 3492 section 6.1. */
function adapt(delta, numPoints, firstTime) {
  let scaled = firstTime ? Math.floor(delta / DAMP) : Math.floor(delta / 2)
  scaled += Math.floor(scaled / numPoints)
  let k = 0
  while (scaled > ((BASE - TMIN) * TMAX) / 2) {
    scaled = Math.floor(scaled / (BASE - TMIN))
    k += BASE
  }
  return k + Math.floor(((BASE - TMIN + 1) * scaled) / (scaled + SKEW))
}

/** The threshold of the digit at position `k`, section 6.2. */
function threshold(k, bias) {
  if (k <= bias) return TMIN
  if (k >= bias + TMAX) return TMAX
  return k - bias
}

/** 0-25 are `a`-`z`, 26-35 are `0`-`9`. */
function digitToChar(digit) {
  return String.fromCharCode(digit < 26 ? 97 + digit : 22 + digit)
}

/** Either case of a letter, or a decimal digit; -1 for anything else. */
function charToDigit(code) {
  if (code >= 48 && code <= 57) return code - 22
  if (code >= 65 && code <= 90) return code - 65
  if (code >= 97 && code <= 122) return code - 97
  return -1
}

/**
 * A string as Punycode, with no `xn--` and no mapping: the raw transformation, case and all.
 *
 * @returns {{ value: string } | { error: 'surrogate' | 'overflow' }}
 */
export function punycodeEncode(input) {
  if (!input.isWellFormed()) {
    return { error: 'surrogate' }
  }
  const codePoints = Array.from(input, (char) => char.codePointAt(0))
  let output = codePoints
    .filter((cp) => cp < 128)
    .map((cp) => String.fromCharCode(cp))
    .join('')
  const basicCount = output.length
  let handled = basicCount
  if (basicCount > 0) {
    output += DELIMITER
  }

  let n = INITIAL_N
  let delta = 0
  let bias = INITIAL_BIAS
  while (handled < codePoints.length) {
    const next = Math.min(...codePoints.filter((cp) => cp >= n))
    if (next - n > Math.floor((MAX_INT - delta) / (handled + 1))) {
      return { error: 'overflow' }
    }
    delta += (next - n) * (handled + 1)
    n = next
    for (const cp of codePoints) {
      if (cp < n && ++delta > MAX_INT) {
        return { error: 'overflow' }
      }
      if (cp === n) {
        let q = delta
        for (let k = BASE; ; k += BASE) {
          const t = threshold(k, bias)
          if (q < t) {
            break
          }
          output += digitToChar(t + ((q - t) % (BASE - t)))
          q = Math.floor((q - t) / (BASE - t))
        }
        output += digitToChar(q)
        bias = adapt(delta, handled + 1, handled === basicCount)
        delta = 0
        handled++
      }
    }
    delta++
    n++
  }
  return { value: output }
}

/**
 * Raw Punycode back to the string it encodes.
 *
 * @returns {{ value: string }
 *   | { error: 'basic' | 'truncated' | 'overflow' | 'codePoint' }
 *   | { error: 'digit', char: string }}
 */
export function punycodeDecode(input) {
  const delimiterAt = input.lastIndexOf(DELIMITER)
  const output = []
  // -> Everything before the last delimiter is copied as it is, and has to be ASCII
  for (const char of delimiterAt > 0 ? input.slice(0, delimiterAt) : '') {
    const code = char.codePointAt(0)
    if (code >= 128) {
      return { error: 'basic' }
    }
    output.push(code)
  }

  let n = INITIAL_N
  let i = 0
  let bias = INITIAL_BIAS
  let pos = delimiterAt > 0 ? delimiterAt + 1 : 0
  while (pos < input.length) {
    const oldI = i
    let w = 1
    for (let k = BASE; ; k += BASE) {
      if (pos >= input.length) {
        return { error: 'truncated' }
      }
      const char = input[pos++]
      const digit = charToDigit(char.charCodeAt(0))
      if (digit < 0) {
        return { error: 'digit', char }
      }
      if (digit > Math.floor((MAX_INT - i) / w)) {
        return { error: 'overflow' }
      }
      i += digit * w
      const t = threshold(k, bias)
      if (digit < t) {
        break
      }
      if (w > Math.floor(MAX_INT / (BASE - t))) {
        return { error: 'overflow' }
      }
      w *= BASE - t
    }
    const length = output.length + 1
    bias = adapt(i - oldI, length, oldI === 0)
    if (Math.floor(i / length) > MAX_INT - n) {
      return { error: 'overflow' }
    }
    n += Math.floor(i / length)
    i %= length
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) {
      return { error: 'codePoint' }
    }
    output.splice(i, 0, n)
    i++
  }
  return { value: String.fromCodePoint(...output) }
}

/**
 * A domain name in its ASCII form, as the browser's `URL` makes it: UTS #46 mapping, then each label
 * that is not ASCII encoded and prefixed with `xn--`.
 *
 * The characters that would change how `http://<name>/` is parsed -- a slash, a question mark, an at
 * sign and the like -- are refused first, since `URL` would otherwise read them as the end of the
 * host and answer for a shorter name.
 *
 * @returns {{ value: string } | { error: 'empty' | 'forbidden' | 'invalid' }}
 */
export function domainToAscii(domain) {
  const name = domain.trim()
  if (!name) {
    return { error: 'empty' }
  }
  if (/[\s/?#@:\\[\]%]/.test(name)) {
    return { error: 'forbidden' }
  }
  try {
    return { value: new URL(`http://${name}/`).hostname }
  } catch {
    return { error: 'invalid' }
  }
}

/**
 * Every label of a domain name, each `xn--` label decoded. Separated at the full stops UTS #46
 * accepts, so a name typed with ideographic ones splits the same way.
 *
 * @returns {Array<{ label: string, unicode: string, ace: boolean, error?: object }>}
 */
export function decodeLabels(domain) {
  return domain.split(LABEL_SEPARATORS).map((label) => {
    if (!label.toLowerCase().startsWith(ACE_PREFIX)) {
      return { label, unicode: label, ace: false }
    }
    const decoded = punycodeDecode(label.slice(ACE_PREFIX.length))
    return decoded.error
      ? { label, unicode: '', ace: true, error: decoded }
      : { label, unicode: decoded.value, ace: true }
  })
}

/** A domain name with its `xn--` labels decoded, or null where one does not decode. */
export function domainToUnicode(domain) {
  const labels = decodeLabels(domain)
  return labels.some((label) => label.error) ? null : labels.map((label) => label.unicode).join('.')
}

/**
 * What DNS refuses of an ASCII name that `URL` lets through: a label over 63 octets, a name over 253,
 * an empty label between two dots. A final dot, naming the root, is not an empty label.
 *
 * @returns {Array<{ problem: 'labelTooLong', label: string } | { problem: 'nameTooLong' | 'emptyLabel' }>}
 */
export function dnsLengthProblems(ascii) {
  const name = ascii.endsWith('.') ? ascii.slice(0, -1) : ascii
  const problems = []
  const labels = name.split('.')
  for (const label of labels) {
    if (label.length > 63) {
      problems.push({ problem: 'labelTooLong', label })
    }
  }
  if (labels.some((label) => label === '')) {
    problems.push({ problem: 'emptyLabel' })
  }
  if (name.length > 253) {
    problems.push({ problem: 'nameTooLong' })
  }
  return problems
}
