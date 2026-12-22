import { expect, test } from 'bun:test'

import { BARS, emptyTransfer, peakOf, sampled, SECONDS_PER_BAR } from './index.ts'

const after = (bytesEachSecond: readonly number[]) => bytesEachSecond.reduce(sampled, emptyTransfer())

test('nothing received: 15 empty bars, and no peak', () => {
  const none = emptyTransfer()
  expect(none.bars).toEqual(Array(BARS).fill(0))
  expect([none.received, peakOf(none)]).toEqual([0, 0])
})

test('every second counts at once; a bar is the mean rate of its 4 seconds', () => {
  const partly = after([400, 400, 400])
  expect(partly.received).toBe(1200)
  expect(peakOf(partly)).toBe(0)
  const full = after([400, 400, 400, 800])
  expect(full.received).toBe(2000)
  expect(full.bars.at(-1)).toBe(2000 / SECONDS_PER_BAR)
  expect(full.bars.slice(0, -1)).toEqual(Array(BARS - 1).fill(0))
})

test('the bars hold the last minute: the oldest leaves, and the peak with it', () => {
  const burst = after([4000, 0, 0, 0])
  expect(peakOf(burst)).toBe(1000)
  const later = Array<number>((BARS - 1) * SECONDS_PER_BAR)
    .fill(0)
    .reduce(sampled, burst)
  expect(later.bars[0]).toBe(1000)
  const gone = Array<number>(SECONDS_PER_BAR).fill(0).reduce(sampled, later)
  expect(peakOf(gone)).toBe(0)
  expect(gone.received).toBe(4000)
  expect(gone.bars.length).toBe(BARS)
})
