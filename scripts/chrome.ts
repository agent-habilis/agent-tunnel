/**
 * Test helpers: child processes, a headless Chrome, and the smallest DevTools
 * client. Bun's own WebSocket speaks the protocol, so no test library is needed.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ROOT } from './tools.ts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const TIMEOUT_MS = 60_000

const cleanups: (() => void)[] = []
process.on('exit', () => {
  for (const cleanup of cleanups) cleanup()
})

export function step(text: string): void {
  console.log(`· ${text}`)
}

export async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + TIMEOUT_MS
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`)
    await Bun.sleep(200)
  }
}

/** Spawn a child that dies with this process. */
export function spawn(cmd: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn(cmd, { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'inherit' })
  cleanups.push(() => child.kill())
  return child
}

/**
 * Echo a child's stdout, and let the caller wait for a line. 1 reader per
 * stream for the whole run: a reader that stops would close the pipe, and the
 * child would die on its next print.
 */
export function follow(stream: ReadableStream<Uint8Array>, label: string) {
  let text = ''
  void (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) {
      const part = decoder.decode(chunk)
      text += part
      process.stdout.write(part.replace(/^(?=.)/gm, `  ${label} | `))
    }
  })()
  return {
    waitFor: (pattern: RegExp) => until(`${label} prints ${pattern}`, async () => pattern.exec(text)),
  }
}

/**
 * Start the web server on `port`. With `E2E_WEB_EXTERNAL=1`, a server that
 * already runs there is used instead, for example the Docker image.
 */
export async function startWeb(port: number): Promise<void> {
  if (process.env.E2E_WEB_EXTERNAL === '1') {
    await until(`a web server on port ${port}`, () =>
      fetch(`http://localhost:${port}/app/`).then((response) => response.ok, () => false),
    )
    return
  }
  const web = spawn(['bun', path.join(ROOT, 'web/server.ts')], { PORT: String(port) })
  await follow(web.stdout, 'web').waitFor(/agent-tunnel web on/)
}

export type Page = Awaited<ReturnType<typeof devtools>>

/** 1 headless Chrome with its own profile, so 2 of them share no state. */
export async function launchChrome(label: string) {
  const profile = mkdtempSync(path.join(tmpdir(), `agent-tunnel-${label}-`))
  const chrome = Bun.spawn(
    [CHROME, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  )
  cleanups.push(() => {
    chrome.kill()
    rmSync(profile, { recursive: true, force: true })
  })
  const port = await until(`${label} DevTools port`, async () => {
    const file = path.join(profile, 'DevToolsActivePort')
    return existsSync(file) && readFileSync(file, 'utf8').split('\n')[0]
  })
  return {
    kill: () => chrome.kill(),
    /** The first tab. */
    async page(): Promise<Page> {
      const targets: any[] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      return devtools(targets.find((target) => target.type === 'page').webSocketDebuggerUrl, label)
    },
    async newPage(url: string): Promise<Page> {
      const target: any = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json()
      return devtools(target.webSocketDebuggerUrl, label)
    },
  }
}

/** 1 page: `send` a command and wait for its result; echo console output. */
async function devtools(wsUrl: string, label: string) {
  const socket = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  let nextId = 1
  const pending = new Map<number, (message: any) => void>()
  let onLoad: (() => void) | null = null
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    if (message.method === 'Page.loadEventFired') onLoad?.()
    if (message.method === 'Runtime.consoleAPICalled') {
      const text = message.params.args.map((arg: any) => arg.value ?? arg.description ?? '').join(' ')
      console.log(`  ${label} console.${message.params.type} | ${text}`)
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails
      console.log(`  ${label} exception | ${details.exception?.description ?? details.text}`)
    }
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  }
  const send = (method: string, params: object = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = nextId++
      pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)))
      socket.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async <T>(expression: string): Promise<T> => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value as T
  }
  /** Run `command` and wait for the load event of the page it starts. */
  const load = async (command: string, params: object = {}) => {
    const loaded = new Promise<void>((resolve) => (onLoad = resolve))
    await send(command, params)
    await loaded
    onLoad = null
  }
  await send('Runtime.enable')
  await send('Page.enable')
  /** Close the tab, not only this connection to it. */
  const close = async () => {
    await send('Page.close').catch(() => {})
    socket.close()
  }
  return {
    send,
    evaluate,
    close,
    navigate: (url: string) => load('Page.navigate', { url }),
    reload: () => load('Page.reload'),
  }
}

/** Print each check, and exit 1 if one failed. */
export function report(checks: [string, boolean][]): never {
  let failed = 0
  for (const [name, ok] of checks) {
    console.log(`${ok ? '✓' : '✗'} ${name}`)
    if (!ok) failed++
  }
  process.exit(failed === 0 ? 0 : 1)
}
