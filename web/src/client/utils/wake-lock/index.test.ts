import { expect, test } from 'bun:test'

import { keepScreenOn } from './index.ts'

function setup({ handHeld = true, refuse = false } = {}) {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const view = { document: doc, matchMedia: () => ({ matches: handHeld }) } as unknown as Window
  const locks = { asked: 0, held: 0 }
  const wakeLock = {
    async request() {
      locks.asked++
      if (refuse) throw new DOMException('low battery', 'NotAllowedError')
      locks.held++
      return { release: async () => void locks.held-- }
    },
  }
  /** The tab is hidden, where the browser drops the lock, or in view again. */
  const show = async (visible: boolean) => {
    doc.visibilityState = visible ? 'visible' : 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    await Bun.sleep(0)
  }
  return { locks, show, keep: () => keepScreenOn(view, wakeLock) }
}

test('a phone keeps its screen on until the share ends', async () => {
  const { locks, keep } = setup()
  const stop = keep()
  await Bun.sleep(0)
  expect(locks.held).toBe(1)
  stop()
  await Bun.sleep(0)
  expect(locks.held).toBe(0)
})

test('a computer is not asked', () => {
  const { locks, keep } = setup({ handHeld: false })
  keep()
  expect(locks.asked).toBe(0)
})

test('back in view it asks again, and holds 1', async () => {
  const { locks, keep, show } = setup()
  keep()
  await Bun.sleep(0)
  await show(false)
  expect(locks.asked).toBe(1)
  await show(true)
  expect(locks).toEqual({ asked: 2, held: 1 })
})

test('after the share it asks no more', async () => {
  const { locks, keep, show } = setup()
  keep()()
  await show(true)
  expect(locks).toEqual({ asked: 1, held: 0 })
})

test('a browser that refuses does no harm', async () => {
  const { locks, keep, show } = setup({ refuse: true })
  const stop = keep()
  await show(true)
  stop()
  expect(locks).toEqual({ asked: 2, held: 0 })
})
