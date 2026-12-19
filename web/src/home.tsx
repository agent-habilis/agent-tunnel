/**
 * The page at `/app/` and `/app/share/` (app.tsx): 2 screens of 1 document,
 * the Home page, which starts a share in place, and the Share page, the
 * sharer dashboard. A move between them is no load: the tab is the server,
 * and a load would end the share.
 *
 * The server rendered all of it to HTML (ssr.ts); these renders replace that
 * HTML with the same, live.
 */
import { computed, render } from 'visage-dom'

import { App } from './app.tsx'
import { Status } from './components/status/index.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { showView } from './screen.ts'
import { phase, prepare, rate, session, viewers } from './state.ts'
import { viewersText, type BarModel } from './utils/bar.ts'
import { SHARE_PATH } from './utils/route.ts'

prepare()
showView()
window.addEventListener('popstate', () => {
  // Back to the landing page while this tab serves: stay on the dashboard.
  if (phase.peek() !== 'idle' && location.pathname !== SHARE_PATH) history.pushState(null, '', SHARE_PATH)
  showView()
})

/** The floating status of the sharer, while it shares. */
const sharerStatus = computed<BarModel | null>(() =>
  session.value
    ? { state: 'connected', detail: viewersText(viewers.value), detailName: 'Viewers', bytesPerSecond: rate.value }
    : null,
)

render(<App />, document.querySelector('#site-root')!)
render(<Status model={sharerStatus} />, document.querySelector('#status-root')!)
render(<StopDialog />, document.querySelector('#dialog-root')!)
render(<ToastView />, document.querySelector('#toast-root')!)
