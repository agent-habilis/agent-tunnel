/**
 * The floating status, for a viewer and for a provider: the badge of the
 * project in the bottom-left corner, its fill the colour of the state (green
 * connected, yellow (re)connecting, red disconnected), breathing while it
 * connects and while bytes move. A click opens it into a glass panel with the
 * details: Status, Path (or Viewers), Ping, Rate, Mode. Styles in bar.css.
 */
import { component, signal, type ReadonlySignal } from 'visage-dom'

import { labelOf, toneOf, type BarModel } from '../../utils/bar/index.ts'
import { modeText, modeWord } from '../../utils/format/index.ts'
import { arrowIcon } from '../icons/index.ts'
import { InfoTip } from '../info-tip/index.tsx'
import { Rate } from '../rate/index.tsx'
import { tunnelBadge } from '../tunnels/index.ts'

/** No model, no status: the home page shows it only while it shares. */
export const Status = component<{ model: ReadonlySignal<BarModel | null> }>(function* Status(props) {
  const open = signal(false)
  let root: HTMLElement | null = null
  // A change of state plays once: the badge pops, the state row fades in.
  // Both are keyed by the state, so a change mounts them anew and their CSS
  // animation runs; the first render has no animation class, so it plays none.
  let changes = 0
  let shownTone: string | undefined
  let shownLabel: string | undefined
  // A click anywhere else, or Escape, folds it back. Not on the server, which renders it.
  if (typeof document !== 'undefined')
    document.addEventListener(
      'click',
      (event) => {
        if (root && !(event.target instanceof Node && root.contains(event.target))) open.value = false
      },
      { signal: this.aborted },
    )
  if (typeof document !== 'undefined')
    document.addEventListener('keydown', (event) => event.key === 'Escape' && (open.value = false), { signal: this.aborted })

  yield () => {
    const model = props.model.value
    if (!model || model.inPage) return null
    const label = labelOf(model)
    const tone = toneOf(model)
    const isOpen = open.value
    const pop = shownTone !== undefined && tone !== shownTone
    const fade = shownLabel !== undefined && label !== shownLabel
    if (pop || fade) changes++
    shownTone = tone
    shownLabel = label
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
            attrs={{
              'aria-expanded': String(isOpen),
              'aria-controls': 'status-panel',
              'aria-label': `Connection: ${label}. Show the details`,
            }}
            onclick={() => (open.value = !open.value)}
          >
            <span class={`status-badge${changes > 0 ? ' status-pop' : ''}`} key={`badge-${tone}`}>
              {tunnelBadge()}
            </span>
          </button>
          {/* The name of the project, next to the badge when open: a link to the home of the server that serves it. */}
          <a class="status-name" href="/" target="_blank" rel="noopener" inert={!isOpen}>
            agent-tunnel{arrowIcon()}
          </a>
        </div>
        {/* Folded, the panel is still laid out (its height animates from 0): keep it from focus and screen readers. */}
        <div class="status-panel" id="status-panel" inert={!isOpen}>
          <div class="status-clip">
            <div class="status-body">
              <dl>
                <div class={`state${changes > 0 ? ' status-fade' : ''}`} key={`state-${label}`}>
                  <dt>Status</dt>
                  <dd class="state-text">{label}</dd>
                </div>
                {model.name !== undefined && (
                  <div class="name-row">
                    <dt>Name</dt>
                    <dd class="name">{model.name}</dd>
                  </div>
                )}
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
                  <dd class="rate">
                    <Rate bytesPerSecond={model.bytesPerSecond} />
                  </dd>
                </div>
                {model.live !== undefined && (
                  <div class="mode-row">
                    <dt>Mode</dt>
                    <dd class="mode info-cell">
                      <InfoTip id="status-mode" label="About this mode">
                        {modeText(model.live)}
                      </InfoTip>
                      <span>{modeWord(model.live)}</span>
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        </div>
      </div>
    )
  }
})
