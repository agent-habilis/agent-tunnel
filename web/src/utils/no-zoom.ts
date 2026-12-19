/**
 * No zoom on a double tap, on a page of ours, as in an app. `touch-action:
 * manipulation` (home.css) is the rule, but iOS Safari still zooms on a double
 * tap of text. So a 2nd tap within 300 ms is cancelled, unless it lands on a
 * control: a control acts on each tap, and the rule keeps it from zooming.
 * Pinch still zooms. Never on the shared site: its page is the user's.
 */
const DOUBLE_TAP_MS = 300
const CONTROL = 'a, button, input, select, textarea, label, summary, [role="button"], [role="switch"], [contenteditable]'

export function noDoubleTapZoom(root: Document = document): void {
  let last = 0
  root.addEventListener(
    'touchend',
    (event) => {
      const now = event.timeStamp
      const target = event.target as Element | null
      if (event.touches.length === 0 && now - last < DOUBLE_TAP_MS && !target?.closest(CONTROL)) event.preventDefault()
      last = now
    },
    { passive: false },
  )
}
