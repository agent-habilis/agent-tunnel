import { expect, test } from 'bun:test'
import { HTML_MAX_DEPTH, HTML_MAX_LENGTH, tooHeavy } from './index.ts'

test('very long, or nested very deep', () => {
  expect(tooHeavy('a'.repeat(HTML_MAX_LENGTH + 1))).toBe(true)
  expect(tooHeavy('<blockquote>'.repeat(HTML_MAX_DEPTH + 1))).toBe(true)
  expect(tooHeavy('<ul>\n<li>'.repeat(HTML_MAX_DEPTH + 1))).toBe(true)
})

test('long flat files and unclosed items are not', () => {
  expect(tooHeavy('<blockquote>'.repeat(HTML_MAX_DEPTH))).toBe(false)
  expect(tooHeavy('<p>a<br><img src="a"><li>b<hr/>'.repeat(1000))).toBe(false)
  expect(tooHeavy('<div><span></span></div>\n'.repeat(1000))).toBe(false)
})
