#!/usr/bin/env bun
/**
 * Build every file the web server sends (assets.ts) from the sources: the pages,
 * their scripts and styles, the service worker, the wasm, the icons and the
 * sample site.
 *
 * As a command, it writes them into a folder, for `bun compile` to embed in
 * the server binary:
 *
 *   bun web/src/server/build.ts web/dist
 *   cd web && bun compile src/server/main.ts --asset dist --trim --outfile agent-tunnel-web
 */
import { rm } from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'

import { isRelease } from '../../../scripts/wasm-inputs.ts'

import { rulesFor } from './css-rules/index.ts'
import { NO_CACHE, SAMPLE_MANIFEST, SAMPLE_PREFIX, writeAssets, type Asset, type Assets } from './assets/index.ts'
import { MARKDOWN_ENTRY, OWN_DIRECTORY } from '../client/utils/markdown/assets/index.ts'
import { NOT_FOUND, SHARE_PREFIX } from '../client/utils/route/index.ts'

/** web/: its tsconfig.json has the JSX and visage-dom of the components. */
const WEB = path.resolve(import.meta.dir, '..', '..')
const CLIENT = path.join(WEB, 'src', 'client')
const STATIC = path.join(WEB, 'src', 'static')
const WASM_DIST = path.join(WEB, '..', 'crates', 'agent-tunnel-wasm', 'dist')
const SAMPLE = path.join(WEB, '..', 'fixtures', 'site')
/** The workspace manifest, whose version a release bumps (knope.toml). */
const MANIFEST = path.join(WEB, '..', 'Cargo.toml')

/**
 * The pages and their scripts and styles: the edge keeps them until the next
 * deploy purges it (s-maxage), and a browser asks the edge each time
 * (max-age=0), so a deploy shows at the next load. Redirects, 404s and the
 * frame's way back stay NO_CACHE: the edge never stores those.
 */
const EDGE = { 'cache-control': 'public, max-age=0, must-revalidate, s-maxage=31536000' }
const HTML = { 'content-type': 'text/html; charset=utf-8', ...EDGE }
const JS = { 'content-type': 'text/javascript; charset=utf-8', ...EDGE }
const CSS = { 'content-type': 'text/css; charset=utf-8', ...EDGE }
const SVG = { 'content-type': 'image/svg+xml', ...EDGE }

type Bytes = Uint8Array<ArrayBuffer>

/** An asset with its br and gzip bytes, compressed once, at the highest level. */
function compressed(body: string | Bytes, headers: Record<string, string>): Asset {
  const identity = typeof body === 'string' ? new TextEncoder().encode(body) : body
  return {
    headers,
    identity,
    br: new Uint8Array(
      zlib.brotliCompressSync(identity, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY },
      }),
    ),
    gzip: new Uint8Array(Bun.gzipSync(identity, { level: 9 })),
  }
}

async function bundle(entry: string, define: Record<string, string> = {}): Promise<string> {
  const result = await Bun.build({ entrypoints: [path.join(CLIENT, entry)], target: 'browser', minify: true, define })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error(`the bundle of ${entry} failed`)
  }
  const script = result.outputs.find((output) => output.kind === 'entry-point')
  if (!script) throw new Error(`the bundle of ${entry} has no entry point`)
  return script.text()
}

/** A style sheet of visage, as vendored. */
const vendored = (name: string) => Bun.file(path.join(WEB, 'vendor', 'visage', name)).text()

/** The custom properties of system.css's first `:root`: its colours, radii, spacing and fonts. */
async function designTokens(): Promise<string> {
  const css = await vendored('system.css')
  const root = /^:root\s*\{([\s\S]*?)^\}/m.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))
  const tokens = root?.[1]!
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('--'))
  if (!tokens?.length) throw new Error('no design tokens in system.css')
  return tokens.join(';')
}

/** The button group of system.css, for the Markdown file's shadow root, which can not take the whole sheet. */
async function buttonGroup(): Promise<string> {
  const css = await vendored('system.css')
  const rules = rulesFor(css, '.btn-group')
  if (!rules) throw new Error('no button group in system.css')
  return rules
}

type Built = { path: string; code: string }

/**
 * 1 bundle of client/markdown: the entry first, then the chunks it was split
 * into, if `splitting`. Without it, whole: no chunk that 2 of them share.
 */
