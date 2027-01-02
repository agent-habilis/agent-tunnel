/**
 * Code and config files, which open as text and not as a download. By the
 * name first, then by the first bytes: `.ts` is a video too. Only where the
 * file itself is opened: a page that loads it gets the type of the table
 * (utils/mime.ts). The list and the rules are the ones of agent-share.
 */

import { isDownload } from '../markdown/kind/index.ts'
import { MODE_HEADER } from '../site/index.ts'

const ENDINGS = new Set(
  (
    'js mjs cjs css rs py ts mts cts tsx jsx go java kt swift c h cc cpp hpp rb php sh bash zsh sql ' +
    'toml yaml yml ini conf cfg lock diff patch cs lua scss less vue svelte jsonc gradle properties'
  ).split(' '),
)
const NAMES = new Set(
  ('license licence copying notice authors readme changelog ' + 'makefile dockerfile justfile gemfile rakefile procfile').split(
    ' ',
  ),
)

/** Whether `name` is that of a code or config file, in any case. */
export function isCodeName(name: string): boolean {
  const lower = name.toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (lower.startsWith('.')) return false
  return dot < 0 ? NAMES.has(lower) : ENDINGS.has(lower.slice(dot + 1))
}

/** How many bytes are looked at, or more: what came with them counts too. */
const LOOKED_AT = 4096
/** The first byte of each packet of an MPEG transport stream, the video `.ts`. */
const SYNC = 0x47
const PACKET = 188

/** Whether a file that starts with `bytes` is text. */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false
  return ![0, PACKET, 2 * PACKET].every((at) => bytes[at] === SYNC)
}

/**
 * `response` as the answer for an opened file `name`: plain text if it is a
 * code file of a shared folder, and as it came if not. A server behind `port`
 * says itself what its files are. Its body is read through what this returns.
 */
export async function codeAsText(name: string, response: Response): Promise<Response> {
  // 200 only: a 206 is a part of the file.
  if (response.status !== 200 || !isCodeName(name) || !response.headers.has(MODE_HEADER)) return response
  if (!response.body || isDownload(response.headers.get('content-disposition'))) return response
  const reader = response.body.getReader()
  const first: Uint8Array<ArrayBuffer>[] = []
  for (let size = 0; size < LOOKED_AT;) {
    const { done, value } = await reader.read()
    if (done) break
    first.push(value)
    size += value.length
  }
  const text = looksLikeText(new Uint8Array(await new Blob(first).arrayBuffer()))
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const next = first.shift() ?? (await reader.read()).value
      if (next) controller.enqueue(next)
      else controller.close()
    },
    cancel: (reason) => reader.cancel(reason),
  })
  const headers = new Headers(response.headers)
  if (text) {
    headers.set('content-type', 'text/plain; charset=utf-8')
    // Never a page or a script, whatever it holds.
    headers.set('x-content-type-options', 'nosniff')
  }
  return new Response(body, { status: response.status, headers })
}

/** Whether `response`, from {@link codeAsText}, is text to show. */
export function isPlainText(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').startsWith('text/plain')
}
