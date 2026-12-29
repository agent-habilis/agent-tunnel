/**
 * The web server as 1 binary, for the image: `bun compile` embeds the folder
 * that `bun web/src/server/build.ts web/dist` wrote, and this reads it. No sources, and no
 * Bun's bundler: the binary only serves.
 *
 *   cd web && bun compile src/server/main.ts --asset dist --trim --outfile agent-tunnel-web
 */
import path from 'node:path'

import { readAssets } from './assets/index.ts'
import { startServer } from './routes/index.ts'

// web/dist, by the same path in the binary as on disk: `bun compile` keeps
// the layout of the files it embeds.
const DIST = path.join(import.meta.dir, '..', '..', 'dist')

startServer(await readAssets(DIST), Number(process.env['PORT'] ?? 3000))
