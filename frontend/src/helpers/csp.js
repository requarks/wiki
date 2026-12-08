/**
 * The Content-Security-Policy text an administrator types in the advanced view, to and from the
 * directive map the API stores. The same reading as `parseCspPolicy` in `backend/helpers/csp.ts`:
 * directives on `;`, sources on whitespace, names lower-cased, the first of a name given twice kept.
 */
export function parseCspPolicy(value) {
  const directives = {}
  for (const chunk of (value ?? '').split(';')) {
    const parts = chunk.trim().split(/\s+/).filter(Boolean)
    const name = parts.shift()?.toLowerCase()
    if (!name || name in directives) {
      continue
    }
    directives[name] = parts
  }
  return directives
}

/** The directive map as policy text, one directive per line so that it reads in a textarea. */
export function formatCspPolicy(directives) {
  return Object.entries(directives ?? {})
    .map(([name, sources]) => `${[name, ...sources].join(' ')};`)
    .join('\n')
}
