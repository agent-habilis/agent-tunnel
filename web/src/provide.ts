/**
 * Serve a {@link FileSource} from this tab. Each request resolves its path
 * when it arrives.
 */
import { Provider } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { gzipReply } from './encoding.ts'
import { answer } from './site.ts'
import type { FileSource } from './sources.ts'

export function startProvider(source: FileSource): Promise<Provider> {
  return Provider.start(async (method: string, path: string, headersJson: string) => {
    const headers: [string, string][] = JSON.parse(headersJson)
    return gzipReply(method, headers, await answer(source, method, path, headers))
  })
}
