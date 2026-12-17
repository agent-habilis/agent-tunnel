import { afterAll, beforeAll, expect, test } from 'bun:test'
import path from 'node:path'
import zlib from 'node:zlib'

const PORT = 3700 + Math.floor(Math.random() * 200)
const BASE = `http://localhost:${PORT}`
let server: Bun.Subprocess<'ignore', 'pipe', 'inherit'>

beforeAll(async () => {
  server = Bun.spawn(['bun', path.join(import.meta.dir, 'server.ts')], {
    env: { ...process.env, PORT: String(PORT) },
    stdout: 'pipe',
  })
  const reader = server.stdout.getReader()
  let out = ''
  while (!out.includes('agent-tunnel web on')) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`the server stopped: ${out}`)
    out += new TextDecoder().decode(value)
  }
  reader.releaseLock()
}, 60_000)

afterAll(() => server.kill())

/** The body as it crossed the wire: Bun's fetch does not decode it. */
async function raw(pathname: string, accept: string) {
  const response = await fetch(BASE + pathname, { headers: { 'accept-encoding': accept }, decompress: false })
  return { response, bytes: Buffer.from(await response.arrayBuffer()) }
}

const DECODE: Record<string, (bytes: Buffer) => Buffer> = {
  br: (bytes) => zlib.brotliDecompressSync(bytes),
  gzip: (bytes) => zlib.gunzipSync(bytes),
}

test('every file that starts the app goes out compressed as the browser accepts', async () => {
  const home = await (await fetch(`${BASE}/app/`)).text()
  const wasm = home.match(/\/wasm\/[^"']+\.wasm/)?.[0]
  expect(wasm).toBeDefined()
  const paths = ['/app/', '/home.js', '/home.css', '/primitive.css', '/bar.css', '/shell.js', '/shell.css', '/sw.js', '/app/7g2fmCKyZdoZAM/', wasm!]
  for (const pathname of paths) {
    const plain = await raw(pathname, 'identity')
    expect(plain.response.headers.get('content-encoding'), pathname).toBeNull()
    for (const [accept, coding] of [
      ['gzip, deflate, br, zstd', 'br'],
      ['gzip', 'gzip'],
    ] as const) {
      const { response, bytes } = await raw(pathname, accept)
      expect(response.headers.get('content-encoding'), `${pathname} ${accept}`).toBe(coding)
      expect(response.headers.get('vary'), pathname).toBe('accept-encoding')
      expect(bytes.byteLength, `${pathname} ${coding}`).toBeLessThan(plain.bytes.byteLength)
      expect(DECODE[coding]!(bytes).equals(plain.bytes), `${pathname} ${coding}`).toBe(true)
    }
  }
}, 60_000)

test('a root-absolute link of the shared site goes back below its frame', async () => {
  const frame = `${BASE}/app/_site/7g2fmCKyZdoZAM/1f2e3d4c/blog/`
  for (const pathname of ['/about?x=1', '/', '/app/']) {
    const response = await fetch(BASE + pathname, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'sec-fetch-dest': 'iframe', referer: frame },
    })
    expect(response.status, pathname).toBe(307)
    expect(response.headers.get('location'), pathname).toBe(`${BASE}/app/_site/7g2fmCKyZdoZAM/1f2e3d4c${pathname}`)
  }
})

test('the web app is not moved for a frame of its own, or a page with no frame referrer', async () => {
  const shell = await fetch(`${BASE}/app/7g2fmCKyZdoZAM/`, {
    redirect: 'manual',
    headers: { 'sec-fetch-dest': 'iframe', referer: `${BASE}/app/` },
  })
  expect(shell.status).toBe(200)
  const home = await fetch(`${BASE}/`, { redirect: 'manual', headers: { referer: `${BASE}/app/_site/7g2fmCKyZdoZAM/1f2e3d4c/` } })
  expect(home.headers.get('location')).toBe('/app/')
})
