/**
 * The toast of a copy: visage's toast, at the bottom centre. It rises from
 * below the screen and sinks back, fading as it moves (home.css).
 */
import { component, signal } from 'visage-dom'

import { cancelStart, starting } from '../../state.ts'

type Shown = { ok: boolean; title: string }

const current = signal<Shown | null>(null)
const shown = signal(false)
let hideTimer: ReturnType<typeof setTimeout> | undefined

export function toast(ok: boolean, title: string): void {
  current.value = { ok, title }
  // The next frame, so the rise plays from the hidden place.
  requestAnimationFrame(() => (shown.value = true))
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => (shown.value = false), 2500)
}

/** Copy `text`, and say so: Copied, or that the copy failed. */
export async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(true, 'Copied')
  } catch {
    toast(false, 'Could not copy')
  }
}

/**
 * The host and its toast. The host is a live region: a screen reader reads the
 * toast out. While a share starts, the toast says so, with a spinner and
 * Cancel, and stays until the share is up or cancelled.
 */
export const ToastView = component(function* (_props, ctx) {
  ctx.aborted.addEventListener('abort', () => clearTimeout(hideTimer))
  yield () => {
    const now = current.value
    const what = starting.value
    if (what !== null)
      return (
        <div class="toast-host" role="status" attrs={{ 'aria-live': 'polite' }} dataset={{ shown: 'true' }}>
          <div class="toast toast--progress">
            <span class="spinner" attrs={{ 'aria-hidden': 'true' }}></span>
            <span>Starting the share…</span>
            <button type="button" class="btn" id="cancel-start" onclick={cancelStart}>
              Cancel
            </button>
          </div>
        </div>
      )
    return (
      <div class="toast-host" role="status" attrs={{ 'aria-live': 'polite' }} dataset={{ shown: String(shown.value) }}>
        {now && (
          <div class="toast" dataset={{ ok: String(now.ok) }}>
            <span class={`i ${now.ok ? 'i-check' : 'i-alert'}`} attrs={{ 'aria-hidden': 'true' }}></span>
            <span>{now.title}</span>
          </div>
        )}
      </div>
    )
  }
})
