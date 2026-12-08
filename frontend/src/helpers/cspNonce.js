/**
 * The Content-Security-Policy nonce of the document the app was loaded in, or an empty string when
 * the server sent no policy.
 *
 * A script the app creates after boot -- a page's own script, a comment provider's widget -- is not
 * in the document the server signed, so under a policy without `'unsafe-inline'` it runs only if it
 * carries the same nonce. The server publishes it on a `<meta property="csp-nonce">`
 * (`shellWithNonce` in `backend/helpers/appShell.ts`), read through the element's `nonce` property:
 * browsers empty the attribute once the document is parsed, so that injected CSS cannot match on it,
 * and keep the value on the property for scripts like this one.
 *
 * Read once, since it is fixed for the life of the document.
 */
let nonce = null

export function cspNonce() {
  nonce ??= document.querySelector('meta[property="csp-nonce"]')?.nonce ?? ''
  return nonce
}
