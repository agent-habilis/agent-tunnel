/**
 * The 2 screens of the page: the landing page at `/app/`, the dashboard at
 * `/app/share/`. A script in the head sets the first one before the first
 * paint; these keep it in step after.
 */
import { flushSync } from 'visage-dom'

import { SHARE_PATH } from './utils/route.ts'

/** Show the screen of the current address, through `data-view` on the root. */
export function showView(): void {
  document.documentElement.dataset.view = location.pathname === SHARE_PATH ? 'app' : 'landing'
}

/**
 * Change the screen as an app does: a cross-fade where the browser has view
 * transitions, at once where it has not. `change` sets signals; the render is
 * flushed inside the transition, so its snapshot of the new screen is whole.
 */
export function changeScreen(change: () => void): void {
  const run = () => {
    change()
    flushSync()
  }
  const start = (document as Document & { startViewTransition?: (update: () => void) => unknown }).startViewTransition
  if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) start.call(document, run)
  else run()
}

/** To the dashboard, with no load: this tab is the server. */
export function toDashboard(): void {
  if (location.pathname !== SHARE_PATH) history.pushState(null, '', SHARE_PATH)
  showView()
  window.scrollTo({ top: 0 })
}
