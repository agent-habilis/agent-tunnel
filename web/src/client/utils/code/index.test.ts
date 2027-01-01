import { expect, test } from 'bun:test'

import { contentType } from '../mime.ts'
import { MODE_HEADER } from '../site/index.ts'
import { codeAsText, isCodeName, isPlainText, looksLikeText } from './index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

/** 3 packets of a video `.ts`, with no NUL: the mark of each packet alone tells it. */
const VIDEO = new Uint8Array(3 * 188).fill(0xff)
for (const at of [0, 188, 376]) VIDEO[at] = 0x47

/** An answer of a shared folder for the file `name`, in `chunks`. */
function answer(name: string, chunks: Uint8Array<ArrayBuffer>[], more: Record<string, string> = {}, status = 200): Response {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  return new Response(body, { status, headers: { 'content-type': contentType(name), [MODE_HEADER]: 'live', ...more } })
}

test('code and config files are known by their ending, or by their whole name', () => {
  const endings =
    'js mjs cjs css rs py ts mts cts tsx jsx go java kt swift c h cc cpp hpp rb php sh bash zsh sql toml yaml yml ini ' +
    'conf cfg lock diff patch cs lua scss less vue svelte jsonc gradle properties'
  for (const ending of endings.split(' ')) expect(isCodeName(`a.${ending}`), ending).toBe(true)
  const names = 'LICENSE LICENCE COPYING NOTICE AUTHORS README CHANGELOG Makefile Dockerfile Justfile Gemfile Rakefile Procfile'
  for (const name of names.split(' ')) expect(isCodeName(name), name).toBe(true)
  expect(isCodeName('MAIN.RS')).toBe(true)
  expect(isCodeName('makefile')).toBe(true)
  for (const name of ['a.html', 'a.svg', 'a.zip', 'a.bin', 'a.pdf', 'a.mp4', 'rs', 'license.zip', '.ts', '.env', '']) {
    expect(isCodeName(name), name).toBe(false)
  }
})

test('text has no NUL, and not the packets of a video', () => {
  expect(looksLikeText(bytes('fn main() {} // é'))).toBe(true)
  expect(looksLikeText(bytes(''))).toBe(true)
  expect(looksLikeText(bytes('G'.repeat(10)))).toBe(true)
  expect(looksLikeText(new Uint8Array([0x61, 0, 0x62]))).toBe(false)
  expect(looksLikeText(VIDEO)).toBe(false)
})

test('a code file of a folder is plain text, whole, and never sniffed', async () => {
  for (const name of ['main.go', 'app.ts', 'Makefile', 'lib.js', 's.css']) {
    const long = bytes('x'.repeat(5000))
    const shown = await codeAsText(name, answer(name, [bytes('<b>é</b>'), long, long]))
    expect(shown.headers.get('content-type'), name).toBe('text/plain; charset=utf-8')
    expect(shown.headers.get('x-content-type-options'), name).toBe('nosniff')
    expect(isPlainText(shown)).toBe(true)
    expect(await shown.text()).toBe(`<b>é</b>${'x'.repeat(10_000)}`)
  }
  expect(await (await codeAsText('empty.go', answer('empty.go', []))).text()).toBe('')
})

test('a file that is not text stays as it came, every byte of it', async () => {
  // The marks come in 2 chunks.
  const saved = await codeAsText('clip.ts', answer('clip.ts', [VIDEO.slice(0, 100), VIDEO.slice(100)]))
  expect(saved.headers.get('content-type')).toBe('application/octet-stream')
  expect(saved.headers.has('x-content-type-options')).toBe(false)
  expect(isPlainText(saved)).toBe(false)
  expect(new Uint8Array(await saved.arrayBuffer())).toEqual(VIDEO)
})

test('a server behind port, a part, a download and other files are left alone', async () => {
  const port = new Response('a', { headers: { 'content-type': 'application/octet-stream' } })
  expect(await codeAsText('main.go', port)).toBe(port)
  const part = answer('main.go', [bytes('a')], {}, 206)
  expect(await codeAsText('main.go', part)).toBe(part)
  const download = answer('main.go', [bytes('a')], { 'content-disposition': 'attachment' })
  expect(await codeAsText('main.go', download)).toBe(download)
  const zip = answer('a.zip', [bytes('a')])
  expect(await codeAsText('a.zip', zip)).toBe(zip)
})

test('a cancel reaches the tunnel', async () => {
  let cancelled = false
  const body = new ReadableStream({
    pull: (controller) => controller.enqueue(bytes('x'.repeat(5000))),
    cancel() {
      cancelled = true
    },
  })
  const shown = await codeAsText('a.go', new Response(body, { headers: { [MODE_HEADER]: 'live' } }))
  await shown.body!.cancel()
  expect(cancelled).toBe(true)
})
