import { describe, expect, test } from 'bun:test'

import { contentType, opensInOwnTab } from '../mime.ts'
import { answer, LISTING_QUERY, MODE_HEADER, type Reply } from './index.ts'
import { filesSource, liveSource, pickedEntries, snapshotSource, type DirectoryHandle } from '../sources.ts'

const file = (name: string, text: string) => new File([text], name)

const site = () =>
  snapshotSource([
    { path: 'index.html', file: file('index.html', '<h1>home</h1>') },
    { path: 'docs/index.html', file: file('index.html', 'docs') },
    { path: 'a b.css', file: file('a b.css', 'body{}') },
    { path: 'empty/.keep', file: file('.keep', '') },
  ])

const header = (reply: Reply, name: string) => reply.headers.find(([key]) => key === name)?.[1]
const text = (reply: Reply) => new Response(reply.body).text()

test('the root serves index.html', async () => {
  const reply = await answer(site(), 'GET', '/')
  expect(reply.status).toBe(200)
  expect(await text(reply)).toBe('<h1>home</h1>')
  expect(header(reply, 'content-type')).toBe('text/html; charset=utf-8')
  expect(header(reply, 'content-length')).toBe('13')
})

test('a percent-encoded name is decoded, and the query is ignored', async () => {
  const reply = await answer(site(), 'GET', '/a%20b.css?v=1')
  expect(reply.status).toBe(200)
  expect(await text(reply)).toBe('body{}')
})

test('a folder without its slash redirects, with its query', async () => {
  const reply = await answer(site(), 'GET', '/docs?x=1')
  expect(reply.status).toBe(301)
  expect(header(reply, 'location')).toBe('docs/?x=1')
})

test('a folder with its slash serves its index', async () => {
  expect(await text(await answer(site(), 'GET', '/docs/'))).toBe('docs')
})

test('a folder with no index lists its entries, without hidden names', async () => {
  const empty = await answer(site(), 'GET', '/empty/')
  expect(empty.status).toBe(200)
  expect(header(empty, 'content-type')).toBe('text/html; charset=utf-8')
  const html = await text(empty)
  expect(html).toContain('<h1>Index of /empty/</h1>')
  expect(html).toContain('Parent Directory')
  expect(html).not.toContain('.keep')
  expect(header(empty, 'content-length')).toBe(String(new TextEncoder().encode(html).length))
})

test('a listing shows the decoded folder path', async () => {
  const source = snapshotSource([{ path: 'my docs/a.txt', file: file('a.txt', 'a') }])
  const html = await text(await answer(source, 'GET', '/my%20docs/'))
  expect(html).toContain('<h1>Index of /my docs/</h1>')
  expect(html).toContain(
    '<a href="a.txt" target="_blank" rel="noopener"><span class="i i-file"></span><span class="name">a.txt</span>',
  )
})

test('HEAD of a listing has the headers and no body', async () => {
  const reply = await answer(site(), 'HEAD', '/empty/')
  expect(reply.status).toBe(200)
  expect(Number(header(reply, 'content-length'))).toBeGreaterThan(0)
  expect(reply.body).toBeNull()
})

test('a snapshot lists files and subfolders with their sizes', async () => {
  const source = snapshotSource([
    { path: 'files/a.txt', file: new File(['12345'], 'a.txt', { lastModified: 0 }) },
    { path: 'files/sub/b.txt', file: file('b.txt', 'b') },
  ])
  expect(await source.list(['files'])).toEqual([
    { name: 'a.txt', dir: false, size: 5, modified: 0 },
    { name: 'sub', dir: true, size: 0, modified: null },
  ])
  expect(await source.list(['nope'])).toBeNull()
  expect(await source.list(['files', 'a.txt'])).toBeNull()
})

test('a missing file is 404', async () => {
  expect((await answer(site(), 'GET', '/nope.js')).status).toBe(404)
})

test('a path that leaves the root is refused', async () => {
  for (const path of ['/../etc/passwd', '/docs/../../x', '/%2e%2e/x', '/a%5c..%5cb', '/%E0%A4%A']) {
    expect((await answer(site(), 'GET', path)).status, path).toBe(400)
  }
})

test('HEAD has the headers and no body', async () => {
  const reply = await answer(site(), 'HEAD', '/')
  expect(reply.status).toBe(200)
  expect(header(reply, 'content-length')).toBe('13')
  expect(reply.body).toBeNull()
})

