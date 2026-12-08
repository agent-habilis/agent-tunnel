import { expect, test } from 'bun:test'

import { isShellOf, newFrameId, shellLinkFor, shellPath, shellRoute, siteRequest, sitePath } from './route.ts'

const HASH = 'Kq3zXv9a'
const FRAME = '1f2e3d4c'

test('a shell path gives its hash and the site path below it', () => {
  expect(shellRoute(`/app/${HASH}/`)).toEqual({ hash: HASH, path: '/' })
  expect(shellRoute(`/app/${HASH}`)).toEqual({ hash: HASH, path: '/' })
  expect(shellRoute(`/app/${HASH}/docs/a.html`)).toEqual({ hash: HASH, path: '/docs/a.html' })
})

test('a folder named site is an ordinary deep link', () => {
  expect(shellRoute(`/app/${HASH}/site/`)).toEqual({ hash: HASH, path: '/site/' })
  expect(siteRequest(new URL(`http://x/app/${HASH}/site/`))).toBeNull()
})

test('the home page and a frame URL are not shell paths', () => {
  expect(shellRoute('/app/')).toBeNull()
  expect(shellRoute(`/app/_site/${HASH}/`)).toBeNull()
})

test('a hash with a non-Base58 character is refused', () => {
  expect(shellRoute('/app/abc0/')).toBeNull()
  expect(siteRequest(new URL(`http://x/app/_site/a-b/${FRAME}/`))).toBeNull()
})

test('a frame URL maps to the path below the site root, with its query', () => {
  expect(siteRequest(new URL(`http://x/app/_site/${HASH}/${FRAME}/css/a.css?v=2`))).toEqual({
    hash: HASH,
    frame: FRAME,
    path: '/css/a.css?v=2',
  })
  expect(siteRequest(new URL(`http://x/app/_site/${HASH}/${FRAME}`))?.path).toBe('/')
  expect(siteRequest(new URL(`http://x/app/_site/${HASH}/${FRAME}/`))?.path).toBe('/')
})

test('a URL outside the frame prefix is not a site request', () => {
  expect(siteRequest(new URL(`http://x/app/${HASH}/`))).toBeNull()
  expect(siteRequest(new URL('http://x/sw.js'))).toBeNull()
})

test('a frame URL needs its frame id', () => {
  expect(siteRequest(new URL(`http://x/app/_site/${HASH}/`))).toBeNull()
  expect(siteRequest(new URL(`http://x/app/_site/${HASH}/not-hex/`))).toBeNull()
})

test('a new frame id is hex, and 2 are not the same', () => {
  const id = newFrameId()
  expect(id).toMatch(/^[0-9a-f]{16}$/)
  expect(newFrameId()).not.toBe(id)
})

test('the builders and the parsers agree', () => {
  expect(shellRoute(shellPath(HASH, '/docs/'))).toEqual({ hash: HASH, path: '/docs/' })
  expect(siteRequest(new URL(`http://x${sitePath(HASH, FRAME, '/docs/?q=1')}`))).toEqual({
    hash: HASH,
    frame: FRAME,
    path: '/docs/?q=1',
  })
})

test('a frame location gives the shell link to share, with query and fragment', () => {
  expect(shellLinkFor(new URL(`http://x/app/_site/${HASH}/${FRAME}/docs/?q=1#top`))).toBe(`/app/${HASH}/docs/?q=1#top`)
  expect(shellLinkFor(new URL(`http://x/app/_site/${HASH}/${FRAME}`))).toBe(`/app/${HASH}/`)
  expect(shellLinkFor(new URL('http://x/elsewhere'))).toBeNull()
})

test('the worker finds the shell of its hash, and only that one', () => {
  expect(isShellOf('http://localhost:3000/app/Abc/', 'Abc')).toBe(true)
  expect(isShellOf('http://localhost:3000/app/Abc/docs/a.html', 'Abc')).toBe(true)
  expect(isShellOf('http://localhost:3000/app/_site/Abc/', 'Abc')).toBe(false)
  expect(isShellOf('http://localhost:3000/app/Xyz/', 'Abc')).toBe(false)
})
