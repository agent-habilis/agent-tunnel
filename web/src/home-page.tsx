/**
 * The page at `/` and `/dashboard` (app.tsx): 2 screens of 1 document, the
 * Home page, which starts a share in place, and the Share page, the sharer
 * dashboard. A move between them is no load: the tab is the server, and a load
 * would end the share.
 *
 * The server writes all of it as HTML. In the browser, only the client
 * components run, the ones that yield `this.client()`. The rest stays the
 * server's HTML, and its code is not in the page's script.
 */
import { renderToString } from 'visage-dom/server'

import { App } from './app.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'

/** The slots of home.html, by name. */
export function homeSlots(): Record<string, string> {
  return {
    APP: renderToString(<App />),
    DIALOG: renderToString(<StopDialog />),
    TOAST: renderToString(<ToastView />),
  }
}
