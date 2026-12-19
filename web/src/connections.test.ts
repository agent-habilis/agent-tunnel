import { expect, test } from 'bun:test'

import { isPrivate } from './connections.ts'

test('a private address is on this network', () => {
  for (const ip of ['10.0.0.4', '192.168.1.20', '172.16.0.1', '172.31.255.1', '169.254.1.1', 'fd12::1', 'fe80::1', 'abc.local']) {
    expect(isPrivate(ip)).toBe(true)
  }
})

test('a public address is the internet', () => {
  for (const ip of ['203.0.113.7', '198.51.100.20', '172.32.0.1', '2001:db8::1']) expect(isPrivate(ip)).toBe(false)
})
