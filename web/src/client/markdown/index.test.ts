import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { FILE_LAYER_DROPPED } from '../utils/file-layers/index.ts'
import { HOST_TAG, SOURCE_ID } from '../utils/markdown/assets/index.ts'
import { PARSER_VERSION } from '../utils/markdown/parse-apart/index.ts'
import { parse } from '../utils/markdown/parse/index.ts'

const window = new Window({ url: 'https://example.test/share/hash/_site/1/doc.md' })
const scrolled: string[] = []
/** What the next parser says instead of the file's HTML. */
let forged: string | null = null
/** How many of the parsers to come say nothing. */
let silent = 0

class Parser {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror = null
  postMessage(source: string) {
    if (silent > 0) return void silent--
    const answer = forged === null ? parse(source) : { html: forged, frontMatter: null }
    forged = null
    queueMicrotask(() => this.onmessage?.({ data: { version: PARSER_VERSION, ...answer } }))
  }
  terminate() {}
}

const GLOBALS = { window, MARKDOWN_TOKENS: '', MARKDOWN_GROUP: '', MARKDOWN_PARTS: {}, Worker: Parser }
const before = new Map<string, unknown>()
let mount: typeof import('./index.ts').mount
let mountOwnPage: typeof import('./index.ts').mountOwnPage

beforeAll(async () => {
  for (const [name, value] of Object.entries(GLOBALS)) {
    before.set(name, (globalThis as Record<string, unknown>)[name])
    ;(globalThis as Record<string, unknown>)[name] = value
  }
  window.HTMLElement.prototype.scrollIntoView = function (this: { id: string; getAttribute: (n: string) => string | null }) {
    scrolled.push(this.id || this.getAttribute('name')!)
  }
  ;({ mount, mountOwnPage } = await import('./index.ts'))
})
afterAll(() => {
  for (const [name, value] of before) (globalThis as Record<string, unknown>)[name] = value
})

async function open(source: string, hash = '', name = 'doc.md') {
  const document = window.document as unknown as Document
  const host = document.createElement('div')
  document.body.append(host)
  const url = new URL(`https://example.test/share/hash/_site/1/${name}${hash}`)
  const hashes: string[] = []
  const mounted = mount({ host, source, url, setHash: (next) => hashes.push(next) })
  const root = () => host.shadowRoot!
  const click = (selector: string) => (root().querySelector(selector) as HTMLElement).click()
  scrolled.length = 0
  return {
    host,
    mounted,
    root,
    click,
    hashes,
    buttons: () => [...root().querySelectorAll<HTMLButtonElement>('.md-switch button')],
  }
}

test('a heading whose own words start as our prefix does is reached', async () => {
  const { mounted, click } = await open('Start.\n\n## User content example\n\n[go](#user-content-example)')
  await mounted
  click('p a')
  expect(scrolled).toEqual(['user-content-user-content-example'])
})

test('an image that loads after a click keeps the place the reader chose', async () => {
  const { mounted, root, click } = await open('Start.\n\n![i](a.png)\n\n## First\n\n## Second\n\n[go](#second)', '#first')
  const image = () => root().querySelector('img')!
  const place = await mounted
  Object.defineProperty(image(), 'complete', { value: false, configurable: true })
  place()
  click('p a')
  scrolled.length = 0
  image().dispatchEvent(new (window as unknown as typeof globalThis).Event('load'))
  expect(scrolled).toEqual(['user-content-second'])
})

test('a page that comes back renders the file whose parser it ended', async () => {
  silent = 1
  const { mounted, root } = await open('Start.\n\n# Title')
  window.dispatchEvent(new window.Event('pagehide'))
  await mounted
  expect(root().querySelector('article')).toBe(null)
  const back = new window.Event('pageshow')
  Object.defineProperty(back, 'persisted', { value: true })
  window.dispatchEvent(back)
  await Bun.sleep(10)
  expect(root().querySelector('article h1')?.textContent).toBe('Title')
})

test('a file too slow to parse can be asked for again, with longer to do it', async () => {
  silent = 1
  const { mounted, root, buttons } = await open('Start.\n\n# Title')
  await mounted
  expect(root().querySelector('.md-note')?.textContent).toContain('too long')
  expect(buttons()[0]!.disabled).toBe(false)
  buttons()[0]!.click()
  await Bun.sleep(10)
  expect(root().querySelector('article h1')?.textContent).toBe('Title')
  expect(root().querySelector('.md-note')).toBe(null)
}, 15_000)

test('nodes nested too deep are not drawn, though the parser passed their text', async () => {
  forged = `<p>start</p>${'<div>'.repeat(120)}deep`
  const { mounted, root, buttons } = await open('x')
  await mounted
  expect(root().querySelector('article')).toBe(null)
  expect(root().querySelector('.md-note')?.textContent).toContain('too long')
  expect(buttons()[0]!.disabled).toBe(true)
})

