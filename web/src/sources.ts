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
 */

/** What a path names. `segments` are decoded and safe: no `.`, `..` or ''. */
export type Entry = { kind: 'file'; file: File } | { kind: 'dir' }

export type FileSource = {
  readonly live: boolean
  resolve(segments: readonly string[]): Promise<Entry | null>
}

/** The part of `FileSystemDirectoryHandle` that a live source uses. */
export type DirectoryHandle = {
  getDirectoryHandle(name: string): Promise<DirectoryHandle>
  getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>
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
        if (!(error instanceof DOMException)) throw error
        // A file handle on a folder name: the name is a folder.
        if (error.name === 'TypeMismatchError' && atLast) return { kind: 'dir' }
        if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') return null
        throw error
      }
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
