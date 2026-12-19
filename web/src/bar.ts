/**
 * The connection status, for a viewer and for a provider: a tunnel symbol in
 * a circle that floats in the bottom-left corner, over the shared site, as the
 * badge of the project: its symbol in white on a fill. The fill says the state: green connected, yellow (re)connecting, red
 * disconnected. It breathes while it connects, and while bytes move. A click opens it into a glass panel with the details:
 * Status `connected`, Path `WebRTC`, Ping `24 ms`, Rate `340 KB/s`.
 */
import { formatRate, formatRtt, transportLabel } from './format.ts'

/** How often a page samples its counters into the bar. */
export const SAMPLE_MS = 1000

export type ConnectionState = 'connecting' | 'connected' | 'disconnected'

export type BarModel = {
  /** The state. `data-state` of the bar, for the tests too. */
  state: ConnectionState
  /** Disconnected, and a try to connect again is under way: yellow, not red. */
  trying?: boolean
  /** The word after the dot. Default: `reconnecting` while it tries again, or `state`. */
  label?: string
  /** The first detail row: the path, or the viewers of a provider. */
  detail: string
  /** The name of that row. Default: `Path`. */
  detailName?: string
  /** The round trip to the provider, `24 ms`. No ping, no row: a provider has a viewer per tunnel. */
  ping?: string
  bytesPerSecond: number
}

export type BarView = { update(model: BarModel): void }

/** The colour of the symbol: what the state means to the person who looks. */
export type Tone = 'ok' | 'wait' | 'down'

export function toneOf(model: Pick<BarModel, 'state' | 'trying'>): Tone {
  if (model.state === 'connected') return 'ok'
  if (model.state === 'connecting' || model.trying) return 'wait'
  return 'down'
}

export function labelOf(model: Pick<BarModel, 'state' | 'trying' | 'label'>): string {
  if (model.label) return model.label
  return model.state === 'disconnected' && model.trying ? 'reconnecting' : model.state
}

/** The symbol of the project: Lucide's tram-front (ISC, web/icons/), inline so the bar needs no file. */
const TUNNEL_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect width="16" height="16" x="4" y="3" rx="2" /><path d="M4 11h16" /><path d="M12 3v8" /><path d="m8 19-2 3" /><path d="m18 22-2-3" /><path d="M8 15h.01" /><path d="M16 15h.01" /></svg>`

/** The homepage of the project, wherever the web app runs. */
const HOMEPAGE = 'https://agent-tunnel.net/'

/** Lucide's arrow-up-right (ISC): the link leaves the page. */
const ARROW_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10" /><path d="M7 17 17 7" /></svg>`

export function mountBar(root: HTMLElement): BarView {
  root.innerHTML = `
    <div class="status-foot">
      <button class="status-toggle" type="button" aria-expanded="false" aria-controls="status-panel"><span class="status-badge">${TUNNEL_ICON}</span></button>
      <a class="status-name" href="${HOMEPAGE}" target="_blank" rel="noopener">agent-tunnel${ARROW_ICON}</a>
    </div>
    <div class="status-panel" id="status-panel">
      <div class="status-clip"><div class="status-body">
        <dl>
          <div class="state"><dt>Status</dt><dd class="state-text"></dd></div>
          <div><dt class="detail-name">Path</dt><dd class="detail"></dd></div>
          <div class="ping-row" hidden><dt>Ping</dt><dd class="ping"></dd></div>
          <div><dt>Rate</dt><dd class="rate"></dd></div>
        </dl>
      </div></div>
    </div>`
  const pick = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const toggle = pick<HTMLButtonElement>('.status-toggle')
  const stateText = pick('.state-text')
  const detailName = pick('.detail-name')
  const detail = pick('.detail')
  const rate = pick('.rate')
  const pingRow = pick('.ping-row')
  const ping = pick('.ping')

  const panel = pick('.status-panel')
  // The name of the project, next to the badge when open: a link to its homepage.
  const name = pick('.status-name')
  const setOpen = (open: boolean) => {
    root.dataset.open = String(open)
    toggle.setAttribute('aria-expanded', String(open))
    // Folded, the panel is still laid out (its height animates from 0), so keep it from focus and screen readers.
    panel.inert = !open
    name.inert = !open
  }
  setOpen(false)
  toggle.addEventListener('click', () => setOpen(root.dataset.open !== 'true'))
  // A click anywhere else, or Escape, folds it back.
  document.addEventListener('click', (event) => {
    if (!root.contains(event.target as Node)) setOpen(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false)
  })

  const stateRow = pick('.state')
  // Each change of state plays once: the badge pops, the state row fades in. A
  // class removed and added again on the next frame restarts its animation.
  const replay = (element: HTMLElement, name: string) => {
    element.classList.remove(name)
    void element.offsetWidth
    element.classList.add(name)
  }
  let shownTone: Tone | undefined
  let shownLabel: string | undefined

  return {
    update(model) {
      const label = labelOf(model)
      const tone = toneOf(model)
      if (shownTone !== undefined && tone !== shownTone) replay(toggle, 'status-pop')
      if (shownLabel !== undefined && label !== shownLabel) replay(stateRow, 'status-fade')
      shownTone = tone
      shownLabel = label
      root.dataset.state = model.state
      root.dataset.tone = tone
      // Bytes moving on a live tunnel: the badge breathes, in green.
      root.dataset.active = String(tone === 'ok' && model.bytesPerSecond > 0)
      toggle.setAttribute('aria-label', `Connection: ${label}. Show the details`)
      stateText.textContent = label
      detailName.textContent = model.detailName ?? 'Path'
      detail.textContent = model.detail
      rate.textContent = formatRate(model.bytesPerSecond)
      pingRow.hidden = model.ping === undefined
      ping.textContent = model.ping ?? ''
    },
  }
}

/** `WebRTC`, `relay`, or a dash before the connection is up. */
export function pathText(transport: string | null): string {
  return transport === null ? '—' : transportLabel(transport)
}

/** `24 ms`, or a dash when the round trip is not known. */
export function pingText(rttMs: number | null): string {
  return rttMs === null ? '—' : formatRtt(rttMs)
}

export function viewersText(viewers: number): string {
  return `${viewers} viewer${viewers === 1 ? '' : 's'}`
}
