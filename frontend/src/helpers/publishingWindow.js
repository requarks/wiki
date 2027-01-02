/**
 * The two ways of saying when a scheduled page is open to its readers: as whole days on a calendar,
 * which is how an author picks it, and as the two instants a page stores. A day only means something
 * in a time zone, and here it is the author's own.
 *
 * The stored end is the moment the page closes (`publishEndDate` is exclusive, see
 * `backend/helpers/publishing.ts`), where the last day picked is still one the page can be read on: so
 * it is stored as the start of the day after.
 */

/**
 * The days a stored window covers, in the shape a range `WDate` binds.
 *
 * @param {{ start: ?string, end: ?string }} dates ISO instants, either one empty when that end is open.
 * @param {string} timeZone
 * @returns {{ from: ?string, to: ?string }}
 */
export function publishingDays({ start, end }, timeZone) {
  const dayOf = (instant) => instant.toZonedDateTimeISO(timeZone).toPlainDate().toString()
  return {
    from: start ? dayOf(Temporal.Instant.from(start)) : null,
    // -> The last moment inside the window, since the end itself is already outside it
    to: end ? dayOf(Temporal.Instant.from(end).subtract({ nanoseconds: 1 })) : null
  }
}

/**
 * The instants a page stores for the days picked, the last one included whole.
 *
 * @param {?{ from: ?string, to: ?string }} days `YYYY-MM-DD`, either one empty to leave that end open.
 * @param {string} timeZone
 * @returns {{ start: ?string, end: ?string }}
 */
export function publishingInstants(days, timeZone) {
  const startOf = (day) => day.toZonedDateTime(timeZone).toInstant().toString()
  return {
    start: days?.from ? startOf(Temporal.PlainDate.from(days.from)) : null,
    end: days?.to ? startOf(Temporal.PlainDate.from(days.to).add({ days: 1 })) : null
  }
}
