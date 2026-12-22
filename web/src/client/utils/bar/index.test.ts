import { expect, test } from 'bun:test'

import { goesWell, labelOf, pathText, pingText, toneOf, viewersText } from './index.ts'

test('the path names the transport', () => {
  expect(pathText('webrtc')).toBe('WebRTC')
  expect(pathText('relay')).toBe('relay')
})

test('the path is a dash before the connection is up', () => {
  expect(pathText(null)).toBe('—')
})

test('the ping is the round trip, or a dash when it is not known', () => {
  expect(pingText(24.2)).toBe('24 ms')
  expect(pingText(null)).toBe('—')
})

test('the viewer count has its plural', () => {
  expect(viewersText(0)).toBe('0 viewers')
  expect(viewersText(1)).toBe('1 viewer')
  expect(viewersText(2)).toBe('2 viewers')
})

test('green when connected, yellow while it connects or tries again, red while it waits', () => {
  expect(toneOf({ state: 'connected' })).toBe('ok')
  expect(toneOf({ state: 'connecting' })).toBe('wait')
  expect(toneOf({ state: 'disconnected', trying: true })).toBe('wait')
  expect(toneOf({ state: 'disconnected' })).toBe('down')
})

test('the label says reconnecting while it tries again', () => {
  expect(labelOf({ state: 'disconnected', trying: true })).toBe('reconnecting')
  expect(labelOf({ state: 'disconnected' })).toBe('disconnected')
  expect(labelOf({ state: 'connected', label: 'sharing' })).toBe('sharing')
})

test('all goes well while connected, and on the first try until it fails', () => {
  expect(goesWell({ state: 'connected', trying: false })).toBe(true)
  expect(goesWell({ state: 'connecting' })).toBe(true)
  // The first try failed: it waits, then tries again.
  expect(goesWell({ state: 'connecting', trying: false })).toBe(false)
  expect(goesWell({ state: 'connecting', trying: true })).toBe(false)
  expect(goesWell({ state: 'disconnected', trying: true })).toBe(false)
})
