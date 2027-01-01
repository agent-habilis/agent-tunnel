/**
 * Back and Forward cross-fade, as a click on a link does (screen.ts). The router
 * changes the screen by itself when its history says so, and puts the scroll
 * where it was: here it hears of it inside the transition.
 */
import { NavigationAction, type History } from 'visage-router'

/** `inner`, with the moves of Back and Forward run by `change`: to fade, once `load` has the page's code. */
export function fadingHistory(
  inner: History,
  load: (path: string) => Promise<unknown>,
  change: (run: () => void, fade: boolean) => Promise<void>,
): History {
  /**
   * The entry on screen. The browser is on the next one before the fade has its
   * picture of this one, and a scroll until then is a scroll of this one.
   */
  let key = inner.key
  let path = pathOf(inner.current)
  /** Only the last of 2 quick moves is made. */
  let moves = 0
  return {
    ...inner,
    get current() {
      return inner.current
    },
    get key() {
      return key
    },
    subscribe(listener) {
      // The browser showed the move itself, as Safari does for a swipe: no second one.
      let shown = false
      const onPop = (event: PopStateEvent) => {
        shown = event.hasUAVisualTransition === true
      }
      // Before the one of `inner`, as it is there first.
      addEventListener('popstate', onPop)
      const stop = inner.subscribe((to, action) => {
        const move = ++moves
        const next = inner.key
        const apply = () => {
          if (move !== moves) return
          key = next
          path = pathOf(to)
          listener(to, action)
        }
        // Not for a section of the same page.
        const fade = !shown && pathOf(to) !== path
        shown = false
        if (action !== NavigationAction.pop) return apply()
        if (!fade) return void change(apply, false)
        // Code that does not load: the router says so, as without a fade.
        void load(pathOf(to))
          .catch(() => {})
          .then(() => (move === moves ? change(apply, true) : undefined))
      })
      return () => {
        stop()
        removeEventListener('popstate', onPop)
      }
    },
  }
}

function pathOf(to: string): string {
  return to.split(/[?#]/, 1)[0]!
}
