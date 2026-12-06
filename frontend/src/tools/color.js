/**
 * Colour parsing and conversion for the colour converter (`ToolColor.vue`).
 *
 * Pure functions, so they can be checked outside a browser. A colour is held as sRGB channels in
 * 0–255 -- fractional, so a round trip through HSL or OKLCH does not drift -- plus an alpha in 0–1.
 * OKLCH uses Björn Ottosson's OKLab matrices (https://bottosson.github.io/posts/oklab/).
 */

/** The CSS named colours, `name:rrggbb`. Synonyms (`aqua` / `cyan`, `gray` / `grey`) are all here. */
const NAMED_SOURCE =
  'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,' +
  'bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,' +
  'burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,' +
  'cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,' +
  'darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,' +
  'darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,' +
  'darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,' +
  'darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,' +
  'dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,' +
  'forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,' +
  'goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,' +
  'hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,' +
  'lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,' +
  'lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,' +
  'lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,' +
  'lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,' +
  'lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,' +
  'mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,' +
  'mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,' +
  'mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,' +
  'navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,' +
  'orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,' +
  'palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,' +
  'powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,' +
  'royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,' +
  'seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,' +
  'slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,' +
  'thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,' +
  'whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32'

const NAMED = new Map(NAMED_SOURCE.split(',').map((pair) => pair.split(':')))

/** `rrggbb` → every name for it, for the reverse lookup. */
const NAMES_BY_HEX = new Map()
for (const [name, hex] of NAMED) {
  NAMES_BY_HEX.set(hex, [...(NAMES_BY_HEX.get(hex) ?? []), name])
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

/** Round to at most `digits` decimals, without trailing zeros. */
export function round(value, digits = 0) {
  const factor = 10 ** digits
  const rounded = Math.round(value * factor) / factor
  // -> `-0` reads as a mistake
  return Object.is(rounded, -0) ? 0 : rounded
}

// PARSING

/** A number, optionally a percentage. Null when it is neither. */
function parseNumber(token) {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/i.exec(token)
  if (!match) {
    return null
  }
  return { value: Number.parseFloat(match[1]), percent: match[2] === '%' }
}

/** A hue in degrees: a bare number, or one with `deg`, `rad`, `grad` or `turn`. */
function parseHue(token) {
  if (token === 'none') {
    return 0
  }
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i.exec(token)
  if (!match) {
    return null
  }
  const value = Number.parseFloat(match[1])
  const unit = (match[2] ?? 'deg').toLowerCase()
  const degrees =
    unit === 'rad'
      ? (value * 180) / Math.PI
      : unit === 'grad'
        ? value * 0.9
        : unit === 'turn'
          ? value * 360
          : value
  return ((degrees % 360) + 360) % 360
}

/** An alpha: a number in 0–1 or a percentage. Absent is opaque. */
function parseAlpha(token) {
  if (token === undefined) {
    return 1
  }
  if (token === 'none') {
    return 0
  }
  const num = parseNumber(token)
  if (!num) {
    return null
  }
  return clamp(num.percent ? num.value / 100 : num.value, 0, 1)
}

/** A component that is a fraction of `scale` when given as a percentage, and as-is otherwise. */
function parseScaled(token, scale, { percentOnly = false } = {}) {
  if (token === 'none') {
    return 0
  }
  const num = parseNumber(token)
  if (!num || (percentOnly && !num.percent && token !== '0')) {
    return null
  }
  return num.percent ? (num.value / 100) * scale : num.value
}

function parseHex(input) {
  const match = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(input)
  if (!match) {
    return null
  }
  let hex = match[1]
  if (hex.length <= 4) {
    hex = [...hex].map((ch) => ch + ch).join('')
  }
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? round(Number.parseInt(hex.slice(6, 8), 16) / 255, 3) : 1
  }
}

/**
 * `name(a b c / alpha)` or the legacy `name(a, b, c, alpha)`, as its name and its tokens. Null when
 * the input is not shaped like a colour function at all.
 */
