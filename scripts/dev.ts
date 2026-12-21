#!/usr/bin/env bun
/**
 * The whole workflow from this checkout, for a look from another machine:
 * the web app, and a provider built here whose link opens that web app.
 *
 *   bun scripts/dev.ts [--tailnet] [--port <n>] [-- <agent-tunnel args>]
 *
 * - The web app: `bun --watch web/src/server/dev.ts` on `localhost:<port>` (3000).
 * - `--tailnet`: `tailscale serve` puts it on
 *   `https://<this machine>.<tailnet>.ts.net:<port>`, for the tailnet only.
 *   HTTPS, because a browser runs a service worker on HTTPS or `localhost`
 *   only, and the viewer page needs one.
 * - The provider: `target/debug/agent-tunnel <args> --web-url <web app>`.
 *   The args default to `folder fixtures/site`.
 *
 * `cargo task dev` builds the wasm and the provider first, then runs this.
 * Ctrl-C stops every process, and `tailscale serve` with them.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Subprocess } from 'bun'

const ROOT = path.join(import.meta.dir, '..')
const PROVIDER = path.join(ROOT, 'target', 'debug', 'agent-tunnel')

function parse(argv: string[]): { tailnet: boolean; port: number; args: string[] } {
  const split = argv.indexOf('--')
  const own = split === -1 ? argv : argv.slice(0, split)
  const args = split === -1 ? [] : argv.slice(split + 1)
  let tailnet = false
  let port = 3000
  for (let i = 0; i < own.length; i++) {
    const arg = own[i]!
    if (arg === '--tailnet') tailnet = true
    else if (arg === '--port') port = Number(own[++i])
    else fail(`unknown argument: ${arg}\nusage: bun scripts/dev.ts [--tailnet] [--port <n>] [-- <agent-tunnel args>]`)
  }
  if (!Number.isInteger(port) || port <= 0) fail('--port needs a port number')
  return { tailnet, port, args: args.length > 0 ? args : ['folder', 'fixtures/site'] }
}

function fail(message: string): never {
  console.error(`error: ${message}`)
  process.exit(1)
}

/** The Tailscale CLI: on PATH, or inside the macOS app. */
function tailscaleCli(): string {
  const onPath = Bun.which('tailscale')
  if (onPath) return onPath
  const app = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
  if (existsSync(app)) return app
  fail('no tailscale CLI on PATH, and no /Applications/Tailscale.app')
}

/** This machine's name on the tailnet, if HTTPS certificates are on. */
function tailnetName(cli: string): string {
  const result = Bun.spawnSync([cli, 'status', '--json'], { stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0) fail(`tailscale status: ${result.stderr.toString().trim()}`)
  const status = JSON.parse(result.stdout.toString()) as {
    BackendState: string
    Self: { DNSName: string }
    CertDomains?: string[] | null
  }
  if (status.BackendState !== 'Running') fail(`tailscale is ${status.BackendState}, not Running`)
  const name = status.Self.DNSName.replace(/\.$/, '')
  if (!status.CertDomains?.includes(name)) {
    fail('the tailnet has no HTTPS certificates: turn on HTTPS in the Tailscale admin console (DNS page)')
  }
  return name
}

const children: Subprocess[] = []

function start(name: string, argv: string[], env: Record<string, string> = {}): Subprocess {
  const child = Bun.spawn(argv, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] })
  children.push(child)
  void child.exited.then((code) => {
    if (!stopping) {
      console.error(`${name} exited (${code}): stopping`)
      stop(1)
    }
  })
  return child
}

let stopping = false
let cleanup = () => {}

function stop(code: number): void {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGINT')
  cleanup()
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL')
    process.exit(code)
  }, 3000).unref()
  void Promise.all(children.map((child) => child.exited)).then(() => process.exit(code))
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

async function waitFor(url: string, what: string): Promise<void> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // Not up yet.
    }
    await Bun.sleep(250)
  }
  fail(`${what} did not answer at ${url}`)
}

const { tailnet, port, args } = parse(process.argv.slice(2))
if (!existsSync(PROVIDER)) fail('no provider build: run `cargo task dev`, or `cargo build -p agent-tunnel`')

start('the web server', ['bun', '--watch', 'web/src/server/dev.ts'], { PORT: String(port) })
await waitFor(`http://localhost:${port}/`, 'the web server')

let webUrl = `http://localhost:${port}`
if (tailnet) {
  const cli = tailscaleCli()
  const name = tailnetName(cli)
  // In the foreground: it drops its config when it stops. `off` covers a
  // kill that gives it no time to.
  start('tailscale serve', [cli, 'serve', `--https=${port}`, `http://localhost:${port}`])
  cleanup = () => void Bun.spawnSync([cli, 'serve', `--https=${port}`, 'off'], { stdout: 'ignore', stderr: 'ignore' })
  webUrl = `https://${name}:${port}`
  await waitFor(`${webUrl}/`, 'tailscale serve')
}

console.log(`\nweb app  ${webUrl}/\n`)
start('the provider', [PROVIDER, ...args, '--web-url', webUrl])
