import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { loadingSign, SEEN_MS, SIGN_MS } from './index.ts'

function setup() {
  const element = new Window().document.createElement('div') as unknown as Element
  let time = 0
  const ring = loadingSign(element, () => time)
  return { element, ring, pass: (ms: number) => (time += ms) }
}

test('a ring not seen yet ends at once', async () => {
  const { element, ring, pass } = setup()
  ring.start()
  pass(SIGN_MS - 1)
  await ring.done()
  expect(element.classList.contains('on')).toBe(false)
})

test('a ring that showed is seen for its second, on 1 clock', async () => {
  const { element, ring, pass } = setup()
  ring.start()
  pass(SIGN_MS + 100)
  ring.start()
  const before = performance.now()
  await ring.done()
  expect(performance.now() - before).toBeGreaterThanOrEqual(SEEN_MS - 110)
  expect(element.classList.contains('on')).toBe(false)
})

test('a drop ends it at once, and what waited for it goes on', async () => {
  const { element, ring, pass } = setup()
  ring.start()
  pass(SIGN_MS + 10)
  const done = ring.done()
  ring.drop()
  await done
  expect([element.classList.contains('on'), element.classList.contains('gone')]).toEqual([false, true])
})
