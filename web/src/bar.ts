/**
 * The status bar, for a viewer and for a provider:
 * `● connected  7f3a…c91e │ WebRTC direct · 24 ms │ 340 KB/s`
 * `● sharing    7f3a…c91e │ 2 viewers │ 340 KB/s`
 */
import { formatRate, formatRtt, shortHash, transportLabel } from './format.ts'

/** How often a page samples its counters into the bar. */
export const SAMPLE_MS = 1000

export type ConnectionState = 'connecting' | 'connected' | 'disconnected'

export type BarModel = {
  /** The dot colour. */
  state: ConnectionState
  /** The word after the dot. Default: `state`. */
  label?: string
  hash: string
  /** The middle cell. */
  detail: string
  bytesPerSecond: number
}

export type BarView = { update(model: BarModel): void }

export function mountBar(root: HTMLElement, onCopy: () => void): BarView {
  root.innerHTML = `
    <span class="state"><span class="dot"></span><span class="state-text"></span></span>
    <button class="hash" type="button" title="Copy the link"></button>
    <span class="sep">│</span>
    <span class="detail"></span>
    <span class="sep">│</span>
    <span class="rate"></span>`
  const pick = (selector: string) => root.querySelector<HTMLElement>(selector)!
  const stateText = pick('.state-text')
  const hash = pick('.hash')
  const detail = pick('.detail')
  const rate = pick('.rate')
  hash.addEventListener('click', onCopy)

  return {
    update(model) {
      root.dataset.state = model.state
      stateText.textContent = model.label ?? model.state
      hash.textContent = shortHash(model.hash)
      detail.textContent = model.detail
      rate.textContent = formatRate(model.bytesPerSecond)
    },
  }
}

/** `WebRTC direct · 24 ms`, without the RTT when it is not known. */
export function pathText(transport: string | null, rttMs: number | null): string {
  if (transport === null) return '—'
  const label = transportLabel(transport)
  return rttMs === null ? label : `${label} · ${formatRtt(rttMs)}`
}

export function viewersText(viewers: number): string {
  return `${viewers} viewer${viewers === 1 ? '' : 's'}`
}
