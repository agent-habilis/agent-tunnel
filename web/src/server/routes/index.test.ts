import { afterAll, beforeAll, expect, test } from 'bun:test'
import path from 'node:path'
import zlib from 'node:zlib'

const PORT = 3700 + Math.floor(Math.random() * 200)
const BASE = `http://localhost:${PORT}`
let server: Bun.Subprocess<'ignore', 'pipe', 'inherit'>

beforeAll(async () => {
  server = Bun.spawn(['bun', path.join(import.meta.dir, '..', 'dev.ts')], {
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
  const home = await (await fetch(`${BASE}/`)).text()
  const wasm = home.match(/\/wasm\/[^"']+\.wasm/)?.[0]
  expect(wasm).toBeDefined()
  const paths = [
    '/',
    '/home.js',
    '/home.css',
    '/visage.css',
    '/bar.css',
    '/shell.js',
    '/shell.css',
    '/sw.js',
    '/share/Ag2fmCKy-doZ_M/',
    '/share/',
    wasm!,
  ]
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
  const frame = `${BASE}/share/_site/Ag2fmCKy-doZ_M/1f2e3d4c/blog/`
  for (const pathname of ['/about?x=1', '/', '/dashboard']) {
    const response = await fetch(BASE + pathname, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'sec-fetch-dest': 'iframe', referer: frame },
    })
    expect(response.status, pathname).toBe(307)
    expect(response.headers.get('location'), pathname).toBe(`${BASE}/share/_site/Ag2fmCKy-doZ_M/1f2e3d4c${pathname}`)
  }
})

test('behind an edge that ends TLS, a frame referrer of https is the same site', async () => {
  // The server sees http; the browser's referrer says https, on the same host.
  const host = new URL(BASE).host
  const response = await fetch(`${BASE}/about`, {
    redirect: 'manual',
    headers: { 'sec-fetch-dest': 'iframe', referer: `https://${host}/share/_site/Ag2fmCKy-doZ_M/1f2e3d4c/blog/` },
  })
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toBe(`https://${host}/share/_site/Ag2fmCKy-doZ_M/1f2e3d4c/about`)
})

test('the web app is not moved for a frame of its own, or a page with no frame referrer', async () => {
  const shell = await fetch(`${BASE}/share/Ag2fmCKy-doZ_M/`, {
    redirect: 'manual',
    headers: { 'sec-fetch-dest': 'iframe', referer: `${BASE}/` },
  })
  expect(shell.status).toBe(200)
  const home = await fetch(`${BASE}/`, {
    redirect: 'manual',
    headers: { referer: `${BASE}/share/_site/Ag2fmCKy-doZ_M/1f2e3d4c/` },
  })
  expect(home.status).toBe(200)
})

test('the pages stay at the edge until a deploy, and a redirect never does', async () => {
  for (const pathname of ['/', '/share/', '/share/Ag2fmCKy-doZ_M/docs/', '/home.js', '/home.css']) {
    const response = await fetch(BASE + pathname, { redirect: 'manual' })
    expect(response.status, pathname).toBe(200)
    expect(response.headers.get('cache-control'), pathname).toContain('s-maxage=')
  }
  const moved = await fetch(`${BASE}/app/Ag2fmCKy-doZ_M/`, { redirect: 'manual' })
  expect(moved.headers.get('cache-control') ?? 'none').not.toContain('s-maxage=')
})

test('a load of the dashboard leads to the landing page: there is no dashboard with no share', async () => {
  for (const pathname of ['/dashboard', '/dashboard/']) {
    const response = await fetch(BASE + pathname, { redirect: 'manual' })
    expect(response.status, pathname).toBe(302)
    expect(new URL(response.headers.get('location')!, BASE).pathname, pathname).toBe('/')
    expect(response.headers.get('cache-control') ?? 'none', pathname).not.toContain('s-maxage=')
  }
})

test('a link of the first layout, under /app/, moves to this one', async () => {
  for (const [from, to] of [
    ['/app/', '/'],
    ['/app/share/', '/'],
    ['/app/Ag2fmCKy-doZ_M/docs/?q=1', '/share/Ag2fmCKy-doZ_M/docs/?q=1'],
  ] as const) {
    const response = await fetch(BASE + from, { redirect: 'manual' })
    expect(response.status, from).toBe(301)
    expect(
      new URL(response.headers.get('location')!, BASE).pathname + new URL(response.headers.get('location')!, BASE).search,
      from,
    ).toBe(to)
  }
})
