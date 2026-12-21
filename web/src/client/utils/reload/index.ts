/**
 * Hot reload of a shared folder. The provider pushes the paths that changed
 * on disk; the shell decides how to show the change.
 */

/** `styles`: swap the stylesheets in place. `page`: reload the frame. */
export type ReloadPlan = 'styles' | 'page'

/**
 * Only CSS changed: the page keeps its state, and gets its new styles. Any
 * other change, or an unknown one (no paths), reloads the page.
 */
export function reloadPlan(paths: readonly string[]): ReloadPlan {
  return paths.length > 0 && paths.every((path) => /\.css$/i.test(path)) ? 'styles' : 'page'
}

const STAMP = 'agent-tunnel-reload'

/** `href` with a fresh query stamp, so the browser fetches it again. */
export function bustCache(href: string, stamp: number): string {
  const url = new URL(href)
  url.searchParams.set(STAMP, String(stamp))
  return url.href
}

/**
 * Swap each stylesheet of `doc` for a fresh copy. The new link loads before
 * the old one goes, so the page does not flash unstyled.
 */
export function swapStylesheets(doc: Document, stamp: number): void {
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]')) {
    const next = link.cloneNode() as HTMLLinkElement
    next.href = bustCache(link.href, stamp)
    const done = () => link.remove()
    next.addEventListener('load', done, { once: true })
    next.addEventListener('error', done, { once: true })
    link.after(next)
  }
}
