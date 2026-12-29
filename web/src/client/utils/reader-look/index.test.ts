import { expect, test } from 'bun:test'

import { HOST_TAG } from '../markdown/assets/index.ts'
import { addressFor, isNamed, LOOK_MS, lookLeft, moveAtStart, movedTo, noteShown } from './index.ts'

const ORIGIN = 'https://web.test'
const FRAME = `${ORIGIN}/share/_site/abc/0123/`

/**
 * A shell at `path` and the window of the frame in it, with only what the module reads.
 * `shell`: what the top page is; a shared site's own page has no ring of the viewer.
 */
function setup({ path = '/share/abc/a.md', safari = true, shell = true } = {}) {
  let now = 10_000
  const location = new URL(path, ORIGIN)
  const top = {
    ...(shell && { agentTunnelWait: {} }),
    ...(safari && { GestureEvent: true }),
    location,
    performance: { now: () => now },
    document: { title: 'shell' },
    history: {
      replaceState: (_state: unknown, _title: string, url: string) => {
        location.href = new URL(url, location).href
      },
    },
  }
  const view = {
    ...(safari && { GestureEvent: true }),
    top,
    parent: top,
    document: { title: 'a.md', querySelector: (name: string) => (name === HOST_TAG ? {} : null) },
  }
  const shown = () => location.pathname + location.search + location.hash
  return {
    top: top as unknown as Window,
    view: view as unknown as Window,
    shown,
    title: () => top.document.title,
    pass: (ms: number) => (now += ms),
  }
}

const at = (path: string) => new URL(path, FRAME)

test('the look ends a while after the last move', () => {
  const { view, pass } = setup()
  moveAtStart(view, at('b.md'))
  expect(lookLeft(view)).toBe(LOOK_MS)
  pass(LOOK_MS - 1)
  expect(lookLeft(view)).toBe(1)
  noteShown(view)
  expect(lookLeft(view)).toBe(LOOK_MS)
  pass(LOOK_MS)
  expect(lookLeft(view)).toBe(0)
})

test('a file’s own page gives the shell its address and title as it starts', () => {
  const { view, top, shown, title } = setup()
  moveAtStart(view, at('b.md'))
  expect([shown(), title(), movedTo(top)]).toEqual(['/share/abc/b.md', 'a.md', `${ORIGIN}/share/abc/b.md`])
  expect([isNamed(view, at('b.md#part')), isNamed(view, at('a.md'))]).toEqual([true, false])
})

test('in Safari the shell’s address does not take a place in a Markdown file', () => {
  const { top, view } = setup()
  expect(addressFor(top, view, at('a.md#part'))).toBeNull()
  // Another file, a view, and a page that is not a file are no places.
  expect(addressFor(top, view, at('b.md#part'))).toBe('/share/abc/b.md#part')
  expect(addressFor(top, view, at('a.md#~raw'))).toBe('/share/abc/a.md#~raw')
  expect(addressFor(setup({ path: '/share/abc/a.html' }).top, view, at('a.html#part'))).toBe('/share/abc/a.html#part')
  expect(addressFor(setup({ path: '/share/abc/a.md#~raw' }).top, view, at('a.md'))).toBe('/share/abc/a.md')
})

test('a link that came with a place keeps it', () => {
  const { top, view, shown } = setup({ path: '/share/abc/a.md#first' })
  moveAtStart(view, at('a.md#second'))
  expect(addressFor(top, view, at('a.md#second'))).toBeNull()
  expect(shown()).toBe('/share/abc/a.md#first')
})

test('another browser keeps the place in the address, and waits for nothing', () => {
  const { top, view, shown } = setup({ safari: false })
  expect(addressFor(top, view, at('a.md#part'))).toBe('/share/abc/a.md#part')
  moveAtStart(view, at('b.md'))
  expect([shown(), lookLeft(view), isNamed(view, at('b.md'))]).toEqual(['/share/abc/a.md', 0, true])
})

test('a shared site’s own page is not taken for the shell', () => {
  const { view, shown, title } = setup({ path: '/share/_site/abc/0123/index.html', shell: false })
  moveAtStart(view, at('b.md'))
  noteShown(view)
  expect([shown(), title(), lookLeft(view)]).toEqual(['/share/_site/abc/0123/index.html', 'shell', 0])
})
