/**
 * Serve a {@link FileSource} from this tab. Each request resolves its path
 * when it arrives.
 */
import { Provider } from '../../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { VIEWER_HEADER } from './agent/index.ts'
import { gzipReply } from './encoding/index.ts'
import { answer } from './site/index.ts'
import type { FileSource } from './sources.ts'

/**
 * 1 request this tab answered: what the sharer dashboard lists. `viewer` is
 * the id of the connection it came on, `agent` what that viewer runs.
 */
export type Served = {
  id: number
  viewer: number
  agent: string | null
  method: string
  path: string
  status: number
  at: number
}

let servedCount = 0

export function startProvider(source: FileSource, onServed: (served: Served) => void = () => {}): Promise<Provider> {
  return Provider.start(async (method: string, path: string, headersJson: string, viewer: number) => {
    const headers: [string, string][] = JSON.parse(headersJson)
    const reply = gzipReply(method, headers, await answer(source, method, path, headers))
    const agent = headers.find(([name]) => name.toLowerCase() === VIEWER_HEADER)?.[1] ?? null
    onServed({ id: ++servedCount, viewer, agent, method, path, status: reply.status, at: Date.now() })
    return reply
  })
}
