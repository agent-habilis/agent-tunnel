/** When a wait is long enough to say so: the delay of the ring in shell.css. */
export const SIGN_MS = 300
/** A ring that showed is seen at least this long, its fades included. */
export const SEEN_MS = 1000
/** The fade of the ring in shell.css. */
const FADE_MS = 150

/** The 1 loading ring of the shell, which every load in it shares. */
export type Ring = {
  /** A load began. While the ring is on, it goes on, with the same clock. */
  start: () => void
  /** There is something to show: resolves once the ring is gone, which is when to show it. */
  done: () => Promise<void>
  /** The reader left the load: the ring goes at once. */
  drop: () => void
}

/**
 * `element` is in the shell's HTML; its rules show it, late, and turn it, in
 * the browser's compositor. Here only the class, and the clock.
 */
export function loadingSign(element: Element, now: () => number = () => performance.now()): Ring {
  let since: number | null = null
  let leaving: Promise<void> | null = null
  let release = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined

  const end = () => {
    clearTimeout(timer)
    since = null
    leaving = null
    release()
  }

  const drop = () => {
    element.classList.remove('on')
    element.classList.add('gone')
    end()
  }

  return {
    start() {
      if (since !== null && !leaving) return
      end()
      since = now()
      element.classList.remove('gone')
      element.classList.add('on')
    },
    done() {
      if (leaving) return leaving
      if (since === null) return Promise.resolve()
      const seen = now() - since - SIGN_MS
      if (seen <= 0) {
        drop()
        return Promise.resolve()
      }
      leaving = new Promise((resolve) => {
        release = resolve
        timer = setTimeout(
          () => {
            element.classList.remove('on')
            timer = setTimeout(end, FADE_MS)
          },
          Math.max(0, SEEN_MS - FADE_MS - seen),
        )
      })
      return leaving
    },
    drop,
  }
}

/**
 * The ring of the shell a page is in: the page is in its frame. `null` for a
 * page with no shell, or whose policy keeps it apart.
 */
export function shellSign(view: Window): Ring | null {
  try {
    return (view.top as (Window & { agentTunnelWait?: Ring }) | null)?.agentTunnelWait ?? null
  } catch {
    return null
  }
}
