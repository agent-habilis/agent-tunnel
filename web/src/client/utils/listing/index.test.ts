import { expect, test } from 'bun:test'
import path from 'node:path'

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

test('sizes in the Apache style', () => {
  for (const [bytes, text] of table.sizes) expect(formatSize(bytes), String(bytes)).toBe(text)
})
