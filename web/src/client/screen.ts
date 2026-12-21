/**
 * The 2 screens of the page: the landing page at `/`, the dashboard at
 * `/dashboard`. A script in the head sets the first one before the first
 * paint; these keep it in step after.
 */
import { flushSync } from 'visage-dom'

import { DASHBOARD_PATH } from './utils/route/index.ts'

/** Show the screen of the current address, through `data-view` on the root. */
export function showView(): void {
  document.documentElement.dataset.view = location.pathname === DASHBOARD_PATH ? 'app' : 'landing'
}

/**
 * Change the screen as an app does: a cross-fade where the browser has view
 * transitions, at once where it has not. `change` sets signals; the render is
 * flushed inside the transition, so its snapshot of the new screen is whole.
 */
export function changeScreen(change: () => void): Promise<void> {
  const run = () => {
    change()
    flushSync()
  }
  type Transition = { finished: Promise<void> }
  const start = (document as Document & { startViewTransition?: (update: () => void) => Transition }).startViewTransition
  if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Resolves when the cross-fade is over, done or skipped: what waits for it must not wait forever.
    return start.call(document, run).finished.catch(() => {})
  }
  run()
  return Promise.resolve()
}

/** To the dashboard, with no load: this tab is the server. */
export function toDashboard(): void {
  if (location.pathname !== DASHBOARD_PATH) history.pushState(null, '', DASHBOARD_PATH)
  showView()
  window.scrollTo({ top: 0 })
}

/**
 * To a screen of the page, `/` or `/dashboard`, with a cross-fade and no
 * load: a share runs on in this tab, whichever screen shows.
 */
export function go(path: string): void {
  void changeScreen(() => {
    // The same screen with a `#section` in the address is a move too: the
    // brand leads to the top, and the address drops the fragment.
    if (location.pathname !== path || location.hash) history.pushState(null, '', path)
    showView()
    window.scrollTo({ top: 0 })
  })
}

/** A link to a screen: a plain link for the server's HTML, a move with no load in the browser. */
export function onScreenLink(path: string): (event: MouseEvent) => void {
  return (event) => {
    // A new tab or window, by a modifier or the middle button: the browser's own.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    go(path)
  }
}
