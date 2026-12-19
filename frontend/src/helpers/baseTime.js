/**
 * "3 minutes ago", in the reader's language, for the history of a base.
 *
 * `Intl.RelativeTimeFormat` with the largest unit that fits, and the date itself past a week, when
 * "12 days ago" is harder to place than the day.
 */
export function timeAgo(at, locale) {
  let instant
  try {
    instant = Temporal.Instant.from(at)
  } catch {
    return ''
  }
  const seconds = Math.round(
    (Temporal.Now.instant().epochMilliseconds - instant.epochMilliseconds) / 1000
  )
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (seconds < 45) {
    return format.format(0, 'second')
  }
  if (seconds < 3600) {
    return format.format(-Math.round(seconds / 60), 'minute')
  }
  if (seconds < 86400) {
    return format.format(-Math.round(seconds / 3600), 'hour')
  }
  if (seconds < 7 * 86400) {
    return format.format(-Math.round(seconds / 86400), 'day')
  }
  return new Date(instant.epochMilliseconds).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short'
  })
}

/** The time of day of a moment, for the end of a range in the history ("14:02–14:09"). */
export function timeOfDay(at, locale) {
  try {
    return new Date(Temporal.Instant.from(at).epochMilliseconds).toLocaleTimeString(locale, {
      hour: 'numeric',
      minute: '2-digit'
    })
  } catch {
    return ''
  }
}
