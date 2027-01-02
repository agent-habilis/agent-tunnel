import { describe, expect, test } from 'bun:test'

import { parseDoc, readDocs, type Block } from './index.ts'

const doc = (body: string) => parseDoc(`---\ntitle: T\ndescription: D\n---\n${body}`, '/docs/t')

describe('parseDoc', () => {
  test('a section gets an id and goes in the list of the page', () => {
    const page = doc('## The `a` & b\n\n### Under it')
    expect(page.headings).toEqual([{ id: 'the-a--b', title: 'The a & b' }])
    expect(page.content).toEqual([
      { kind: 'html', html: '<h2 id="the-a--b">The <code>a</code> &amp; b</h2>\n<h3 id="under-it">Under it</h3>' },
    ])
  })

  test('a code block is its text, for the copy button', () => {
    expect(doc('```sh\na "b" <c> &amp;\n```').content).toEqual([{ kind: 'code', text: 'a "b" <c> &amp;' }])
  })

  test('the sections between the marks are steps', () => {
    const [steps, after] = doc('<!-- steps -->\n\n### One\n\nx\n\n### Two\n\n<!-- /steps -->\n\nend').content
    expect(steps?.kind === 'steps' && steps.steps.length).toBe(2)
    expect(after).toEqual({ kind: 'html', html: '<p>end</p>' })
  })

  test.each([
    ['NOTE', 'note', 'Note'],
    ['WARNING', 'warning', 'Warning'],
    ['DANGER', 'danger', 'Danger'],
  ])('a notice of the kind %s has its class and its title', (mark, kind, title) => {
    expect(doc(`> [!${mark}]\n> Words.`).content).toEqual([
      {
        kind: 'html',
        html: `<div class="callout callout--${kind}" role="note"><p class="callout-title">${title}</p><p>Words.</p>\n</div>`,
      },
    ])
  })

  test('a notice of another kind stops the build', () => {
    expect(() => doc('> [!TIP]\n> Words.')).toThrow('the kind TIP')
  })

  test('a link to another site opens in a tab of its own, and one of ours does not', () => {
    expect(doc('[a](https://x.dev/y) [b](/docs)').content).toEqual([
      {
        kind: 'html',
        html: '<p><a target="_blank" rel="noopener noreferrer" href="https://x.dev/y">a</a> <a href="/docs">b</a></p>',
      },
    ])
  })

  test('a table is in a box, which scrolls a wide one', () => {
    const [table] = doc('| a | b |\n|---|---|\n| 1 | 2 |').content
    expect(table?.kind === 'html' && table.html).toMatch(/^<div class="table-box"><table>[\s\S]*<\/table><\/div>$/)
  })

  test('a page with no title, or 2 headings of 1 name, stops the build', () => {
    expect(() => parseDoc('# T', '/docs/t')).toThrow('title')
    expect(() => doc('## A\n\n## A')).toThrow('the id a')
  })
})

const html = (block: Block): string =>
  block.kind === 'html' ? block.html : block.kind === 'steps' ? block.steps.flat().map(html).join('') : ''

test('every link between the docs goes to a page and a section that exist', async () => {
  const pages = await readDocs()
  const ids = new Map(
    pages.map((page) => [
      page.href,
      [
        ...page.content
          .map(html)
          .join('')
          .matchAll(/ id="([^"]+)"/g),
      ].map((m) => m[1]),
    ]),
  )
  const links = pages.flatMap((page) =>
    [
      ...page.content
        .map(html)
        .join('')
        .matchAll(/ href="([^"]+)"/g),
    ].map((match) => ({ from: page.href, to: match[1]! })),
  )
  expect(links.length).toBeGreaterThan(0)
  for (const { from, to } of links) {
    if (to === '/app' || to.startsWith('https://')) continue
    const [href, id] = to.split('#')
    const target = ids.get(href || from)
    expect(target, `${from} links to ${to}`).toBeDefined()
    if (id) expect(target).toContain(id)
  }
})
