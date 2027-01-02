/**
 * The Viewer page at `/share/<hash>/<path>`: the shared site in a frame that
 * takes the whole viewport, and the floating status over it.
 *
 * The frame is in shell.html, not rendered here: a browser restores a frame's
 * page on Back after a refresh only for a frame the parser made, so a frame
 * made by a script loses its history. In the browser, after the gate, the page
 * finds it and starts the tunnel (viewer.ts) with it.
 */
import { component } from 'visage-dom'

import { MessageView } from '../../components/message/index.tsx'
import { Status } from '../../components/status/index.tsx'
import { ToastView } from '../../components/toast/index.tsx'
import { message, startViewer, status, pressMessage } from '../../viewer.ts'

export const ViewerPage = component(function* ViewerPage() {
  // The toast says how far a Download of a folder is, with Cancel.
  const render = () => (
    <>
      <Status model={status} />
      <MessageView message={message} onPress={pressMessage} />
      <ToastView />
    </>
  )
  yield this.client(render)
  const frame = document.querySelector('#site')
  if (!(frame instanceof HTMLIFrameElement)) throw new Error('the viewer page has no #site frame')
  startViewer(frame)
  yield render
})
