/**
 * The parser in a worker of its own: on some inputs it takes minutes, and no
 * page, nor the shell with its tunnel, can stop for that long.
 */
import type { Parsed } from '../parse/index.ts'

export const PARSE_LIMIT_MS = 5000
/** For a reader who asks again for a file that was too slow: a slow phone, a long file. */
export const PARSE_RETRY_MS = 30_000

/**
 * Of the messages between the page and the parser. They are served apart, so
 * for a moment after a deploy 1 can be newer: then the file stays as text.
 * Raise it at any change of `Answer`.
 */
export const PARSER_VERSION = 1

export type Answer = { version: number } & (Parsed | { heavy: true })

export type ParseResult = Parsed | 'heavy' | 'slow' | 'failed' | 'cancelled'

/** What the page draws from what came: nothing it does not know. */
function read(data: unknown): ParseResult {
  const answer = data as { version?: unknown; heavy?: unknown; html?: unknown; frontMatter?: unknown } | null
  if (answer?.version !== PARSER_VERSION) return 'failed'
  if (answer.heavy === true) return 'heavy'
  const { html, frontMatter } = answer
  if (typeof html !== 'string' || (frontMatter !== null && typeof frontMatter !== 'string')) return 'failed'
  return { html, frontMatter }
}

/** What is used of a `Worker`. */
export type Parser = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null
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
    parser.onmessage = (event) => end(read(event.data))
    parser.onerror = (event) => {
      console.error(event.message ?? 'the parser did not start')
      end('failed')
    }
    parser.postMessage(source)
  })
}
