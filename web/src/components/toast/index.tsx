/**
 * The toast: visage's toast, at the bottom centre. 1 element, 1 motion: it
 * rises from below the screen and sinks back, fading as it moves (home.css),
 * whatever it says. A copy says Copied for 2.5 s; a share being started says
 * so, with a spinner and Cancel, until the share is up or cancelled; an error
 * stays, with Dismiss, until dismissed or replaced.
 */
import { component, flushSync, signal } from 'visage-dom'

import { cancelStart } from '../../state.ts'

/** `short`: the words on a phone, where `title` would not fit beside Cancel. */
type Content = { kind: 'ok' | 'fail' | 'error' | 'progress'; title: string; short?: string }

const content = signal<Content | null>(null)
const shown = signal(false)
let hideTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Show `next`. Out of sight, the content goes in hidden, its style is taken,
 * and then it is shown, so the rise is the transition's; in sight, it changes
 * in place. No frame is awaited: Safari runs none while its folder sheet holds
 * the window, and the toast would rise only once the window came back.
 */
function show(next: Content, hideAfterMs?: number): void {
  clearTimeout(hideTimer)
  content.value = next
  if (!shown.value) {
    flushSync()
    document.querySelector('.toast-host')?.getBoundingClientRect()
    shown.value = true
  }
  if (hideAfterMs !== undefined) hideTimer = setTimeout(hide, hideAfterMs)
}

/** Sink out. The content stays, so it sinks as it was. */
function hide(): void {
  clearTimeout(hideTimer)
  shown.value = false
}

export function toast(ok: boolean, title: string): void {
  show({ kind: ok ? 'ok' : 'fail', title }, 2500)
}

/** A share is being started: say so until `endProgress`. `short` on a phone. */
export function startProgress(title: string, short?: string): void {
  show({ kind: 'progress', title, short })
}

/** The share is up, cancelled or failed: the progress toast sinks out. */
export function endProgress(): void {
  if (content.value?.kind === 'progress') hide()
}

/**
 * Something went wrong that the person has to read: it stays until Dismiss, or
 * until the next toast. The whole `title` is the text's tooltip, as 1 line may
 * cut it.
 */
export function showError(title: string, short?: string): void {
  show({ kind: 'error', title, short })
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

/** The host and its toast. The host is a live region: a screen reader reads the toast out. */
export const ToastView = component(function* ToastView() {
  this.aborted.addEventListener('abort', () => clearTimeout(hideTimer))
  const render = () => {
    const now = content.value
    return (
      <div class="toast-host" role="status" attrs={{ 'aria-live': 'polite' }} dataset={{ shown: String(shown.value) }}>
        {now && (
          <div
            class={`toast${now.kind === 'progress' || now.kind === 'error' ? ' toast--button' : ''}`}
            dataset={{ ok: String(now.kind !== 'fail' && now.kind !== 'error') }}
          >
            {now.kind === 'progress' ? (
              <span class="spinner" attrs={{ 'aria-hidden': 'true' }}></span>
            ) : (
              <span class={`i ${now.kind === 'ok' ? 'i-check' : 'i-alert'}`} attrs={{ 'aria-hidden': 'true' }}></span>
            )}
            {now.short === undefined ? (
              <span title={now.title}>{now.title}</span>
            ) : (
              <>
                <span class="toast-long" title={now.title}>
                  {now.title}
                </span>
                <span class="toast-short">{now.short}</span>
              </>
            )}
            {now.kind === 'progress' && (
              <button type="button" class="btn" id="cancel-start" onclick={cancelStart}>
                Cancel
              </button>
            )}
            {now.kind === 'error' && (
              <button type="button" class="btn" id="dismiss-toast" onclick={hide}>
                Dismiss
              </button>
            )}
          </div>
        )}
      </div>
    )
  }
  yield this.client(render)
  yield render
})
