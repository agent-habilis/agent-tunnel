/**
 * The pages for the server (server.ts): the HTML of their components, and the
 * script of each page, which hydrates only its client components. The server
 * runs this file in a child process from web/, so Bun reads web/tsconfig.json
 * (its JSX and `visage-dom`), and reads its stdout: the slots and the scripts
 * as JSON.
 */
import path from 'node:path'

import { buildClient } from 'visage-dom/build'

import { homeSlots } from './home-page.tsx'
import { viewerSlots } from './viewer-page.tsx'

/** A page's script, and the chunks it loads later, by file name. */
async function script(page: string): Promise<{ entry: string; chunks: Record<string, string> }> {
  const build = await buildClient({ pages: [path.join(import.meta.dir, page)] })
  // A warning is a server component that ships for nothing: fail the start.
  if (build.warnings.length > 0) throw new Error(build.warnings.join('\n'))
  const chunks = build.outputs.filter((output) => output !== build.entry)
  return {
    entry: await build.entry.text(),
    chunks: Object.fromEntries(await Promise.all(chunks.map(async (chunk) => [path.basename(chunk.path), await chunk.text()]))),
  }
}

export async function renderPages(): Promise<{
  slots: Record<string, string>
  scripts: Record<string, string>
  chunks: Record<string, string>
}> {
  const [home, shell] = await Promise.all([script('home-page.tsx'), script('viewer-page.tsx')])
  return {
    slots: { ...(await homeSlots()), ...viewerSlots() },
    scripts: { home: home.entry, shell: shell.entry },
    chunks: { ...home.chunks, ...shell.chunks },
  }
}

if (import.meta.main) console.log(JSON.stringify(await renderPages()))
