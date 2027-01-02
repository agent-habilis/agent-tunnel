import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { FILE_LAYER, fileLayers, FILE_LAYER_DROPPED, FILE_LAYER_LEFT } from './index.ts'

function setup(max = 10, options: { limitMs?: number; abandon?: (id: string) => void } = {}) {
  const doc = new Window().document as unknown as Document
  const built: string[] = []
  const finish = new Map<string, () => void>()
  const ring: string[] = []
  const sign = {
    open: () => {},
    start: () => void ring.push('start'),
    done: async () => void ring.push('done'),
    drop: () => void ring.push('drop'),
    limit: () => {},
  }
  const layers = fileLayers(doc, {
    max,
    ...options,
    sign,
    build(id) {
      built.push(id)
      const element = doc.createElement('div')
      element.dataset['of'] = id
      return { element, ready: new Promise<void>((resolve) => finish.set(id, resolve)) }
    },
  })
  const ready = async (id: string) => {
    finish.get(id)!()
    await Bun.sleep(0)
  }
  const shown = () => doc.getElementById(FILE_LAYER)?.dataset['of'] ?? null
  const inPage = () => [...doc.querySelectorAll('div')].map((element) => element.dataset['of'])
  return { doc, layers, built, ready, shown, inPage, finish, ring }
}

test('what shows stays until the next is drawn', async () => {
  const { layers, ready, shown } = setup()
  layers.open('a', 'a')
  expect(shown()).toBe(null)
  await ready('a')
  layers.open('b', 'b')
  expect(shown()).toBe('a')
  await ready('b')
  expect(shown()).toBe('b')
})

test('Back, Forward and the page switch at once, with nothing built again', async () => {
  const { layers, built, ready, shown } = setup()
  layers.open('a', 'a')
  await ready('a')
  layers.open('b', 'b')
  await ready('b')
  layers.restore('a', 'a')
  expect(shown()).toBe('a')
  layers.hide()
  expect(shown()).toBe(null)
  layers.restore('b', 'b')
  expect(shown()).toBe('b')
  expect(built).toEqual(['a', 'b'])
})

test('Back while the next is drawn drops it', async () => {
  const { layers, ready, shown, inPage } = setup()
  layers.open('a', 'a')
  await ready('a')
  layers.open('b', 'b')
  layers.restore('a', 'a')
  await ready('b')
  expect([shown(), inPage()]).toEqual(['a', ['a']])
})

test('a new file drops what was ahead', async () => {
  const { layers, ready, inPage } = setup()
  for (const id of ['a', 'b']) {
    layers.open(id, id)
    await ready(id)
  }
  layers.restore('a', 'a')
  layers.open('c', 'c')
  await ready('c')
  expect(inPage()).toEqual(['a', 'c'])
})

test('only so many are kept, and a dropped one is built again', async () => {
  const { layers, built, ready, shown, inPage } = setup(2)
  for (const id of ['a', 'b', 'c']) {
    layers.open(id, id)
    await ready(id)
  }
  expect(inPage()).toEqual(['b', 'c'])
  layers.restore('a', 'a')
  expect(shown()).toBe('c')
  await ready('a')
  expect([shown(), built]).toEqual(['a', ['a', 'b', 'c', 'a']])
})

test('a load starts the ring, and ends it as it shows or is left', async () => {
  const { layers, ready, ring } = setup()
  layers.open('a', 'a')
  expect(ring).toEqual(['start'])
  await ready('a')
  expect(ring).toEqual(['start', 'done'])
  layers.open('b', 'b')
  layers.hide()
  expect(ring).toEqual(['start', 'done', 'start', 'drop'])
})

test('what is ready waits for the ring to go', async () => {
  const doc = new Window().document as unknown as Document
  const gone = Promise.withResolvers<void>()
  const layers = fileLayers(doc, {
    sign: { open: () => {}, start: () => {}, done: () => gone.promise, drop: () => {}, limit: () => {} },
    build: () => ({ element: doc.createElement('div'), ready: Promise.resolve() }),
  })
  layers.open('a', 'a')
  await Bun.sleep(0)
  expect(doc.getElementById(FILE_LAYER)).toBe(null)
  gone.resolve()
  await Bun.sleep(0)
  expect(doc.getElementById(FILE_LAYER)).not.toBe(null)
})

