import { expect, test } from 'bun:test'

import { crc32, zip, ZipTooBig, type ZipEntry } from './index.ts'

const text = (value: string) => new TextEncoder().encode(value)
const at = new Date(2026, 11, 21, 15, 30, 10)

test('the CRC-32 of the check string is the standard one', () => {
  expect(crc32(text('123456789'))).toBe(0xcbf4_3926)
  expect(crc32(new Uint8Array())).toBe(0)
})

test('an archive reads back with its files, its folders and their bytes', async () => {
  const entries: ZipEntry[] = [
    { path: 'docs/', bytes: new Uint8Array(), modified: at },
    { path: 'docs/guide.md', bytes: text('# Guide\n'), modified: at },
    { path: 'café & tea.txt', bytes: text('ünïcode'), modified: at },
    { path: 'empty/', bytes: new Uint8Array(), modified: at },
  ]
  const archive = new Bun.Archive(await zip(entries).bytes())
  const files = await archive.files()
  expect([...files.keys()].sort()).toEqual(['café & tea.txt', 'docs/guide.md'])
  expect(await files.get('docs/guide.md')!.text()).toBe('# Guide\n')
  expect(await files.get('café & tea.txt')!.text()).toBe('ünïcode')
})

test('an empty folder still makes a valid archive', async () => {
  const bytes = await zip([]).bytes()
  expect(bytes.length).toBe(22)
  expect((await new Bun.Archive(bytes).files()).size).toBe(0)
})

test('an archive that would need Zip64 is refused', () => {
  const many = Array.from({ length: 65_536 }, (_, n) => ({ path: `${n}`, bytes: new Uint8Array(), modified: at }))
  expect(() => zip(many)).toThrow(ZipTooBig)
})
