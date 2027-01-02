/**
 * The pages for the server's build (build.ts): the HTML of their components,
 * and the script of each page, which hydrates only its client components. The
 * build runs this file in a child process from web/, so Bun reads
 * web/tsconfig.json (its JSX and `visage-dom`), and reads its stdout: the
 * documents, the slots, the scripts and their chunks as JSON.
 */
import path from 'node:path'

import { buildClient, type ClientBuild } from 'visage-dom/build'

import { homeDocuments, homeSlots, type HomeDocument } from '../client/home-page.tsx'
import { viewerSlots } from '../client/viewer-page.tsx'

/** A page's script, and the chunks it loads later, by file name. */
async function script(page: string): Promise<{ build: ClientBuild; entry: string; chunks: Record<string, string> }> {
  const build = await buildClient({ pages: [path.join(import.meta.dir, '..', 'client', page)] })
  // A warning is a server component that ships for nothing: fail the build.
  if (build.warnings.length > 0) throw new Error(build.warnings.join('\n'))
  const chunks = build.outputs.filter((output) => output !== build.entry)
  return {
    build,
    entry: await build.entry.text(),
    chunks: Object.fromEntries(await Promise.all(chunks.map(async (chunk) => [path.basename(chunk.path), await chunk.text()]))),
  }
}

/** The chunks to preload when the browser is idle, as the meta tag that the page script reads. */
function idleMeta(build: ClientBuild): string {
  const files = build.idle.map((file) => `/${path.basename(file.path)}`).join(' ')
  return files === '' ? '' : `<meta name="visage-preload" content="${files}" />`
}

export async function renderPages(): Promise<{
  documents: HomeDocument[]
  slots: Record<string, string>
  scripts: Record<string, string>
  chunks: Record<string, string>
}> {
  const [home, shell] = await Promise.all([script('home-page.tsx'), script('viewer-page.tsx')])
  return {
    documents: await homeDocuments(home.build),
    slots: { ...homeSlots(), ...viewerSlots(), IDLE: idleMeta(home.build) },
    scripts: { home: home.entry, shell: shell.entry },
    chunks: { ...home.chunks, ...shell.chunks },
  }
}

if (import.meta.main) console.log(JSON.stringify(await renderPages()))
