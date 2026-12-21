import { describe, expect, test } from 'bun:test'
import path from 'node:path'

import { eligible, gzipReply, negotiate, type Coding } from './index.ts'
import { answer, type Reply } from '../site/index.ts'
import { snapshotSource } from '../sources.ts'

type Negotiate = { accept: string | null; offer: Coding[]; expect: Coding | null }
type Eligible = { method: string; status: number; type: string; length: number | null; expect: boolean }
const table: { negotiate: Negotiate[]; eligible: Eligible[] } = await Bun.file(
  path.join(import.meta.dir, '../../../../../fixtures/encoding-cases.json'),
).json()

test('negotiate a content coding', () => {
  for (const c of table.negotiate) {
    expect(negotiate(c.accept, c.offer), `${c.accept} of ${c.offer}`).toBe(c.expect)
  }
})

test('only a large 200 of a compressible type is eligible', () => {
  for (const c of table.eligible) {
    expect(eligible(c.method, c.status, c.type, c.length), `${c.method} ${c.status} ${c.type} ${c.length}`).toBe(c.expect)
  }
})

describe('a browser provider reply', () => {
  const script = Array.from({ length: 2000 }, (_, i) => `let v${i} = ${i};`).join('\n')
  const site = () =>
    snapshotSource([
      { path: 'app.js', file: new File([script], 'app.js') },
      { path: 'tiny.js', file: new File(['x'], 'tiny.js') },
    ])
  const header = (reply: Reply, name: string) => reply.headers.find(([key]) => key === name)?.[1]
  const gzipped = async (accept: string, path: string, method = 'GET', extra: [string, string][] = []) => {
    const request: [string, string][] = [['accept-encoding', accept], ...extra]
    return gzipReply(method, request, await answer(site(), method, path, request))
  }

  test('goes out gzipped when the client accepts gzip', async () => {
    const reply = await gzipped('br, gzip', '/app.js')
    expect(header(reply, 'content-encoding')).toBe('gzip')
    expect(header(reply, 'vary')).toBe('accept-encoding')
    expect(header(reply, 'content-length')).toBeUndefined()
    const coded = new Uint8Array(await new Response(reply.body).arrayBuffer())
    expect(coded.byteLength * 2).toBeLessThan(script.length)
    expect(new TextDecoder().decode(Bun.gunzipSync(coded))).toBe(script)
  })

  test('stays identity for brotli only, a range, a HEAD, or a small body', async () => {
    for (const reply of [
      await gzipped('br', '/app.js'),
      await gzipped('gzip', '/app.js', 'GET', [['range', 'bytes=0-9']]),
      await gzipped('gzip', '/app.js', 'HEAD'),
      await gzipped('gzip', '/tiny.js'),
    ]) {
      expect(header(reply, 'content-encoding')).toBeUndefined()
      expect(header(reply, 'content-length')).toBeDefined()
    }
  })
})
