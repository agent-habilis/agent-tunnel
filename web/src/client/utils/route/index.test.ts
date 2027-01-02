import { expect, test } from 'bun:test'

import {
  legacyPath,
  frameUrlFor,
  isShellOf,
  joinTarget,
  newFrameId,
  otherShare,
  shellLinkFor,
  shellPath,
  shellRoute,
  siteLocation,
  siteRequest,
  sitePath,
  fileName,
  pageBase,
} from './index.ts'

const HASH = 'Kq3zXv9a'
const FRAME = '1f2e3d4c'

test('a shell path gives its hash and the site path below it', () => {
  expect(shellRoute(`/share/${HASH}/`)).toEqual({ hash: HASH, path: '/' })
  expect(shellRoute(`/share/${HASH}`)).toEqual({ hash: HASH, path: '/' })
  expect(shellRoute(`/share/${HASH}/docs/a.html`)).toEqual({ hash: HASH, path: '/docs/a.html' })
})

test('a folder named site is an ordinary deep link', () => {
  expect(shellRoute(`/share/${HASH}/site/`)).toEqual({ hash: HASH, path: '/site/' })
  expect(siteRequest(new URL(`http://x/share/${HASH}/site/`))).toBeNull()
})

test('the share prefix alone and a frame URL are not shell paths', () => {
  expect(shellRoute('/share/')).toBeNull()
  expect(shellRoute('/')).toBeNull()
  expect(shellRoute(`/share/_site/${HASH}/`)).toBeNull()
})

test('a hash is base64url, with a letter first', () => {
  expect(shellRoute('/share/Ab-0_/')).toEqual({ hash: 'Ab-0_', path: '/' })
  expect(siteRequest(new URL(`http://x/share/_site/Ab-0_/${FRAME}/`))?.hash).toBe('Ab-0_')
  for (const hash of ['Ab+c', 'Ab=', 'Ab.c', '-Ab', '_Ab', '_site']) {
    expect(shellRoute(`/share/${hash}/`), hash).toBeNull()
    expect(siteRequest(new URL(`http://x/share/_site/${hash}/${FRAME}/`)), hash).toBeNull()
  }
})

test('a frame URL maps to the path below the site root, with its query', () => {
  expect(siteRequest(new URL(`http://x/share/_site/${HASH}/${FRAME}/css/a.css?v=2`))).toEqual({
    hash: HASH,
    frame: FRAME,
    path: '/css/a.css?v=2',
  })
  expect(siteRequest(new URL(`http://x/share/_site/${HASH}/${FRAME}`))?.path).toBe('/')
  expect(siteRequest(new URL(`http://x/share/_site/${HASH}/${FRAME}/`))?.path).toBe('/')
})

test('a URL outside the frame prefix is not a site request', () => {
  expect(siteRequest(new URL(`http://x/share/${HASH}/`))).toBeNull()
  expect(siteRequest(new URL('http://x/sw.js'))).toBeNull()
})

test('a frame URL needs its frame id', () => {
  expect(siteRequest(new URL(`http://x/share/_site/${HASH}/`))).toBeNull()
  expect(siteRequest(new URL(`http://x/share/_site/${HASH}/not-hex/`))).toBeNull()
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
  expect(shellLinkFor(new URL(`http://x/share/_site/${HASH}/${FRAME}/docs/?q=1#top`))).toBe(`/share/${HASH}/docs/?q=1#top`)
  expect(shellLinkFor(new URL(`http://x/share/_site/${HASH}/${FRAME}`))).toBe(`/share/${HASH}/`)
  expect(shellLinkFor(new URL('http://x/elsewhere'))).toBeNull()
})

test('the worker finds the shell of its hash, and only that one', () => {
  expect(isShellOf('http://localhost:3000/share/Abc/', 'Abc')).toBe(true)
  expect(isShellOf('http://localhost:3000/share/Abc/docs/a.html', 'Abc')).toBe(true)
  expect(isShellOf('http://localhost:3000/share/_site/Abc/', 'Abc')).toBe(false)
  expect(isShellOf('http://localhost:3000/share/Xyz/', 'Abc')).toBe(false)
})

