import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'

/** A fragment of `html`, as the sanitizer gives one. */
function fragment(html: string): DocumentFragment {
  const template = new Window().document.createElement('template')
  template.innerHTML = html
  return template.content as unknown as DocumentFragment
}

const written = (root: DocumentFragment) => [...root.children].map((child) => child.outerHTML).join('')

import { drawAlerts } from './index.ts'

const drawn = (html: string) => {
  const root = fragment(html)
  drawAlerts(root)
  return written(root)
}

test('a marker on its own line makes an alert', () => {
  expect(drawn('<blockquote><p>[!NOTE]\nText</p></blockquote>')).toBe(
    '<div class="md-alert md-alert-note"><p class="md-alert-title">Note</p><p>Text</p></div>',
  )
  expect(drawn('<blockquote><p>[!tip]</p><p>More</p></blockquote>')).toBe(
    '<div class="md-alert md-alert-note"><p class="md-alert-title">Tip</p><p>More</p></div>',
  )
})

test('an alert has the look of 1 of the 3 kinds, and the title that was written', () => {
  for (const [mark, look, title] of [
    ['NOTE', 'note', 'Note'],
    ['TIP', 'note', 'Tip'],
    ['IMPORTANT', 'note', 'Important'],
    ['WARNING', 'warning', 'Warning'],
    ['CAUTION', 'danger', 'Caution'],
    ['DANGER', 'danger', 'Danger'],
  ]) {
    expect(drawn(`<blockquote><p>[!${mark}]\nText</p></blockquote>`)).toBe(
      `<div class="md-alert md-alert-${look}"><p class="md-alert-title">${title}</p><p>Text</p></div>`,
    )
  }
})

test('anything else stays a quote', () => {
  for (const html of [
    '<blockquote><p>[!NOTE] Text</p></blockquote>',
    '<blockquote><p>[!NOTE]</p></blockquote>',
    '<blockquote><p>[!NOTE]<em>x</em></p></blockquote>',
    '<blockquote><p>[!OTHER]\nText</p></blockquote>',
    '<blockquote><blockquote><p>[!NOTE]\nText</p></blockquote></blockquote>',
  ]) {
    expect(drawn(html)).toBe(html)
  }
})
