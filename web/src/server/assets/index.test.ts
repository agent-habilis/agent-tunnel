import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { readAssets, writeAssets, type Assets } from './index.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

test('the assets that the binary reads are the ones the build wrote', async () => {
  const assets: Assets = {
    '/': { headers: { 'content-type': 'text/html' }, identity: bytes('<p>hi</p>'), br: bytes('br'), gzip: bytes('gz') },
    '/sample/a b.txt': { headers: { 'cache-control': 'no-cache' }, identity: bytes('a b') },
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'assets-'))
  try {
    await writeAssets(assets, dir)
    const read = await readAssets(dir)
    expect(read).toEqual(assets)
    expect(read['/sample/a b.txt']!.br).toBeUndefined()
  } finally {
    await rm(dir, { recursive: true })
  }
})
