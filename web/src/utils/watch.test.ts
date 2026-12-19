import { expect, test } from 'bun:test'

import type { DirectoryHandle } from './sources.ts'
import { changed, scan } from './watch.ts'

type Tree = { [name: string]: string | Tree }

/** A folder handle over `tree`: a file's content is its size, and `stamps` its modified time. */
function handle(tree: Tree, stamps: Record<string, number> = {}, prefix = ''): DirectoryHandle {
  const missing = () => Promise.reject(new DOMException('', 'NotFoundError'))
  return {
    getDirectoryHandle: missing,
    getFileHandle: missing,
    async *entries() {
      for (const [name, value] of Object.entries(tree)) {
        const path = `${prefix}/${name}`
        if (typeof value === 'string') {
          const file = new File([value], name, { lastModified: stamps[path] ?? 1 })
          yield [name, { kind: 'file' as const, getFile: async () => file }]
        } else {
          yield [name, { kind: 'directory' as const, ...handle(value, stamps, path) }]
        }
      }
    },
  }
}

test('a scan names each file by its site path, and skips .git and node_modules', async () => {
  const files = await scan(handle({ 'index.html': 'hi', css: { 'site.css': 'a' }, '.git': { HEAD: 'x' }, node_modules: { a: 'b' } }))
  expect([...files.keys()].sort()).toEqual(['/css/site.css', '/index.html'])
})

test('an edit, a new file and a deleted file each change', async () => {
  const before = await scan(handle({ 'index.html': 'hi', 'old.txt': 'x', css: { 'site.css': 'a' } }))
  const after = await scan(handle({ 'index.html': 'hi', 'new.txt': 'y', css: { 'site.css': 'a' } }, { '/css/site.css': 2 }))
  expect(changed(before, after)).toEqual(['/css/site.css', '/new.txt', '/old.txt'])
})

test('a size change with the same modified time changes', async () => {
  const before = await scan(handle({ 'a.txt': 'x' }))
  const after = await scan(handle({ 'a.txt': 'xx' }))
  expect(changed(before, after)).toEqual(['/a.txt'])
})

test('no change, no paths', async () => {
  const tree = { 'index.html': 'hi', css: { 'site.css': 'a' } }
  expect(changed(await scan(handle(tree)), await scan(handle(tree)))).toEqual([])
})
