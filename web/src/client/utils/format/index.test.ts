import { expect, test } from 'bun:test'

import { formatBytes, formatRate, formatRtt, rateParts, transportLabel } from './index.ts'

test('bytes use decimal units from KB, never 3 digits, 1 decimal below 10', () => {
  expect(formatBytes(0)).toBe('0 KB')
  expect(formatBytes(1)).toBe('1.0 KB')
  expect(formatBytes(160)).toBe('1.0 KB')
  expect(formatBytes(999)).toBe('1.0 KB')
  expect(formatBytes(1_200)).toBe('1.2 KB')
  expect(formatBytes(99_600)).toBe('0.1 MB')
  expect(formatBytes(123_400)).toBe('0.1 MB')
  expect(formatBytes(340_000)).toBe('0.3 MB')
  expect(formatBytes(1_200_000)).toBe('1.2 MB')
  expect(formatBytes(12_345_678)).toBe('12 MB')
  expect(formatBytes(9_960)).toBe('10 KB')
})

test('a rate is 3 whole digits of bytes per second, zero-padded', () => {
  expect(formatRate(0)).toBe('000 KB/s')
  expect(formatRate(1_000)).toBe('001 KB/s')
  expect(formatRate(1_900)).toBe('002 KB/s')
  expect(formatRate(123_400)).toBe('123 KB/s')
  expect(formatRate(300_000_000)).toBe('300 MB/s')
})

test('any bytes at all are at least 1 KB/s', () => {
  expect([1, 7, 499, 999].map(formatRate)).toEqual(Array(4).fill('001 KB/s'))
})

test('a rate that rounds to 1000 of a unit takes the next one', () => {
  expect(formatRate(999_600)).toBe('001 MB/s')
  expect(formatRate(999_499)).toBe('999 KB/s')
})

test('a rate below 0, or not a number, is 000 KB/s; an endless one is the top', () => {
  expect([-5, -1_500, Number.NaN, -Infinity].map(formatRate)).toEqual(Array(4).fill('000 KB/s'))
  expect(formatRate(Infinity)).toBe('999 TB/s')
})

test('the digits and the unit of a rate come apart, for a badge that holds the digits still', () => {
  expect(rateParts(340_000)).toEqual({ digits: '340', unit: 'KB/s' })
})

test('transports read as words', () => {
  expect(transportLabel('webrtc')).toBe('WebRTC')
  expect(transportLabel('relay')).toBe('relay')
  expect(transportLabel('none')).toBe('none')
})

test('the RTT is whole milliseconds', () => {
  expect(formatRtt(23.6)).toBe('24 ms')
})
