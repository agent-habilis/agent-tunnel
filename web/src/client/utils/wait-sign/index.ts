/**
 * What the viewer shows from its start until the first page of the share is
 * painted: the loading ring, and in its place, when nobody answers, a message.
 */
import type { Ring } from '../loading-sign/index.ts'

/** `waiting`: the message that nobody answers. `offline`: that this device has no network. */
export type Sign = 'none' | 'waiting' | 'offline'

/**
 * How long a try to connect may go on before the message comes. A connection of
 * 400 ms and 50 KB/s needs about 4 s, and the try itself goes on behind the message.
 */
export const MESSAGE_MS = 8000

export type WaitSign = {
  /** A try to connect begins: the message comes if it takes long. Again while one runs: nothing. */
  trying: () => void
  /** The person asks for a new try: the ring, and the message again after its time. */
  again: () => void
  /** The device went online or offline: the message says so. */
  network: () => void
  /** Connected, and the page is on its way: the ring. */
  connected: () => void
  /** The page is there, or none will come. The ring is the caller's to end. */
  end: () => void
}

/** `ring` is on, in the HTML. */
export function waitSign(
  ring: Pick<Ring, 'open' | 'drop'>,
  show: (sign: Sign) => void,
  online: () => boolean = () => navigator.onLine,
): WaitSign {
  let timer: ReturnType<typeof setTimeout> | undefined
  let message = false

  const say = () => show(online() ? 'waiting' : 'offline')
  const end = () => {
    clearTimeout(timer)
    timer = undefined
    message = false
    show('none')
  }
  const trying = () => {
    timer ??= setTimeout(() => {
      message = true
      ring.drop()
      say()
    }, MESSAGE_MS)
  }
  /** From the message back to the ring. */
  const back = () => {
    const shown = message
    end()
    if (shown) ring.open()
  }
  return {
    trying,
    again() {
      back()
      trying()
    },
    network() {
      if (message) say()
    },
    connected: back,
    end,
  }
}
