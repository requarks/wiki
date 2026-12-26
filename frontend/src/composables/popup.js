import { inject } from 'vue'

/**
 * Dismissing the popup you are inside.
 *
 * Replaces the `v-close-popup` directive, which found the nearest popup by walking up for a
 * framework instance. A component rendered inside a `WMenu` injects this instead; outside one it
 * resolves to a no-op, so a component usable in either place needs no guard of its own.
 */
export const POPUP_CLOSE = Symbol.for('w-popup-close')

/** @returns {() => void} Closes the enclosing popup, or does nothing when there is not one. */
export function useClosePopup() {
  return inject(POPUP_CLOSE, () => {})
}

/**
 * Stepping aside for a dialog opened from inside a popup.
 *
 * A menu is drawn above every dialog, so one opened from its content would come up underneath it.
 * Closing the menu first is the answer when nothing in it matters any more; content with state to
 * come back to suspends it instead, which hides the menu without unmounting what is in it:
 *
 *   suspendPopup(true)
 *   dialog({ component }).onOk((answer) => ...).onDismiss(() => suspendPopup(false))
 */
export const POPUP_SUSPEND = Symbol.for('w-popup-suspend')

/** @returns {(suspend: boolean) => void} Hides or brings back the enclosing popup; a no-op outside one. */
export function useSuspendPopup() {
  return inject(POPUP_SUSPEND, () => {})
}
