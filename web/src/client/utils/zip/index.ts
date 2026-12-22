/**
 * A zip archive, made in the browser: the viewer's Download of a folder
 * (utils/folder-zip). Stored, not compressed: the bytes are already in
 * memory, most files people share compress little, and a phone saves the
 * time. The names are UTF-8 (flag bit 11). No Zip64: an archive past 4 GiB
 * or 65,535 entries is refused with {@link ZipTooBig}.
 */

/** 1 entry: a file with its bytes, or a folder (a path that ends with `/`). */
export type ZipEntry = { path: string; bytes: Uint8Array<ArrayBuffer>; modified: Date }

/** The archive would need Zip64. */
export class ZipTooBig extends Error {
  constructor() {
    super('the folder is too big to zip: more than 4 GiB or 65,535 files')
  }
}

const MAX_32 = 0xffff_ffff
const MAX_16 = 0xffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb8_8320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** The CRC-32 of `bytes` (IEEE 802.3), as zip uses it. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffff_ffff) >>> 0
}

/** The MS-DOS time and date of `date`, in local time, as zip stores them. */
function dosTime(date: Date): { time: number; day: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/** Version 2.0, the UTF-8 flag, stored. */
const VERSION = 20
const UTF8 = 0x0800

/** The archive of `entries`, in their order, as the parts of a Blob. */
export function zip(entries: readonly ZipEntry[]): Blob {
  if (entries.length > MAX_16) throw new ZipTooBig()
  const encoder = new TextEncoder()
  const parts: BlobPart[] = []
  const central: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.path)
    const size = entry.bytes.length
    const crc = crc32(entry.bytes)
    const { time, day } = dosTime(entry.modified)
    if (offset + 30 + name.length + size > MAX_32) throw new ZipTooBig()

    const local = new Uint8Array(30 + name.length)
    const head = new DataView(local.buffer)
    head.setUint32(0, 0x0403_4b50, true)
    head.setUint16(4, VERSION, true)
    head.setUint16(6, UTF8, true)
    head.setUint16(8, 0, true)
    head.setUint16(10, time, true)
    head.setUint16(12, day, true)
    head.setUint32(14, crc, true)
    head.setUint32(18, size, true)
    head.setUint32(22, size, true)
    head.setUint16(26, name.length, true)
    head.setUint16(28, 0, true)
    local.set(name, 30)

    const record = new Uint8Array(46 + name.length)
    const dir = new DataView(record.buffer)
    dir.setUint32(0, 0x0201_4b50, true)
    dir.setUint16(4, VERSION, true)
    dir.setUint16(6, VERSION, true)
    dir.setUint16(8, UTF8, true)
    dir.setUint16(10, 0, true)
    dir.setUint16(12, time, true)
    dir.setUint16(14, day, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, size, true)
    dir.setUint32(24, size, true)
    dir.setUint16(28, name.length, true)
    // A folder has the MS-DOS directory attribute.
    dir.setUint32(38, entry.path.endsWith('/') ? 0x10 : 0, true)
    dir.setUint32(42, offset, true)
    record.set(name, 46)

    parts.push(local, entry.bytes)
    central.push(record)
    offset += local.length + size
  }
  const centralSize = central.reduce((sum, record) => sum + record.length, 0)
  if (offset + centralSize > MAX_32) throw new ZipTooBig()
  const end = new Uint8Array(22)
  const tail = new DataView(end.buffer)
  tail.setUint32(0, 0x0605_4b50, true)
  tail.setUint16(8, entries.length, true)
  tail.setUint16(10, entries.length, true)
  tail.setUint32(12, centralSize, true)
  tail.setUint32(16, offset, true)
  return new Blob([...parts, ...central, end], { type: 'application/zip' })
}
