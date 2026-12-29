import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

/** A fragment of `html`, as the sanitizer gives one. */
function fragment(html: string): DocumentFragment {
  const template = new Window().document.createElement('template')
  template.innerHTML = html
  return template.content as unknown as DocumentFragment
}

const written = (root: DocumentFragment) => [...root.children].map((child) => child.outerHTML).join('')

import { useDarkImages } from './index.ts'

test('images for dark pages show, those for light ones do not', () => {
  const root = fragment(
    '<picture><source media="(prefers-color-scheme: light)" srcset="l"><source media="(prefers-color-scheme: dark)" srcset="d"><img src="a"></picture><img src="x#gh-light-mode-only"><img src="y#gh-dark-mode-only">',
  )
  useDarkImages(root)
  expect(written(root)).toBe('<picture><source srcset="d"><img src="a"></picture><img src="y#gh-dark-mode-only">')
})

test('a source with more than the scheme in its media applies as it would on a dark page', () => {
  const dark = '(min-width: 0px)'
  const light = '(max-width: 0px)'
  const media = (value: string) => {
    const root = fragment(`<picture><source media="${value}" srcset="s"></picture>`)
    useDarkImages(root)
    const source = root.querySelector('source')
    return source ? source.getAttribute('media') : 'gone'
  }
  expect(media('not (prefers-color-scheme: light)')).toBe(`not ${light}`)
  expect(media('(prefers-color-scheme: light), (min-width: 1px)')).toBe(`${light}, (min-width: 1px)`)
  expect(media('(prefers-color-scheme: dark) and (min-width: 1px)')).toBe(`${dark} and (min-width: 1px)`)
  expect(media('not all and (prefers-color-scheme:DARK)')).toBe(`not all and ${dark}`)
})
