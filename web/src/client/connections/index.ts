/**
 * The viewers of the share, 1 row per connection (a viewer tab), for the
 * dashboard: a friendly name, what it runs, its address and path, its ping,
 * its upload, the page it opened last, and since when.
 *
 * The provider gives the connections (`connectionsJson`) and their WebRTC
 * peer connections (`peerConnection`), whose stats have the address and the
 * kind of the candidate pair in use. The requests give what a viewer runs and
 * its pages.
 */
import type { Provider } from '../../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'
import { signal } from 'visage-dom'

import type { Served } from '../utils/provide.ts'
import { viewerName } from '../utils/viewer-name/index.ts'

export type Viewer = {
  id: number
  /** `quiet-otter`. */
  name: string
  /** `Safari · iPad`, once its first request came. */
  agent: string | null
  /**
   * The address of its end of the WebRTC session: an IP, `HIDDEN_IP` (a
   * browser hides the host address of a machine on its network behind an mDNS
   * name), or `null` (a relay, or no stats yet).
   */
  ip: string | null
  /** `WebRTC · internet`, `WebRTC · local network`, `relay`. */
  path: string
  pingMs: number | null
  /** Bytes per second now. */
  rate: number
  /** The last page it opened, `/gallery/`. */
  page: string | null
  openedMs: number
}

/** How often the WebRTC stats are read: they change seldom, and cost a promise each. */
const STATS_EVERY_S = 3

export const viewers = signal<readonly Viewer[]>([])

/** The sharer's own look at the share (components/share-preview): its viewers are no viewers. */
export const ownViewers = {
  /** Who the viewer in the preview is, once it is connected. */
  source: null as (() => string | undefined) | null,
  /** All of them in this share: the connection of a closed one lasts a little. */
  seen: new Set<string>(),
}

/** Once more as the preview closes: it may not have lasted to the next sample. */
export function noteOwnViewer(): void {
  const own = ownViewers.source?.()
  if (own) ownViewers.seen.add(own)
}

/** The address of a viewer on this network: its browser shows an mDNS name, not its IP. */
export const HIDDEN_IP = 'IP hidden by the browser'

type Raw = { id: number; remote: string; openedMs: number; bytes: number; transport: string; rttMs: number | null }
type Where = { ip: string | null; network: string | null }

const lastBytes = new Map<number, number>()
const agents = new Map<number, string>()
const pages = new Map<number, string>()
const wheres = new Map<number, Where>()
let ticks = 0

export function resetViewers(): void {
  for (const map of [lastBytes, agents, pages, wheres]) map.clear()
  ticks = 0
  ownViewers.seen.clear()
  viewers.value = []
}

/** A page, not a file of it: a folder, an `.html`, or a name with no extension. */
function isPage(path: string): boolean {
  const name = path.split('?')[0]!.split('/').at(-1)!
  return name === '' || name.endsWith('.html') || !name.includes('.')
}

/** Each request: what its viewer runs, and its page. */
export function trackServed(request: Served): void {
  if (request.agent) agents.set(request.viewer, request.agent)
  if (request.method === 'GET' && request.status < 400 && isPage(request.path))
    pages.set(request.viewer, request.path.split('?')[0]!)
}

/** A private address: the viewer is on this network. */
export function isPrivate(ip: string): boolean {
  return (
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(ip) || /^(fc|fd|fe80)/i.test(ip) || ip.endsWith('.local')
  )
}

/** The address and the network of the candidate pair a peer connection uses. */
async function whereOf(peer: RTCPeerConnection): Promise<Where> {
  const stats = await peer.getStats()
  let pairId: string | undefined
  stats.forEach((report) => {
    if (report.type === 'transport' && report.selectedCandidatePairId) pairId = report.selectedCandidatePairId
  })
  let pair: RTCIceCandidatePairStats | undefined
  stats.forEach((report) => {
    if (
      report.type === 'candidate-pair' &&
      (report.id === pairId || (!pairId && report.nominated && report.state === 'succeeded'))
    )
      pair = report
  })
  const remote = pair
    ? (stats.get(pair.remoteCandidateId) as { address?: string; ip?: string; candidateType?: string } | undefined)
    : undefined
  if (!remote) return { ip: null, network: null }
  const raw = remote.address || remote.ip || ''
  const hidden = raw === '' || raw.endsWith('.local')
  const network =
    remote.candidateType === 'relay'
      ? 'TURN'
      : remote.candidateType === 'host' || hidden || isPrivate(raw)
        ? 'local network'
        : 'internet'
  return { ip: hidden ? HIDDEN_IP : raw, network }
}

function pathText(transport: string, where: Where | undefined): string {
  if (transport === 'webrtc') return where?.network ? `WebRTC · ${where.network}` : 'WebRTC'
  if (transport === 'ip') return 'direct'
  return transport
}

/** 1 sample a second, from the share's sampler. Returns how many viewers there are, without the sharer's own. */
export function sampleViewers(provider: Pick<Provider, 'viewers' | 'connectionsJson' | 'peerConnection'>): number {
  const all = JSON.parse(provider.connectionsJson()) as Raw[]
  noteOwnViewer()
  const raw = all.filter((one) => !ownViewers.seen.has(one.remote))
  const open = new Set(raw.map((one) => one.id))
  for (const map of [lastBytes, wheres]) for (const id of map.keys()) if (!open.has(id)) map.delete(id)
  if (ticks++ % STATS_EVERY_S === 0) {
    for (const one of raw) {
      const peer = one.transport === 'webrtc' ? provider.peerConnection(one.id) : undefined
      if (peer)
        void whereOf(peer).then(
          (where) => wheres.set(one.id, where),
          () => {},
        )
    }
  }
  viewers.value = raw.map((one) => {
    const rate = Math.max(0, one.bytes - (lastBytes.get(one.id) ?? one.bytes))
    lastBytes.set(one.id, one.bytes)
    const where = wheres.get(one.id)
    return {
      id: one.id,
      name: viewerName(one.remote),
      agent: agents.get(one.id) ?? null,
      ip: one.transport === 'webrtc' ? (where?.ip ?? null) : null,
      path: pathText(one.transport, where),
      pingMs: one.rttMs,
      rate,
      page: pages.get(one.id) ?? null,
      openedMs: one.openedMs,
    }
  })
  return Math.max(0, provider.viewers - (all.length - raw.length))
}
