import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

/** A fragment of `html`, as the sanitizer gives one. */
function fragment(html: string): DocumentFragment {
  const template = new Window().document.createElement('template')
  template.innerHTML = html
  return template.content as unknown as DocumentFragment
}

const written = (root: DocumentFragment) => [...root.children].map((child) => child.outerHTML).join('')

import { hasShortcodes, replaceEmoji } from './index.ts'

test('names in text are replaced, not in code, and unknown ones stay', () => {
  const root = fragment('<p>:train: :nope: :constructor: <code>:train:</code></p>')
  replaceEmoji(root, { train: '🚆' })
  expect(written(root)).toBe('<p>🚆 :nope: :constructor: <code>:train:</code></p>')
})

test('the names are loaded only for a file that has one', () => {
  expect(hasShortcodes('a :+1: b')).toBe(true)
  expect(hasShortcodes('a: b, 10:30')).toBe(false)
})
