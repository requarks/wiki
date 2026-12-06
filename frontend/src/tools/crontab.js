/**
 * The five fields of a crontab expression: reading them, writing them from the builder, and saying
 * what they mean in words. Pure, so the crontab tool (`ToolCrontab.vue`) is only the screen.
 *
 * Next run times are `cron-parser`'s, the library the backend schedules with; this module only reads
 * the parts the builder can show and describes them. Anything it does not understand -- `L`, `W`, `#`,
 * `H` -- is left to the parser and described field by field as written.
 */

export const FIELDS = [
  { key: 'minute', min: 0, max: 59 },
  { key: 'hour', min: 0, max: 23 },
  { key: 'dom', min: 1, max: 31 },
  {
    key: 'month',
    min: 1,
    max: 12,
    names: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  },
  { key: 'dow', min: 0, max: 6, names: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] }
]

/** A number or a name in a field, or null when it is neither. 7 is Sunday too, as cron has it. */
function toNumber(token, field) {
  let n = null
  if (/^\d+$/.test(token)) {
    n = Number.parseInt(token, 10)
  } else if (field.names) {
    const idx = field.names.indexOf(token.toLowerCase())
    n = idx < 0 ? null : idx + field.min
  }
  if (field.key === 'dow' && n === 7) {
    n = 0
  }
  return n !== null && n >= field.min && n <= field.max ? n : null
}

/**
 * One comma-separated part: `{ type: 'any' }`, `{ type: 'value', value }`, `{ type: 'range', from, to }`
 * or `{ type: 'step', from, to, step }`. Null for anything else.
 */
export function parsePart(part, field) {
  if (part === '*' || part === '?') {
    return { type: 'any' }
  }
  const [base, stepText, extra] = part.split('/')
  if (extra !== undefined) {
    return null
  }
  if (stepText !== undefined) {
    if (!/^\d+$/.test(stepText) || Number.parseInt(stepText, 10) < 1) {
      return null
    }
    const step = Number.parseInt(stepText, 10)
    if (base === '*') {
      return { type: 'step', from: field.min, to: field.max, step }
    }
    const range = parseRange(base, field)
    if (range) {
      return { type: 'step', from: range.from, to: range.to, step }
    }
    const from = toNumber(base, field)
    return from === null ? null : { type: 'step', from, to: field.max, step }
  }
  const range = parseRange(base, field)
  if (range) {
    return { type: 'range', ...range }
  }
  const value = toNumber(base, field)
  return value === null ? null : { type: 'value', value }
}

function parseRange(text, field) {
  const bounds = text.split('-')
  if (bounds.length !== 2) {
    return null
  }
  const from = toNumber(bounds[0], field)
  const to = toNumber(bounds[1], field)
  return from !== null && to !== null && from <= to ? { from, to } : null
}

/** Every part of a field, or null when any of them is not one `parsePart` reads. */
export function parseField(text, field) {
  const parts = text.split(',').map((part) => parsePart(part, field))
  return parts.includes(null) ? null : parts
}

/**
 * What the builder shows for a field -- `{ mode, step, start, from, to, values }` -- or null when the
 * field is something it has no control for (a list mixing ranges and values, a step over a range).
 */
export function builderFromField(text, field) {
  const parts = parseField(text, field)
  if (!parts) {
    return null
  }
  const model = blankBuilder(field)
  if (parts.length === 1) {
    const [part] = parts
    if (part.type === 'any') {
      return model
    }
    if (part.type === 'step' && part.to === field.max) {
      return { ...model, mode: 'step', step: part.step, start: part.from }
    }
    if (part.type === 'range') {
      return { ...model, mode: 'range', from: part.from, to: part.to }
    }
  }
  if (parts.every((part) => part.type === 'value')) {
    const values = [...new Set(parts.map((part) => part.value))].sort((a, b) => a - b)
    return { ...model, mode: 'specific', values }
  }
  return null
}

export function blankBuilder(field) {
  return {
    mode: 'every',
    step: field.key === 'minute' ? 15 : 2,
    start: field.min,
    from: field.min,
    to: field.max,
    values: []
  }
}

/** The builder's field, written out. `a-max/n` rather than `a/n`, which not every cron reads. */
export function fieldFromBuilder(model, field) {
  switch (model.mode) {
    case 'step': {
      const step = Math.max(1, model.step || 1)
      return model.start === field.min ? `*/${step}` : `${model.start}-${field.max}/${step}`
    }
    case 'range':
      return `${Math.min(model.from, model.to)}-${Math.max(model.from, model.to)}`
    case 'specific':
      return model.values.length > 0 ? [...model.values].sort((a, b) => a - b).join(',') : '*'
    default:
      return '*'
  }
}

