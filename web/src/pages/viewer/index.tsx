/**
 * The Viewer page at `/share/<hash>/<path>`: the shared site in a frame that
 * takes the whole viewport, and the floating status over it.
 *
 * The frame is in shell.html, not rendered here: a browser restores a frame's
 * page on Back after a refresh only for a frame the parser made, so a frame
 * made by a script loses its history. The page adopts it, and starts the
 * tunnel (viewer.ts) with it.
 */
import { component, untrack } from 'visage-dom'

import { Status } from '../../components/status/index.tsx'
import { startViewer, status } from '../../viewer.ts'

export const ViewerPage = component<{ frame: HTMLIFrameElement }>(function* ViewerPage(props) {
  // Once, on purpose: the frame is the page's for good.
  startViewer(untrack(() => props.frame))
  yield () => <Status model={status} />
})
