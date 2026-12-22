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
 * - {@link filesSource}: the picked files, 1 or many, live from their
 *   `FileSystemFileHandle`s (`showOpenFilePicker()`, Chromium), or the `File`s
 *   from `<input type="file" multiple>`.
 */

import type { ListEntry } from './listing/index.ts'

/** What a path names. `segments` are decoded and safe: no `.`, `..` or ''. */
export type Entry = { kind: 'file'; file: File } | { kind: 'dir' }

export type FileSource = {
  readonly live: boolean
  /**
   * The share is the picked files alone, not a folder: its root always lists
   * them, dot names too, and an `index.html` among them is 1 more row.
   */
  readonly picks: boolean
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
    picks: false,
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
    picks: false,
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

/** A picked file: the `File`, or its live handle (`FileSystemFileHandle`). */
export type PickedFile = File | (FileHandle & { readonly name: string })

/**
 * The picked files, 1 or many, each at its own name. The root is always the
 * listing of them, as a folder with no index shows it: a list of 1 for 1 file.
 * Nothing else is shared, so the links of an HTML file to its images or pages
 * find nothing, unless they were picked too.
 *
 * Each row is as a folder shows it: the name, the modified time and the size.
 * Of 2 picked files with the same name, the last one is shared.
 */
export function filesSource(picked: readonly PickedFile[]): FileSource {
  const byName = new Map(picked.map((one) => [one.name, one] as const))
  // Live: the file as it is on disk now, read at each request.
  const read = async (one: PickedFile) => (one instanceof File ? one : await one.getFile())
  /** `null`: a live file that is gone from the disk. */
  const readOrMiss = (one: PickedFile) =>
    read(one).catch((error: unknown) => {
      if (isMiss(error)) return null
      throw error
    })
  return {
    live: picked.some((one) => !(one instanceof File)),
    picks: true,
    async resolve(segments) {
      const [name, ...deeper] = segments
      if (name === undefined) return { kind: 'dir' }
      const one = deeper.length === 0 ? byName.get(name) : undefined
      const file = one ? await readOrMiss(one) : null
      return file ? { kind: 'file', file } : null
    },
    async list(segments) {
      if (segments.length !== 0) return null
      const files = await Promise.all([...byName].map(async ([name, one]) => ({ name, file: await readOrMiss(one) })))
      return files.flatMap(({ name, file }) => (file ? [fileEntry(name, file)] : []))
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
