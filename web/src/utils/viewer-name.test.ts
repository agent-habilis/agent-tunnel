import { expect, test } from 'bun:test'

import { viewerName } from './viewer-name.ts'

test('a viewer keeps its name', () => {
  expect(viewerName('ab12cd')).toBe(viewerName('ab12cd'))
})

test('a name is an adjective and an animal', () => {
  expect(viewerName('ab12cd')).toMatch(/^[a-z]+-[a-z]+$/)
})

test('different viewers mostly get different names', () => {
  const names = new Set(Array.from({ length: 50 }, (_, i) => viewerName(`endpoint-${i}`)))
  expect(names.size).toBeGreaterThan(45)
})