test('POST is 405 with an allow header', async () => {
  const reply = await answer(site(), 'POST', '/')
  expect(reply.status).toBe(405)
  expect(header(reply, 'allow')).toBe('GET, HEAD')
})

test('a folder pick drops the picked folder name', () => {
  const picked = Object.defineProperty(file('a.css', ''), 'webkitRelativePath', { value: 'my-site/css/a.css' })
  expect(pickedEntries([picked])[0]!.path).toBe('css/a.css')
})

test('a snapshot skips a picked path with a parent component', async () => {
  const source = snapshotSource([{ path: '../x.txt', file: file('x.txt', 'x') }])
  expect(await source.resolve(['x.txt'])).toBeNull()
})

test('a file share of 1 file lists it at the root, and serves it at its name only', async () => {
  const source = filesSource([file('page.html', '<p>hi</p>')])
  const root = await answer(source, 'GET', '/')
  expect(root.status).toBe(200)
  expect(header(root, 'content-type')).toBe('text/html; charset=utf-8')
  expect(await text(root)).toContain('<span class="name">page.html</span>')
  const page = await answer(source, 'GET', '/page.html')
  expect(await text(page)).toBe('<p>hi</p>')
  expect(header(page, 'content-type')).toBe(contentType('page.html'))
  expect((await answer(source, 'GET', '/style.css')).status).toBe(404)
  expect((await answer(source, 'GET', '/page.html/deep')).status).toBe(404)
})

test('a file share of many files lists them all, and serves each at its name', async () => {
  const source = filesSource([file('report.pdf', '%PDF'), file('photo.png', 'png'), file('notes.txt', 'hi')])
  const root = await text(await answer(source, 'GET', '/'))
  for (const name of ['report.pdf', 'photo.png', 'notes.txt'])
    expect(root).toContain(
      `<a href="${name}" target="_blank" rel="noopener"><span class="i i-file"></span><span class="name">${name}</span>`,
    )
  expect(root).not.toContain('Parent Directory')
  const pdf = await answer(source, 'GET', '/report.pdf')
  expect(await text(pdf)).toBe('%PDF')
  expect(header(pdf, 'content-type')).toBe('application/pdf')
  expect(await text(await answer(source, 'GET', '/notes.txt'))).toBe('hi')
  expect((await answer(source, 'GET', '/other.pdf')).status).toBe(404)
})

test('a picked index.html is 1 more row of a file share, not its root', async () => {
  const source = filesSource([file('index.html', '<h1>home</h1>'), file('a.css', 'body{}')])
  const root = await text(await answer(source, 'GET', '/'))
  expect(root).toContain('<span class="name">index.html</span>')
  expect(root).toContain('<span class="name">a.css</span>')
  expect(await text(await answer(source, 'GET', '/index.html'))).toBe('<h1>home</h1>')
})

test('the listing of a file share says the mode, and shows each row as a folder does', async () => {
  const dated = (name: string) => new File(['%PDF'], name, { lastModified: Date.UTC(2025, 11, 7, 10, 0) })
  const row = '<span class="name">report.pdf</span><span class="modified">2025-12-07 10:00</span><span class="size">1.0K</span>'
  const live = await answer(filesSource([{ name: 'report.pdf', getFile: async () => dated('report.pdf') }]), 'GET', '/')
  expect(header(live, MODE_HEADER)).toBe('live')
  expect(await text(live)).toContain(row)
  const snapshot = await answer(filesSource([dated('report.pdf')]), 'GET', '/')
  expect(header(snapshot, MODE_HEADER)).toBe('snapshot')
  // The same page as a folder of that file, but for its title: there is no folder to name.
  const folder = await text(await answer(snapshotSource([{ path: 'report.pdf', file: dated('report.pdf') }]), 'GET', '/'))
  expect(folder).toContain('<h1>Index of /</h1>')
  expect(await text(snapshot)).toBe(folder.replaceAll('Index of /', 'Files'))
})

test('a live file share reads each file as it is on disk at the request', async () => {
  const disk = { text: 'old' }
  const source = filesSource([{ name: 'a.txt', getFile: async () => file('a.txt', disk.text) }])
  expect(await text(await answer(source, 'GET', '/a.txt'))).toBe('old')
  // Past 1 K, so the listing shows the new size and not the floor of 1.0K.
  disk.text = 'new, and longer'.repeat(200)
  expect(await text(await answer(source, 'GET', '/a.txt'))).toBe(disk.text)
  expect(await text(await answer(source, 'GET', '/'))).toContain('<span class="size">2.9K</span>')
})

