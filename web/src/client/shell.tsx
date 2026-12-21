/**
 * The viewer, at `/share/<hash>/<path>`: the Viewer page (pages/viewer). The
 * server rendered it; hydrate takes that HTML over with no node rebuilt.
 */
import { hydrate } from 'visage-dom/hydrate'

import { ViewerPage } from './pages/viewer/index.tsx'

hydrate(<ViewerPage frame={document.querySelector<HTMLIFrameElement>('#site')!} />, document.querySelector('#viewer-root')!)
