/**
 * Whether a field a module requires still has to be filled in, for a prop in the shape the module forms
 * edit it in (its declaration with a `value`).
 *
 * A number of 0 is an empty one, being what such a field starts at. Mirrors `isModulePropEmpty` in
 * `backend/helpers/common.ts`, which is what decides whether the module is served.
 */
export function isPropEmpty(cfg) {
  return cfg?.type === 'number' ? !Number(cfg.value) : `${cfg?.value ?? ''}`.trim().length < 1
}
