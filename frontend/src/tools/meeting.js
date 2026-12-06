/**
 * Time zone arithmetic for the meeting planner (`ToolMeetingPlanner.vue`). Temporal only.
 */

/** Working hours and night, in local hours: from the first, up to but not including the second. */
export const WORK_HOURS = [9, 17]
export const NIGHT_HOURS = [22, 7]

/** Whether a local time of day falls in working hours, at night, or in the hours either side. */
export function hourKind(hour, minute = 0) {
  const t = hour + minute / 60
  if (t >= WORK_HOURS[0] && t < WORK_HOURS[1]) {
    return 'work'
  }
  if (t >= NIGHT_HOURS[0] || t < NIGHT_HOURS[1]) {
    return 'night'
  }
  return 'edge'
}

/** A UTC offset as `UTC+05:30`, `UTC−08:00`, or `UTC` for none. */
export function offsetLabel(zoned) {
  const offset = zoned.offset
  return offset === '+00:00' ? 'UTC' : `UTC${offset.replace('-', '−')}`
}

/**
 * The meeting at `wall` in `baseZone`, seen from each zone: its local date and time, how many days
 * that is from the base date, and the offset in force then. `wall` is a `Temporal.PlainDateTime`.
 *
 * A wall time a DST change skips is moved forward, the way a clock is (`disambiguation: compatible`).
 */
export function meetingIn(baseZone, wall, zones) {
  const base = wall.toZonedDateTime(baseZone, { disambiguation: 'compatible' })
  const baseDate = base.toPlainDate()
  return zones.map((zone) => {
    const local = base.withTimeZone(zone)
    return {
      zone,
      local,
      time: local.toPlainTime().toString({ smallestUnit: 'minute' }),
      date: local.toPlainDate().toString(),
      dayOffset: local.toPlainDate().since(baseDate, { largestUnit: 'day' }).days,
      offset: offsetLabel(local)
    }
  })
}

/**
 * The base zone's day hour by hour, as each zone sees it: one cell per hour that day really has in
 * the base zone -- 23 or 25 across a DST change -- with the local hour and minute and its kind.
 */
export function dayStrip(baseZone, date, zone) {
  const start = date.toZonedDateTime({ timeZone: baseZone })
  const end = date.add({ days: 1 }).toZonedDateTime({ timeZone: baseZone })
  const hours = Math.round(end.since(start, { largestUnit: 'hour' }).total('hour'))
  return Array.from({ length: hours }, (_, i) => {
    const instant = start.add({ hours: i })
    const local = instant.withTimeZone(zone)
    return {
      index: i,
      instant,
      hour: local.hour,
      minute: local.minute,
      kind: hourKind(local.hour, local.minute)
    }
  })
}

/** One line for an invitation: the base zone with its date, then each other zone's time. */
export function summaryLine(rows) {
  return rows
    .map((row, i) => {
      const day = i === 0 || row.dayOffset !== 0 ? ` (${row.date})` : ''
      return `${row.time} ${row.zone}${day}`
    })
    .join(' / ')
}
