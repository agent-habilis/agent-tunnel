import { expect, test } from 'bun:test'

import { parse } from './index.ts'

test('tables keep their alignment', () => {
  const html = parse('| a | b |\n| :-- | --: |\n| 1 | 2 |\n')
  expect(html).toContain('<th align="left">a</th>')
  expect(html).toContain('<th align="right">b</th>')
})

test('task lists, strikethrough and autolinks', () => {
  expect(parse('- [x] done\n- [ ] not')).toContain('<input type="checkbox" disabled="" checked="" />')
  expect(parse('~~old~~')).toContain('<del>old</del>')
  expect(parse('see https://example.org/a')).toContain('<a href="https://example.org/a">')
})

test('footnotes link both ways, with no prefix of their own', () => {
  const html = parse('a[^1]\n\n[^1]: note\n')
  expect(html).toContain('href="#fn-1"')
  expect(html).toContain('href="#fnref-1"')
  expect(html).not.toContain('user-content-')
})

test('a single line break joins, a backslash breaks', () => {
  expect(parse('a\nb')).toBe('<p>a\nb</p>')
  expect(parse('a\\\nb')).toContain('<br />')
})

test('raw HTML is passed to the sanitizer', () => {
  expect(parse('<details><summary>s</summary>x</details>')).toContain('<details>')
})
