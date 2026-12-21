/**
 * The web server as 1 binary, for the image: `bun compile` embeds the folder
 * that `bun web/build.ts dist` wrote, and this reads it. No sources, and no
 * Bun's bundler: the binary only serves.
 *
 *   cd web && bun compile main.ts --asset dist --trim --outfile agent-tunnel-web
 */
import path from 'node:path'

import { readAssets } from './app.ts'
import { startServer } from './serve.ts'

startServer(await readAssets(path.join(import.meta.dir, 'dist')), Number(process.env['PORT'] ?? 3000))