function splitFunction(input) {
  const match = /^([a-z]+)\(\s*(.*?)\s*\)$/i.exec(input)
  if (!match) {
    return null
  }
  const [main, alpha, extra] = match[2].split('/')
  if (extra !== undefined) {
    return null
  }
  const tokens = main
    .trim()
    .split(/\s*,\s*|\s+/)
    .filter(Boolean)
  // -> The legacy comma form carries the alpha as a fourth argument
  if (alpha === undefined && tokens.length === 4 && main.includes(',')) {
    return { name: match[1].toLowerCase(), tokens: tokens.slice(0, 3), alpha: tokens[3] }
  }
  return { name: match[1].toLowerCase(), tokens, alpha: alpha?.trim() }
}

function parseFunction(input) {
  const fn = splitFunction(input)
  if (!fn || fn.tokens.length !== 3) {
    return null
  }
  const a = parseAlpha(fn.alpha)
  if (a === null) {
    return null
  }
  const [t1, t2, t3] = fn.tokens

  switch (fn.name) {
    case 'rgb':
    case 'rgba': {
      const channels = [t1, t2, t3].map((token) => parseScaled(token, 255))
      if (channels.includes(null)) {
        return null
      }
      const [r, g, b] = channels.map((value) => clamp(value, 0, 255))
      return { r, g, b, a }
    }
    case 'hsl':
    case 'hsla': {
      const h = parseHue(t1)
      const s = parseScaled(t2, 100)
      const l = parseScaled(t3, 100)
      if (h === null || s === null || l === null) {
        return null
      }
      return { ...hslToRgb(h, clamp(s, 0, 100), clamp(l, 0, 100)), a }
    }
    case 'hwb': {
      const h = parseHue(t1)
      const w = parseScaled(t2, 100)
      const bl = parseScaled(t3, 100)
      if (h === null || w === null || bl === null) {
        return null
      }
      return { ...hwbToRgb(h, clamp(w, 0, 100), clamp(bl, 0, 100)), a }
    }
    case 'oklch': {
      // -> L is 0–1 (or 0–100%), C is unbounded with 100% meaning 0.4, per CSS Color 4
      const l = parseScaled(t1, 1)
      const c = parseScaled(t2, 0.4)
      const h = parseHue(t3)
      if (l === null || c === null || h === null) {
        return null
      }
      return { ...oklchToRgb(clamp(l, 0, 1), Math.max(0, c), h), a }
    }
    default:
      return null
  }
}

/**
 * A colour from what was typed: hex, `rgb()`, `hsl()`, `hwb()`, `oklch()` or a CSS name. Null when it
 * is none of those -- the component then asks the browser, which knows the rest of CSS.
 */
export function parseColor(input) {
  const value = input.trim().toLowerCase()
  if (!value) {
    return null
  }
  if (value === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 }
  }
  if (NAMED.has(value)) {
    return parseHex(NAMED.get(value))
  }
  return parseHex(value) ?? parseFunction(value)
}

// CONVERSIONS

export function hslToRgb(h, s, l) {
  s /= 100
  l /= 100
  const k = (n) => (n + h / 30) % 12
  const f = (n) => l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 }
}

export function hwbToRgb(h, w, b) {
  w /= 100
  b /= 100
  // -> Past 100% together, the two are scaled down to a grey, per CSS Color 4
  if (w + b >= 1) {
    const grey = (w / (w + b)) * 255
    return { r: grey, g: grey, b: grey }
  }
  const rgb = hslToRgb(h, 100, 50)
  const mix = (channel) => (channel / 255) * (1 - w - b) + w
  return { r: mix(rgb.r) * 255, g: mix(rgb.g) * 255, b: mix(rgb.b) * 255 }
}

/** Hue, saturation and lightness, the hue in degrees and the other two in 0–100. */
export function rgbToHsl({ r, g, b }) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) {
    return { h: 0, s: 0, l: l * 100 }
  }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h
  if (max === r) {
    h = ((g - b) / d) % 6
  } else if (max === g) {
    h = (b - r) / d + 2
  } else {
    h = (r - g) / d + 4
  }
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 }
}

export function rgbToHwb(rgb) {
  const max = Math.max(rgb.r, rgb.g, rgb.b) / 255
  const min = Math.min(rgb.r, rgb.g, rgb.b) / 255
  return { h: rgbToHsl(rgb).h, w: min * 100, b: (1 - max) * 100 }
}

