/**
 * The parser in a worker of its own: on some inputs it takes minutes, and no
 * page, nor the shell with its tunnel, can stop for that long.
 */
import type { Parsed } from '../parse/index.ts'

export const PARSE_LIMIT_MS = 5000

export type ParseResult = Parsed | 'slow' | 'failed' | 'cancelled'

/** What is used of a `Worker`. */
export type Parser = {
  onmessage: ((event: MessageEvent<Parsed>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  postMessage: (source: string) => void
  terminate: () => void
}

/**
 * Parse `source` in a new worker, ended with its answer. `slow` after `limit`,
 * `failed` if it does not start or throws, `cancelled` when `stop` aborts.
 */
export function parseApart(source: string, spawn: () => Parser, stop: AbortSignal, limit = PARSE_LIMIT_MS): Promise<ParseResult> {
  return new Promise((resolve) => {
    if (stop.aborted) return resolve('cancelled')
    let parser: Parser
    try {
      parser = spawn()
    } catch (error) {
      console.error(error)
      return resolve('failed')
    }
    const end = (result: ParseResult) => {
      clearTimeout(timer)
      stop.removeEventListener('abort', cancel)
      parser.terminate()
      resolve(result)
    }
    const cancel = () => end('cancelled')
    const timer = setTimeout(() => end('slow'), limit)
    stop.addEventListener('abort', cancel)
    parser.onmessage = (event) => end(event.data)
    parser.onerror = (event) => {
      console.error(event.message ?? 'the parser did not start')
      end('failed')
    }
    parser.postMessage(source)
  })
}
