/**
 * A DER writer: the counterpart of `asn1.js`'s reader, for the tools that build ASN.1 rather than
 * read it -- the encrypted PKCS#8 key of the key pair generator and the certificates and CSRs of the
 * certificate generator.
 *
 * Every function returns a `Uint8Array` holding one complete TLV, so structures are built by nesting
 * calls: `sequence(integer(1n), oid('1.2.840.113549.1.1.11'), nul())`. Definite lengths only, as DER
 * requires; SET OF contents are sorted, as DER requires too.
 */

import { bytesToBase64 } from './asn1'

/** Concatenate byte arrays. */
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function encodeLength(length) {
  if (length < 0x80) {
    return Uint8Array.of(length)
  }
  const bytes = []
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest & 0xff)
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes)
}

/** One TLV from an identifier octet and content bytes. */
export function tlv(tag, content) {
  return concat(Uint8Array.of(tag), encodeLength(content.length), content)
}

// UNIVERSAL TYPES

export function sequence(...items) {
  return tlv(0x30, concat(...items))
}

/** SET OF: DER orders the encoded members bytewise. */
export function set(...items) {
  const sorted = [...items].sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i] !== b[i]) return a[i] - b[i]
    }
    return a.length - b.length
  })
  return tlv(0x31, concat(...sorted))
}

export function boolean(value) {
  return tlv(0x01, Uint8Array.of(value ? 0xff : 0x00))
}

/** An INTEGER from a bigint, a number, or unsigned big-endian bytes (a serial, a modulus). */
export function integer(value) {
  if (value instanceof Uint8Array) {
    let start = 0
    while (start < value.length - 1 && value[start] === 0) start++
    const trimmed = value.subarray(start)
    // -> A leading one bit would read as negative: unsigned values get a zero octet in front
    return tlv(0x02, trimmed[0] & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed)
  }
  let n = BigInt(value)
  if (n < 0n) {
    throw new RangeError('Negative integers are not needed here and not supported')
  }
  const bytes = []
  do {
    bytes.unshift(Number(n & 0xffn))
    n >>= 8n
  } while (n > 0n)
  if (bytes[0] & 0x80) bytes.unshift(0)
  return tlv(0x02, Uint8Array.from(bytes))
}

/** A BIT STRING with no unused bits -- every one this code writes is whole octets. */
export function bitString(bytes) {
  return tlv(0x03, concat(Uint8Array.of(0), bytes))
}

/**
 * A BIT STRING of named bits, as KeyUsage is: `bits` lists the set positions, bit 0 first. Trailing
 * zero bits are dropped and counted as unused, as DER asks of a named bit list.
 */
export function namedBits(bits) {
  if (bits.length === 0) {
    return tlv(0x03, Uint8Array.of(0))
  }
  const highest = Math.max(...bits)
  const bytes = new Uint8Array(Math.floor(highest / 8) + 1)
  for (const bit of bits) {
    bytes[Math.floor(bit / 8)] |= 0x80 >> bit % 8
  }
  const unused = 7 - (highest % 8)
  return tlv(0x03, concat(Uint8Array.of(unused), bytes))
}

export function octetString(bytes) {
  return tlv(0x04, bytes)
}

export function nul() {
  return Uint8Array.of(0x05, 0x00)
}

export function oid(dotted) {
  const arcs = dotted.split('.').map((arc) => BigInt(arc))
  const out = []
  const push = (value) => {
    const chunk = [Number(value & 0x7fn)]
    for (let rest = value >> 7n; rest > 0n; rest >>= 7n) {
      chunk.unshift(Number(rest & 0x7fn) | 0x80)
    }
    out.push(...chunk)
  }
  push(arcs[0] * 40n + arcs[1])
  for (const arc of arcs.slice(2)) push(arc)
  return tlv(0x06, Uint8Array.from(out))
}

export function utf8String(str) {
  return tlv(0x0c, new TextEncoder().encode(str))
}

/** PrintableString's repertoire: what a country code or a serial number attribute is held to. */
export function printableString(str) {
  if (!/^[A-Za-z0-9 '()+,\-./:=?]*$/.test(str)) {
    throw new RangeError('Not a PrintableString')
  }
  return tlv(0x13, new TextEncoder().encode(str))
}

export function ia5String(str) {
  if ([...str].some((char) => char.codePointAt(0) > 0x7f)) {
    throw new RangeError('Not an IA5String')
  }
  return tlv(0x16, new TextEncoder().encode(str))
}

/**
 * A certificate validity time, from a `Temporal.Instant`: UTCTime through 2049 and GeneralizedTime
 * from 2050 on, as RFC 5280 §4.1.2.5 requires, in UTC with whole seconds.
 */
export function time(instant) {
  const utc = instant.toZonedDateTimeISO('UTC')
  const pad = (n, width = 2) => String(n).padStart(width, '0')
  const rest = `${pad(utc.month)}${pad(utc.day)}${pad(utc.hour)}${pad(utc.minute)}${pad(utc.second)}Z`
  if (utc.year >= 1950 && utc.year <= 2049) {
    return tlv(0x17, new TextEncoder().encode(`${pad(utc.year % 100)}${rest}`))
  }
  return tlv(0x18, new TextEncoder().encode(`${pad(utc.year, 4)}${rest}`))
}

// CONTEXT-SPECIFIC TAGS

/** `[n] EXPLICIT`: the inner TLV wrapped whole. */
export function explicit(tagNumber, inner) {
  return tlv(0xa0 | tagNumber, inner)
}

/**
 * `[n] IMPLICIT`: the inner TLV's identifier replaced. Constructed stays constructed (a SEQUENCE
 * becomes `0xa0 | n`), primitive stays primitive (an IA5String becomes `0x80 | n`) -- how a
 * GeneralName's `dNSName [2]` and `iPAddress [7]` are written.
 */
export function implicit(tagNumber, inner) {
  const constructed = inner[0] & 0x20
  const out = new Uint8Array(inner)
  out[0] = (constructed ? 0xa0 : 0x80) | tagNumber
  return out
}

// PEM

/** DER as PEM: base64 in 64-character lines between the label's armour, ending in a line break. */
export function toPem(label, der) {
  const lines = bytesToBase64(der).match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`
}
