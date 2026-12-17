/**
 * The options of a timezone picker: the browser's own zone first, as an empty value, then every IANA
 * zone this browser knows.
 *
 * Labelled with spaces where the zone id has underscores, so that typing "new york" into a filtering
 * picker finds `America/New_York`. The value stays the id.
 *
 * @param t The i18n `t`, for the browser zone's label. Called from a `computed`, so the label follows
 *          the locale strings once they arrive.
 */
export function timezoneOptions(t) {
  return [
    { value: '', label: t('profile.timezoneBrowser') },
    ...Intl.supportedValuesOf('timeZone').map((tz) => ({
      value: tz,
      label: tz.replaceAll('_', ' ')
    }))
  ]
}
