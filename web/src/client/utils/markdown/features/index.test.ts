import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { FEATURES, type Feature } from './index.ts'

const SAMPLE = path.resolve(import.meta.dir, '../../../../../../fixtures/site/markdown')

/** Each feature: the file that shows it, and what its source has there. */
const EXAMPLES: Record<Feature, readonly [string, RegExp]> = {
  'table-alignment': ['tables.md', /\| :-+ +\| +:-+: +\| +-+: +\|/],
  'task-list': ['tables.md', /- \[x\] /],
  strikethrough: ['tables.md', /~~[^~]+~~/],
  autolink: ['tables.md', /\shttps:\/\/example\.org\//],
  'nested-lists-and-quotes': ['tables.md', /> > /],
  'hard-break': ['tables.md', /\\\n/],
  footnote: ['footnotes.md', /\[\^open\]:/],
  'alert-note': ['alerts.md', /\[!NOTE\]/],
  'alert-tip': ['alerts.md', /\[!TIP\]/],
  'alert-important': ['alerts.md', /\[!IMPORTANT\]/],
  'alert-warning': ['alerts.md', /\[!WARNING\]/],
  'alert-caution': ['alerts.md', /\[!CAUTION\]/],
  'details-closed': ['details.md', /<details>/],
  'details-open': ['details.md', /<details open>/],
  'kbd-sub-sup-ins': ['html.md', /<kbd>[\s\S]*<sub>[\s\S]*<sup>[\s\S]*<ins>/],
  'br-and-comment': ['html.md', /<br>[\s\S]*<!--/],
  align: ['html.md', /<p align="center">[\s\S]*<div align="right">/],
  picture: ['html.md', /<picture>[\s\S]*prefers-color-scheme: dark/],
  'image-size': ['html.md', /width="120" height="80"/],
  'color-mode-image': ['html.md', /#gh-dark-mode-only/],
  'heading-id': ['links.md', /## Repeated[\s\S]*## Repeated/],
  'fragment-link': ['links.md', /\]\(#repeated-1\)/],
  'relative-link': ['links.md', /\]\(pages\/second\.md\)/],
  'relative-image': ['links.md', /!\[[^\]]*\]\(\.\.\/gallery\//],
  'root-link': ['links.md', /\]\(\/markdown\//],
  'outside-link': ['links.md', /\]\(https:\/\/example\.org\/\)/],
  emoji: ['emoji.md', /:train:/],
  'front-matter': ['front-matter.md', /^---\n/],
  'code-highlight': ['code.md', /```rust\n/],
  'unsupported-block': ['code.md', /```geojson\n/],
  'long-file': ['long.md', /## Stop 30/],
  sanitized: ['unsafe.md', /<script>/],
}

const read = (name: string) => readFileSync(path.join(SAMPLE, name), 'utf8')
const files = readdirSync(SAMPLE, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md'))

test.each([...FEATURES])('%s has an example in the sample site', (feature) => {
  const [file, source] = EXAMPLES[feature]
  expect(read(file)).toMatch(source)
})

test('each sample file says at its top what to look for', () => {
  for (const name of files) {
    const text = read(name).replace(/^---\n[\s\S]*?\n---\n\n/, '')
    expect(`${name}: ${text.startsWith('> Look for: ')}`).toBe(`${name}: true`)
  }
})

test('the sample files stay small', () => {
  expect(files.reduce((sum, name) => sum + statSync(path.join(SAMPLE, name)).size, 0)).toBeLessThan(32 * 1024)
})
