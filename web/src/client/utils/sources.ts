/**
 * Where a provider tab reads its files. A request resolves its path here when
 * it arrives, so nothing is listed or cached ahead of time.
 *
 * - {@link liveSource}: a `FileSystemDirectoryHandle` from
 *   `showDirectoryPicker()` (Chromium). Each request reads the file as it is
 *   on disk now.
 * - {@link snapshotSource}: the `File`s from `<input webkitdirectory>` (every
 *   browser). The browser pins them to the pick: a later edit on disk is not
 *   seen, and a changed file can fail to read.
 * - {@link fileSource}: 1 file, live from a `FileSystemFileHandle`
 *   (`showOpenFilePicker()`, Chromium), or the `File` from `<input type="file">`.
 */

import type { ListEntry } from './listing/index.ts'
import { opensInOwnTab } from './mime.ts'

/** What a path names. `segments` are decoded and safe: no `.`, `..` or ''. */
export type Entry = { kind: 'file'; file: File } | { kind: 'dir' }

export type FileSource = {
  readonly live: boolean
  resolve(segments: readonly string[]): Promise<Entry | null>
  /** The entries of the folder at `segments`, or `null` if it is not a folder. */
  list(segments: readonly string[]): Promise<ListEntry[] | null>
}

/** The part of `FileSystemFileHandle` that a live source uses. */
export type FileHandle = { getFile(): Promise<File> }

/** The part of `FileSystemDirectoryHandle` that a live source uses. */
export type DirectoryHandle = {
  getDirectoryHandle(name: string): Promise<DirectoryHandle>
  getFileHandle(name: string): Promise<FileHandle>
  entries(): AsyncIterable<[string, ({ kind: 'file' } & FileHandle) | ({ kind: 'directory' } & DirectoryHandle)]>
}

function fileEntry(name: string, file: File): ListEntry {
  return { name, dir: false, size: file.size, modified: file.lastModified }
}

function dirEntry(name: string): ListEntry {
  return { name, dir: true, size: 0, modified: null }
}

/** `NotFoundError` and `TypeMismatchError`: the path names nothing of that kind. */
function isMiss(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')
}

export function liveSource(root: DirectoryHandle): FileSource {
  return {
    live: true,
    async resolve(segments) {
      const last = segments.at(-1)
      if (last === undefined) return { kind: 'dir' }
      let atLast = false
      try {
        let dir = root
        for (const segment of segments.slice(0, -1)) dir = await dir.getDirectoryHandle(segment)
        atLast = true
        return { kind: 'file', file: await (await dir.getFileHandle(last)).getFile() }
      } catch (error) {
        // A file handle on a folder name: the name is a folder.
        if (error instanceof DOMException && error.name === 'TypeMismatchError' && atLast) return { kind: 'dir' }
        if (isMiss(error)) return null
        throw error
      }
    },
    async list(segments) {
      let dir = root
      try {
        for (const segment of segments) dir = await dir.getDirectoryHandle(segment)
      } catch (error) {
        if (isMiss(error)) return null
        throw error
      }
      const entries: ListEntry[] = []
      for await (const [name, handle] of dir.entries()) {
        entries.push(handle.kind === 'file' ? fileEntry(name, await handle.getFile()) : dirEntry(name))
      }
      return entries
    },
  }
}

export type SnapshotEntry = { path: string; file: File }

/** `path` is relative to the share root, with `/` separators. */
export function snapshotSource(entries: readonly SnapshotEntry[]): FileSource {
  const files = new Map<string, File>()
  const dirs = new Set<string>([''])
  for (const { path, file } of entries) {
    const segments = path.split('/').filter((segment) => segment !== '')
    if (segments.some((segment) => segment === '.' || segment === '..')) continue
    files.set(segments.join('/'), file)
    for (let i = 1; i < segments.length; i++) dirs.add(segments.slice(0, i).join('/'))
  }
  return {
    live: false,
    async resolve(segments) {
      const key = segments.join('/')
      const file = files.get(key)
      if (file) return { kind: 'file', file }
      return dirs.has(key) ? { kind: 'dir' } : null
    },
    async list(segments) {
      const key = segments.join('/')
      if (!dirs.has(key)) return null
      const prefix = key === '' ? '' : `${key}/`
      const isChild = (path: string) => path.startsWith(prefix) && path !== key && !path.slice(prefix.length).includes('/')
      return [
        ...[...files].filter(([path]) => isChild(path)).map(([path, file]) => fileEntry(path.slice(prefix.length), file)),
        ...[...dirs].filter(isChild).map((path) => dirEntry(path.slice(prefix.length))),
      ]
    },
  }
}

/**
 * 1 file, at the root of the link and at its own name: the link opens the file
 * itself. Nothing else is shared, so the links of an HTML file to its images
 * or pages find nothing.
 *
 * A file that {@link opensInOwnTab} (a PDF, a video, a sound, plain text) is
 * at its own name only: the root is a listing of that 1 file, as a folder
 * shows it, and its link opens the file in a tab of its own. The listing
 * leaves out the modified time, which the file reply never sends. A dotfile
 * stays at the root: the listing hides dot names.
 */
export function fileSource(picked: File | FileHandle): FileSource {
  const live = !(picked instanceof File)
  // Live: the file as it is on disk now, read at each request.
  const read = async () => (live ? await picked.getFile() : picked)
  const listed = (file: File) => opensInOwnTab(file.name) && !file.name.startsWith('.')
  return {
    live,
    async resolve(segments) {
      const file = await read()
      if (segments.length === 0) return listed(file) ? { kind: 'dir' } : { kind: 'file', file }
      if (segments.length === 1 && segments[0] === file.name) return { kind: 'file', file }
      return null
    },
    async list(segments) {
      const file = await read()
      if (segments.length !== 0 || !listed(file)) return null
      return [{ name: file.name, dir: false, size: file.size, modified: null }]
    },
  }
}

/**
 * The entries of a folder pick. Every `webkitRelativePath` starts with the
 * picked folder's own name, which is not part of the site.
 */
export function pickedEntries(files: readonly File[]): SnapshotEntry[] {
  return files.map((file) => {
    const relative = file.webkitRelativePath || file.name
    const slash = relative.indexOf('/')
    return { path: slash === -1 ? relative : relative.slice(slash + 1), file }
  })
}