async function markdownBundle(
  entry: string,
  naming: string,
  options: Pick<Parameters<typeof Bun.build>[0], 'define' | 'conditions' | 'splitting'> = {},
): Promise<[Built, ...Built[]]> {
  const result = await Bun.build({
    entrypoints: [path.join(CLIENT, 'markdown', entry)],
    target: 'browser',
    minify: true,
    naming: { entry: naming, chunk: 'diagram-[hash].[ext]' },
    ...options,
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    throw new Error(`the bundle of markdown/${entry} failed`)
  }
  const built = await Promise.all(
    [...result.outputs]
      .sort((a, b) => Number(b.kind === 'entry-point') - Number(a.kind === 'entry-point'))
      .map(async (output) => ({ path: `${OWN_DIRECTORY}${path.basename(output.path)}`, code: await output.text() })),
  )
  const [first, ...chunks] = built
  if (!first) throw new Error(`the bundle of markdown/${entry} is empty`)
  return [first, ...chunks]
}

/** KaTeX's fonts, served by us under names with their content hash. */
async function katexFonts(): Promise<{ name: string; path: string; bytes: Uint8Array<ArrayBuffer> }[]> {
  const directory = path.join(path.dirname(Bun.resolveSync('katex/package.json', WEB)), 'dist', 'fonts')
  const files = [...new Bun.Glob('*.woff2').scanSync({ cwd: directory })].sort()
  return Promise.all(
    files.map(async (file) => {
      const bytes = await Bun.file(path.join(directory, file)).bytes()
      const name = file.slice(0, -'.woff2'.length)
      return { name, path: `${OWN_DIRECTORY}${name}-${Bun.hash(bytes).toString(36)}.woff2`, bytes }
    }),
  )
}

/**
 * The Markdown renderer: an entry and the parser's worker under stable names,
 * with the cache headers of the other scripts, and the parts that only some
 * files need under names with their content hash, kept forever. A page made by
 * an older service worker may run only the files that worker knows: stable
 * names for what no file does without. The entry holds no import of the other
 * files: it gets their addresses.
 */
async function markdown(): Promise<Assets> {
  const part = (name: string, splitting = false) => markdownBundle(`parts/${name}.ts`, `${name}-[hash].[ext]`, { splitting })
  const fonts = await katexFonts()
  const KATEX_FONTS = JSON.stringify(Object.fromEntries(fonts.map(({ name, path }) => [name, path])))
  // A worker has no `document`: not the packages' builds for a browser's page.
  const [[parser], [emoji], [yaml], [highlight], diagrams, [maths]] = await Promise.all([
    markdownBundle('parts/parser.ts', 'parser.[ext]', { conditions: ['worker'] }),
    part('emoji'),
    part('yaml'),
    part('highlight'),
    // Split by kind of diagram: a file loads only what it draws.
    part('diagrams', true),
    markdownBundle('parts/maths.ts', 'maths-[hash].[ext]', { define: { KATEX_FONTS } }),
  ])
  const parts = {
    parser: parser.path,
    emoji: emoji.path,
    yaml: yaml.path,
    highlight: highlight.path,
    diagrams: diagrams[0].path,
    maths: maths.path,
  }
  const [entry] = await markdownBundle('index.ts', 'markdown.[ext]', {
    define: {
      MARKDOWN_TOKENS: JSON.stringify(await designTokens()),
      MARKDOWN_GROUP: JSON.stringify(await buttonGroup()),
      MARKDOWN_PARTS: JSON.stringify(parts),
    },
  })
  const immutable = { ...JS, 'cache-control': 'public, max-age=31536000, immutable' }
  return {
    [MARKDOWN_ENTRY]: compressed(entry.code, JS),
    [parser.path]: compressed(parser.code, JS),
    ...Object.fromEntries(
      [emoji, yaml, highlight, maths, ...diagrams].map((each) => [each.path, compressed(each.code, immutable)]),
    ),
    ...Object.fromEntries(
      fonts.map(({ path, bytes }) => [
        path,
        { headers: { 'content-type': 'font/woff2', 'cache-control': immutable['cache-control'] }, identity: bytes },
      ]),
    ),
  }
}

/** The wasm client, at a path that carries its content hash. */
async function wasm(): Promise<{ path: string; asset: Asset }> {
  const binary = path.join(WASM_DIST, 'agent_tunnel_wasm_bg.wasm')
  const files = [binary, `${binary}.br`, `${binary}.gz`].map((name) => Bun.file(name))
  if (!(await Promise.all(files.map((file) => file.exists()))).every(Boolean)) {
    throw new Error('no wasm build. Run: bun scripts/build-wasm.ts')
  }
  const [identity, br, gzip] = await Promise.all(files.map((file) => file.bytes()))
  // The name carries the content hash, so the browser can cache it forever
  // and a rebuild can never answer with a stale binary.
  const digest = new Bun.CryptoHasher('sha256').update(identity!).digest('hex').slice(0, 12)
  const headers = { 'content-type': 'application/wasm', 'cache-control': 'public, max-age=31536000, immutable' }
  return { path: `/wasm/agent_tunnel_wasm_bg.${digest}.wasm`, asset: { headers, identity: identity!, br: br!, gzip: gzip! } }
}

/** How home.html loads its script. */
const SCRIPT = '<script type="module" src="/home.js"></script>'

/** What render-pages.tsx writes: the slots, the page scripts, and the chunks they load later, by file name. */
type Rendered = {
  /** The pages of home.html, by their path. */
  documents: { path: string; title: string; description: string; html: string; preload: string }[]
  slots: Record<string, string>
  scripts: { home: string; shell: string }
  chunks: Record<string, string>
}

function isTexts(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && Object.values(value).every((text) => typeof text === 'string')
}

function isRendered(value: unknown): value is Rendered {
  if (typeof value !== 'object' || value === null) return false
  if (!('documents' in value) || !('slots' in value) || !('scripts' in value) || !('chunks' in value)) return false
  const { documents, slots, scripts, chunks } = value
  if (!Array.isArray(documents) || !documents.every((each) => isTexts(each) && 'path' in each && 'html' in each)) return false
  return isTexts(slots) && isTexts(scripts) && isTexts(chunks) && 'home' in scripts && 'shell' in scripts
}

/**
 * The HTML of the components and the script of each page (render-pages.tsx):
 * the pages are painted before a script runs, and each script hydrates only
 * the page's client components. In a child process run from web/: Bun reads
 * the tsconfig of the directory it starts in, and web/'s has the JSX and
 * visage-dom of the components.
 */
async function rendered(): Promise<Rendered> {
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, 'render-pages.tsx')], {
    cwd: WEB,
    stdout: 'pipe',
    stderr: 'inherit',
  })
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  if (code !== 0) throw new Error('the pages did not render')
  const parsed: unknown = JSON.parse(out)
  if (!isRendered(parsed)) throw new Error('the pages rendered to an unknown shape')
  return parsed
}

