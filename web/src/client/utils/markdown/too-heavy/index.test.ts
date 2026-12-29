import { expect, test } from 'bun:test'
import { parse } from '../parse/index.ts'
import { expandsTooFar, HTML_MAX_DEPTH, HTML_MAX_LENGTH, tooHeavy } from './index.ts'

const many = HTML_MAX_DEPTH + 20

test('very long, or nested very deep', () => {
  expect(tooHeavy('a'.repeat(HTML_MAX_LENGTH + 1))).toBe(true)
  expect(tooHeavy('<blockquote>'.repeat(many))).toBe(true)
  expect(tooHeavy('<ul>\n<li>'.repeat(many))).toBe(true)
  expect(tooHeavy('<div></div>\n'.repeat(1000))).toBe(false)
})

test('a slash closes nothing', () => {
  expect(tooHeavy('<div/>'.repeat(many))).toBe(true)
  expect(tooHeavy('<b/>'.repeat(many))).toBe(true)
  expect(tooHeavy('<br/><hr />'.repeat(many))).toBe(false)
})

test('an end tag closes its own name only', () => {
  expect(tooHeavy('<div></x>'.repeat(many))).toBe(true)
  expect(tooHeavy('<span><div></span>'.repeat(many))).toBe(true)
  expect(tooHeavy('<div><span></div>'.repeat(many))).toBe(false)
  expect(tooHeavy('<span></span></x>'.repeat(many))).toBe(false)
})

test('elements that do not nest, ended or not', () => {
  expect(tooHeavy('<a name="s1">'.repeat(many))).toBe(false)
  expect(tooHeavy('<h1><h6><button><nobr><p><li>'.repeat(many))).toBe(false)
  expect(tooHeavy('<em>'.repeat(many))).toBe(true)
})

test('a tag in a value or a comment is none, and hides none', () => {
  expect(tooHeavy('<img alt="<div>">'.repeat(many) + '<!--' + '<div>'.repeat(many) + '-->')).toBe(false)
  expect(tooHeavy('<div title="a>b<c">'.repeat(many))).toBe(true)
  expect(tooHeavy("<div '>".repeat(many))).toBe(true)
  expect(tooHeavy('<a x="'.repeat(100_000))).toBe(false)
})

const half = 32 * 1024

test('a definition used often', () => {
  const uses = '[x]'.repeat(half / 3)
  for (const definition of ['[x]: /u "', '> [x]: /u "', '- [x]: /u "', '1. > [x]: /']) {
    expect(expandsTooFar(`${definition}${'a'.repeat(half)}\n\n${uses}`)).toBe(true)
  }
  // A label on 2 lines.
  expect(expandsTooFar(`[x\ny]: /u "${'a'.repeat(half)}"\n\n${'[x y]'.repeat(half / 5)}`)).toBe(true)
  // Its title on the lines after it, which look like definitions.
  expect(expandsTooFar(`[x]: /u "\n${'[y]: /u\n'.repeat(half / 8)}"\n\n${uses}`)).toBe(true)
  expect(expandsTooFar(`[x]: /u "a\\"\n${'[y]: /u\n'.repeat(half / 8)}"\n\n${uses}`)).toBe(true)
})

test('a long list of definitions, as a changelog has, is not 1 definition', () => {
  const versions = Array.from({ length: 800 }, (_, i) => i)
  const text = `${versions.map((v) => `- [${v}] change`).join('\n')}\n\n${versions.map((v) => `[${v}]: https://example.com/compare/v${v}...v${v + 1}`).join('\n')}`
  expect(expandsTooFar(text)).toBe(false)
})

test('a wide table with short rows', () => {
  const table = (n: number) => `${'|a'.repeat(n)}|\n${'|-'.repeat(n)}|\n${'a\n'.repeat(n * 2)}`
  expect(expandsTooFar(table(1000))).toBe(true)
  expect(expandsTooFar(`> ${table(1000).replaceAll('\n', '\n> ')}`)).toBe(true)
  expect(expandsTooFar(table(100))).toBe(false)
  expect(expandsTooFar(`|a|b|\n|---|---|\n${'|x|y|\n'.repeat(10_000)}`)).toBe(false)
})

test('what passes does not expand far', () => {
  const text = `${'|a'.repeat(400)}|\n${'|-'.repeat(400)}|\n${'a\n'.repeat(1200)}`
  expect(expandsTooFar(text)).toBe(false)
  expect(parse(text).html.length).toBeLessThan(10_000_000)
})
