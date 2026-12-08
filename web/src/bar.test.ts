import { expect, test } from 'bun:test'

import { pathText, viewersText } from './bar.ts'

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
