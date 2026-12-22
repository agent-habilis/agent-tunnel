/**
 * The viewer, at `/share/<hash>/<path>`: the Viewer page (pages/viewer). The
 * server writes it as HTML, and the browser takes it over.
 */
import { renderToString } from 'visage-dom/server'

import { ViewerPage } from './pages/viewer/index.tsx'

/** The slots of shell.html, by name. */
export function viewerSlots(): Record<string, string> {
  return { VIEWER: renderToString(<ViewerPage />) }
}
