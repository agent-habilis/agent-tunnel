import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import { parse } from '../parse/index.ts'
import { expandsTooFar, HTML_MAX_DEPTH, HTML_MAX_LENGTH, tooDeep, tooHeavy } from './index.ts'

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
  for (const run of ['<h1><h6>', '<li><p>text', '<dt><p><dd>', '<p><b>bold</b>', '<ul><li><p>a</p></ul>']) {
    expect(tooHeavy(run.repeat(many * 3))).toBe(false)
  }
  expect(tooHeavy(`<table>${'<tr><th>a<td><b>b</b>'.repeat(many * 3)}</table>`)).toBe(false)
  expect(tooHeavy(`<ul>${'<li><a href=x>a</a> <code>b</code><li><p>c'.repeat(many * 3)}</ul>`)).toBe(false)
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

const often = '[x]'.repeat(3000)
const title = 'a'.repeat(8000)

test('a line of `>` inside a title goes on with it', () => {
  for (const quote of ['     >', '\t>', '      > >']) {
    for (const [open, close] of [
      ['"', '"'],
      ['(', ')'],
    ]) {
      const source = `[x]: /u ${open}a\n${quote}\n${title}${close}\n\n${often}`
      expect(parse(source).html.length).toBeGreaterThan(8_000_000)
      expect(expandsTooFar(source)).toBe(true)
    }
  }
})

test('micromark takes no label of 1000 characters, or with a `[`', () => {
  const linked = (label: string) => parse(`[${label}]: /u\n\n[${label}]`).html.includes('href="/u"')
  expect([linked('a'.repeat(999)), linked('a'.repeat(1000)), linked('a[b'), linked('a\\[b')]).toEqual([true, false, false, true])
  // Line endings are not counted.
  expect(linked(Array(999).fill('a').join('\n'))).toBe(true)
})

test('a `[` that opens no label is no definition', () => {
  const rows = '  { "id": 0, "tags": ["a", "b"], "pos": [0, 0] },\n'.repeat(300)
  expect(expandsTooFar(`\`\`\`json\n[\n${rows}]\n\`\`\`\n`)).toBe(false)
  expect(expandsTooFar(`[\n${'a] b\n'.repeat(4000)}\n${often}`)).toBe(false)
  expect(expandsTooFar(`[\n${'word '.repeat(300)}\n${title}\n${often}`)).toBe(false)
})

test('the line that ends a label may start a definition of its own', () => {
  expect(expandsTooFar(`[\n[x]: /u "${title}"\n\n${often}`)).toBe(true)
  expect(expandsTooFar(`[a\n[x]: /u\n"${title}"\n\n${often}`)).toBe(true)
})

test('changelogs with escapes, or an address on the next line, are not 1 definition', () => {
  const versions = Array.from({ length: 800 }, (_, i) => i)
  const uses = versions.map((v) => `- [${v}] change`).join('\n')
  const list = (definition: (v: number) => string) => `${uses}\n\n${versions.map(definition).join('\n')}`
  expect(expandsTooFar(list((v) => `[v\\_${v}]: https://example.com/compare/v${v} "the \\"${v}\\" one"`))).toBe(false)
  expect(expandsTooFar(list((v) => `[v\\]${v}]: https://example.com/compare/v${v}`))).toBe(false)
  expect(expandsTooFar(list((v) => `[${v}]:\n  https://example.com/compare/v${v}`))).toBe(false)
})

test('an address on the next line, with a title still open, goes on', () => {
  const rows = '[y]: /u\n'.repeat(half / 8)
  for (const start of ['[x]:\n/u "', '[x]:\n/u "a\\"', '[x]: /u "a\\']) {
    expect(expandsTooFar(`${start}\n${rows}"\n\n${often}`)).toBe(true)
  }
})

test('a definition in other shapes', () => {
  const sound = [
    `[x]: /u\n"${title}"`,
    `[x\ny\nz]: /u "${title}"`,
    `[x\\]y]: /u "${title}"`,
    `[x]: /u "a\nlazy ${title}"`,
    `[x]: /u "a\r${title}"`,
    `[${'x'.repeat(999)}]: /u "${title}"`,
  ]
  for (const definition of sound) expect(expandsTooFar(`${definition}\n\n${often}`)).toBe(true)
})

test('what HTML reads as a comment, and no more than that', () => {
  for (const bogus of ['<!x </div>', '<?x </div>', '<![CDATA[ </div>', '</ </div>', '<!DOCTYPE </div>']) {
    expect(tooHeavy(`<div>${bogus}\n`.repeat(many))).toBe(true)
  }
  for (const comment of ['<!--x--!>', '<!-->', '<!--->']) {
    expect(tooHeavy(`${comment}${'<div>'.repeat(many)}-->`)).toBe(true)
  }
  expect(tooHeavy(`<!--!>${'<div>'.repeat(many)}-->`)).toBe(false)
})

test('an unquoted value holds a `=` and a quote', () => {
  expect(tooHeavy(`<div x==">${'<div>'.repeat(many)}`)).toBe(true)
  expect(tooHeavy(`<div x=a"b>${'<div>'.repeat(many)}`)).toBe(true)
  expect(tooHeavy(`<div ="a>${'<div>'.repeat(many)}`)).toBe(true)
})

test('what a next or an end tag does not reach', () => {
  for (const run of [
    '<li><h1>',
    '<li><ul>',
    '<div><table></div>',
    '<div><object></div>',
    '<div><select></div>',
    '<div><template></div>',
    '<table><td></div><table>',
  ]) {
    expect(tooHeavy(run.repeat(many))).toBe(true)
  }
})

test('the depth of the nodes themselves, whatever the text showed', () => {
  const doc = new Window().document as unknown as Document
  const nested = (depth: number) => {
    const fragment = doc.createDocumentFragment()
    let at: Node = fragment
    for (let i = 0; i < depth; i++) at = at.appendChild(doc.createElement('div'))
    return fragment
  }
  expect(tooDeep(nested(HTML_MAX_DEPTH))).toBe(false)
  expect(tooDeep(nested(HTML_MAX_DEPTH + 1))).toBe(true)
  expect(tooDeep(nested(20_000))).toBe(true)
})
