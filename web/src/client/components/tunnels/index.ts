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

const eye = (x: number, fill: string) => svg.rect({ x, y: 462.8, width: 68, height: 126.4, rx: 34, fill })

const eyes = (fill: string) => [eye(403, fill), eye(553, fill)]

const tunnel = (tones: Tones) =>
  svg.g(
    svg.path({ d: 'M206 478a306 306 0 0 1 612 0V780a72 72 0 0 1-72 72H278a72 72 0 0 1-72-72Z', fill: tones.arch }),
    svg.path({ d: 'M322 478a190 190 0 0 1 380 0V852H322Z', fill: tones.hole }),
    ...eyes(tones.eyes),
  )

/** The mark of the site bar: the icon's dark look, which holds on the dark bar. */
export const tunnelMark = () =>
  svg.svg({ class: 'brand-mark', viewBox: BOX, attrs: HIDDEN }, tunnel({ arch: '#1a9cff', hole: '#071726', eyes: '#8fd0ff' }))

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
