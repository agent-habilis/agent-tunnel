/**
 * A move between the screens of the page (routes.tsx), as a cross-fade
 * where the browser has view transitions. The new screen's code loads first,
 * so the transition shows the screen itself, never a pending view.
 */
import { flushSync } from 'visage-dom'
import { loadRoute, type Route, type RoutingApi } from 'visage-router'

import { ROUTES } from './routes.tsx'

/**
 * Run `change` in a view transition, or at once with no such API, with reduced
 * motion, or with no `fade`. The new screen is at its place from the start: the
 * smooth scroll of the page is for a jump in it.
 */
export function changeScreen(change: () => void, fade = true): Promise<void> {
  const run = () => {
    const root = document.documentElement
    root.style.scrollBehavior = 'auto'
    try {
      change()
      flushSync()
    } finally {
      root.style.scrollBehavior = ''
    }
  }
  type Transition = { finished: Promise<void> }
  const start = (document as Document & { startViewTransition?: (update: () => void) => Transition }).startViewTransition
  if (fade && start && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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

/** Whether a click on a link is ours to answer: not one for a new tab or window. */
function isPlainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

/** A click handler for a link to `to`: the browser's own for a new tab or window. */
export function screenLink(routing: RoutingApi, to: Route): (event: MouseEvent) => void {
  return (event) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    void moveTo(routing, to)
  }
}

/**
 * A click handler for a box of links that come as addresses, not as routes, as
 * those in the text of the docs. `base` is what the paths of this site start with.
 */
export function pathLink(routing: RoutingApi, base: string): (event: MouseEvent) => void {
  return (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return
    const link = event.target.closest('a')
    if (!link || link.target !== '' || link.origin !== location.origin) return
    // The landing page of a site below a base is the base itself, with no slash.
    if (link.pathname !== base && !link.pathname.startsWith(`${base}/`)) return
    const path = link.pathname.slice(base.length) || '/'
    event.preventDefault()
    if (path === routing.location.value.pathname) {
      // A section of the page that is open: no transition, the page scrolls to it.
      if (link.hash !== '') routing.navigatePath(path + link.hash)
      return
    }
    void loadRoute(ROUTES, path).then(() => changeScreen(() => routing.navigatePath(path + link.hash)))
  }
}
