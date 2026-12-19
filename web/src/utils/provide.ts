/**
 * Serve a {@link FileSource} from this tab. Each request resolves its path
 * when it arrives.
 */
import { Provider } from '../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { gzipReply } from './encoding.ts'
import { answer } from './site.ts'
import type { FileSource } from './sources.ts'

/** 1 request this tab answered: what the sharer dashboard lists. */
export type Served = { id: number; method: string; path: string; status: number; at: number }

let servedCount = 0

export function startProvider(source: FileSource, onServed: (served: Served) => void = () => {}): Promise<Provider> {
  return Provider.start(async (method: string, path: string, headersJson: string) => {
    const headers: [string, string][] = JSON.parse(headersJson)
    const reply = gzipReply(method, headers, await answer(source, method, path, headers))
    onServed({ id: ++servedCount, method, path, status: reply.status, at: Date.now() })
    return reply
  })
}
