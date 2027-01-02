/**
 * The viewer never gives up on its provider: a lost or failed connection is
 * tried again, forever, with a backoff. A network blip, a laptop that sleeps,
 * or a provider that hangs for a while all come back on the same link.
 */

/** The waits between tries: 1 s, 2 s, 4 s, 8 s, then 15 s each, or `mostMs`. */
export function retryDelayMs(attempt: number, mostMs = 15_000): number {
  return Math.min(1000 * 2 ** attempt, mostMs)
}

/** The longest wait while no page shows yet: the person looks at the message, and the page comes soon after the sharer. */
export const FIRST_WAIT_MS = 4000

/** A try that takes longer than this is abandoned, and the next one starts. */
export const CONNECT_TIMEOUT_MS = 30_000

/**
 * A try that ends by itself after this, and closes what it opened: `Tunnel.connect` takes it. More
 * than {@link CONNECT_TIMEOUT_MS}, so it cuts no try that the viewer still waits for.
 */
export const CONNECT_LIMIT_MS = CONNECT_TIMEOUT_MS + 3_000

/** How often the shell checks that its tunnel is still open. */
export const CLOSED_POLL_MS = 500

/** The middle cell of the bar while it waits: `reconnecting in 4 s`. */
export function retryText(waitMs: number): string {
  return `reconnecting in ${Math.ceil(waitMs / 1000)} s`
}

/** Resolve with `promise`, or reject after `ms`. A late result goes to `late`. */
export function withTimeout<T>(promise: Promise<T>, ms: number, late: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      done = true
      reject(new Error(`no connection after ${ms / 1000} s`))
    }, ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        if (done) late(value)
        else resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        if (!done) reject(error)
      },
    )
  })
}

/**
 * While the person looks at the message: a try that is some seconds old sends
 * seldom, and finds a sharer that is back late. So a new, short one starts
 * beside it each `beatMs`, which is less often after `BEATS_FAST_MS`.
 */
export const QUICK_TIMEOUT_MS = 10_000
const BEATS_FAST_MS = 300_000
export function beatMs(sinceMs: number): number {
  return sinceMs < BEATS_FAST_MS ? 5000 : 15_000
}

/** The most tries at once. */
export const TRIES = 3

/**
 * A try, and with `again()` more beside it: a new one must not cut one that is
 * slow but good. The first to succeed is the result, and the others go to
 * `late`. It fails once no try is left.
 */
export function tries<T>(tryOnce: () => Promise<T>, late: (value: T) => void): { result: Promise<T>; again: () => void } {
  let running = 0
  let done = false
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  const again = () => {
    if (done || running === TRIES) return
    running++
    tryOnce().then(
      (value) => {
        if (done) return late(value)
        done = true
        resolve(value)
      },
      (error: unknown) => {
        if (--running > 0 || done) return
        done = true
        reject(error)
      },
    )
  }
  again()
  return { result: promise, again }
}

/**
 * A wait that `wake()` cuts short: the browser came back online, or the tab
 * came back into view, so a try now beats the rest of the backoff.
 */
export class Wait {
  private wakeUp: (() => void) | null = null

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.wakeUp = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.wakeUp = done
    })
  }

  wake(): void {
    this.wakeUp?.()
  }
}
