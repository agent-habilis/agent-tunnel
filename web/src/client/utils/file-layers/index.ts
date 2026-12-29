import type { Ring } from '../loading-sign/index.ts'

/**
 * The files shown in place, over the page: 1 layer for each history entry, kept
 * once drawn. Back and Forward switch them in the same turn, with nothing to
 * fetch or draw, so no frame is empty and each keeps its scroll. A layer that
 * is not there yet is drawn unseen, and what is on screen stays until it is.
 */
export const FILE_LAYER = 'agent-tunnel-file'
/** The event of a layer's element when its file is left: covered, or dropped. */
export const FILE_LAYER_LEFT = 'agent-tunnel-file-left'
/** The event of a layer's element when it is removed, never to show again. */
export const FILE_LAYER_DROPPED = 'agent-tunnel-file-dropped'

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
  /** A click on `element` is the viewer's own: it passes while a file loads. */
  pass: (element: Element) => void
  /** How many links are kept, to give the focus back to. */
  held: () => number
}

type Options = {
  build: (id: string, url: string) => Layer
  /** The loading ring, over the page while a layer takes long. */
  sign: Ring | null
  max?: number
  /** How long a load may keep clicks from the page. */
  limitMs?: number
  /** The reader clicked past a load of the entry `id`, which is dropped: the address is to be what it was. */
  abandon?: (id: string) => void
}

type Pending = {
  id: string
  layer: Layer
  /** A new entry's, not one come back to. */
  opened: boolean
  /** Past the limit: clicks pass. */
  free: boolean
  limit: ReturnType<typeof setTimeout>
}

export function fileLayers(doc: Document, { build, sign, max = 10, limitMs = 10_000, abandon }: Options): Layers {
  /** The drawn layers, the longest unused first. */
  const kept = new Map<string, HTMLElement>()
  /** The ids of the entries of files, in the order of the history. */
  const trail: string[] = []
  /** The entry the history is at; `null` for the page's own. */
  let at: string | null = null
  let pending: Pending | null = null
  /** The entry whose layer shows. */
  let shown: string | null = null
  /** By entry: the link that opened it, in the layer or page under it, while that is there. */
  const openers = new Map<string, HTMLElement>()

  /** Back to the link that left the entry `id`; `false` if it is gone. */
  const focusBack = (id: string | undefined) => {
    const opener = id === undefined ? undefined : openers.get(id)
    if (!opener?.isConnected) return false
    opener.focus({ preventScroll: true })
    return true
  }

  const tell = (element: HTMLElement | undefined, event: string) => {
    element?.dispatchEvent(new doc.defaultView!.Event(event))
  }
  const leave = (element: HTMLElement | undefined) => tell(element, FILE_LAYER_LEFT)
  const remove = (element: HTMLElement | undefined) => {
    leave(element)
    tell(element, FILE_LAYER_DROPPED)
    element?.remove()
    // A link held in it would keep all of it.
    for (const [id, opener] of openers) {
      let node: Node | null = opener
      while (node && node !== element) node = node.parentNode ?? (node as ShadowRoot).host ?? null
      if (element && node === element) openers.delete(id)
    }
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
    remove(kept.get(id))
    kept.delete(id)
  }

  /** Stop waiting for the layer that is being drawn, if any. */
  const settle = () => {
    if (!pending) return
    clearTimeout(pending.limit)
    pending = null
  }

  const cancel = () => {
    if (pending) sign?.drop()
    remove(pending?.layer.element)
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

  /** The link of `pass`. */
  let through: EventTarget | null = null
  // While a file loads, the address is already its own: a link of what is still
  // on screen would resolve against it, and its controls would write on the new
  // entry. Back is no click. A file may never come, so not without end.
  doc.defaultView!.addEventListener(
    'click',
    (event) => {
      if (!pending || event.target === through) return
      // With a modifier it opens elsewhere, or saves.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (!pending.free) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      // The reader goes on: what comes late must not cover where they went.
      const { id, opened } = pending
      cancel()
      if (!opened) return
      trail.splice(trail.indexOf(id), 1)
      openers.delete(id)
      at = shown
      abandon?.(id)
    },
    true,
  )

  const load = (id: string, url: string, opened = false) => {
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
      opened,
      free: false,
      limit: setTimeout(() => (mine.free = true), limitMs),
    }
    pending = mine
    sign?.start()
    const show = () => {
      if (pending !== mine) return
      settle()
      kept.set(id, layer.element)
      reveal(id)
    }
    // Ready: it shows when the ring is gone, never under it.
    const done = () => {
      if (pending !== mine) return
      if (sign) void sign.done().then(show)
      else show()
    }
    void layer.ready.then(done, (error: unknown) => {
      console.error(error)
      done()
    })
  }

  return {
    held: () => openers.size,
    pass: (element) => (through = element),
    open(id, url, opener) {
      const ahead = trail.splice(at === null ? 0 : trail.indexOf(at) + 1)
      for (const gone of ahead) {
        drop(gone)
        openers.delete(gone)
      }
      if (opener) openers.set(id, opener)
      trail.push(id)
      at = id
      load(id, url, true)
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