test('a live file that is gone from the disk is a 404, and leaves the listing', async () => {
  const gone = { name: 'gone.txt', getFile: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }
  const source = filesSource([gone, { name: 'here.txt', getFile: async () => file('here.txt', 'here') }])
  expect((await answer(source, 'GET', '/gone.txt')).status).toBe(404)
  const root = await text(await answer(source, 'GET', '/'))
  expect(root).toContain('<span class="name">here.txt</span>')
  expect(root).not.toContain('gone.txt')
})

test('the listing query is found after a query that holds a ? of its own', async () => {
  const asked = await text(await answer(site(), 'GET', `/?next=?&${LISTING_QUERY}`))
  expect(asked).toContain('<h1>Index of /</h1>')
  expect(await text(await answer(site(), 'GET', '/?next=?'))).toBe('<h1>home</h1>')
})

test('a folder listing says the mode', async () => {
  const folder = snapshotSource([{ path: 'docs/a.txt', file: file('a.txt', 'a') }])
  const listing = await answer(folder, 'GET', '/docs/')
  expect(await text(listing)).toContain('a.txt')
  expect(header(listing, MODE_HEADER)).toBe('snapshot')
})

test('a file share lists a picked dotfile: a folder hides its dot names', async () => {
  const picked = await text(await answer(filesSource([file('.notes.txt', 'hi')]), 'GET', '/'))
  expect(picked).toContain('<span class="name">.notes.txt</span>')
  const folder = snapshotSource([{ path: 'docs/.notes.txt', file: file('.notes.txt', 'hi') }])
  expect(await text(await answer(folder, 'GET', '/docs/'))).not.toContain('.notes.txt')
})

test('every own-tab file has a type the browser shows or plays', () => {
  const extensions = [
    'pdf',
    'mp4',
    'm4v',
    'mov',
    'webm',
    'ogv',
    'mp3',
    'm4a',
    'aac',
    'wav',
    'oga',
    'ogg',
    'opus',
    'flac',
    'txt',
    'csv',
    'tsv',
    'json',
    'log',
    'md',
  ]
  for (const extension of extensions) {
    expect(opensInOwnTab(`a.${extension}`)).toBe(true)
    expect(contentType(`a.${extension}`)).not.toBe('application/octet-stream')
  }
})

test('the files that open in a tab of their own', () => {
  for (const name of ['a.pdf', 'b.MP4', 'c.mp3', 'd.txt', 'e.json', 'f.md']) expect(opensInOwnTab(name)).toBe(true)
  for (const name of ['a.html', 'b.png', 'c.svg', 'd.css']) expect(opensInOwnTab(name)).toBe(false)
})

test('a file reply says the mode of the share', async () => {
  expect(header(await answer(site(), 'GET', '/'), MODE_HEADER)).toBe('snapshot')
  expect(
    header(await answer(filesSource([{ name: 'a.txt', getFile: async () => file('a.txt', 'a') }]), 'GET', '/a.txt'), MODE_HEADER),
  ).toBe('live')
})

test('the MIME table matches the native one on a few names', () => {
  expect(contentType('app.MJS')).toBe('text/javascript; charset=utf-8')
  expect(contentType('logo.svg')).toBe('image/svg+xml')
  expect(contentType('scan.TIFF')).toBe('image/tiff')
  expect(contentType('photo.heic')).toBe('image/heic')
  expect(contentType('old.bmp')).toBe('image/bmp')
  // A camera's raw file: no browser draws it, so it is saved.
  expect(contentType('NZF_2493.NEF')).toBe('application/octet-stream')
  expect(contentType('Makefile')).toBe('application/octet-stream')
  expect(contentType('.hidden')).toBe('application/octet-stream')
})

