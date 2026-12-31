import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

import { rewriteLinks, splitSrcset } from './index.ts'

const FILE = new URL('https://tunnel.test/share/_site/AbC/0123/docs/a.md')
const SITE = 'https://tunnel.test/share/_site/AbC/0123'

function rewritten(html: string): HTMLElement {
  const root = new Window().document.createElement('div')
  root.innerHTML = html
  rewriteLinks(root as unknown as ParentNode, FILE)
  return root as unknown as HTMLElement
}

const attribute = (html: string, name: string) => rewritten(html).firstElementChild!.getAttribute(name)

test('relative and root links resolve inside the share', () => {
  expect(attribute('<a href="b.md">', 'href')).toBe(`${SITE}/docs/b.md`)
  expect(attribute('<a href="../c.md#x">', 'href')).toBe(`${SITE}/c.md#x`)
  expect(attribute('<a href="/d.md">', 'href')).toBe(`${SITE}/d.md`)
  expect(attribute('<a href="#part">', 'href')).toBe('#part')
})

test('an outside link opens apart and sends no referrer', () => {
  const link = rewritten('<a href="https://example.org/" target="_top">').firstElementChild!
  expect(link.getAttribute('target')).toBe('_blank')
  expect(link.getAttribute('rel')).toBe('noopener noreferrer')
})

test('a scheme that runs script, and a climb out of the share, lose their address', () => {
  expect(attribute('<a href="javascript:alert(1)">', 'href')).toBe(null)
  expect(attribute('<a href="JaVaScRiPt:alert(1)">', 'href')).toBe(null)
  expect(attribute('<a href="data:text/html,x">', 'href')).toBe(null)
  expect(attribute('<a href="../../../../dashboard">', 'href')).toBe(null)
  expect(attribute('<img src="javascript:alert(1)">', 'src')).toBe(null)
})

test('a source set splits as HTML splits it', () => {
  expect(splitSrcset('a.png 1x, b.png 2x')).toEqual([
    { address: 'a.png', descriptor: '1x' },
    { address: 'b.png', descriptor: '2x' },
  ])
  expect(splitSrcset('data:image/png;base64,AAA 1x,c.png?a=1,2')).toEqual([
    { address: 'data:image/png;base64,AAA', descriptor: '1x' },
    { address: 'c.png?a=1,2', descriptor: '' },
  ])
  expect(splitSrcset(' , a, b 100w,')).toEqual([
    { address: 'a', descriptor: '' },
    { address: 'b', descriptor: '100w' },
  ])
})

test('images resolve and send no referrer, in srcset too', () => {
  const image = rewritten('<img src="p.png" srcset="p.png 1x, ../q.png 2x">').firstElementChild!
  expect(image.getAttribute('referrerpolicy')).toBe('no-referrer')
  expect(image.getAttribute('src')).toBe(`${SITE}/docs/p.png`)
  expect(image.getAttribute('srcset')).toBe(`${SITE}/docs/p.png 1x, ${SITE}/q.png 2x`)
  expect(attribute('<source srcset="javascript:x 1x">', 'srcset')).toBe(null)
})

test('a srcset splits on ASCII white space only, as HTML splits it', () => {
  expect(splitSrcset('a\u00a0b.png 1x,\tc.png\n2x')).toEqual([
    { address: 'a\u00a0b.png', descriptor: '1x' },
    { address: 'c.png', descriptor: '2x' },
  ])
})
