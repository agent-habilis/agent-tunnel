/**
 * The `mermaid` blocks of a file, each drawn as an image: what a file says
 * reaches the page as pixels, never as elements, and its styles, links and
 * fonts stay inside them.
 */
import { commaColor, DIAGRAMS_MAX, SOURCE_MAX, standalone, tooSlow } from '../utils/markdown/diagram/index.ts'

type Part = typeof import('./parts/diagrams.ts')

type Options = {
  /** The host of the file's shadow root: it holds the tokens. */
  host: HTMLElement
  load: () => Promise<Part | null>
  /** The file is gone: draw no more, and free the images. */
  signal: AbortSignal
  note: (before: Element, text: string) => void
  /** A diagram changed the height of the page. */
  grew: () => void
}

/** Its parts load in this time too. */
const WAIT_MS = 30_000

/** 1 diagram at a time, of all files, with a turn of the event loop between 2. */
let queue: Promise<void> = Promise.resolve()
let ids = 0

export function drawDiagrams(root: ParentNode, options: Options): void {
  const blocks = [...root.querySelectorAll('pre > code.language-mermaid')]
  blocks.forEach((code, i) => {
    const block = code.parentElement!
    const box = block.parentElement!
    const give = (why: string) => options.note(box, why)
    if (i >= DIAGRAMS_MAX) return give(`Only the first ${DIAGRAMS_MAX} diagrams of a file are drawn.`)
    const source = block.textContent ?? ''
    if (source.length > SOURCE_MAX || tooSlow(source)) return give('This diagram is too big to draw.')
    const later = () =>
      (queue = queue.then(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
        if (options.signal.aborted) return
        try {
          // 1 that never ends must not hold up all that come after it.
          let timer: ReturnType<typeof setTimeout> | undefined
          const late = new Promise<never>(
            (_, reject) => (timer = setTimeout(() => reject(new Error('It took too long.')), WAIT_MS)),
          )
          await Promise.race([drawOne(box, block, source, options), late]).finally(() => clearTimeout(timer))
        } catch (error) {
          console.error(error)
          give(
            `This diagram could not be drawn: ${String((error as Error).message ?? error)
              .split('\n')[0]!
              .slice(0, 200)}`,
          )
        }
        options.grew()
      }))
    whenOpen(box, later, options.signal)
  })
}

/** Run `then` once each section around `element` is open. */
function whenOpen(element: Element, then: () => void, signal: AbortSignal): void {
  const closed = element.closest('details:not([open])')
  if (!closed) return void then()
  closed.addEventListener('toggle', () => whenOpen(element, then, signal), { once: true, signal })
}

async function drawOne(box: Element, block: Element, source: string, { host, load, signal }: Options): Promise<void> {
  const part = await load()
  if (!part) throw new Error('A part of the page did not load. Reload to try again.')
  const view = host.ownerDocument.defaultView! as Window & typeof globalThis

  // Measured in the document this module runs in, unseen, with the fonts in.
  await document.fonts.ready
  const container = document.createElement('div')
  container.style.cssText = `position:fixed;left:-20000px;top:0;visibility:hidden;width:${box.clientWidth || 800}px`
  document.body.append(container)
  const styles = view.getComputedStyle(host)
  const color = (name: string) => commaColor(styles.getPropertyValue(name))
  const colors = Object.fromEntries(part.COLOR_NAMES.map((name) => [name, color(`--${name}`)])) as Parameters<Part['draw']>[3]
  let markup: string
  try {
    markup = await part.draw(`md-diagram-${++ids}`, source, container, colors, styles.getPropertyValue('--font-sans').trim())
  } finally {
    container.remove()
  }
  if (signal.aborted) return
  const drawn = standalone(markup, view)
  if (!drawn) throw new Error('Mermaid made no drawing.')
  const url = view.URL.createObjectURL(new view.Blob([drawn.svg], { type: 'image/svg+xml' }))
  signal.addEventListener('abort', () => view.URL.revokeObjectURL(url), { once: true })
  const image = box.ownerDocument.createElement('img')
  image.alt = `A diagram. Its source: ${source.slice(0, 500)}`
  image.width = drawn.width
  image.height = drawn.height
  image.draggable = false
  image.src = url
  // A policy of the page may refuse the image.
  await image.decode()
  if (signal.aborted) return
  zoomable(box, image, drawn.width, signal)
  block.setAttribute('hidden', '')
}

const ZOOM_MAX = 8

/** `image` in a box that zooms with buttons or a pinch of a trackpad, and pans as a scroll or a drag. */
function zoomable(box: Element, image: HTMLImageElement, width: number, signal: AbortSignal): void {
  const doc = box.ownerDocument
  const viewport = doc.createElement('div')
  viewport.className = 'md-viewport'
  viewport.append(image)
  const controls = doc.createElement('div')
  controls.className = 'md-zoom'
  let zoom = 1
  const set = (next: number) => {
    const to = Math.min(ZOOM_MAX, Math.max(1, next))
    // The box keeps its height while the drawing grows in it.
    if (zoom === 1 && to > 1) viewport.style.height = `${viewport.offsetHeight}px`
    zoom = to
    if (zoom === 1) viewport.style.height = ''
    viewport.toggleAttribute('data-zoomed', zoom > 1)
    image.style.width = `calc(min(100%, ${width}px) * ${zoom})`
  }
  for (const [label, name, to] of [
    ['+', 'Zoom in', () => zoom * 1.5],
    ['−', 'Zoom out', () => zoom / 1.5],
    ['1:1', 'Fit', () => 1],
  ] as const) {
    const button = doc.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('aria-label', name)
    button.addEventListener('click', () => set(to()), { signal })
    controls.append(button)
  }
  set(1)
  viewport.addEventListener(
    'wheel',
    (event) => {
      // A pinch on a trackpad comes as a wheel with Control; a plain wheel scrolls.
      if (!event.ctrlKey) return
      event.preventDefault()
      set(zoom * Math.exp(-event.deltaY / 100))
    },
    { passive: false, signal },
  )
  // A finger pans by the browser's own scroll; a mouse drags.
  viewport.addEventListener(
    'pointerdown',
    (down) => {
      if (down.pointerType !== 'mouse' || down.button !== 0 || zoom === 1) return
      down.preventDefault()
      viewport.setPointerCapture(down.pointerId)
      const from = { x: down.clientX + viewport.scrollLeft, y: down.clientY + viewport.scrollTop }
      const move = (event: PointerEvent) => viewport.scrollTo(from.x - event.clientX, from.y - event.clientY)
      viewport.addEventListener('pointermove', move, { signal })
      viewport.addEventListener('lostpointercapture', () => viewport.removeEventListener('pointermove', move), { once: true })
    },
    { signal },
  )
  box.classList.add('md-diagram')
  // In the row under the drawing, not over it: a finger has no hover to clear it.
  const copy = box.querySelector(':scope > .md-copy')
  if (copy) controls.prepend(copy)
  box.prepend(viewport, controls)
}
