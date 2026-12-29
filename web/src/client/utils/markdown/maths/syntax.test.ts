import { expect, test } from 'bun:test'

import { parse } from '../parse/index.ts'

const html = (source: string) => parse(source).html.trim()
const inline = (tex: string) => `<code class="language-math-inline">${tex}</code>`
const display = (tex: string) => `<code class="language-math-display">${tex}</code>`
const block = (tex: string) => `<pre><code class="language-math">${tex}</code></pre>`

test('the forms GitHub reads', () => {
  expect(html('a $x_1 + y_2$ b')).toBe(`<p>a ${inline('x_1 + y_2')} b</p>`)
  expect(html('a $`x < y`$ b')).toBe(`<p>a ${inline('x &lt; y')} b</p>`)
  expect(html('a $$x^2$$ b')).toBe(`<p>a ${display('x^2')} b</p>`)
  expect(html('$$\nx\n+ y\n- z\n$$\n\nafter')).toBe(`${block('x\n+ y\n- z')}\n<p>after</p>`)
  expect(html('```math\nx^2\n```')).toBe('<pre><code class="language-math">x^2\n</code></pre>')
  expect(html('> a $x\n> y$ b')).toBe(`<blockquote>\n<p>a ${inline('x\ny')} b</p>\n</blockquote>`)
  expect(html('$a$, ($b$) and $\\$ 5$.')).toBe(`<p>${inline('a')}, (${inline('b')}) and ${inline('\\$ 5')}.</p>`)
})

test('prices and other dollars stay text', () => {
  for (const text of ['$5 and $10', 'from $5-$10 now', 'a $ b $ c', 'costs $5, or so', '\\$x\\$', '$x $', 'US$ and A$']) {
    expect(html(text)).not.toContain('<code')
  }
  expect(html('`$x$` and **$5** or $10')).toBe('<p><code>$x$</code> and <strong>$5</strong> or $10</p>')
})

test('a price before a formula leaves the formula', () => {
  expect(html('$5 for $n$ of them')).toBe(`<p>$5 for ${inline('n')} of them</p>`)
})

test('a formula in a line is no longer than the page draws', () => {
  expect(html(`$${'x'.repeat(1900)}$`)).toContain('<code')
  expect(html(`$${'x'.repeat(2100)}$`)).not.toContain('<code')
})
