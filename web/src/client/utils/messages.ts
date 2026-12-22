/**
 * The service worker has no WebRTC, so the shell page holds the tunnel. For
 * each fetch, the worker posts a {@link FetchRequest} to the shell with a
 * fresh `MessagePort`. The shell answers on that port: 1 `head`, then
 * `chunk`s, then `end` or `error`. The worker sends `cancel` on the same port
 * if the page stops the body.
 *
 * A port per fetch keeps no state in the worker, so a worker that the browser
 * stops when idle loses nothing.
 *
 * 2 tabs can show the same hash. To find the shell that holds a frame, the
 * worker posts an {@link OwnerQuery} to each shell of the hash, and the owner
 * answers `true` on the port.
 *
 * The worker keeps the pages the frame has loaded, to answer Back at once
 * (sw.ts). When a page it answered from there turns out to have changed, it
 * posts a {@link StaleNotice} to the shell, which reloads the frame. Before a
 * reload for a change on disk, the shell posts a {@link ForgetRequest}, and
 * the worker answers on the port once the share's pages are gone.
 */

export type FetchRequest = {
  type: 'fetch'
  hash: string
  method: string
  path: string
  headers: [string, string][]
  body: ArrayBuffer | null
}

export type OwnerQuery = { type: 'owner'; frame: string }

/** A page that the frame was shown from the cache has changed: show it again. */
export type StaleNotice = { type: 'stale'; url: string }

/** Drop the kept pages of a share: its files changed on disk. */
export type ForgetRequest = { type: 'forget'; hash: string }

export type ShellReply =
  | { type: 'head'; status: number; headers: [string, string][] }
  | { type: 'chunk'; bytes: Uint8Array }
  | { type: 'end' }
  | { type: 'error'; message: string }

export type WorkerSignal = { type: 'cancel' }

export function isOwnerQuery(data: unknown): data is OwnerQuery {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'owner'
}

export function isStaleNotice(data: unknown): data is StaleNotice {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'stale'
}

export function isForgetRequest(data: unknown): data is ForgetRequest {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'forget'
}

export function isFetchRequest(data: unknown): data is FetchRequest {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'fetch'
}
