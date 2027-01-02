import { expect, test } from 'bun:test'
import path from 'node:path'

import { renderToString } from 'visage-dom/server'
import { SiteFooter } from 'visage/site-footer'

import css from '../../../../../crates/agent-tunnel/src/listing.css' with { type: 'text' }

import { formatSize, renderListing, type ListEntry } from './index.ts'

type Case = { name: string; path: string; entries: ListEntry[]; html: string[] }
const table: { cases: Case[]; sizes: [number, string][] } = await Bun.file(
  path.join(import.meta.dir, '../../../../../fixtures/listing-cases.json'),
).json()

for (const listing of table.cases) {
  test(`listing: ${listing.name}`, () => {
    // `{css}` stands for the stylesheet that both providers inline.
    expect(renderListing(listing.path, listing.entries)).toBe(listing.html.join('\n').replace('{css}', css))
  })
}

/**
 * The list loads nothing, so it has the footer as text, in listing.rs and here.
 * After a new visage: put the HTML that this test expects into both and into
 * listing-cases.json, and the rules of site-footer.css into listing.css.
 */
test('the footer is the one of visage, with its rules', async () => {
  const footer = renderToString(<SiteFooter site="agent-tunnel" />)
  expect(renderListing('/', []).split('\n')).toContain(footer)
  const vendored = await Bun.file(path.join(import.meta.dir, '../../../../vendor/visage/site-footer.css')).text()
  // Without the spaces: the formatter writes those of listing.css.
  const rules = (sheet: string) =>
    /footer of a public site \(.*footer of a public site: end/s.exec(sheet)?.[0].replace(/\s+/g, '')
  expect(rules(css)).toBe(rules(vendored)!)
})

test('sizes in the Apache style', () => {
  for (const [bytes, text] of table.sizes) expect(formatSize(bytes), String(bytes)).toBe(text)
})
