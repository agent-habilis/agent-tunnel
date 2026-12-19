/**
 * Hot reload for a live folder in a tab. A tab has no file watcher for a
 * picked folder, so this scans it on a timer, and reports the paths whose
 * size or modified time changed, appeared, or went away: the same paths that
 * the native watcher reports, for the same reloads at the viewer.
 */
import type { DirectoryHandle } from './sources.ts'

/** A scan: the site path of each file (`/css/site.css`), to its size and modified time. */
export type Scan = Map<string, string>

/** Folders that change often and that a page never loads: a scan skips them. */
const SKIP = new Set(['.git', 'node_modules'])

/** A scan starts this long after the last one ended: a big folder never stacks scans. */
export const SCAN_GAP_MS = 500

export async function scan(root: DirectoryHandle, prefix = ''): Promise<Scan> {
  const files: Scan = new Map()
  for await (const [name, handle] of root.entries()) {
    const path = `${prefix}/${name}`
    try {
      if (handle.kind === 'file') {
        const file = await handle.getFile()
        files.set(path, `${file.size}:${file.lastModified}`)
      } else if (!SKIP.has(name)) {
        for (const entry of await scan(handle, path)) files.set(...entry)
      }
    } catch {
      // The entry went away during the scan: the next scan sees it gone.
    }
  }
  return files
}

/** The paths that differ between 2 scans, sorted. */
export function changed(before: Scan, after: Scan): string[] {
  const paths = new Set<string>()
  for (const [path, stamp] of after) if (before.get(path) !== stamp) paths.add(path)
  for (const path of before.keys()) if (!after.has(path)) paths.add(path)
  return [...paths].sort()
}

/** Scan `root` until the returned stop is called, and report each change. */
export function watch(root: DirectoryHandle, onChange: (paths: string[]) => void): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = async (before: Scan) => {
    let after = before
    try {
      after = await scan(root)
      const paths = changed(before, after)
      if (paths.length > 0 && !stopped) onChange(paths)
    } catch {
      // The folder is gone, or the permission was taken back: try again.
    }
    if (!stopped) timer = setTimeout(() => void tick(after), SCAN_GAP_MS)
  }
  // A first scan that fails starts from nothing: the next one reports every file.
  void scan(root).catch((): Scan => new Map()).then((first) => {
    if (!stopped) timer = setTimeout(() => void tick(first), SCAN_GAP_MS)
  })
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
