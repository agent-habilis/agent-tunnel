import { expect, test } from 'bun:test'

import { isPrivate, ownViewers, resetViewers, sampleViewers, viewers } from './index.ts'

test('a private address is on this network', () => {
  for (const ip of ['10.0.0.4', '192.168.1.20', '172.16.0.1', '172.31.255.1', '169.254.1.1', 'fd12::1', 'fe80::1', 'abc.local']) {
    expect(isPrivate(ip)).toBe(true)
  }
})

test('a public address is the internet', () => {
  for (const ip of ['203.0.113.7', '198.51.100.20', '172.32.0.1', '2001:db8::1']) expect(isPrivate(ip)).toBe(false)
})

test("the sharer's own preview is not counted, also just after it is closed", () => {
  const row = (id: number, remote: string) => ({ id, remote, openedMs: 0, bytes: 0, transport: 'relay', rttMs: null })
  const [own, other] = ['aa'.repeat(32), 'bb'.repeat(32)]
  const provider = {
    viewers: 2,
    connectionsJson: () => JSON.stringify([row(1, own), row(2, other)]),
    peerConnection: () => undefined,
  }
  resetViewers()
  expect(sampleViewers(provider)).toBe(2)
  ownViewers.source = () => own
  expect(sampleViewers(provider)).toBe(1)
  ownViewers.source = null
  expect(sampleViewers(provider)).toBe(1)
  expect(viewers.value.map((one) => one.id)).toEqual([2])
  resetViewers()
})
