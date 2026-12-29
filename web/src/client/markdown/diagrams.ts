/**
 * The `mermaid` blocks of a file, each drawn as an image: what a file says
 * reaches the page as pixels, never as elements, and its styles, links and
 * fonts stay inside them.
 */
import {
  clampZoom,
  commaColor,
  DIAGRAMS_MAX,
  HEIGHT_MAX,
  SOURCE_MAX,
  standalone,
  stepOut,
  tooSlow,
  ZOOM_MAX,
} from '../utils/markdown/diagram/index.ts'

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

/** Resolves once each diagram that is not in a closed section is drawn, or has its note. */
export async function drawDiagrams(root: ParentNode, options: Options): Promise<void> {
  const open: Promise<void>[] = []
  const blocks = [...root.querySelectorAll('pre > code.language-mermaid')]
  blocks.forEach((code, i) => {
    const block = code.parentElement!
    const box = block.parentElement!
    const give = (why: string) => options.note(box, why)
    if (i >= DIAGRAMS_MAX) return give(`Only the first ${DIAGRAMS_MAX} diagrams of a file are drawn.`)
    const source = block.textContent ?? ''
    if (source.length > SOURCE_MAX || tooSlow(source)) return give('This diagram is too big to draw.')
    // Unseen until it is drawn, or says why it is not.
    box.setAttribute('data-drawing', '')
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
        box.removeAttribute('data-drawing')
        options.grew()
      }))
    whenOpen(box, () => open.push(later()), options.signal)
  })
  await Promise.all(open)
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
  // Fitted to the box, as it shows before any zoom.
  const tall = drawn.height * Math.min(1, box.clientWidth / drawn.width)
  if (tall > HEIGHT_MAX) throw new Error(`It would be ${Math.round(tall)} pixels tall: the limit is ${HEIGHT_MAX}.`)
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

/** How far the zoom control is from the edges of its box. */
const CORNER = 8
/** How long a press of + or − takes to reach its size. */
const GLIDE_MS = 200

/** A point of the drawing, as a share of its width and height, and where on screen to put it. */
type Anchor = { fx: number; fy: number; x: number; y: number }

/**
 * `image` in a box that zooms with buttons, 2 fingers or a pinch of a
 * trackpad, and pans as a scroll or a drag.
 */
