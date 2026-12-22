import init from '../../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

/** Load the wasm from the content-hashed path that the server put in the page. */
export function loadWasm(): Promise<unknown> {
  const path = document.querySelector<HTMLMetaElement>('meta[name="agent-tunnel-wasm"]')!.content
  return init({ module_or_path: path })
}
