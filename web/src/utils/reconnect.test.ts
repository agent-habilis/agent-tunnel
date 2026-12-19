import { expect, test } from 'bun:test'

import { retryDelayMs, retryText, Wait, withTimeout } from './reconnect.ts'

test('the backoff doubles from 1 s and stays at 15 s', () => {
  expect([0, 1, 2, 3, 4, 5, 50].map(retryDelayMs)).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000, 15_000])
})

test('the bar counts whole seconds up', () => {
  expect(retryText(4000)).toBe('reconnecting in 4 s')
  expect(retryText(1500)).toBe('reconnecting in 2 s')
})

test('a timeout rejects, and the late result goes to late', async () => {
  const late: string[] = []
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve('tunnel'), 30))
  await expect(withTimeout(slow, 5, (value) => late.push(value))).rejects.toThrow('no connection')
  await Bun.sleep(40)
  expect(late).toEqual(['tunnel'])
})

test('a result in time resolves', async () => {
  expect(await withTimeout(Promise.resolve('tunnel'), 50, () => {})).toBe('tunnel')
})

test('wake cuts a sleep short', async () => {
  const wait = new Wait()
  const started = Date.now()
  const sleeping = wait.sleep(10_000)
  wait.wake()
  await sleeping
  expect(Date.now() - started).toBeLessThan(1000)
})
