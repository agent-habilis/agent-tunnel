import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { frontMatterTable } from './index.ts'

const doc = new Window().document as unknown as Document
const table = (value: unknown) => frontMatterTable(value, doc)?.outerHTML ?? null

test('keys over values, nested values as tables, all as text', () => {
  expect(table({ a: '<b>', t: ['x', 'y'] })).toBe(
    '<table><thead><tr><th>a</th><th>t</th></tr></thead><tbody><tr><td>&lt;b&gt;</td><td><table><tbody><tr><td>x</td><td>y</td></tr></tbody></table></td></tr></tbody></table>',
  )
})

test('what is no map is no table', () => {
  expect([table('a'), table(['a']), table({}), table(null)]).toEqual([null, null, null, null])
})

test('a value that holds itself ends', () => {
  const loop: Record<string, unknown> = {}
  loop['loop'] = loop
  expect(table(loop)).toContain('…')
})

test('aliases repeat neither cells nor text without end', () => {
  const keys = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`k${i}`, 'x'.repeat(1000)]))
  const drawn = frontMatterTable({ a: Array(3000).fill(keys) }, doc)!
  expect(drawn.querySelectorAll('th, td').length).toBeLessThan(4100)
  expect(drawn.textContent!.length).toBeLessThanOrEqual(512 * 1024)
})
