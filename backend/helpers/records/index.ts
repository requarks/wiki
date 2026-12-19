/**
 * The record model shared by the server and the browser: field types, views, and positions.
 *
 * The frontend imports this folder straight out of the backend, as `@backend/records` (see
 * `frontend/vite.config.js`), exactly as it does `helpers/sanitizeRender.ts` — one copy, so the grid
 * in the browser and the server answering an embedded view or the API cannot disagree about what a
 * value may be, which records a filter matches, or what order they come in (`dev/specs/bases.md` §19).
 *
 * Which is why nothing in this folder may import anything but its own siblings: a bare import would
 * be resolved against `backend/node_modules` by the frontend build, and anything from `models/` or
 * `core/` would drag the server into the browser. The language, `Intl` and `Temporal` are all it
 * uses — `Temporal` being native in Node 26 and polyfilled in the browser by `boot/temporal.js`.
 * `import type` is fine, since it is erased.
 *
 * Tested with `node --test` (`npm test`), which runs the `*.test.ts` files beside these directly.
 */

export * from './fieldTypes.ts'
export * from './positions.ts'
export * from './views.ts'