function zoomable(box: Element, image: HTMLImageElement, width: number, signal: AbortSignal): void {
  const doc = box.ownerDocument
  const view = doc.defaultView!
  const viewport = doc.createElement('div')
  viewport.className = 'md-viewport'
  viewport.append(image)
  const controls = doc.createElement('div')
  controls.className = 'md-zoom'
  const stepper = doc.createElement('div')
  // The button group of system.css, on its glass.
  stepper.className = 'md-stepper btn-group btn-group--sm btn-group--glass'
  stepper.setAttribute('role', 'group')
  stepper.setAttribute('aria-label', 'Zoom')
  controls.append(stepper)
  const button = (className: string, name: string, press: () => void) => {
    const element = doc.createElement('button')
    element.type = 'button'
    element.className = `icon-btn ${className}`
    element.setAttribute('aria-label', name)
    // The icon in its own element: the group draws its divider on the button.
    const icon = doc.createElement('span')
    icon.className = `md-icon ${className}`
    element.append(icon)
    element.addEventListener(
      'click',
      () => {
        // Off, and still focused: the focus does not jump away when a button turns off.
        if (element.getAttribute('aria-disabled') !== 'true') press()
      },
      { signal },
    )
    stepper.append(element)
    return element
  }
  // What a press shows on its way: a copy of the image, over the box and out of its scroll, so it
  // adds no scrollbar, and the image itself is already where it goes: every sum reads that.
  const glider = doc.createElement('div')
  glider.className = 'md-glide'
  glider.setAttribute('aria-hidden', 'true')
  glider.hidden = true
  const copy = image.cloneNode() as HTMLImageElement
  copy.alt = ''
  glider.append(copy)
  let gliding: Animation | null = null
  const arrive = () => {
    if (!gliding) return
    gliding.cancel()
    gliding = null
    glider.hidden = true
    viewport.removeAttribute('data-gliding')
  }
  /** Show the way from `from`, where the drawing was on screen, to where it now is. */
  const glide = (from: DOMRect) => {
    const to = image.getBoundingClientRect()
    const around = box.getBoundingClientRect()
    const rect = viewport.getBoundingClientRect()
    const left = rect.left + viewport.clientLeft
    const top = rect.top + viewport.clientTop
    Object.assign(glider.style, {
      left: `${left - around.left - box.clientLeft}px`,
      top: `${top - around.top - box.clientTop}px`,
      width: `${viewport.clientWidth}px`,
      height: `${viewport.clientHeight}px`,
    })
    // Laid out at the smaller of the 2 sizes, and scaled from there: a copy of a tall drawing at the
    // largest zoom is very large for a phone to draw. A little soft on the way, sharp at the end.
    const base = from.width < to.width ? from : to
    const at = (rect: DOMRect) => `translate(${rect.left - to.left}px, ${rect.top - to.top}px) scale(${rect.width / base.width})`
    Object.assign(copy.style, {
      left: `${to.left - left}px`,
      top: `${to.top - top}px`,
      width: `${base.width}px`,
      height: `${base.height}px`,
      // Where it stays once the animation is over, until it is taken away.
      transform: at(to),
    })
    // First: should it throw, the image itself still shows.
    const run = copy.animate([{ transform: at(from) }, { transform: at(to) }], { duration: GLIDE_MS, easing: 'ease-out' })
    glider.hidden = false
    viewport.setAttribute('data-gliding', '')
    gliding = run
    run.onfinish = () => {
      if (gliding === run) arrive()
    }
  }
  // The reader's own input goes on from the drawing itself. Not a `scroll` event: Safari sends one
  // for the scroll of the press itself, a pixel off what it first read back.
  for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const) {
    viewport.addEventListener(type, arrive, { passive: true, signal })
  }
  let zoom = 1
  const anchorAt = (x: number, y: number): Anchor => {
    const rect = image.getBoundingClientRect()
    return { fx: (x - rect.left) / rect.width, fy: (y - rect.top) / rect.height, x, y }
  }
  /** The middle of what the box shows, which a scrollbar makes smaller. */
  const centre = () => {
    const rect = viewport.getBoundingClientRect()
    return {
      x: rect.left + viewport.clientLeft + viewport.clientWidth / 2,
      y: rect.top + viewport.clientTop + viewport.clientHeight / 2,
    }
  }
  const middle = (): Anchor => {
    const { x, y } = centre()
    const anchor = anchorAt(x, y)
    const { width, height } = image.getBoundingClientRect()
    // A drawing the box shows whole is held by its own middle: the box's middle is lower, by the strip
    // kept for the control, and past the end of a short drawing, which would ride up out of the box.
    anchor.fy = height <= viewport.clientHeight ? 0.5 : Math.min(1, Math.max(0, anchor.fy))
    // A scroll moves by whole pixels: not corrected, each step would add to the error of the one before.
    if (Math.abs(anchor.fx - 0.5) * width <= 1) anchor.fx = 0.5
    if (Math.abs(anchor.fy - 0.5) * height <= 1) anchor.fy = 0.5
    return anchor
  }
  // The point of the drawing the reader has in the middle, and the scroll it was read at. A change of
  // width lays out before the page hears of it, so it can not be read then.
  let held = { fx: 0.5, fy: 0.5, left: 0, top: 0 }
  /** The width of the box as last heard of, and the one its kept height was set at. */
  let wide = 0
  let sized = 0
  const hold = () => {
    const { fx, fy } = middle()
    held = { fx, fy, left: viewport.scrollLeft, top: viewport.scrollTop }
  }
  const set = (next: number, anchor: Anchor, inMiddle = false) => {
    arrive()
    const to = clampZoom(next)
    // The box keeps its height while the drawing grows in it.
    if (zoom === 1 && to > 1) {
      sized = box.clientWidth
      viewport.style.height = `${viewport.getBoundingClientRect().height}px`
    }
    zoom = to
    if (zoom === 1) viewport.style.height = ''
    viewport.toggleAttribute('data-zoomed', zoom > 1)
    image.style.width = `calc(min(100%, ${width}px) * ${zoom})`
    // The anchor's point of the drawing goes back under the pointer or the fingers.
    // For a button it is the middle as it is now: the new size may have brought a scrollbar.
    const { x, y } = inMiddle ? centre() : anchor
    const rect = image.getBoundingClientRect()
    viewport.scrollBy(rect.left + anchor.fx * rect.width - x, rect.top + anchor.fy * rect.height - y)
    // Clear of a scrollbar that takes room, so its thumb can be had.
    const across = viewport.offsetWidth - viewport.clientWidth
    const down = viewport.offsetHeight - viewport.clientHeight
    // Else the style sheet's corner: no `style` on the control.
    if (across || down || controls.hasAttribute('style')) {
      controls.style.right = across ? `${CORNER + across}px` : ''
      controls.style.bottom = down ? `${CORNER + down}px` : ''
    }
    plus.setAttribute('aria-disabled', String(zoom >= ZOOM_MAX))
    minus.setAttribute('aria-disabled', String(zoom <= 1))
    held.left = viewport.scrollLeft
    held.top = viewport.scrollTop
  }
  const press = (to: number) => {
    // From what is on screen: the copy, when a press is still on its way.
    const from = (gliding ? copy : image).getBoundingClientRect()
    set(to, middle(), true)
    hold()
    if (!view.matchMedia('(prefers-reduced-motion: reduce)').matches) glide(from)
  }
  const plus = button('md-plus', 'Zoom in', () => press(zoom * 1.5))
  const minus = button('md-minus', 'Zoom out', () => press(stepOut(zoom)))
  set(1, { fx: 0, fy: 0, x: 0, y: 0 })

  viewport.addEventListener(
    'scroll',
    () => {
      // Not one of the new width itself, nor of a `set`, which Safari reports up to a pixel off.
      if (box.clientWidth !== wide) return
      if (Math.abs(viewport.scrollLeft - held.left) <= 1 && Math.abs(viewport.scrollTop - held.top) <= 1) return
      hold()
    },
    { signal },
  )

  /**
   * The room the bar of what scrolls the file takes now: 0 with none, or with one that lies over the
   * page. Read each time: it changes with the reader's zoom, and the page may style it.
   */
  const pageBar = () => {
    // The layer over a page scrolls the file itself; a file on its own page scrolls with its document.
    // A scroller of the file's own, a table's, is not the page's.
    const host = (box.getRootNode() as ShadowRoot).host as HTMLElement
    if (/auto|scroll/.test(view.getComputedStyle(host).overflowY)) return host.offsetWidth - host.clientWidth
    return view.innerWidth - doc.documentElement.clientWidth
  }

  // A screen that unfolds or turns: the height kept for a zoomed drawing is that of its fitted size,
  // which goes with the width, and a glide on its way has the old places.
  const resized = new view.ResizeObserver(() => {
    const now = box.clientWidth
    if (!now || now === wide) return
    const first = !wide
    wide = now
    if (first) return
    arrive()
    if (zoom === 1) return
    // Not for the width of a scrollbar: the height can bring the page's own scrollbar in, which takes
    // the box narrower, and the smaller height for that takes it out again, a step each frame.
    // A loop needs the bar in sight as it takes the box narrower, so it is measured then.
    const bar = pageBar()
    if (Math.abs(now - sized) >= (bar ? bar + 4 : 0)) {
      sized = now
      const fitted = (Math.min(viewport.offsetWidth, width) * image.naturalHeight) / image.naturalWidth
      viewport.style.height = `${fitted + parseFloat(view.getComputedStyle(viewport).paddingBottom)}px`
    }
    // Not noted again: a wider box may show the drawing whole, and the way back still has the place.
    set(zoom, { fx: held.fx, fy: held.fy, x: 0, y: 0 }, true)
  })
  signal.addEventListener('abort', () => resized.disconnect(), { once: true })

  // At most 1 change for each frame, however many events a gesture sends.
  let next: { zoom: number; anchor: Anchor } | null = null
  const soon = (to: number, anchor: Anchor) => {
    if (!next) {
      view.requestAnimationFrame(() => {
        const { zoom: wanted, anchor: at } = next!
        next = null
        set(wanted, at)
        hold()
      })
    }
    next = { zoom: to, anchor }
  }
  const wheel = (event: WheelEvent) => {
    // A pinch on a trackpad comes as a wheel with Control; a plain wheel scrolls.
    if (!event.ctrlKey) return
    event.preventDefault()
    soon((next?.zoom ?? zoom) * Math.exp(-event.deltaY / 100), anchorAt(event.clientX, event.clientY))
  }
  // Over the control too, which lies on the drawing.
  for (const over of [viewport, controls]) over.addEventListener('wheel', wheel, { passive: false, signal })

  // 2 fingers zoom and move the drawing; 1 is the browser's own scroll.
  let pinch: { ids: string; apart: number; zoom: number; fx: number; fy: number } | null = null
  const fingers = (event: TouchEvent) => {
    // Each finger in the box: on the image or beside it.
    const [a, b] = [...event.touches].filter((touch) => viewport.contains(touch.target as Node))
    if (!a || !b) {
      pinch = null
      return
    }
    // Not the page's zoom. A scroll already under way can not be stopped.
    if (event.cancelable) event.preventDefault()
    const apart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    const x = (a.clientX + b.clientX) / 2
    const y = (a.clientY + b.clientY) / 2
    const ids = `${a.identifier} ${b.identifier}`
    // Other fingers, or the first 2: from here, so nothing jumps.
    if (pinch?.ids !== ids) {
      const { fx, fy } = anchorAt(x, y)
      pinch = { ids, apart: apart || 1, zoom, fx, fy }
      return
    }
    soon((pinch.zoom * apart) / pinch.apart, { fx: pinch.fx, fy: pinch.fy, x, y })
  }
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
    viewport.addEventListener(type, fingers, { passive: false, signal })
  }
  // Safari zooms the page by its own gesture events, whatever `touch-action` says.
  for (const type of ['gesturestart', 'gesturechange']) {
    for (const over of [viewport, controls]) over.addEventListener(type, (event) => event.preventDefault(), { signal })
  }

  // A mouse drags.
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
  box.querySelector(':scope > .md-copy')?.remove()
  box.prepend(viewport, glider, controls)
  resized.observe(box)
}
