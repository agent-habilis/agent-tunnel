/** When a wait is long enough to say so: the delay of the ring in shell.css. */
export const SIGN_MS = 300
/** A ring that showed is seen at least this long, its fades included. */
export const SEEN_MS = 1000
/** The fade of the ring in shell.css. */
export const FADE_MS = 150

/** The fade of the ring that opens a share, to its page: in shell.html. */
export const OPEN_FADE_MS = 100

/** The 1 loading ring of the shell, which every load in it shares. */
export type Ring = {
  /** A share is opened: the ring on black, with no delay, over its page until `done`. `since`: when it was seen first. */
  open: (since?: number) => void
  /** A load began. While the ring is on, it goes on, with the same clock. */
  start: () => void
  /** There is something to show: resolves once the ring is gone, which is when to show it. */
  done: () => Promise<void>
  /** The reader left the load: the ring goes at once. */
  drop: () => void
  /** The ring that is on now is done in `ms` at the latest, whatever its page says. */
  limit: (ms: number) => void
}

/**
 * `element` is in the shell's HTML; its rules show it, late, and turn it, in
 * the browser's compositor. Here only the class, and the clock.
 */
export function loadingSign(element: Element, now: () => number = () => performance.now()): Ring {
  let since: number | null = null
  /** It opens a share. */
  let opening = false
  /** Which ring is on: a clock may give 2 the same time. */
  let count = 0
  let leaving: Promise<void> | null = null
  let release = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined

  const end = () => {
    clearTimeout(timer)
    since = null
    leaving = null
    opening = false
    element.classList.remove('opening')
    release()
  }

  const drop = () => {
    element.classList.remove('on')
    element.classList.add('gone')
    end()
  }

  /** Over the page that is there already: what waits for the end shows as the fade begins. */
  const leave = (ms: number): Promise<void> => {
    leaving = new Promise((resolve) => {
      release = resolve
      timer = setTimeout(
        () => {
          element.classList.remove('on')
          resolve()
          timer = setTimeout(end, OPEN_FADE_MS)
        },
        Math.max(0, ms),
      )
    })
    return leaving
  }

  const done = (): Promise<void> => {
    if (leaving) return leaving
    if (since === null) return Promise.resolve()
    if (opening) return leave(SEEN_MS - (now() - since))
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
  }

  return {
    open(at = now()) {
      end()
      since = at
      opening = true
      count++
      element.classList.remove('gone')
      element.classList.add('on', 'opening')
    },
    start() {
      if (since !== null && !leaving) return
      end()
      since = now()
      count++
      element.classList.remove('gone')
      element.classList.add('on')
    },
    done,
    drop,
    limit(ms) {
      const mine = count
      if (since === null) return
      setTimeout(() => {
        if (count === mine) void done()
      }, ms)
    },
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
