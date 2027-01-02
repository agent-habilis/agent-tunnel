/**
 * A move to another screen cross-fades (screen.ts). While it runs, the browser gives every click to the root of the
 * document, and no style changes that. So a click ends the fade, and then goes
 * to the link or button that is under it.
 */

interface Fade {
  skipTransition(): void
  finished: Promise<unknown>
}

/** Until `signal` ends. Where a browser does not tell its fade, a click in that quarter of a second is lost. */
export function passClicksInFade(signal: AbortSignal, doc: Document = document): void {
  const pass = async (event: MouseEvent) => {
    const fade = (doc as Document & { activeViewTransition?: Fade | null }).activeViewTransition
    if (!fade || event.target !== doc.documentElement) return
    fade.skipTransition()
    await fade.finished.catch(() => {})
    const under = doc.elementFromPoint(event.clientX, event.clientY)?.closest('a, button, summary')
    // The same keys, so a click for a new tab opens one.
    under?.dispatchEvent(new (event.constructor as typeof MouseEvent)('click', event))
  }
  doc.addEventListener('click', (event) => void pass(event), { signal })
}
