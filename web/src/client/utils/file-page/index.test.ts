import { expect, test } from 'bun:test'

import { FALLBACK_HASH, FALLBACK_SCRIPT } from '../markdown/assets/index.ts'
import { imagePage, pageKind, textPage } from './index.ts'

test('images and text get a page; other files open as they are', () => {
  expect(pageKind('image/jpeg')).toBe('image')
  expect(pageKind('image/svg+xml')).toBe('image')
  expect(pageKind('image/bmp')).toBe('image')
  // Not every browser draws these: they open as the file itself.
  expect(pageKind('image/tiff')).toBeNull()
  expect(pageKind('image/heic')).toBeNull()
  expect(pageKind('text/plain; charset=utf-8')).toBe('text')
  expect(pageKind('application/json')).toBe('text')
  expect(pageKind('text/csv; charset=utf-8')).toBe('text')
  expect(pageKind('text/html; charset=utf-8')).toBeNull()
  expect(pageKind('application/pdf')).toBeNull()
  expect(pageKind('video/mp4')).toBeNull()
  expect(pageKind(null)).toBeNull()
})

test('a page is dark from its first byte', () => {
  for (const html of [imagePage('a.jpg', 'a.jpg'), textPage('a.txt', 'text/plain', 'hi')]) {
    expect(html).toContain('<meta name="color-scheme" content="dark">')
    expect(html).toContain('background: rgb(0 0 0)')
  }
})

test('an image page shows the file by its URL, escaped', () => {
  const html = imagePage('a "b" <c>.jpg', 'a%20%22b%22%20%3Cc%3E.jpg')
  expect(html).toContain('<img src="a%20%22b%22%20%3Cc%3E.jpg" alt="a &#34;b&#34; &#60;c&#62;.jpg">')
  expect(html).toContain('<title>a &#34;b&#34; &#60;c&#62;.jpg</title>')
})

test('text is escaped, and JSON that parses is indented', () => {
  expect(textPage('a.txt', 'text/plain', '<script>x</script>')).toContain('<pre>&#60;script&#62;x&#60;/script&#62;</pre>')
  expect(textPage('d.json', 'application/json', '{"a":[1,2]}')).toContain('<pre>{\n  &#34;a&#34;: [\n    1,\n    2\n  ]\n}</pre>')
  expect(textPage('d.json', 'application/json', '{bad')).toContain('<pre>{bad</pre>')
})

test('the hash that lets a file page run its own script is that of the script', () => {
  expect(FALLBACK_HASH).toBe(`sha256-${new Bun.CryptoHasher('sha256').update(FALLBACK_SCRIPT).digest('base64')}`)
})
