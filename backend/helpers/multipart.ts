/** A file as a form carried it. */
export interface FormFile {
  /** As it was sent, and so whatever the sender says. */
  name: string
  /** A view of the body, not a copy of it. */
  data: Buffer
}

/** The boundary a `multipart/form-data` content type names, or null when it names none. */
function boundaryOf(contentType: string): string | null {
  const match = /;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType)
  return match?.[1] ?? match?.[2] ?? null
}

/**
 * The one file of a `multipart/form-data` body, as `curl -F "file=@report.pdf"` sends it, or null when
 * the body is anything else: another shape, no file name, or more parts than one.
 *
 * Written out rather than left to `Response.formData()`, which copies the file some four times over
 * on the way: a body is already whole in memory here, and may be as large as the wiki takes. This only
 * finds where the file starts and ends in it.
 */
export function singleFileOf(contentType: string, body: Buffer): FormFile | null {
  const boundary = boundaryOf(contentType)
  if (!boundary) {
    return null
  }
  const opening = `--${boundary}\r\n`
  const headersEnd = body.indexOf('\r\n\r\n')
  if (headersEnd < 0 || body.toString('latin1', 0, opening.length) !== opening) {
    return null
  }
  const start = headersEnd + 4
  const closing = `\r\n--${boundary}`
  const end = body.indexOf(closing, start)
  const after = end + closing.length
  // -> Two dashes close the form. Anything else is another part
  if (end < 0 || body.toString('latin1', after, after + 2) !== '--') {
    return null
  }
  const headers = body.toString('utf8', opening.length, headersEnd)
  const disposition = /^content-disposition:\s*form-data\s*;(.*)$/im.exec(headers)?.[1]
  const quoted = disposition && /;\s*filename="((?:[^"\\]|\\.)*)"/i.exec(disposition)?.[1]
  if (!quoted) {
    return null
  }
  return {
    // -> A quote in a name is `%22` from curl 7.81 on, as browsers send it, and `\"` before that
    name: quoted.replaceAll(/\\(["\\])/g, '$1').replaceAll('%22', '"'),
    data: body.subarray(start, end)
  }
}
