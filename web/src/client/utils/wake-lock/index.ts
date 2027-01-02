/**
 * The screen of a phone or tablet stays on while this tab shares: with the
 * screen off, the system stops the tab, and the share with it. It keeps no tab
 * alive behind another one or another app.
 */

/** A phone or tablet. home.css has the same query for the line in the Share box. */
export const HAND_HELD = '(hover: none) and (pointer: coarse)'

type Lock = { release: () => Promise<void> }
type Screen = { request: (type: 'screen') => Promise<Lock> }

/**
 * Keep the screen on, until the function that it returns is called. The browser
 * drops the lock of a hidden tab, so each return to it asks again. It can
 * refuse, with a low battery for one: the share goes on without it.
 */
export function keepScreenOn(
  view: Window = window,
  wakeLock: Screen | undefined = (view.navigator as Partial<{ wakeLock: Screen }>).wakeLock,
): () => void {
  if (!wakeLock || !view.matchMedia(HAND_HELD).matches) return () => {}
  const doc = view.document
  let over = false
  let held: Lock | null = null
  const ask = async () => {
    if (doc.visibilityState !== 'visible') return
    try {
      const lock = await wakeLock.request('screen')
      // Stopped while it was asked for, or a 2nd one: 1 is enough.
      if (over) return void (await lock.release())
      const before = held
      held = lock
      await before?.release()
    } catch {
      // Refused.
    }
  }
  const onChange = () => void ask()
  doc.addEventListener('visibilitychange', onChange)
  void ask()
  return () => {
    over = true
    doc.removeEventListener('visibilitychange', onChange)
    held?.release().catch(() => {})
    held = null
  }
}
