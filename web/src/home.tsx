/**
 * The page at `/app/` and `/app/share/`, 2 screens of 1 document: the Home
 * page (pages/home), which starts a share in place, and the Share page
 * (pages/share), the sharer dashboard. A move between them is no load: the
 * tab is the server, and a load would end the share.
 */
import { computed, render } from 'visage-dom'

import { Status } from './components/status/index.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { mountHome } from './pages/home/index.tsx'
import { SharePage } from './pages/share/index.tsx'
import { showView } from './screen.ts'
import { phase, rate, session, viewers } from './state.ts'
import { viewersText, type BarModel } from './utils/bar.ts'
import { SHARE_PATH } from './utils/route.ts'

showView()
window.addEventListener('popstate', () => {
  // Back to the landing page while this tab serves: stay on the dashboard.
  if (phase.peek() !== 'idle' && location.pathname !== SHARE_PATH) history.pushState(null, '', SHARE_PATH)
  showView()
})

mountHome()
render(<SharePage />, document.querySelector('#app')!)
render(<StopDialog />, document.querySelector('#dialog-root')!)
render(<ToastView />, document.querySelector('#toast-root')!)

// The floating status of the sharer, while it shares.
const statusModel = computed<BarModel | null>(() =>
  session.value
    ? { state: 'connected', detail: viewersText(viewers.value), detailName: 'Viewers', bytesPerSecond: rate.value }
    : null,
)
render(<Status model={statusModel} />, document.querySelector('#status-root')!)
