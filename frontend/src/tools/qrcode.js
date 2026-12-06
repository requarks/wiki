/**
 * What the QR code generator (`ToolQrCode.vue`) encodes, and how it draws the result.
 *
 * The encoding itself is `uqr`'s, the library the QR code block already uses. This module builds the
 * text a phone's camera expects for a Wi-Fi network or a contact, and turns the module grid into an
 * SVG path and a PNG -- drawn here rather than with `uqr`'s own `renderSVG`, so the preview is plain
 * template markup with no HTML string anywhere.
 */

// PAYLOADS

/** Wi-Fi field values escape `\ ; , : "` with a backslash (the ZXing `WIFI:` convention). */
function escapeWifi(value) {
  return value.replace(/([\\;,:"])/g, '\\$1')
}

/**
 * The `WIFI:` string phones join a network from.
 *
 * @param {{ ssid: string, password: string, security: 'WPA' | 'WEP' | 'nopass', hidden: boolean }} wifi
 */
export function wifiPayload({ ssid, password, security, hidden }) {
  if (!ssid) {
    return ''
  }
  const parts = [`T:${security}`, `S:${escapeWifi(ssid)}`]
  if (security !== 'nopass') {
    parts.push(`P:${escapeWifi(password)}`)
  }
  if (hidden) {
    parts.push('H:true')
  }
  return `WIFI:${parts.join(';')};;`
}

/** A vCard 3.0 text value: backslash, comma and semicolon escaped, line breaks as `\n` (RFC 2426). */
function escapeVcard(value) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/([,;])/g, '\\$1')
}

/**
 * A minimal vCard 3.0, the version every phone's camera app reads. Empty fields are left out; with
 * no name and no organization there is nothing to save, and the payload is empty.
 */
export function contactPayload({ firstName, lastName, org, phone, email, url }) {
  const first = firstName.trim()
  const last = lastName.trim()
  const formatted = [first, last].filter(Boolean).join(' ') || org.trim()
  if (!formatted) {
    return ''
  }
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVcard(last)};${escapeVcard(first)};;;`,
    `FN:${escapeVcard(formatted)}`
  ]
  if (org.trim()) lines.push(`ORG:${escapeVcard(org.trim())}`)
  if (phone.trim()) lines.push(`TEL:${escapeVcard(phone.trim())}`)
  if (email.trim()) lines.push(`EMAIL:${escapeVcard(email.trim())}`)
  if (url.trim()) lines.push(`URL:${escapeVcard(url.trim())}`)
  lines.push('END:VCARD')
  return lines.join('\r\n')
}

// DRAWING

/** One SVG path for every dark module, a rectangle per horizontal run of them. */
export function modulePath(data) {
  let d = ''
  data.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x++
        continue
      }
      const start = x
      while (x < row.length && row[x]) x++
      d += `M${start},${y}h${x - start}v1h-${x - start}z`
    }
  })
  return d
}

/** A colour from the picker, held to `#rrggbb` before it goes anywhere near markup. */
export function safeColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
}

/** The code as a standalone SVG file, `pixels` wide. */
export function svgMarkup(qr, { dark, light, pixels }) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${qr.size} ${qr.size}" width="${pixels}" height="${pixels}" shape-rendering="crispEdges">`,
    `<rect width="${qr.size}" height="${qr.size}" fill="${safeColor(light, '#ffffff')}"/>`,
    `<path d="${modulePath(qr.data)}" fill="${safeColor(dark, '#000000')}"/>`,
    '</svg>'
  ].join('')
}

/**
 * The pixel size of a PNG as close to `wanted` as whole pixels per module allow -- a module spread
 * over a fractional number of pixels is drawn blurred, which is the one thing a QR code must not be.
 */
export function pngPixels(qr, wanted) {
  return Math.max(1, Math.floor(wanted / qr.size)) * qr.size
}

/** The code as a PNG blob, drawn module by module on a canvas. */
export function pngBlob(qr, { dark, light, pixels }) {
  const scale = pngPixels(qr, pixels) / qr.size
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = qr.size * scale
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = safeColor(light, '#ffffff')
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = safeColor(dark, '#000000')
  qr.data.forEach((row, y) => {
    row.forEach((on, x) => {
      if (on) ctx.fillRect(x * scale, y * scale, scale, scale)
    })
  })
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))),
      'image/png'
    )
  })
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a, b) {
  const luminance = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Whether the dark modules are the lighter colour -- an inverted code many scanners cannot read. */
export function isInverted(dark, light) {
  const sum = (hex) =>
    [1, 3, 5].reduce((total, i) => total + Number.parseInt(hex.slice(i, i + 2), 16), 0)
  return sum(dark) > sum(light)
}