/** An in-memory directory handle that throws the same DOMExceptions as Chrome. */
function fakeHandle(tree: Record<string, unknown>): DirectoryHandle {
  return {
    async getDirectoryHandle(name) {
      const child = tree[name]
      if (child === undefined) throw new DOMException('missing', 'NotFoundError')
      if (child instanceof File) throw new DOMException('a file', 'TypeMismatchError')
      return fakeHandle(child as Record<string, unknown>)
    },
    async getFileHandle(name) {
      const child = tree[name]
      if (child === undefined) throw new DOMException('missing', 'NotFoundError')
      if (!(child instanceof File)) throw new DOMException('a folder', 'TypeMismatchError')
      return { getFile: async () => tree[name] as File }
    },
    async *entries() {
      for (const [name, child] of Object.entries(tree)) {
        yield child instanceof File
          ? [name, { kind: 'file' as const, getFile: async () => child }]
          : [name, { kind: 'directory' as const, ...fakeHandle(child as Record<string, unknown>) }]
      }
    },
  }
}

test('a live source reads the file as it is at request time', async () => {
  const tree: Record<string, unknown> = { 'index.html': file('index.html', 'v1') }
  const source = liveSource(fakeHandle(tree))
  expect(await text(await answer(source, 'GET', '/'))).toBe('v1')
  tree['index.html'] = file('index.html', 'v2')
  expect(await text(await answer(source, 'GET', '/'))).toBe('v2')
})

test('a live source lists the folder as it is at request time', async () => {
  const tree: Record<string, unknown> = { notes: { 'a.txt': new File(['aa'], 'a.txt', { lastModified: 7 }) } }
  const source = liveSource(fakeHandle(tree))
  expect(await source.list(['notes'])).toEqual([{ name: 'a.txt', dir: false, size: 2, modified: 7 }])
  ;(tree.notes as Record<string, unknown>)['sub'] = {}
  expect((await source.list(['notes']))?.map((entry) => entry.name)).toEqual(['a.txt', 'sub'])
  expect(await source.list(['missing'])).toBeNull()
})

test('a live source tells folders, files and misses apart', async () => {
  const source = liveSource(fakeHandle({ docs: { 'index.html': file('index.html', 'docs') } }))
  expect((await answer(source, 'GET', '/docs')).status).toBe(301)
  expect(await text(await answer(source, 'GET', '/docs/'))).toBe('docs')
  expect((await answer(source, 'GET', '/docs/missing.css')).status).toBe(404)
  expect((await answer(source, 'GET', '/nope/x.css')).status).toBe(404)
})

describe('byte ranges', () => {
  const media = () => snapshotSource([{ path: 'a.mp3', file: file('a.mp3', '0123456789') }])
  const ranged = (range: string, extra: [string, string][] = []) => answer(media(), 'GET', '/a.mp3', [['range', range], ...extra])

  test('a full file says it accepts ranges', async () => {
    expect(header(await answer(media(), 'GET', '/a.mp3'), 'accept-ranges')).toBe('bytes')
  })

  test('a closed range is 206 with that slice', async () => {
    const reply = await ranged('bytes=2-5')
    expect(reply.status).toBe(206)
    expect(await text(reply)).toBe('2345')
    expect(header(reply, 'content-range')).toBe('bytes 2-5/10')
    expect(header(reply, 'content-length')).toBe('4')
    expect(header(reply, 'content-type')).toBe('audio/mpeg')
  })

  test('an open range runs to the end, and the end is clamped', async () => {
    expect(await text(await ranged('bytes=7-'))).toBe('789')
    const clamped = await ranged('bytes=8-99')
    expect(await text(clamped)).toBe('89')
    expect(header(clamped, 'content-range')).toBe('bytes 8-9/10')
  })

  test('a suffix range is the last bytes', async () => {
    expect(await text(await ranged('bytes=-3'))).toBe('789')
    expect(await text(await ranged('bytes=-50'))).toBe('0123456789')
  })

  test('a range past the end is 416', async () => {
    for (const range of ['bytes=10-', 'bytes=-0']) {
      const reply = await ranged(range)
      expect(reply.status, range).toBe(416)
      expect(header(reply, 'content-range')).toBe('bytes */10')
    }
  })

  test('a malformed range, several ranges, or If-Range give the whole file', async () => {
    for (const range of ['bytes=5-2', 'bytes=a-b', 'lines=1-2', 'bytes=0-1,4-5']) {
      expect((await ranged(range)).status, range).toBe(200)
    }
    expect((await ranged('bytes=0-1', [['if-range', '"x"']])).status).toBe(200)
  })

  test('the range header name is matched in any case', async () => {
    expect((await answer(media(), 'GET', '/a.mp3', [['Range', 'bytes=0-0']])).status).toBe(206)
  })
})
