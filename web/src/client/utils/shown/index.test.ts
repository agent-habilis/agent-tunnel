import { expect, test } from 'bun:test'

import { changedPaths, COMPARED_MAX_BYTES, Fingerprint, SHOWN_MAX_ENTRIES, ShownAnswers, type Shown } from './index.ts'

function printOf(status: number, ...chunks: string[]): string {
  const print = new Fingerprint(status)
  for (const chunk of chunks) print.add(new TextEncoder().encode(chunk))
  return String(print)
}

const shown = (print: string | null, file = true): Shown => ({ headers: [], print, file })

test('a fingerprint is of the bytes and the status, not of the chunks', () => {
  expect(printOf(200, 'ab', 'c')).toBe(printOf(200, 'abc'))
  expect(printOf(200, 'abc')).not.toBe(printOf(200, 'abd'))
  expect(printOf(200, 'abc')).not.toBe(printOf(200, 'acb'))
  expect(printOf(404, 'abc')).not.toBe(printOf(200, 'abc'))
})

test('an answer past the limit is too big to compare', () => {
  const print = new Fingerprint(200)
  print.add(new Uint8Array(COMPARED_MAX_BYTES))
  expect(print.tooBig).toBe(false)
  print.add(new Uint8Array(1))
  expect(print.tooBig).toBe(true)
})

test('only the files that the page used are compared', () => {
  const answers = new ShownAnswers()
  answers.set('/', shown('1'))
  answers.set('/other/', shown('2'))
  expect([...answers.toCompare([{ path: '/', byScript: false }]).keys()]).toEqual(['/'])
})

test('a file that a script fetched is compared, an API answer is not', () => {
  const answers = new ShownAnswers()
  answers.set('/notes.md', shown('1'))
  answers.set('/api/now', shown('2', false))
  const used = [
    { path: '/notes.md', byScript: true },
    { path: '/api/now', byScript: true },
  ]
  expect([...answers.toCompare(used).keys()]).toEqual(['/notes.md'])
})

test('the oldest answers go first', () => {
  const answers = new ShownAnswers()
  for (let i = 0; i <= SHOWN_MAX_ENTRIES; i++) answers.set(`/${i}`, shown('1'))
  const used = ['/0', '/1'].map((path) => ({ path, byScript: false }))
  expect([...answers.toCompare(used).keys()]).toEqual(['/1'])
})

test('a changed answer and a broken one are changes, an equal one is not', async () => {
  const before = new Map([
    ['/same', shown('1')],
    ['/edited', shown('1')],
    ['/broken', shown(null)],
  ])
  expect(await changedPaths(before, async (path) => (path === '/edited' ? '2' : '1'))).toEqual(['/edited', '/broken'])
})
