/**
 * The model of the floating status (components/status) and the words it
 * shows: Status `connected`, Path `WebRTC`, Ping `24 ms`, Rate `340 KB/s`.
 */
import { formatRtt, transportLabel } from '../format/index.ts'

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
  /** A viewer's friendly name, `quiet-otter`, as the sharer's dashboard shows it. No name, no row. */
  name?: string
  bytesPerSecond: number
  /** Whether the share reads each file at request time, or is a snapshot. Not known (a port share), no row. */
  live?: boolean
  /** No floating status: the page shows the status itself, in its cards (a listing), or no page of the shared site shows yet. */
  inPage?: boolean
}

export type BarView = { update(model: BarModel): void }

/** The colour of the symbol: what the state means to the person who looks. */
export type Tone = 'ok' | 'wait' | 'down'

export function toneOf(model: Pick<BarModel, 'state' | 'trying'>): Tone {
  if (model.state === 'connected') return 'ok'
  if (model.state === 'connecting' || model.trying) return 'wait'
  return 'down'
}

/**
 * Connected, or the first try to connect with no failure yet: nothing to tell
 * the person before the first page shows.
 */
export function goesWell(model: Pick<BarModel, 'state' | 'trying'>): boolean {
  return model.state === 'connected' || (model.state === 'connecting' && model.trying === undefined)
}

export function labelOf(model: Pick<BarModel, 'state' | 'trying' | 'label'>): string {
  if (model.label) return model.label
  return model.state === 'disconnected' && model.trying ? 'reconnecting' : model.state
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