test('the focus goes into the layer, and back to the link that opened it', async () => {
  const { doc, layers, ready } = setup()
  const link = doc.createElement('a')
  link.href = 'a'
  doc.body.append(link)
  layers.open('a', 'a', link)
  await ready('a')
  expect(doc.activeElement?.getAttribute('data-of')).toBe('a')
  layers.hide()
  expect(doc.activeElement).toBe(link)
})

test('a file that is left says so, drawn or not', async () => {
  const { layers, ready, doc } = setup()
  const left: string[] = []
  const watch = () => {
    for (const element of doc.querySelectorAll('[data-of]')) {
      element.addEventListener(FILE_LAYER_LEFT, () => left.push(element.getAttribute('data-of')!))
    }
  }
  layers.open('a', 'a')
  watch()
  layers.hide()
  expect(left).toEqual(['a'])
  layers.open('b', 'b')
  await ready('b')
  watch()
  left.length = 0
  layers.hide()
  expect(left).toContain('b')
})

test('a layer that is removed says so', () => {
  const { layers, doc } = setup()
  let dropped = 0
  layers.open('a', 'a')
  doc.querySelector('[data-of="a"]')!.addEventListener(FILE_LAYER_DROPPED, () => dropped++)
  layers.hide()
  expect(dropped).toBe(1)
})

test('a dropped layer keeps none of the links that were in it', async () => {
  const { doc, layers, ready } = setup(2)
  layers.open('a', 'a')
  await ready('a')
  for (const next of ['b', 'c', 'd', 'e', 'f']) {
    // A link of the file that shows, in its shadow root, as a rendered one has it.
    const link = doc.createElement('a')
    const layer = doc.getElementById(FILE_LAYER)!
    ;(layer.shadowRoot ?? layer.attachShadow({ mode: 'open' })).append(link)
    layers.open(next, next, link)
    await ready(next)
  }
  // 2 layers are kept: of the links that opened 5 files, 1 is still in one.
  expect(layers.held()).toBe(1)
})

test('while a file loads, what is still on screen takes no click', async () => {
  const { doc, layers, ready } = setup()
  const clicks: boolean[] = []
  const button = doc.createElement('button')
  doc.body.append(button)
  button.addEventListener('click', () => clicks.push(true))
  const click = () => {
    const event = new doc.defaultView!.MouseEvent('click', { bubbles: true, cancelable: true })
    button.dispatchEvent(event)
    return event.defaultPrevented
  }
  layers.open('a', 'a')
  // Its own relative address would resolve against the file that loads.
  expect(click()).toBe(true)
  expect(clicks).toEqual([])
  await ready('a')
  expect(click()).toBe(false)
  layers.open('b', 'b')
  layers.restore('a', 'a')
  // Back, during a load: at once as it was.
  expect(click()).toBe(false)
  expect(clicks).toHaveLength(2)
})

test('a file that never comes blocks clicks for a while only, and then does not cover what the reader went to', async () => {
  const abandoned: string[] = []
  const { doc, layers, ready, shown, finish } = setup(10, { limitMs: 20, abandon: (id: string) => abandoned.push(id) })
  const button = doc.createElement('button')
  doc.body.append(button)
  const click = (more: Record<string, boolean> = {}) => {
    const event = new doc.defaultView!.MouseEvent('click', { bubbles: true, cancelable: true, ...more })
    button.dispatchEvent(event)
    return event.defaultPrevented
  }
  layers.open('a', 'a')
  expect(click()).toBe(true)
  // With a modifier it opens elsewhere: it passes, and the file still loads.
  expect(click({ metaKey: true })).toBe(false)
  await Bun.sleep(30)
  expect(abandoned).toEqual([])
  expect(click()).toBe(false)
  expect(abandoned).toEqual(['a'])
  finish.get('a')!()
  await ready('a')
  expect(shown()).toBe(null)
})

test('a file that comes late, with no click since, shows', async () => {
  const { layers, ready, shown } = setup(10, { limitMs: 1 })
  layers.open('a', 'a')
  await Bun.sleep(10)
  await ready('a')
  expect(shown()).toBe('a')
})

test('the click that saves a download passes while the page under it is drawn', () => {
  const { doc, layers } = setup()
  const link = doc.createElement('a')
  doc.body.append(link)
  layers.open('a', 'a')
  const click = () => {
    const event = new doc.defaultView!.MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(event)
    return event.defaultPrevented
  }
  layers.pass(link)
  expect(click()).toBe(false)
})
