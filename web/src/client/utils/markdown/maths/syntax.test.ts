import { expect, test } from 'bun:test'

import { parse } from '../parse/index.ts'
import { openingLines } from './syntax.ts'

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

test('a `$$` with no closing one stays text, and takes nothing with it', () => {
  expect(html('$$\n\n# After')).toBe('<p>$$</p>\n<h1>After</h1>')
  expect(html('$$ is the process id\n\n# After')).toBe('<p>$$ is the process id</p>\n<h1>After</h1>')
  // The closing one of another block does not count for a line with more on it.
  expect(html('$$ is the process id\n\n$$\nx\n$$')).toBe(`<p>$$ is the process id</p>\n${block('x')}`)
  expect(html('$$\nx\n$$\n\n$$\n\n# After')).toBe(`${block('x')}\n<p>$$</p>\n<h1>After</h1>`)
  // Nor one outside the quote.
  expect(html('> $$\n> a\n\n$$\nx\n$$')).toBe(`<blockquote>\n<p>$$\na</p>\n</blockquote>\n${block('x')}`)
  expect(html('> $$\n> y\n> $$')).toBe(`<blockquote>\n${block('y')}\n</blockquote>`)
  expect(html('- $$\n  y\n  $$')).toContain('language-math">y<')
  expect(html('$$\r\ny\r\n$$\r\n')).toBe(block('y'))
})

test('many unclosed ones cost no more than their length', () => {
  const started = performance.now()
  // 2000 quotes only: micromark itself is slow with more, `$$` or not.
  for (const source of ['> $$\n\n'.repeat(2000), '$$ a\n'.repeat(20_000)]) {
    expect(parse(source).html).not.toContain('<pre')
  }
  expect(performance.now() - started).toBeLessThan(3000)
})

test('the closing one is in the same container, and not in a block of code', () => {
  // A list item of its own, never closed: the `$$` after the list is another container's.
  expect(html('- $$\n  a\n\n$$\nx\n$$')).toBe(`<ul>\n<li>$$\na</li>\n</ul>\n${block('x')}`)
  expect(html('- $$\n- $$')).not.toContain('<pre')
  // Indented as code, it closes nothing.
  expect(html('$$\n\n    $$\n\n# After')).toContain('<h1>After</h1>')
  expect(html('$$\n\n```\n$$\n```\n\n# After')).toBe('<p>$$</p>\n<pre><code>$$\n</code></pre>\n<h1>After</h1>')
  expect(html('1. a\n\n   $$\n\n   x\n   $$')).toContain('<pre><code class="language-math">\nx</code></pre>')
})

test('the lines are read once, in lists, quotes and code too', () => {
  const units = ['$$ a\n', '- $$\n', '> $$\n\n', '```\n$$\n```\n', '- a\n  $$\n']
  for (const unit of units) {
    const source = unit.repeat(50_000)
    const started = performance.now()
    openingLines(source)
    expect(performance.now() - started).toBeLessThan(1000)
  }
})
