import { afterAll, beforeAll, expect, test } from 'bun:test'
import path from 'node:path'
import zlib from 'node:zlib'

const COMMIT = '1a2b3c4d'
let BASE: string
/** A second server, built with the commit that an image build passes. */
let STAMPED: string
let servers: Bun.Subprocess<'ignore', 'pipe', 'inherit'>[] = []

/** The dev server on a free port, built with `commit` if it has one. Resolves to its address. */
async function start(commit?: string): Promise<string> {
  const { AGENT_TUNNEL_COMMIT: _, ...env } = process.env
  const server = Bun.spawn(['bun', path.join(import.meta.dir, '..', 'dev.ts')], {
    env: { ...env, PORT: '0', ...(commit !== undefined && { AGENT_TUNNEL_COMMIT: commit }) },
    stdout: 'pipe',
  })
  servers.push(server)
  const reader = server.stdout.getReader()
  let out = ''
  const serves = () => /agent-tunnel web on (\S+?)\/?\n/.exec(out)?.[1]
  while (!serves()) {
    const { value, done } = await reader.read()
    if (done) throw new Error(`the server stopped: ${out}`)
    out += new TextDecoder().decode(value)
  }
  reader.releaseLock()
  return serves()!
}

// The first with the variable unset, as a `docker build` without the arg leaves it.
beforeAll(async () => {
  ;[BASE, STAMPED] = await Promise.all([start(), start(COMMIT)])
}, 60_000)

afterAll(() => {
  for (const server of servers) server.kill()
  servers = []
})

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
    '/site-large-text.css',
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
  // `/docs` too: a shared folder can have a docs/ of its own.
  for (const pathname of ['/about?x=1', '/', '/docs', '/docs/pipe', '/dashboard', '/.well-known/version.json']) {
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
  for (const pathname of ['/', '/app', '/share/', '/share/Ag2fmCKy-doZ_M/docs/', '/home.js', '/home.css']) {
    const response = await fetch(BASE + pathname, { redirect: 'manual' })
    expect(response.status, pathname).toBe(200)
    expect(response.headers.get('cache-control'), pathname).toContain('s-maxage=')
  }
  const moved = await fetch(`${BASE}/app/Ag2fmCKy-doZ_M/`, { redirect: 'manual' })
  expect(moved.headers.get('cache-control') ?? 'none').not.toContain('s-maxage=')
})

test('a load of the app is its start, and the landing page only leads there', async () => {
  const response = await fetch(`${BASE}/app`, { redirect: 'manual' })
  expect(response.status).toBe(200)
  const html = await response.text()
  for (const id of ['share-folder', 'share-file', 'join-link']) expect(html, id).toContain(`id="${id}"`)
  expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>App</)
  // Its title is for a screen reader only.
  expect(html.match(/<h1.*?<\/h1>/g)).toEqual(['<h1 class="visually-hidden">App</h1>'])
  const landing = await (await fetch(`${BASE}/`)).text()
  for (const [id, href] of [
    ['open-app', '/app'],
    ['open-docs', '/docs'],
  ] as const) {
    const button = landing.match(new RegExp(`<a[^>]*id="${id}"[^>]*>`))?.[0]
    expect(button, id).toContain(`href="${href}"`)
    expect(button, id).not.toContain('target=')
  }
  for (const id of ['share-folder', 'share-file', 'join-link', 'stop-dialog']) expect(landing, id).not.toContain(`id="${id}"`)
})

test('the landing page and the docs have the footer, and the app has none', async () => {
  for (const [pathname, footers] of [
    ['/', 1],
    ['/docs', 1],
    ['/docs/pipe', 1],
    ['/app', 0],
  ] as const) {
    const html = await (await fetch(BASE + pathname)).text()
    expect(html.match(/<footer/g)?.length ?? 0, pathname).toBe(footers)
  }
})

test('each page of the docs has its own head and text, and one that is not there is a 404', async () => {
  for (const [pathname, title] of [
    ['/docs', 'What is agent-tunnel'],
    ['/docs/pipe', 'Pipe'],
    ['/docs/links', 'Links'],
  ] as const) {
    const html = await (await fetch(BASE + pathname)).text()
    expect(html, pathname).toContain(`<title>${title} — agent-tunnel</title>`)
    expect(html, pathname).toContain(`<h1>${title}</h1>`)
    expect(html, pathname).not.toContain('{{')
    // A page with no sections has no list of them.
    expect(html.includes('On this page'), pathname).toBe(pathname !== '/docs/links')
  }
  const slash = await fetch(`${BASE}/docs/pipe/?q=1`, { redirect: 'manual' })
  expect(slash.status).toBe(302)
  expect(slash.headers.get('location')).toEndWith('/docs/pipe?q=1')
  expect((await fetch(`${BASE}/docs/nope`)).status).toBe(404)
})

test('an address that is not there: a page for a person, with no script, and a word for a program', async () => {
  for (const pathname of ['/nope', '/docs/nope']) {
    const page = await fetch(BASE + pathname, { headers: { accept: 'text/html,*/*' } })
    expect([page.status, page.headers.get('cache-control')], pathname).toEqual([404, 'no-cache'])
    const html = await page.text()
    expect(html).toContain('<title>Page not found — agent-tunnel</title>')
    expect(html).toContain('Go to Home')
    expect(html).not.toContain('home.js')
  }
  expect(await (await fetch(`${BASE}/nope.js`)).text()).toBe('not found')
})

test('the address of the app before leads to it, and no cache keeps that', async () => {
  for (const pathname of ['/dashboard', '/dashboard/']) {
    const response = await fetch(BASE + pathname, { redirect: 'manual' })
    expect(response.status, pathname).toBe(302)
    expect(new URL(response.headers.get('location')!, BASE).pathname, pathname).toBe('/app')
    expect(response.headers.get('cache-control') ?? 'none', pathname).not.toContain('s-maxage=')
  }
})

test('a link of the first layout, under /app/, moves to this one', async () => {
  for (const [from, to] of [
    ['/app/', '/app'],
    ['/app/share/', '/app'],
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

/** The release version: the one that a release bumps. */
async function released(): Promise<string> {
  const manifest = await Bun.file(path.join(import.meta.dir, '..', '..', '..', '..', 'Cargo.toml')).text()
  return (Bun.TOML.parse(manifest) as { workspace: { package: { version: string } } }).workspace.package.version
}

test('the version address says the release and the commit of the build, and nothing keeps it', async () => {
  const version = await released()
  for (const [base, commit] of [
    [BASE, null],
    [STAMPED, COMMIT],
  ] as const) {
    const response = await fetch(`${base}/.well-known/version.json`, { headers: { 'accept-encoding': 'br, gzip' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe(JSON.stringify({ version, commit }))

    const head = await fetch(`${base}/.well-known/version.json`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('application/json')
    expect(head.headers.get('cache-control')).toBe('no-store')
    expect(await head.text()).toBe('')
  }
})
