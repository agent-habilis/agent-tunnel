/**
 * The files shown in place, over the page: 1 layer for each history entry, kept
 * once drawn. Back and Forward switch them in the same turn, with nothing to
 * fetch or draw, so no frame is empty and each keeps its scroll. A layer that
 * is not there yet is drawn unseen, and what is on screen stays until it is.
 */
export const FILE_LAYER = 'agent-tunnel-file'
/** The event of a layer's element when its file is left: covered, or dropped. */
export const FILE_LAYER_LEFT = 'agent-tunnel-file-left'

/** A layer to draw: its element, to put in the page at once, and when it has something to show. */
export type Layer = { element: HTMLElement; ready: Promise<void> }

export type Layers = {
  /**
   * A new history entry, `id`, for the file at `url`: what was ahead of it can
   * not be reached now. The focus goes back to `opener` when the entry is left.
   */
  open: (id: string, url: string, opener?: HTMLElement) => void
  /** Back or Forward came to the entry `id`. */
  restore: (id: string, url: string) => void
  /** The entry is the page's own: no layer shows. */
  hide: () => void
}

type Options = {
  build: (id: string, url: string) => Layer
  /** What shows over the page while a layer takes long. */
  sign: () => HTMLElement
  max?: number
  slowMs?: number
}

type Pending = { id: string; layer: Layer; sign: HTMLElement | null; timer: ReturnType<typeof setTimeout> }

export function fileLayers(doc: Document, { build, sign, max = 10, slowMs = 300 }: Options): Layers {
  /** The drawn layers, the longest unused first. */
  const kept = new Map<string, HTMLElement>()
  /** The ids of the entries of files, in the order of the history. */
  const trail: string[] = []
  /** The entry the history is at; `null` for the page's own. */
  let at: string | null = null
  let pending: Pending | null = null
  /** The entry whose layer shows. */
  let shown: string | null = null
  /** By entry: the link that opened it, in the layer or page under it. */
  const openers = new Map<string, HTMLElement>()

  /** Back to the link that left the entry `id`; `false` if it is gone. */
  const focusBack = (id: string | undefined) => {
    const opener = id === undefined ? undefined : openers.get(id)
    if (!opener?.isConnected) return false
    opener.focus({ preventScroll: true })
    return true
  }

  const leave = (element: HTMLElement | undefined) => {
    element?.dispatchEvent(new doc.defaultView!.Event(FILE_LAYER_LEFT))
  }

  const cover = (element: HTMLElement, covered: boolean) => {
    if (covered) leave(element)
    element.tabIndex = -1
    element.style.outline = 'none'
    element.toggleAttribute('data-hidden', covered)
    element.inert = covered
    element.style.visibility = covered ? 'hidden' : 'visible'
    if (covered) element.removeAttribute('id')
    else element.id = FILE_LAYER
  }

  const drop = (id: string) => {
    leave(kept.get(id))
    kept.get(id)?.remove()
    kept.delete(id)
  }

  /** Stop waiting for the layer that is being drawn, if any. */
  const settle = () => {
    if (!pending) return
    clearTimeout(pending.timer)
    pending.sign?.remove()
    pending = null
  }

  const cancel = () => {
    leave(pending?.layer.element)
    pending?.layer.element.remove()
    settle()
  }

  const only = (id: string | null) => {
    for (const [key, element] of kept) cover(element, key !== id)
  }

  const reveal = (id: string) => {
    const element = kept.get(id)!
    kept.delete(id)
    kept.set(id, element)
    const back = shown !== null && trail.indexOf(id) < trail.indexOf(shown)
    only(id)
    shown = id
    if (!back || !focusBack(trail[trail.indexOf(id) + 1])) element.focus({ preventScroll: true })
    for (const [key] of kept) {
      if (kept.size <= max) break
      if (key !== id) drop(key)
    }
  }

  const load = (id: string, url: string) => {
    if (pending?.id === id) return
    cancel()
    if (shown !== null && shown !== id) leave(kept.get(shown))
    if (kept.has(id)) return reveal(id)
    const layer = build(id, url)
    cover(layer.element, true)
    doc.body.append(layer.element)
    const mine: Pending = {
      id,
      layer,
      sign: null,
      timer: setTimeout(() => {
        mine.sign = sign()
        doc.body.append(mine.sign)
      }, slowMs),
    }
    pending = mine
    const done = () => {
      if (pending !== mine) return
      settle()
      kept.set(id, layer.element)
      reveal(id)
    }
    void layer.ready.then(done, (error: unknown) => {
      console.error(error)
      done()
    })
  }

  return {
    open(id, url, opener) {
      const ahead = trail.splice(at === null ? 0 : trail.indexOf(at) + 1)
      for (const gone of ahead) {
        drop(gone)
        openers.delete(gone)
      }
      if (opener) openers.set(id, opener)
      trail.push(id)
      at = id
      load(id, url)
    },
    restore(id, url) {
      if (!trail.includes(id)) trail.push(id)
      at = id
      load(id, url)
    },
    hide() {
      at = null
      cancel()
      only(null)
      if (shown !== null) focusBack(trail[0])
      shown = null
    },
  }
}
