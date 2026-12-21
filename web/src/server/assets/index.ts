/**
 * Every file the web server sends, by URL path, with its headers and, where
 * it pays, its br and gzip bytes (an {@link Asset}).
 *
 * build.ts builds them from the sources. `bun web/src/server/dev.ts` builds them in
 * memory at start. The image builds them ahead of time into a folder
 * ({@link writeAssets}), which `bun compile` embeds in the server binary
 * (main.ts): the binary reads them ({@link readAssets}), and carries neither
 * the sources nor Bun's bundler.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** The sample site: its file list, and each file below it by its decoded name. */
export const SAMPLE_PREFIX = '/sample/'
export const SAMPLE_MANIFEST = '/sample/manifest.json'

export const NO_CACHE = { 'cache-control': 'no-cache' }

type Bytes = Uint8Array<ArrayBuffer>

/** 1 file the server sends, in each coding it has. */
export type Asset = { headers: Record<string, string>; identity: Bytes; br?: Bytes; gzip?: Bytes }

/** Every file the server sends, by its URL path. The shell page is at `SHARE_PREFIX`. */
export type Assets = Record<string, Asset>

/** What `dir/manifest.json` says of 1 asset: its headers, and its files in `dir`. */
type Entry = { headers: Record<string, string>; identity: string; br?: string; gzip?: string }

/** Write `assets` into `dir`: 1 file per coding, and `manifest.json`, by URL path. */
export async function writeAssets(assets: Assets, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const manifest: Record<string, Entry> = {}
  await Promise.all(
    Object.entries(assets).map(async ([urlPath, asset], index) => {
      const entry: Entry = { headers: asset.headers, identity: `${index}` }
      await writeFile(path.join(dir, entry.identity), asset.identity)
      for (const coding of ['br', 'gzip'] as const) {
        const bytes = asset[coding]
        if (!bytes) continue
        entry[coding] = `${index}.${coding}`
        await writeFile(path.join(dir, entry[coding]), bytes)
      }
      manifest[urlPath] = entry
    }),
  )
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
}

/** Read the assets that {@link writeAssets} wrote into `dir`. */
export async function readAssets(dir: string): Promise<Assets> {
  const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as Record<string, Entry>
  const bytes = async (name: string | undefined) =>
    name === undefined ? undefined : new Uint8Array(await readFile(path.join(dir, name)))
  const entries = await Promise.all(
    Object.entries(manifest).map(async ([urlPath, entry]) => {
      const [identity, br, gzip] = await Promise.all([bytes(entry.identity), bytes(entry.br), bytes(entry.gzip)])
      const asset: Asset = { headers: entry.headers, identity: identity!, ...(br && { br }), ...(gzip && { gzip }) }
      return [urlPath, asset] as const
    }),
  )
  return Object.fromEntries(entries)
}
