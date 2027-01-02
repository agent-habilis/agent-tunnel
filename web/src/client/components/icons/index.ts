/**
 * Lucide icons (ISC, web/src/static/icons/) as inline SVG, for what renders on the shell
 * page too, which has no visage and no icon stylesheet. Built with visage's
 * `svg` tags: JSX covers HTML elements only.
 */
import { svg, type SvgAttrs } from 'visage-dom'

const ICON: SvgAttrs<'svg'> = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  attrs: { 'aria-hidden': 'true' },
}
const path = (d: string) => svg.path({ d })

/** arrow-up-right: the link leaves the page. */
export const arrowIcon = () => svg.svg(ICON, path('M7 7h10v10'), path('M7 17 17 7'))

/** info: a word more, in an InfoTip. */
export const infoIcon = () => svg.svg(ICON, svg.circle({ cx: 12, cy: 12, r: 10 }), path('M12 16v-4'), path('M12 8h.01'))
