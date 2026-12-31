import { expect, test } from 'bun:test'
import { PARSER_VERSION, parseApart, type Parser } from './index.ts'

function fake(answer?: (parser: Parser, source: string) => void) {
  const made = { terminated: 0, parser: null as unknown as Parser }
  const spawn = () =>
    (made.parser = {
      onmessage: null,
      onerror: null,
      postMessage: (source: string) => queueMicrotask(() => answer?.(made.parser, source)),
      terminate: () => void made.terminated++,
    })
  return { made, spawn }
}

const never = new AbortController().signal

test('the answer of the worker, which ends with it', async () => {
  const { made, spawn } = fake((parser, source) =>
    parser.onmessage!({ data: { version: PARSER_VERSION, html: source, frontMatter: null } } as never),
  )
  expect(await parseApart('a', spawn, never)).toEqual({ html: 'a', frontMatter: null })
  expect(made.terminated).toBe(1)
})

test('past the limit the worker is ended', async () => {
  const { made, spawn } = fake()
  expect(await parseApart('a', spawn, never, 10)).toBe('slow')
  expect(made.terminated).toBe(1)
})

test('a cancel ends the worker at once', async () => {
  const { made, spawn } = fake()
  const stop = new AbortController()
  const result = parseApart('a', spawn, stop.signal, 60_000)
  stop.abort()
  expect(made.terminated).toBe(1)
  expect(await result).toBe('cancelled')
  expect(await parseApart('a', spawn, stop.signal)).toBe('cancelled')
})

test('a worker that does not start, or breaks', async () => {
  const refused = () => {
    throw new Error('refused')
  }
  expect(await parseApart('a', refused, never)).toBe('failed')
  const { made, spawn } = fake((parser) => parser.onerror!({ message: 'broken' } as never))
  expect(await parseApart('a', spawn, never)).toBe('failed')
  expect(made.terminated).toBe(1)
})

test('a parser of another build is not believed', async () => {
  for (const data of [
    { html: 'a', frontMatter: null },
    { version: PARSER_VERSION + 1, html: 'a', frontMatter: null },
    { version: PARSER_VERSION, html: 1, frontMatter: null },
    { version: PARSER_VERSION },
    null,
  ]) {
    const { spawn } = fake((parser) => parser.onmessage!({ data } as never))
    expect(await parseApart('a', spawn, never)).toBe('failed')
  }
  const { spawn } = fake((parser) => parser.onmessage!({ data: { version: PARSER_VERSION, heavy: true } } as never))
  expect(await parseApart('a', spawn, never)).toBe('heavy')
})