const text = (name: string) => Bun.file(path.join(STATIC, name)).text()

/**
 * A style sheet with each `url("/icons/<name>.svg")` inlined as a data URL. An
 * icon is a CSS mask, and a mask that has to be fetched again draws nothing
 * until the answer comes: a restyle, as a dialog or a change of screen, made
 * the icons blink. Inlined, they are in memory.
 */
async function withIcons(name: string): Promise<string> {
  const css = await text(name)
  const names = [...new Set([...css.matchAll(/url\("\/icons\/([\w-]+\.svg)"\)/g)].map((match) => match[1]!))]
  const inlined = new Map(
    await Promise.all(
      names.map(async (name) => {
        const svg = (await text(`icons/${name}`))
          .replace(/<!--.*?-->/gs, '')
          .replace(/\s+/g, ' ')
          .trim()
        return [name, `url("data:image/svg+xml,${encodeURIComponent(svg)}")`] as const
      }),
    ),
  )
  return css.replace(/url\("\/icons\/([\w-]+\.svg)"\)/g, (_, name: string) => inlined.get(name)!)
}

/**
 * The sample site (fixtures/site), as the home page's demo loads it: its file
 * list, then each file. No-cache, and sent as is: the provider reads it whole.
 */
async function sample(): Promise<Assets> {
  // `dot`: a hidden file keeps its folder in the snapshot, as a pick does.
  const names = [...new Bun.Glob('**/*').scanSync({ cwd: SAMPLE, dot: true })].sort()
  const files = await Promise.all(
    names.map(async (name) => {
      const file = Bun.file(path.join(SAMPLE, name))
      const asset: Asset = { headers: { 'content-type': file.type, ...NO_CACHE }, identity: await file.bytes() }
      return [`${SAMPLE_PREFIX}${name}`, asset] as const
    }),
  )
  const manifest: Asset = {
    headers: { 'content-type': 'application/json;charset=utf-8', ...NO_CACHE },
    identity: new TextEncoder().encode(JSON.stringify(names)),
  }
  return { ...Object.fromEntries(files), [SAMPLE_MANIFEST]: manifest }
}

/**
 * `/.well-known/version.json`: the release of this build and the commit it was
 * made from, the tag of its image (scripts/web-image.ts). `null` for a build
 * that was not told one. No cache keeps it: it says what serves now.
 */
