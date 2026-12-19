/**
 * The state of the share, as signals: what this tab shares, and how it goes.
 * The components read these; `share` and `stop` are the only writers.
 */
import type { Provider } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'
import { batch, signal } from 'visage-dom'

import { SAMPLE_MS } from './utils/bar.ts'
import { startProvider, type Served } from './utils/provide.ts'
import { shellPath } from './utils/route.ts'
import type { FileSource } from './utils/sources.ts'
import { loadWasm } from './utils/wasm.ts'

/** The bars of the upload graph: 1 per 2 s, the last minute. */
export const BARS = 30
export const SECONDS_PER_BAR = 2
/** The requests the activity list keeps, newest first. */
export const SERVED_SHOWN = 10

export type Session = {
  readonly provider: Provider
  /** The viewer link. */
  readonly link: string
  /** `The sample site`, `A live folder`. */
  readonly what: string
  readonly live: boolean
  readonly watching: boolean
  readonly started: number
}

/** Where the share is: none, starting it, sharing, or stopping it. */
export type Phase = 'idle' | 'starting' | 'sharing' | 'stopping'

export const phase = signal<Phase>('idle')
export const session = signal<Session | null>(null)
export const viewers = signal(0)
/** Bytes per second, sampled every second. */
export const rate = signal(0)
export const sent = signal(0)
export const uptimeMs = signal(0)
/** Bytes per second of each bar, oldest first. */
export const samples = signal<readonly number[]>(Array(BARS).fill(0))
export const served = signal<readonly Served[]>([])
/** What a share being started shares, `the sample site`: the toast shows it, with Cancel. */
export const starting = signal<string | null>(null)

/** The share being started, so a cancel makes its late provider stop. */
let attempt = 0

/**
 * Cancel the share being started: back to idle at once. The provider cannot
 * be stopped halfway, so `share` stops it as soon as it is up.
 */
export function cancelStart(): void {
  attempt++
  batch(() => {
    starting.value = null
    phase.value = 'idle'
  })
}

let wasmReady: Promise<unknown> | null = null

/**
 * Start to load the wasm. The page calls it at once, and a share awaits it
 * only after its pick: an await before a picker spends the user activation.
 * Not at import, as the server imports this module to render the pages.
 */
export function prepare(): void {
  wasmReady ??= loadWasm()
}

/** What `share` needs from the place that starts it: the reload switch, and a line to report to. */
export type ShareOptions = { reload: boolean; report: (message: string) => void }

let stopSession: () => Promise<void> = async () => {}

/**
 * Serve `picked` from this tab. `onStarted` runs once the provider is up, to
 * change the screen; the session is set inside it, so the new screen renders
 * in that same change.
 */
export async function share(
  picked: Promise<FileSource>,
  what: string,
  options: ShareOptions,
  onStarted: (apply: () => void) => void,
): Promise<void> {
  let source: FileSource
  try {
    source = await picked
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    options.report(`Could not open ${what}: ${String(error)}`)
    return
  }
  const mine = ++attempt
  options.report('')
  batch(() => {
    phase.value = 'starting'
    starting.value = what
  })
  try {
    prepare()
    await wasmReady
    const provider = await startProvider(source, (request) => {
      served.value = [request, ...served.peek()].slice(0, SERVED_SHOWN)
    })
    // Cancelled while it started: stop it, and stay where we are.
    if (mine !== attempt) {
      await provider.stop()
      return
    }
    // On by default: the viewers reload as from `agent-tunnel folder`.
    const watching = options.reload && source.watch !== undefined
    const unwatch = watching ? source.watch!((paths) => provider.notify(paths)) : () => {}
    const started = Date.now()
    tick = 0
    bucket = 0
    const sampler = setInterval(() => sample(provider, started), SAMPLE_MS)
    // Closing this tab ends the share, so the browser asks first.
    window.addEventListener('beforeunload', keepOpen)
    stopSession = async () => {
      clearInterval(sampler)
      unwatch()
      window.removeEventListener('beforeunload', keepOpen)
      await provider.stop()
    }
    onStarted(() =>
      batch(() => {
        starting.value = null
        resetStats()
        session.value = {
          provider,
          link: new URL(shellPath(provider.ticket), location.href).href,
          what: what.replace(/^a /, 'A ').replace(/^the /, 'The '),
          live: source.live,
          watching,
          started,
        }
        phase.value = 'sharing'
      }),
    )
  } catch (error) {
    if (mine !== attempt) return
    batch(() => {
      starting.value = null
      phase.value = 'idle'
    })
    options.report(`Could not start: ${String(error)}`)
  }
}

/** Stop the share in place. `onStopped` changes the screen, as `share`'s `onStarted` does. */
export async function stop(onStopped: (apply: () => void) => void): Promise<void> {
  phase.value = 'stopping'
  await stopSession()
  onStopped(() =>
    batch(() => {
      session.value = null
      phase.value = 'idle'
    }),
  )
}

function keepOpen(event: BeforeUnloadEvent): void {
  event.preventDefault()
}

function resetStats(): void {
  viewers.value = 0
  rate.value = 0
  sent.value = 0
  uptimeMs.value = 0
  samples.value = Array(BARS).fill(0)
  served.value = []
}

let tick = 0
let bucket = 0

/** 1 sample a second. takeBytesSent empties the provider's counter, so this is its only reader. */
function sample(provider: Provider, started: number): void {
  const bytes = provider.takeBytesSent()
  bucket += bytes
  batch(() => {
    viewers.value = provider.viewers
    rate.value = (bytes * 1000) / SAMPLE_MS
    sent.value = sent.peek() + bytes
    uptimeMs.value = Date.now() - started
    if (++tick % SECONDS_PER_BAR === 0) {
      samples.value = [...samples.peek().slice(1), bucket / SECONDS_PER_BAR]
      bucket = 0
    }
  })
}
