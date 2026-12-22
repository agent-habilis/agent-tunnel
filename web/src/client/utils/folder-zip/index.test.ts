import { expect, test } from 'bun:test'

import { renderListing, type ListEntry } from '../listing/index.ts'
import { LISTING_QUERY } from '../site/index.ts'
import { listingRows, NotAListing, zipFolder, zipName, type SiteFetch } from './index.ts'

const BASE = 'https://agent-tunnel.net/share/_site/h/f/'
const at = Date.UTC(2026, 11, 21, 21, 0)

/** A shared folder as the provider serves it: a listing for each folder, when asked with the query. */
function site(tree: Record<string, string | null>): { fetch: SiteFetch; asked: string[] } {
  const asked: string[] = []
  const fetch: SiteFetch = async (url) => {
    asked.push(url)
    const { pathname, search } = new URL(url)
    const path = decodeURIComponent(pathname.slice(new URL(BASE).pathname.length))
    if (path === '' || path.endsWith('/')) {
      if (search !== `?${LISTING_QUERY}`) return new Response('<p>a page</p>')
      const entries: ListEntry[] = Object.keys(tree)
        .filter((key) => key.startsWith(path) && key !== path)
        .map((key) => key.slice(path.length))
        .filter((rest) => rest !== '' && !rest.slice(0, -1).includes('/'))
        .map((rest) => ({
          name: rest.replace(/\/$/, ''),
          dir: rest.endsWith('/'),
          size: tree[path + rest]?.length ?? 0,
          modified: at,
        }))
      return new Response(renderListing(`/${path}`, entries))
    }
    const body = tree[path]
    return typeof body === 'string' ? new Response(body) : new Response('not found', { status: 404 })
  }
  return { fetch, asked }
}

test('the rows of a listing: folders and files, without the parent row, with their time', () => {
  const html = renderListing('/docs/', [
    { name: 'deep', dir: true, size: 0, modified: at },
    { name: 'a b.txt', dir: false, size: 3, modified: null },
  ])
  expect(listingRows(html)).toEqual([
    { href: 'deep/', dir: true, modified: new Date(at) },
    { href: 'a%20b.txt', dir: false, modified: null },
  ])
  expect(listingRows('<html>a page</html>')).toBeNull()
})

test('a folder zips with its subfolders, also one with its own page, and their files', async () => {
  const { fetch, asked } = site({
    'readme.txt': 'hello',
    'docs/': null,
    'docs/index.html': '<h1>docs</h1>',
    'docs/a b.txt': 'spaced',
    'empty/': null,
    '.hidden': 'secret',
  })
  const seen: number[] = []
  const blob = await zipFolder(BASE, fetch, ({ done }) => seen.push(done), new AbortController().signal)
  const files = await new Bun.Archive(await blob.bytes()).files()
  expect([...files.keys()].sort()).toEqual(['docs/a b.txt', 'docs/index.html', 'readme.txt'])
  expect(await files.get('docs/a b.txt')!.text()).toBe('spaced')
  expect(seen.at(-1)).toBe(3)
  expect(asked.some((url) => url.includes('secret') || url.includes('.hidden'))).toBe(false)
})

test('a page that is not a listing stops the download', async () => {
  const fetch: SiteFetch = async () => new Response('<p>an old provider</p>')
  await expect(zipFolder(BASE, fetch, () => {}, new AbortController().signal)).rejects.toThrow(NotAListing)
})

test('cancel stops the download', async () => {
  const { fetch } = site({ 'a.txt': 'a' })
  const cancel = new AbortController()
  const aborting: SiteFetch = (url, init) => {
    cancel.abort()
    if (init.signal.aborted) return Promise.reject(new DOMException('cancelled', 'AbortError'))
    return fetch(url, init)
  }
  await expect(zipFolder(BASE, aborting, () => {}, cancel.signal)).rejects.toThrow('cancelled')
})

test('the archive is named after the folder', () => {
  expect(zipName('/docs/my%20notes/')).toBe('my notes.zip')
  expect(zipName('/')).toBe('shared-folder.zip')
})
