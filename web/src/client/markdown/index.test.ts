import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { FILE_LAYER_DROPPED } from '../utils/file-layers/index.ts'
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

const GLOBALS = { window, MARKDOWN_TOKENS: '', MARKDOWN_PARTS: {}, Worker: Parser }
const before = new Map<string, unknown>()
let mount: typeof import('./index.ts').mount

beforeAll(async () => {
  for (const [name, value] of Object.entries(GLOBALS)) {
    before.set(name, (globalThis as Record<string, unknown>)[name])
    ;(globalThis as Record<string, unknown>)[name] = value
  }
  window.HTMLElement.prototype.scrollIntoView = function (this: { id: string; getAttribute: (n: string) => string | null }) {
    scrolled.push(this.id || this.getAttribute('name')!)
  }
  ;({ mount } = await import('./index.ts'))
})
afterAll(() => {
  for (const [name, value] of before) (globalThis as Record<string, unknown>)[name] = value
})

async function open(source: string, hash = '') {
  const document = window.document as unknown as Document
  const host = document.createElement('div')
  document.body.append(host)
  const url = new URL(`https://example.test/share/hash/_site/1/doc.md${hash}`)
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
