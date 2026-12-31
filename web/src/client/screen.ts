/**
 * A move between the 2 screens of the page (routes.tsx), as a cross-fade
 * where the browser has view transitions. The new screen's code loads first,
 * so the transition shows the screen itself, never a pending view.
 */
import { flushSync } from 'visage-dom'
import { loadRoute, type Route, type RoutingApi } from 'visage-router'

import { ROUTES } from './routes.tsx'

/** Run `change` in a view transition, or at once with no such API or with reduced motion. */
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

/** Move to `to`, and run `also` in the same transition. */
export async function moveTo(routing: RoutingApi, to: Route, also: () => void = () => {}): Promise<void> {
  // The pattern, not the href, which has the base of a shared site in it (app.tsx).
  await loadRoute(ROUTES, to.pattern)
  await changeScreen(() => {
    // A share that starts on the App page stays there: no second entry in the history.
    routing.navigate(to, { replace: routing.location.value.pathname === to.pattern })
    also()
  })
}

/** A click handler for a link to `to`: the browser's own for a new tab or window. */
export function screenLink(routing: RoutingApi, to: Route): (event: MouseEvent) => void {
  return (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    void moveTo(routing, to)
  }
}
