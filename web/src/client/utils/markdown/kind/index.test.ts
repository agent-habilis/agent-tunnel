import { expect, test } from 'bun:test'

import { isMarkdown } from './index.ts'

test('a Markdown name with a text answer', () => {
  expect(isMarkdown('README.md', 'text/plain; charset=utf-8')).toBe(true)
  expect(isMarkdown('a.MARKDOWN', 'text/markdown')).toBe(true)
  expect(isMarkdown('a.markdown', 'application/octet-stream')).toBe(true)
})

test('any other answer is left alone', () => {
  expect(isMarkdown('a.md', 'text/html')).toBe(false)
  expect(isMarkdown('a.md', 'application/octet-stream')).toBe(false)
  expect(isMarkdown('a.md', null)).toBe(false)
  expect(isMarkdown('a.txt', 'text/plain')).toBe(false)
})