test('a root-absolute location moves below the frame; any other stays', () => {
  const site = { hash: HASH, frame: FRAME }
  expect(siteLocation('/login?next=/', site)).toBe(`/share/_site/${HASH}/${FRAME}/login?next=/`)
  expect(siteLocation('docs/?x=1', site)).toBe('docs/?x=1')
  expect(siteLocation('//cdn.example/a.js', site)).toBe('//cdn.example/a.js')
  expect(siteLocation('https://example.com/', site)).toBe('https://example.com/')
})

test('a root-absolute request of the shared site goes below its frame', () => {
  const frameUrl = `http://x/share/_site/${HASH}/${FRAME}/blog/post.html`
  expect(frameUrlFor(new URL('http://x/api/users?page=2'), frameUrl)).toBe(
    `http://x/share/_site/${HASH}/${FRAME}/api/users?page=2`,
  )
  expect(frameUrlFor(new URL('http://x/'), frameUrl)).toBe(`http://x/share/_site/${HASH}/${FRAME}/`)
  // The app's own paths too: from inside the frame, `/dashboard` is the site's.
  expect(frameUrlFor(new URL('http://x/dashboard'), frameUrl)).toBe(`http://x/share/_site/${HASH}/${FRAME}/dashboard`)
})

test('a request from the web app itself, or to a frame URL, stays', () => {
  const frameUrl = `http://x/share/_site/${HASH}/${FRAME}/`
  expect(frameUrlFor(new URL('http://x/shell.js'), `http://x/share/${HASH}/`)).toBeNull()
  expect(frameUrlFor(new URL('http://x/home.js'), 'http://x/')).toBeNull()
  expect(frameUrlFor(new URL(`http://x/share/_site/${HASH}/${FRAME}/a.css`), frameUrl)).toBeNull()
  expect(frameUrlFor(new URL('http://x/api'), null)).toBeNull()
  expect(frameUrlFor(new URL('http://x/api'), '')).toBeNull()
  expect(frameUrlFor(new URL('http://x/api'), `http://other/share/_site/${HASH}/${FRAME}/`)).toBeNull()
})

test('a page of the shared site has its frame as its base', () => {
  const frame = `/share/_site/${HASH}/${FRAME}`
  expect(pageBase(`${frame}/`)).toBe(frame)
  expect(pageBase(frame)).toBe(frame)
  expect(pageBase(`${frame}/dashboard`)).toBe(frame)
  // Anywhere else, the root.
  for (const path of ['/', '/dashboard', `/share/${HASH}/`, '/share/_site/']) expect(pageBase(path)).toBe('')
})

test('the first layout, under /app/, maps to this one', () => {
  expect(legacyPath('/app/')).toBe('/app')
  expect(legacyPath('/app/share')).toBe('/app')
  expect(legacyPath('/app/share/')).toBe('/app')
  expect(legacyPath('/app')).toBeNull()
  expect(legacyPath(`/app/${HASH}/docs/a.html`)).toBe(`/share/${HASH}/docs/a.html`)
  expect(legacyPath(`/app/_site/${HASH}/${FRAME}/x`)).toBe(`/share/_site/${HASH}/${FRAME}/x`)
  expect(legacyPath('/')).toBeNull()
  expect(legacyPath('/application')).toBeNull()
  expect(legacyPath(`/share/${HASH}/`)).toBeNull()
})

/** As long as a ticket, and none. */
const TICKET = `A${'bC-d_3'.repeat(9)}`

