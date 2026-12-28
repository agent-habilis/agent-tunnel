import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

/** A fragment of `html`, as the sanitizer gives one. */
function fragment(html: string): DocumentFragment {
  const template = new Window().document.createElement('template')
  template.innerHTML = html
  return template.content as unknown as DocumentFragment
}

import { addHeadingAnchors } from './index.ts'

const ids = (html: string) => {
  const root = fragment(html)
  addHeadingAnchors(root)
  return [...root.querySelectorAll('h1, h2')].map((heading) => heading.id)
}

test('ids as GitHub makes them, duplicates numbered', () => {
  expect(ids("<h1>What's new in 2.x?</h1><h2>Repeated</h2><h2>Repeated</h2>")).toEqual([
    'user-content-whats-new-in-2x',
    'user-content-repeated',
    'user-content-repeated-1',
  ])
})

test('each heading links to itself and keeps its text', () => {
  const root = fragment('<h2>A part</h2>')
  addHeadingAnchors(root)
  expect(root.querySelector('a')!.getAttribute('href')).toBe('#a-part')
  expect(root.querySelector('h2')!.textContent).toBe('A part')
})
