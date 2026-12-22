/**
 * Stop sharing asks first: visage's dialog in a native `<dialog>`, in the
 * glass of the site bar, over the blurred page. It scales and fades in and
 * fades out, as an iOS alert (home.css).
 */
import { component } from 'visage-dom'

let dialog: HTMLDialogElement | null = null
let answer: ((stop: boolean) => void) | null = null

/** Ask. Resolves true for Stop sharing, false for Cancel, Escape or a click on the page. */
export function confirmStop(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!dialog) return resolve(true)
    answer = resolve
    dialog.showModal()
  })
}

/**
 * Fade out, then close and answer: the teardown of a stop starts only once
 * the dialog and its backdrop are gone. Every closing animation is awaited,
 * the backdrop's too (`getAnimations` with `subtree` has the `::backdrop`).
 * A background tab runs no animation, so a timeout answers anyway.
 */
function finish(stop: boolean): void {
  const open = dialog
  const resolve = answer
  if (!open || !resolve) return
  answer = null
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    delete open.dataset.closing
    open.close()
    resolve(stop)
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return close()
  open.dataset.closing = 'true'
  // The next frame: the closing styles apply, and their animations exist.
  requestAnimationFrame(() => {
    const closing = open.getAnimations({ subtree: true }).map((animation) => animation.finished)
    void Promise.allSettled(closing).then(close)
  })
  setTimeout(close, 600)
}

/** A click on the backdrop lands on the dialog itself, outside its box. */
function onBackdrop(event: MouseEvent): void {
  const open = event.currentTarget as HTMLDialogElement
  if (event.target !== open) return
  const box = open.getBoundingClientRect()
  const inside =
    event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
  if (!inside) finish(false)
}

export const StopDialog = component(function* StopDialog() {
  const render = () => (
    <dialog
      class="dialog stop-dialog"
      id="stop-dialog"
      ref={(element) => (dialog = element)}
      onclick={onBackdrop}
      oncancel={(event) => {
        event.preventDefault()
        finish(false)
      }}
      attrs={{ 'aria-labelledby': 'stop-title', 'aria-describedby': 'stop-text' }}
    >
      <span class="i-badge i-badge--lg" dataset={{ hue: 'red' }} attrs={{ 'aria-hidden': 'true' }}>
        <span class="i i-alert"></span>
      </span>
      <h2 class="h3" id="stop-title">
        Stop sharing?
      </h2>
      <p class="quiet" id="stop-text">
        The viewers lose the site at once, and this link stops working.
      </p>
      <div class="dialog-actions">
        <button type="button" class="btn" autofocus onclick={() => finish(false)}>
          Cancel
        </button>
        <button type="button" class="btn btn--danger" id="stop-confirm" onclick={() => finish(true)}>
          Stop sharing
        </button>
      </div>
    </dialog>
  )
  yield this.client(render)
  yield render
})
