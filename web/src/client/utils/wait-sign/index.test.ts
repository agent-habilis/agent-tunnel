import { afterEach, beforeEach, expect, jest, test } from 'bun:test'

import { MESSAGE_MS, waitSign } from './index.ts'

beforeEach(() => void jest.useFakeTimers())
afterEach(() => void jest.useRealTimers())

function setup() {
  const seen: string[] = []
  const device = { online: true }
  const ring = { open: () => void seen.push('ring'), drop: () => void seen.push('no ring') }
  const sign = waitSign(
    ring,
    (message) => void seen.push(message?.name ?? 'none'),
    () => device.online,
  )
  /** What came since the last look. */
  const news = () => seen.splice(0)
  return { sign, device, news }
}

/** With the message on. */
function setupMessage() {
  const all = setup()
  all.sign.trying()
  jest.advanceTimersByTime(MESSAGE_MS)
  all.news()
  return all
}

test('an open in time shows no message, and leaves the ring as it is', () => {
  const { sign, news } = setup()
  sign.trying()
  jest.advanceTimersByTime(MESSAGE_MS - 1)
  sign.connected()
  sign.end()
  jest.advanceTimersByTime(MESSAGE_MS * 2)
  expect(news()).toEqual(['none', 'none'])
})

test('the message comes in place of the ring', () => {
  const { sign, news } = setup()
  sign.trying()
  jest.advanceTimersByTime(MESSAGE_MS)
  expect(news()).toEqual(['no ring', 'waiting'])
})

test('the next try leaves the message as it is', () => {
  const { sign, news } = setupMessage()
  sign.trying()
  jest.advanceTimersByTime(MESSAGE_MS * 2)
  expect(news()).toEqual([])
})

test('a try that the person asks for begins anew', () => {
  const { sign, news } = setupMessage()
  sign.again()
  expect(news()).toEqual(['none', 'ring'])
  jest.advanceTimersByTime(MESSAGE_MS)
  expect(news()).toEqual(['no ring', 'waiting'])
})

test('connected after the message: the ring until the page is there', () => {
  const { sign, news } = setupMessage()
  sign.connected()
  expect(news()).toEqual(['none', 'ring'])
})

test('the message says when the device is offline, and when it is back', () => {
  const { sign, device, news } = setupMessage()
  device.online = false
  sign.network()
  device.online = true
  sign.network()
  expect(news()).toEqual(['offline', 'waiting'])
})

test('the network says nothing before the message', () => {
  const { sign, news } = setup()
  sign.trying()
  sign.network()
  expect(news()).toEqual([])
})
