import { expect, test } from 'bun:test'

import { isRaw, targetId } from './index.ts'

test('the raw view has a fragment of its own', () => {
  expect(isRaw('#~raw')).toBe(true)
  expect(isRaw('#raw')).toBe(false)
  expect(targetId('#~raw')).toBe(null)
})

test('a fragment names a prefixed id', () => {
  expect(targetId('#opening-hours')).toBe('user-content-opening-hours')
  expect(targetId('#user-content-fn-1')).toBe('user-content-fn-1')
  expect(targetId('#caf%C3%A9')).toBe('user-content-café')
  expect(targetId('#100%')).toBe('user-content-100%')
  expect(targetId('')).toBe(null)
})