test('a share link of any host, or its hash alone, opens on this site', () => {
  for (const [text, path] of [
    [TICKET, `/share/${TICKET}/`],
    [`  ${TICKET}\n`, `/share/${TICKET}/`],
    [`https://agent-tunnel.net/share/${TICKET}/`, `/share/${TICKET}/`],
    [`https://agent-tunnel.net/share/${TICKET}`, `/share/${TICKET}/`],
    [`http://localhost:3000/share/${TICKET}/docs/a.html?q=1#top`, `/share/${TICKET}/docs/a.html?q=1#top`],
    [`https://evil.example/share/${TICKET}/`, `/share/${TICKET}/`],
    [`https://evil.example/share/${TICKET}?q=1`, `/share/${TICKET}/?q=1`],
    [`agent-tunnel.net/share/${TICKET}/docs/`, `/share/${TICKET}/docs/`],
    [`/share/${TICKET}/docs/`, `/share/${TICKET}/docs/`],
    // The links of the first layout, and the address of a frame.
    [`https://agent-tunnel.net/app/${TICKET}/docs/`, `/share/${TICKET}/docs/`],
    [`https://agent-tunnel.net/share/_site/${TICKET}/${FRAME}/docs/?q=1`, `/share/${TICKET}/docs/?q=1`],
  ] as const) {
    expect(joinTarget(text), text).toEqual({ path })
  }
})

test('a text that is no share link says why', () => {
  expect(joinTarget('  ')).toEqual({ error: 'empty' })
  expect(joinTarget(`pipe_${TICKET}`)).toEqual({ error: 'pipe' })
  expect(joinTarget(`https://agent-tunnel.net/share/pipe_${TICKET}/`)).toEqual({ error: 'pipe' })
  for (const text of [
    'hello',
    'hello world',
    TICKET.slice(0, 40),
    `https://agent-tunnel.net/share/${TICKET.slice(0, 40)}/`,
    'https://agent-tunnel.net/',
    'https://agent-tunnel.net/share/',
    `https://example.com/other/${TICKET}`,
    `javascript:alert(1)//share/${TICKET}/`,
    `ftp://agent-tunnel.net/share/${TICKET}/`,
    'https://',
  ]) {
    expect(joinTarget(text), text).toEqual({ error: 'unknown' })
  }
})

test('the name of a file from its path', () => {
  expect(fileName('/a/caf%C3%A9.md?x=/y')).toBe('café.md')
  expect(fileName('/100%.md')).toBe('100%.md')
  expect(fileName('/a/')).toBe('')
})

/** As long as a real one. */
const INNER = `A${'b'.repeat(51)}`

test('a link of another share, in a page of a share, is its shell path', () => {
  for (const url of [
    `http://x/share/${INNER}/`,
    // As the frame has it, and below one more share.
    `http://x/share/_site/${HASH}/${FRAME}/share/${INNER}/`,
    `http://x/share/_site/${HASH}/${FRAME}/share/_site/${HASH}/${FRAME}/share/${INNER}/`,
    // The address of its frame.
    `http://x/share/_site/${HASH}/${FRAME}/share/_site/${INNER}/${FRAME}/`,
  ])
    expect(otherShare(new URL(url), 'http://x'), url).toBe(`/share/${INNER}/`)
  expect(otherShare(new URL(`http://x/share/${INNER}`), 'http://x')).toBe(`/share/${INNER}/`)
  expect(otherShare(new URL(`http://x/share/_site/${HASH}/${FRAME}/share/${INNER}/a/b.md?c=d#e`), 'http://x')).toBe(
    `/share/${INNER}/a/b.md?c=d#e`,
  )
})

test('no other address is the link of another share', () => {
  for (const url of [
    `http://y/share/${INNER}/`,
    `https://x/share/${INNER}/`,
    `javascript:location='/share/${INNER}/'`,
    `data:text/html,/share/${INNER}/`,
    'http://x/share/',
    // A page of the shared site itself.
    'http://x/share/photos/',
    `http://x/share/_site/${HASH}/${FRAME}/share/photos/`,
    `http://x/share/_site/${INNER}/${FRAME}/docs/`,
    `http://x/docs/share/${INNER}/`,
    `http://x//y/share/${INNER}/`,
    `http://x/share/${INNER}%2F..%2F/`,
    `http://x/share/pipe_${INNER}/`,
    `http://x/?/share/${INNER}/`,
  ])
    expect(otherShare(new URL(url), 'http://x'), url).toBeNull()
})
