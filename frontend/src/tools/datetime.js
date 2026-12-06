/**
 * Reading a moment out of what was typed, for the datetime converter (`ToolDatetime.vue`).
 *
 * Pure apart from `Temporal`, so it can be checked in Node, where Temporal is a global as it is here.
 */

/** How many decimal places of a second each length of bare number is taken to carry. */
const EPOCH_UNITS = [
  // -> Up to 11 digits is seconds: that reaches the year 5138, and 12 digits of milliseconds only
  //    start in 2001, so the two lengths never overlap in practice
  { maxDigits: 11, format: 'unixSeconds', exponent: 9 },
  { maxDigits: 14, format: 'unixMilliseconds', exponent: 6 },
  { maxDigits: 17, format: 'unixMicroseconds', exponent: 3 },
  { maxDigits: Infinity, format: 'unixNanoseconds', exponent: 0 }
]

/** A bare number as an epoch timestamp, its unit guessed from its length. */
function parseEpoch(input) {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(input)
  if (!match) {
    return null
  }
  const [, sign, whole, fraction = ''] = match
  const unit = EPOCH_UNITS.find(
    (candidate) => whole.replace(/^0+(?=\d)/, '').length <= candidate.maxDigits
  )
  // -> Exact to the nanosecond: a Number would round a nanosecond timestamp's last digits away
  let ns =
    BigInt(whole) * 10n ** BigInt(unit.exponent) +
    BigInt(fraction.slice(0, unit.exponent).padEnd(unit.exponent, '0') || '0')
  if (sign === '-') {
    ns = -ns
  }
  return { instant: Temporal.Instant.fromEpochNanoseconds(ns), format: unit.format }
}

/** Run a Temporal parser, answering null rather than throwing on what it does not accept. */
function attempt(fn) {
  try {
    return fn()
  } catch {
    return null
  }
}

/**
 * The moment `input` names, and which form it was written in. Null when it names none.
 *
 * A date or a date-time with no offset is a wall-clock reading, and is read in `zone`.
 *
 * @returns {{ instant: Temporal.Instant, format: string } | null}
 */
export function parseMoment(input, zone) {
  const value = input.trim()
  if (!value) {
    return null
  }

  // -> A bare number is a timestamp or nothing: past Temporal's range it is not a date of another form
  if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) {
    return attempt(() => parseEpoch(value))
  }

  // -> A bracketed zone says where the reading was taken, which an offset alone does not
  if (value.includes('[')) {
    const zoned = attempt(() => Temporal.ZonedDateTime.from(value))
    if (zoned) {
      return { instant: zoned.toInstant(), format: 'isoZoned' }
    }
  }

  // -> Before the plain forms: `PlainDateTime.from` would accept an offset and silently drop it
  const instant = attempt(() => Temporal.Instant.from(value))
  if (instant) {
    return { instant, format: 'isoInstant' }
  }

  if (/\d[T ]\d/i.test(value)) {
    const plain = attempt(() => Temporal.PlainDateTime.from(value))
    if (plain) {
      return { instant: plain.toZonedDateTime(zone).toInstant(), format: 'isoLocal' }
    }
  }

  const date = attempt(() => Temporal.PlainDate.from(value))
  if (date) {
    return { instant: date.toZonedDateTime({ timeZone: zone }).toInstant(), format: 'isoDate' }
  }

  /*
    Last, the forms a mail header or an HTTP response writes -- `Tue, 15 Nov 1994 08:12:31 GMT`.
    Only where there is a month name to go on: `Date.parse` accepts nearly anything, and a typo in an
    ISO date should be an error rather than a guess.
  */
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(value)) {
    const ms = Date.parse(value)
    if (!Number.isNaN(ms)) {
      return { instant: Temporal.Instant.fromEpochMilliseconds(ms), format: 'rfc2822' }
    }
  }

  return null
}

/** Units for a relative time, largest first, with how many seconds each is. */
const RELATIVE_UNITS = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1]
]

/**
 * How far `instant` is from `now`, in the largest unit it amounts to at least one of -- "in 3 days",
 * "2 months ago". Approximate past a week by design: a month here is thirty days.
 */
export function relativeTime(instant, now, locale) {
  const seconds = (instant.epochMilliseconds - now.epochMilliseconds) / 1000
  const [unit, size] =
    RELATIVE_UNITS.find(([, unitSeconds]) => Math.abs(seconds) >= unitSeconds) ??
    RELATIVE_UNITS.at(-1)
  const format =
    attempt(() => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })) ??
    new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  return format.format(Math.round(seconds / size), unit)
}
