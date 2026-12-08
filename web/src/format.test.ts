import { expect, test } from 'bun:test'

import { formatBytes, formatRate, formatRtt, shortHash, transportLabel } from './format.ts'

test('bytes use decimal units with 1 decimal below 10', () => {
  expect(formatBytes(0)).toBe('0 B')
  expect(formatBytes(999)).toBe('999 B')
  expect(formatBytes(1_200_000)).toBe('1.2 MB')
  expect(formatBytes(340_000)).toBe('340 KB')
  expect(formatBytes(12_345_678)).toBe('12 MB')
})

test('a rate is bytes per second', () => {
  expect(formatRate(340_000)).toBe('340 KB/s')
})

test('a long hash keeps its first and last 4 characters', () => {
  expect(shortHash('7f3aXXXXXXXXc91e')).toBe('7f3a…c91e')
  expect(shortHash('short')).toBe('short')
})

test('transports read as words', () => {
  expect(transportLabel('webrtc')).toBe('WebRTC direct')
  expect(transportLabel('relay')).toBe('relay')
  expect(transportLabel('none')).toBe('none')
})

test('the RTT is whole milliseconds', () => {
  expect(formatRtt(23.6)).toBe('24 ms')
})
