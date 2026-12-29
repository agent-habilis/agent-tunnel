import { expect, test } from 'bun:test'

import { downloadName, isMarkdown } from './index.ts'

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

test('an attachment is saved under its own name, with no path', () => {
  const name = (value: string | null) => downloadName(value, 'a.md')
  expect(name('attachment; filename="notes.md"')).toBe('notes.md')
  expect(name('attachment; filename="x.md"; filename*=UTF-8\'\'caf%C3%A9.md')).toBe('café.md')
  expect(name('attachment; filename=plain.md')).toBe('plain.md')
  expect(name('attachment; filename="../../etc/passwd"')).toBe('passwd')
  expect(name('attachment; filename="a\\"b.md"')).toBe('a"b.md')
  expect([name('attachment'), name(null), name('attachment; filename=".."')]).toEqual(['a.md', 'a.md', 'a.md'])
})
