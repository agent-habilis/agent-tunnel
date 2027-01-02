import { expect, test } from 'bun:test'

import { beatMs, FIRST_WAIT_MS, retryDelayMs, retryText, tries, Wait, withTimeout } from './index.ts'

test('the backoff doubles from 1 s and stays at 15 s', () => {
  expect([0, 1, 2, 3, 4, 5, 50].map((attempt) => retryDelayMs(attempt))).toEqual([1000, 2000, 4000, 8000, 15_000, 15_000, 15_000])
})

test('before the first page the backoff stays shorter', () => {
  expect([0, 1, 2, 3, 50].map((attempt) => retryDelayMs(attempt, FIRST_WAIT_MS))).toEqual([1000, 2000, 4000, 4000, 4000])
})

/** Tries that the test ends by hand, and the values that came too late. */
function handTries() {
  const made: PromiseWithResolvers<string>[] = []
  const late: string[] = []
  const both = tries(
    () => {
      const one = Promise.withResolvers<string>()
      made.push(one)
      return one.promise
    },
    (value) => void late.push(value),
  )
  return { ...both, made, late }
}

test('new tries while the message shows: each 5 s, and less often after 5 minutes', () => {
  expect([0, 299_000, 300_000].map(beatMs)).toEqual([5000, 5000, 15_000])
})

test('3 tries run side by side, and no more', () => {
  const { again, made } = handTries()
  again()
  again()
  again()
  expect(made.length).toBe(3)
})

test('the first try that succeeds is the result, and the other goes to late', async () => {
  const { result, again, made, late } = handTries()
  again()
  made[0]!.resolve('slow but good')
  expect(await result).toBe('slow but good')
  made[1]!.resolve('second')
  await Bun.sleep(0)
  expect(late).toEqual(['second'])
})

test('tries fail only once none is left', async () => {
  const { result, again, made } = handTries()
  again()
  made[1]!.reject(new Error('second'))
  await Bun.sleep(0)
  made[0]!.reject(new Error('first'))
  await expect(result).rejects.toThrow('first')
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
