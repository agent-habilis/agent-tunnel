/**
 * The page at `/app/` and `/app/share/` (app.tsx): 2 screens of 1 document,
 * the Home page, which starts a share in place, and the Share page, the
 * sharer dashboard. A move between them is no load: the tab is the server,
 * and a load would end the share.
 *
 * The server rendered all of it to HTML (ssr.ts); these renders replace that
 * HTML with the same, live.
 */
import { render } from 'visage-dom'

import { App } from './app.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { showView } from './screen.ts'
import { prepare } from './state.ts'
import { noDoubleTapZoom } from './utils/no-zoom.ts'

prepare()
noDoubleTapZoom()
showView()
// Back and Forward move between the 2 screens with no load: a share runs on.
window.addEventListener('popstate', () => showView())

render(<App />, document.querySelector('#site-root')!)
render(<StopDialog />, document.querySelector('#dialog-root')!)
render(<ToastView />, document.querySelector('#toast-root')!)