async function version(): Promise<Asset> {
  const manifest = Bun.TOML.parse(await Bun.file(MANIFEST).text()) as { workspace?: { package?: { version?: unknown } } }
  const release = manifest.workspace?.package?.version
  if (typeof release !== 'string') throw new Error(`no workspace.package.version in ${MANIFEST}`)
  const answer = { version: release, commit: process.env['AGENT_TUNNEL_COMMIT'] || null }
  return {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    identity: new TextEncoder().encode(JSON.stringify(answer)),
  }
}

/** Build every asset from the sources. */
export async function buildAssets(): Promise<Assets> {
  const [renderer, binary, { documents, slots, scripts, chunks }] = await Promise.all([markdown(), wasm(), rendered()])
  const ownFiles = Object.keys(renderer)
  const swJs = await bundle('sw.ts', { MARKDOWN_FILES: JSON.stringify(ownFiles) })
  const common: Record<string, string> = { ...slots, WASM_PATH: binary.path, MARKDOWN_FILES: ownFiles.join(' ') }
  /** A page with its slots filled, from `own` first. In 1 pass: a text that looks like a slot stays as it is. */
  const page = async (name: string, own: Record<string, string> = {}) =>
    (await text(name)).replace(/\{\{([A-Z_]+)\}\}/g, (slot, name: string) => own[name] ?? common[name] ?? slot)
  const homePages = await Promise.all(
    documents.map(async ({ path, title, description, html, preload }) => {
      const own = { TITLE: Bun.escapeHTML(title), DESCRIPTION: Bun.escapeHTML(description), APP: html, PRELOAD: preload }
      const whole = await page('home.html', own)
      // The router knows no address that the site does not have: that page is without the script.
      return [path, compressed(path === NOT_FOUND ? whole.replace(SCRIPT, '') : whole, HTML)] as const
    }),
  )
  /** The icons of the home page (src/static/icons/, Lucide), at `/icons/<name>.svg`. */
  const icons = await Promise.all(
    [...new Bun.Glob('*.svg').scanSync({ cwd: path.join(STATIC, 'icons') })].map(
      async (name) => [`/icons/${name}`, compressed(await text(`icons/${name}`), SVG)] as const,
    ),
  )
  return {
    // The landing page, the docs and the App page: 1 document, with the HTML of its own screen in each.
    ...Object.fromEntries(homePages),
    // The edge rewrites every shell path to this one, so 1 cached copy
    // answers them all: the page reads its hash from the address bar.
    [SHARE_PREFIX]: compressed(await page('shell.html'), HTML),
    '/home.js': compressed(scripts.home, JS),
    // The code that the scripts load later, such as the Share page's.
    ...Object.fromEntries(Object.entries(chunks).map(([name, code]) => [`/${name}`, compressed(code, JS)])),
    '/home.css': compressed(await withIcons('home.css'), CSS),
    '/docs.css': compressed(await withIcons('docs.css'), CSS),
    '/visage.css': compressed(
      (await Promise.all(['system.css', 'site-article.css', 'site-footer.css', 'site-features.css'].map(vendored))).join('\n'),
      CSS,
    ),
    '/site-large-text.css': compressed(await vendored('site-large-text.css'), CSS),
    '/bar.css': compressed(await text('bar.css'), CSS),
    '/info-tip.css': compressed(await text('info-tip.css'), CSS),
    ...Object.fromEntries(icons),
    ...renderer,
    // The brand badge of the site bar, as the tab's icon, on every page.
    '/favicon.svg': compressed(await text('favicon.svg'), SVG),
    '/shell.js': compressed(scripts.shell, JS),
    '/shell.css': compressed(await withIcons('shell.css'), CSS),
    // The viewer's toast: the Download of a folder.
    '/toast.css': compressed(await text('toast.css'), CSS),
    // The worker lives at `/sw.js` and controls `/share/`.
    '/sw.js': compressed(swJs, { ...JS, 'service-worker-allowed': SHARE_PREFIX }),
    [binary.path]: binary.asset,
    ...(await sample()),
    '/.well-known/version.json': await version(),
  }
}

if (import.meta.main) {
  // What this writes is deployed: the debug glue of the gate must not be in it.
  if (!isRelease(path.join(WEB, '..'))) {
    console.error('no release wasm build. Run: bun scripts/build-wasm.ts')
    process.exit(1)
  }
  const out = process.argv[2]
  if (!out) {
    console.error('usage: bun web/src/server/build.ts <dir>')
    process.exit(2)
  }
  const dir = path.resolve(out)
  await rm(dir, { recursive: true, force: true })
  const assets = await buildAssets()
  await writeAssets(assets, dir)
  console.log(`${Object.keys(assets).length} files in ${dir}`)
}
