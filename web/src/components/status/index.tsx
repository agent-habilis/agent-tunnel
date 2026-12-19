/**
 * The floating status, for a viewer and for a provider: the badge of the
 * project in the bottom-left corner, its fill the colour of the state (green
 * connected, yellow (re)connecting, red disconnected), breathing while it
 * connects and while bytes move. A click opens it into a glass panel with the
 * details: Status, Path (or Viewers), Ping, Rate. Styles in bar.css.
 */
import { component, flushSync, render, signal, svg, type ReadonlySignal } from 'visage-dom'

import { labelOf, toneOf, type BarModel, type BarView } from '../../utils/bar.ts'
import { formatRate } from '../../utils/format.ts'

/** SVG is built with visage's `svg` tags: JSX covers HTML elements only. */
const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }
const path = (d: string) => svg.path({ attrs: { d } })

/** The symbol of the project: Lucide's tram-front (ISC, web/icons/). */
const tunnelIcon = () =>
  svg.svg(
    { attrs: ICON },
    svg.rect({ attrs: { width: '16', height: '16', x: '4', y: '3', rx: '2' } }),
    ...['M4 11h16', 'M12 3v8', 'm8 19-2 3', 'm18 22-2-3', 'M8 15h.01', 'M16 15h.01'].map(path),
  )

/** Lucide's arrow-up-right (ISC): the link leaves the page. */
const arrowIcon = () => svg.svg({ attrs: ICON }, path('M7 7h10v10'), path('M7 17 17 7'))

/** No model, no status: the home page shows it only while it shares. */
export const Status = component<{ model: ReadonlySignal<BarModel | null> }>(function* (props, ctx) {
  const open = signal(false)
  let root: HTMLElement | null = null
  // A click anywhere else, or Escape, folds it back.
  document.addEventListener(
    'click',
    (event) => {
      if (root && !root.contains(event.target as Node)) open.value = false
    },
    { signal: ctx.aborted },
  )
  document.addEventListener('keydown', (event) => event.key === 'Escape' && (open.value = false), { signal: ctx.aborted })

  yield () => {
    const model = props.model.value
    if (!model) return null
    const label = labelOf(model)
    const tone = toneOf(model)
    const isOpen = open.value
    return (
      <div
        id="bar"
        ref={(element) => (root = element)}
        dataset={{
          state: model.state,
          tone,
          // Bytes moving on a live tunnel: the badge breathes, in green.
          active: String(tone === 'ok' && model.bytesPerSecond > 0),
          open: String(isOpen),
        }}
      >
        <div class="status-foot">
          <button
            class="status-toggle"
            type="button"
            attrs={{ 'aria-expanded': String(isOpen), 'aria-controls': 'status-panel', 'aria-label': `Connection: ${label}. Show the details` }}
            onclick={() => (open.value = !open.peek())}
          >
            <span class="status-badge">{tunnelIcon()}</span>
          </button>
          {/* The name of the project, next to the badge when open: a link to the home of the server that serves it. */}
          <a class="status-name" href="/app/" target="_blank" rel="noopener" inert={!isOpen}>
            agent-tunnel{arrowIcon()}
          </a>
        </div>
        {/* Folded, the panel is still laid out (its height animates from 0): keep it from focus and screen readers. */}
        <div class="status-panel" id="status-panel" inert={!isOpen}>
          <div class="status-clip">
            <div class="status-body">
              <dl>
                <div class="state">
                  <dt>Status</dt>
                  <dd class="state-text">{label}</dd>
                </div>
                <div>
                  <dt class="detail-name">{model.detailName ?? 'Path'}</dt>
                  <dd class="detail">{model.detail}</dd>
                </div>
                {model.ping !== undefined && (
                  <div class="ping-row">
                    <dt>Ping</dt>
                    <dd class="ping">{model.ping}</dd>
                  </div>
                )}
                <div>
                  <dt>Rate</dt>
                  <dd class="rate">{formatRate(model.bytesPerSecond)}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </div>
    )
  }
})

/**
 * Mount the status in `container`, and update it by hand: the shell and the
 * home page sample their counters on their own clock. A change of state plays
 * once: the badge pops, the state row fades in.
 */
export function mountStatus(container: HTMLElement): BarView {
  const model = signal<BarModel | null>(null)
  render(<Status model={model} />, container)
  let shownTone: string | undefined
  let shownLabel: string | undefined
  const replay = (selector: string, name: string) => {
    const element = container.querySelector<HTMLElement>(selector)
    if (!element) return
    // A class removed and added again on the next frame restarts its animation.
    element.classList.remove(name)
    void element.offsetWidth
    element.classList.add(name)
  }
  return {
    update(next) {
      // A copy: the shell mutates 1 model and passes it again, and the same object is no change to a signal.
      model.value = { ...next }
      flushSync()
      const tone = toneOf(next)
      const label = labelOf(next)
      if (shownTone !== undefined && tone !== shownTone) replay('.status-toggle', 'status-pop')
      if (shownLabel !== undefined && label !== shownLabel) replay('.state', 'status-fade')
      shownTone = tone
      shownLabel = label
    },
  }
}
