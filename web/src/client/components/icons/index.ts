/**
 * Lucide icons (ISC, web/src/static/icons/) as inline SVG, for what renders on the shell
 * page too, which has no visage and no icon stylesheet. Built with visage's
 * `svg` tags: JSX covers HTML elements only.
 */
import { svg } from 'visage-dom'

const ICON = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
}
const path = (d: string) => svg.path({ attrs: { d } })

/** The symbol of the project: tram-front. */
export const tunnelIcon = () =>
  svg.svg(
    { attrs: ICON },
    svg.rect({ attrs: { width: '16', height: '16', x: '4', y: '3', rx: '2' } }),
    ...['M4 11h16', 'M12 3v8', 'm8 19-2 3', 'm18 22-2-3', 'M8 15h.01', 'M16 15h.01'].map(path),
  )

/** arrow-up-right: the link leaves the page. */
export const arrowIcon = () => svg.svg({ attrs: ICON }, path('M7 7h10v10'), path('M7 17 17 7'))

/** info: a word more, in an InfoTip. */
export const infoIcon = () =>
  svg.svg({ attrs: ICON }, svg.circle({ attrs: { cx: '12', cy: '12', r: '10' } }), path('M12 16v-4'), path('M12 8h.01'))