test('a file dropped while it is drawn does not scroll: what scrolls may show another by then', async () => {
  const images = window.HTMLImageElement.prototype
  const real = Object.getOwnPropertyDescriptor(images, 'complete')
  Object.defineProperty(images, 'complete', { get: () => false, configurable: true })
  try {
    // The image has no size: the file is kept unseen for it.
    const { host, mounted, root } = await open('![i](a.png)\n\n## First', '#first')
    await Bun.sleep(20)
    expect(root().querySelector('article[data-staged]')).not.toBe(null)
    host.dispatchEvent(new window.Event(FILE_LAYER_DROPPED) as unknown as Event)
    await mounted
    expect(scrolled).toEqual([])
  } finally {
    if (real) Object.defineProperty(images, 'complete', real)
    else delete (images as unknown as Record<string, unknown>).complete
  }
}, 15_000)

/** A file's own page, as the worker makes it, with `source` as its text. */
function ownPage(source: string): Document {
  const document = window.document as unknown as Document
  document.documentElement.className = ''
  document.body.innerHTML = `<pre id="${SOURCE_ID}">${source}</pre>`
  return document
}

const shownAsText = (document: Document) => ({
  source: document.getElementById(SOURCE_ID)?.textContent,
  host: document.querySelector(HOST_TAG),
  shows: document.documentElement.classList.contains('unrendered'),
})

test('a renderer that throws at once leaves the text of the page', async () => {
  const sheets = window.CSSStyleSheet
  Object.assign(window, { CSSStyleSheet: undefined })
  try {
    const document = ownPage('plain')
    await mountOwnPage(document)
    expect(shownAsText(document)).toEqual({ source: 'plain', host: null, shows: true })
  } finally {
    Object.assign(window, { CSSStyleSheet: sheets })
  }
})

test('a renderer that throws later leaves the text of the page', async () => {
  const elements = window.HTMLElement.prototype
  const real = elements.scrollIntoView
  elements.scrollIntoView = () => {
    throw new Error('no scroll')
  }
  window.history.replaceState(null, '', '#title')
  // The page's load has just begun: the file is waited for, and placed once it is drawn.
  const now = window.performance.now
  window.performance.now = () => 0
  try {
    const document = ownPage('Start.\n\n# Title')
    await mountOwnPage(document)
    expect(shownAsText(document)).toEqual({ source: 'Start.\n\n# Title', host: null, shows: true })
  } finally {
    elements.scrollIntoView = real
    window.performance.now = now
    window.history.replaceState(null, '', window.location.pathname)
  }
})

/** While `run` goes on, no image is in: a file with 1 of no size is kept unseen for it. */
async function withImagesPending(run: () => Promise<void>) {
  const images = window.HTMLImageElement.prototype
  const real = Object.getOwnPropertyDescriptor(images, 'complete')
  Object.defineProperty(images, 'complete', { get: () => false, configurable: true })
  try {
    await run()
  } finally {
    if (real) Object.defineProperty(images, 'complete', real)
    else delete (images as unknown as Record<string, unknown>).complete
  }
}

test('the ring is on while a file is drawn, and goes at once for Raw', () =>
  withImagesPending(async () => {
    const calls: string[] = []
    const shell = window as unknown as { agentTunnelWait?: unknown }
    shell.agentTunnelWait = {
      start: () => void calls.push('start'),
      done: async () => void calls.push('done'),
      drop: () => void calls.push('drop'),
    }
    try {
      const { mounted, click } = await open('![i](a.png)', '#~raw')
      await mounted
      // A file that opens as text waits for the ring as a drawn one does.
      expect(calls.splice(0)).toEqual(['start', 'done'])
      click('.md-switch button')
      await Bun.sleep(10)
      expect(calls).toEqual(['start'])
      click('.md-switch button + button')
      expect(calls).toEqual(['start', 'drop'])
      click('.md-switch button')
      await Bun.sleep(1100)
      expect(calls.at(-1)).toBe('done')
    } finally {
      delete shell.agentTunnelWait
    }
  }))

test('a file still being drawn keeps the place kept before, not its own', () =>
  withImagesPending(async () => {
    // A name of its own: the files of the other tests save theirs too.
    const { mounted, root } = await open('![i](a.png)', '', 'held.md')
    const kept = () => Object.keys(window.sessionStorage).filter((key) => key.includes('held.md'))
    await Bun.sleep(20)
    expect(root().querySelector('article[data-staged]')).not.toBe(null)
    window.dispatchEvent(new window.Event('pagehide'))
    expect(kept()).toEqual([])
    await mounted
  }))

test('the text is 1 element for each line where Safari has Reader, and 1 elsewhere', async () => {
  const source = 'one\n\ntwo\nthree'
  const lines = async () => {
    const { mounted, root } = await open(source, '#~raw')
    await mounted
    const items = [...root().querySelectorAll('.md-raw > li')].map((item) => item.textContent)
    expect(root().querySelector('.md-raw')!.textContent).toBe(source)
    return items
  }
  expect(await lines()).toEqual([source])
  const safari = window as unknown as { GestureEvent?: unknown }
  safari.GestureEvent = class {}
  try {
    expect(await lines()).toEqual(['one\n', '\n', 'two\n', 'three'])
  } finally {
    delete safari.GestureEvent
  }
})