/** CMYK in 0–100, naively from sRGB: there is no colour profile to convert through in a browser. */
export function rgbToCmyk({ r, g, b }) {
  r /= 255
  g /= 255
  b /= 255
  const k = 1 - Math.max(r, g, b)
  if (k >= 1) {
    return { c: 0, m: 0, y: 0, k: 100 }
  }
  return {
    c: ((1 - r - k) / (1 - k)) * 100,
    m: ((1 - g - k) / (1 - k)) * 100,
    y: ((1 - b - k) / (1 - k)) * 100,
    k: k * 100
  }
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const fromLinear = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)

/** OKLCH: L in 0–1, C unbounded (about 0.4 at most in sRGB), H in degrees. */
export function rgbToOklch({ r, g, b }) {
  const lr = toLinear(r / 255)
  const lg = toLinear(g / 255)
  const lb = toLinear(b / 255)

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s

  const C = Math.sqrt(A * A + B * B)
  // -> A grey has no hue; the rounding noise in A and B would otherwise give it a random one
  const H = C < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360
  return { l: L, c: C, h: H }
}

/**
 * sRGB from OKLCH, clipped into the gamut. `inGamut` says whether it had to be: an OKLCH colour can
 * name one no sRGB screen shows.
 */
export function oklchToRgb(L, C, H) {
  const hr = (H * Math.PI) / 180
  const A = C * Math.cos(hr)
  const B = C * Math.sin(hr)

  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3

  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
  const channels = linear.map((c) => fromLinear(c) * 255)
  const inGamut = channels.every((c) => c >= -0.5 && c <= 255.5)
  const [r, g, b] = channels.map((c) => clamp(c, 0, 255))
  return { r, g, b, inGamut }
}

// FORMATTING

const hex2 = (value) =>
  Math.round(clamp(value, 0, 255))
    .toString(16)
    .padStart(2, '0')

export function formatHex({ r, g, b }) {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`
}

export function formatHexAlpha(color) {
  return `${formatHex(color)}${hex2(color.a * 255)}`
}

/** A hue rounded for display, where 359.99 is 0 rather than 360. */
function roundHue(h, digits) {
  return round(h, digits) % 360
}

/** ` / 0.5` for a translucent colour, nothing for an opaque one. */
function alphaSuffix(a) {
  return a < 1 ? ` / ${round(a, 3)}` : ''
}

export function formatRgb(color) {
  const [r, g, b] = [color.r, color.g, color.b].map((c) => Math.round(c))
  return color.a < 1 ? `rgb(${r} ${g} ${b} / ${round(color.a, 3)})` : `rgb(${r} ${g} ${b})`
}

export function formatHsl(color) {
  const { h, s, l } = rgbToHsl(color)
  return `hsl(${roundHue(h, 1)} ${round(s, 1)}% ${round(l, 1)}%${alphaSuffix(color.a)})`
}

export function formatHwb(color) {
  const { h, w, b } = rgbToHwb(color)
  return `hwb(${roundHue(h, 1)} ${round(w, 1)}% ${round(b, 1)}%${alphaSuffix(color.a)})`
}

export function formatCmyk(color) {
  const { c, m, y, k } = rgbToCmyk(color)
  return `cmyk(${round(c, 1)}% ${round(m, 1)}% ${round(y, 1)}% ${round(k, 1)}%)`
}

export function formatOklch(color) {
  const { l, c, h } = rgbToOklch(color)
  return `oklch(${round(l * 100, 2)}% ${round(c, 4)} ${roundHue(h, 2)}${alphaSuffix(color.a)})`
}

/** The CSS names for exactly this colour, opaque only. Empty when it has none. */
export function namesFor(color) {
  if (color.a < 1) {
    return color.a === 0 && color.r === 0 && color.g === 0 && color.b === 0 ? ['transparent'] : []
  }
  // -> Exact means exact: a channel off by a fraction is a different colour, not a rounding of this one
  if ([color.r, color.g, color.b].some((c) => Math.abs(c - Math.round(c)) > 0.01)) {
    return []
  }
  return NAMES_BY_HEX.get(formatHex(color).slice(1)) ?? []
}
