/**
 * The viewer, at `/app/<hash>/<path>`: the Viewer page (pages/viewer).
 */
import { render } from 'visage-dom'

import { ViewerPage } from './pages/viewer/index.tsx'

render(<ViewerPage frame={document.querySelector<HTMLIFrameElement>('#site')!} />, document.querySelector('#viewer-root')!)
