/**
 * The logo of agent-tunnel, a tunnel with eyes, as inline SVG: the app icon
 * (assets/app-icon) without its tile. The numbers are those of its layers, on
 * the same square of 1024.
 */
import { svg } from 'visage-dom'

type Tones = { arch: string; hole: string; eyes: string }

const HIDDEN = { 'aria-hidden': 'true', focusable: 'false' }

/** Around the tunnel, edge to edge. */
const BOX = '206 172 612 680'

type Eyes = { r: number; apart: number; cy: number }

/** The eyes of the app icon. */
const ICON_EYES: Eyes = { r: 56, apart: 192, cy: 526 }

/** In the bar an eye is 5px and the centres are 8px apart, on whole pixels: 1px is 21.25 units there. */
const BAR_EYES: Eyes = { r: 53.125, apart: 170, cy: 522.625 }

const eyes = (fill: string, { r, apart, cy } = ICON_EYES) =>
  [512 - apart / 2, 512 + apart / 2].map((cx) => svg.circle({ cx, cy, r, fill }))

const tunnel = (tones: Tones, size = ICON_EYES) =>
  svg.g(
    svg.path({ d: 'M206 478a306 306 0 0 1 612 0V780a72 72 0 0 1-72 72H278a72 72 0 0 1-72-72Z', fill: tones.arch }),
    svg.path({ d: 'M322 478a190 190 0 0 1 380 0V852H322Z', fill: tones.hole }),
    ...eyes(tones.eyes, size),
  )

/** The mark of the site bar: the icon's dark look, which holds on the dark bar. */
export const tunnelMark = () =>
  svg.svg(
    { class: 'brand-mark', viewBox: BOX, attrs: HIDDEN },
    tunnel({ arch: '#1a9cff', hole: '#071726', eyes: '#8fd0ff' }, BAR_EYES),
  )

/** The badge of the floating status: in white, as its fill has the colour of the state. */
export const tunnelBadge = () => svg.svg({ viewBox: BOX, attrs: HIDDEN }, tunnel({ arch: '#fff', hole: '#071726', eyes: '#fff' }))

/**
 * The large tunnel of the hero: the icon's light look. It blinks (home.css).
 * Its eyes are an image of their own over it, so a blink moves that one, and
 * the browser does not draw the shadow again.
 */
export const tunnelLarge = () => [
  svg.svg({ class: 'tunnel', viewBox: BOX, attrs: HIDDEN }, tunnel({ arch: '#fff', hole: '#06315f', eyes: '#06315f' })),
  svg.svg({ class: 'tunnel-eyes', viewBox: BOX, attrs: HIDDEN }, ...eyes('#fff')),
]
