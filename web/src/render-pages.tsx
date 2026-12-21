/**
 * The HTML of the pages' components, for the server (server.ts). The server
 * runs this file in a child process from web/, so Bun reads web/tsconfig.json
 * (its JSX and `visage-dom`), and reads its stdout: the slots as JSON.
 */
import { renderToString } from 'visage-dom/server'

import { App } from './app.tsx'
import { Status } from './components/status/index.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { status as viewerStatus } from './viewer.ts'

/** The slots of home.html and shell.html, by name. */
export function renderPages(): Record<string, string> {
  return {
    APP: renderToString(<App />),
    DIALOG: renderToString(<StopDialog />),
    TOAST: renderToString(<ToastView />),
    VIEWER: renderToString(<Status model={viewerStatus} />),
  }
}

if (import.meta.main) console.log(JSON.stringify(renderPages()))