/** The name or number a value of a field is shown by. Sunday is 2023-01-01, January any January. */
export function valueLabel(field, n, locale, style = 'long') {
  if (field.key === 'month') {
    return new Temporal.PlainDate(2023, n, 1).toLocaleString(locale, { month: style })
  }
  if (field.key === 'dow') {
    return new Temporal.PlainDate(2023, 1, 1 + n).toLocaleString(locale, { weekday: style })
  }
  return String(n)
}

/**
 * The expression in words, built from the tool's own strings: `tools.crontab.describe.*`.
 *
 * @param {string[]} texts The five fields as written.
 * @param {object} i18n `{ t, locale }`.
 */
export function describe(texts, { t, locale }) {
  const and = new Intl.ListFormat(locale, { type: 'conjunction' })
  const or = new Intl.ListFormat(locale, { type: 'disjunction' })
  const parsed = FIELDS.map((field, idx) => parseField(texts[idx], field))
  const isAny = (idx) => parsed[idx]?.length === 1 && parsed[idx][0].type === 'any'
  const label = (idx, n) => valueLabel(FIELDS[idx], n, locale)

  /** A field written in a way this module does not read is described as it is written. */
  function raw(idx) {
    return t('tools.crontab.describe.raw', {
      field: t(`tools.crontab.fields.${FIELDS[idx].key}`),
      value: texts[idx]
    })
  }

  /** Steps say their own phrase; values and ranges share one, e.g. "at minutes 0, 15 and 30". */
  function describeField(idx, atKey) {
    const field = FIELDS[idx]
    const parts = parsed[idx]
    if (!parts) {
      return raw(idx)
    }
    const phrases = []
    const plain = []
    let plural = false
    for (const part of parts) {
      if (part.type === 'step') {
        phrases.push(
          part.from === field.min && part.to === field.max
            ? t(`tools.crontab.describe.step.${field.key}`, { n: part.step })
            : t(`tools.crontab.describe.stepRange.${field.key}`, {
                n: part.step,
                from: label(idx, part.from),
                to: label(idx, part.to)
              })
        )
      } else if (part.type === 'range') {
        plain.push(
          t('tools.crontab.describe.range', {
            from: label(idx, part.from),
            to: label(idx, part.to)
          })
        )
        plural = true
      } else if (part.type === 'value') {
        plain.push(label(idx, part.value))
      }
    }
    if (plain.length > 0) {
      phrases.push(
        t(
          `tools.crontab.describe.${atKey}`,
          { list: and.format(plain) },
          plural || plain.length > 1 ? 2 : 1
        )
      )
    }
    return and.format(phrases)
  }

  const fragments = []

  // -> TIME. A single minute at a few named hours reads best as clock times: "At 09:00 and 17:00"
  const minutes = parsed[0]
  const hours = parsed[1]
  const minuteIsValue = minutes?.length === 1 && minutes[0].type === 'value'
  const minuteIsPlain = minutes?.every((part) => part.type === 'value' || part.type === 'range')
  if (minuteIsValue && hours?.every((part) => part.type === 'value') && hours.length <= 12) {
    const times = hours.map((part) =>
      Temporal.PlainTime.from({ hour: part.value, minute: minutes[0].value }).toLocaleString(
        locale,
        {
          hour: 'numeric',
          minute: '2-digit'
        }
      )
    )
    fragments.push(t('tools.crontab.describe.atTimes', { list: and.format(times) }))
  } else {
    fragments.push(
      isAny(0) ? t('tools.crontab.describe.everyMinute') : describeField(0, 'at.minute')
    )
    if (isAny(1)) {
      if (minuteIsPlain) {
        fragments.push(t('tools.crontab.describe.pastEveryHour'))
      }
    } else {
      // -> "past hour 9" after a named minute, "during hour 9" after every minute or a step
      fragments.push(describeField(1, minuteIsPlain ? 'at.hourPast' : 'at.hourDuring'))
    }
  }

  // -> DAYS. Cron runs on either when both are restricted, so the two are joined with "or"
  const days = []
  if (!isAny(2)) {
    days.push(describeField(2, 'at.dom'))
  }
  if (!isAny(4)) {
    days.push(describeField(4, 'at.dow'))
  }
  if (days.length > 0) {
    fragments.push(or.format(days))
  }

  if (!isAny(3)) {
    fragments.push(describeField(3, 'at.month'))
  }

  const sentence = fragments.join(', ')
  return sentence.charAt(0).toLocaleUpperCase(locale) + sentence.slice(1)
}
