import { expect, test } from 'bun:test'

import { parse } from './index.ts'

const html = (source: string) => parse(source).html

test('tables keep their alignment', () => {
  const table = html('| a | b |\n| :-- | --: |\n| 1 | 2 |\n')
  expect(table).toContain('<th align="left">a</th>')
  expect(table).toContain('<th align="right">b</th>')
})

test('task lists, strikethrough and autolinks', () => {
  expect(html('- [x] done\n- [ ] not')).toContain('<input type="checkbox" disabled="" checked="" />')
  expect(html('~~old~~')).toContain('<del>old</del>')
  expect(html('see https://example.org/a')).toContain('<a href="https://example.org/a">')
})

test('footnotes link both ways, with no prefix of their own', () => {
  const notes = html('a[^1]\n\n[^1]: note\n')
  expect(notes).toContain('href="#fn-1"')
  expect(notes).toContain('href="#fnref-1"')
  expect(notes).not.toContain('user-content-')
})

test('a single line break joins, a backslash breaks', () => {
  expect(html('a\nb')).toBe('<p>a\nb</p>')
  expect(html('a\\\nb')).toContain('<br />')
})

test('raw HTML is passed to the sanitizer', () => {
  expect(html('<details><summary>s</summary>x</details>')).toContain('<details>')
})

test('front matter is taken out, not drawn', () => {
  expect(parse('---\na: 1\n---\n\ntext')).toEqual({ html: '<p>text</p>', frontMatter: 'a: 1' })
  expect(parse('text\n\n---\n').frontMatter).toBe(null)
})

test('front matter between lines that end in a CR alone has no fence left', () => {
  expect(parse('---\ra: 1\r---\r\rtext').frontMatter).toBe('a: 1')
  expect(parse('---\r\na: 1\r\nb: 2\r\n---\r\n').frontMatter).toBe('a: 1\r\nb: 2')
})
