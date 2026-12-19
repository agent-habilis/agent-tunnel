import { expect, test } from 'bun:test'

import { formatBytes, formatRate, formatRtt, transportLabel } from './format.ts'

test('bytes use decimal units, never 3 digits, 1 decimal below 10', () => {
  expect(formatBytes(0)).toBe('0 B')
  expect(formatBytes(42)).toBe('42 B')
  expect(formatBytes(999)).toBe('1.0 KB')
  expect(formatBytes(160)).toBe('0.2 KB')
  expect(formatBytes(1_200)).toBe('1.2 KB')
  expect(formatBytes(99_600)).toBe('0.1 MB')
  expect(formatBytes(123_400)).toBe('0.1 MB')
  expect(formatBytes(340_000)).toBe('0.3 MB')
  expect(formatBytes(1_200_000)).toBe('1.2 MB')
  expect(formatBytes(12_345_678)).toBe('12 MB')
  expect(formatBytes(9_960)).toBe('10 KB')
})

test('a rate is bytes per second', () => {
  expect(formatRate(123_400)).toBe('0.1 MB/s')
})

test('transports read as words', () => {
  expect(transportLabel('webrtc')).toBe('WebRTC')
  expect(transportLabel('relay')).toBe('relay')
  expect(transportLabel('none')).toBe('none')
})

test('the RTT is whole milliseconds', () => {
  expect(formatRtt(23.6)).toBe('24 ms')
})
