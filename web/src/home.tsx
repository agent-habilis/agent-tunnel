/**
 * The page at `/` and `/dashboard` (app.tsx): 2 screens of 1 document,
 * the Home page, which starts a share in place, and the Share page, the
 * sharer dashboard. A move between them is no load: the tab is the server,
 * and a load would end the share.
 *
 * The server rendered all of it to HTML (render-pages.tsx). These take it over
 * node for node (visage's hydrate): nothing is rebuilt, so the first paint is
 * the page, with no blink. A mismatch is repaired in place, and in DEV each
 * repair warns in the console.
 */
import { hydrate } from 'visage-dom/hydrate'

import { App } from './app.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { showView } from './screen.ts'
import { prepare } from './state.ts'

prepare()
showView()
// Back and Forward move between the 2 screens with no load: a share runs on.
window.addEventListener('popstate', () => showView())

hydrate(<App />, document.querySelector('#site-root')!)
hydrate(<StopDialog />, document.querySelector('#dialog-root')!)
hydrate(<ToastView />, document.querySelector('#toast-root')!)
