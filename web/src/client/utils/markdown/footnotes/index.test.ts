import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

/** A fragment of `html`, as the sanitizer gives one. */
function fragment(html: string): DocumentFragment {
  const template = new Window().document.createElement('template')
  template.innerHTML = html
  return template.content as unknown as DocumentFragment
}

import { fixFootnotes } from './index.ts'

test('the arrow back is drawn as text', () => {
  const root = fragment('<section class="footnotes"><a href="#fnref-1">↩</a></section>')
  fixFootnotes(root)
  expect(root.querySelector('a')!.textContent).toBe('↩\uFE0E')
})
