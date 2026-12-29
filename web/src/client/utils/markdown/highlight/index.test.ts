import { expect, test } from 'bun:test'
import { Window } from 'happy-dom'
import hljs from 'highlight.js/lib/common'

import { highlighted } from './index.ts'

const doc = new Window().document as unknown as Document

test('the spans and the exact text of the code', () => {
  const code = `const a = "<img onerror=x>" && 'b' // </span> &amp;\n`
  const holder = doc.createElement('code')
  holder.append(highlighted(hljs.highlight(code, { language: 'ts' }).value, doc))
  expect(holder.textContent).toBe(code)
  expect(holder.querySelector('img')).toBe(null)
  expect(holder.querySelector('.hljs-keyword')!.textContent).toBe('const')
})

test('nested spans', () => {
  const code = 'const f = `a ${b + 1}`'
  const holder = doc.createElement('code')
  holder.append(highlighted(hljs.highlight(code, { language: 'js' }).value, doc))
  expect(holder.textContent).toBe(code)
  expect(holder.querySelector('.hljs-string .hljs-subst')).not.toBe(null)
})
