import { expect, test } from 'bun:test'

import { labelOf, pathText, toneOf, viewersText } from './bar.ts'

test('the path shows the transport and the RTT', () => {
  expect(pathText('webrtc', 24.2)).toBe('WebRTC direct · 24 ms')
})

test('the path hides an unknown RTT', () => {
  expect(pathText('relay', null)).toBe('relay')
})

test('the path is a dash before the connection is up', () => {
  expect(pathText(null, null)).toBe('—')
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
