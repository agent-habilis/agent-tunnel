/**
 * The HTML of the pages' components, for the server's build. The build
 * (build.ts) runs this file in a child process from web/, so Bun reads web/tsconfig.json
 * (its JSX and `visage-dom`), and reads its stdout: the slots as JSON.
 */
import { App } from '../client/app.tsx'
import { Status } from '../client/components/status/index.tsx'
import { StopDialog } from '../client/components/stop-dialog/index.tsx'
import { ToastView } from '../client/components/toast/index.tsx'
import { renderToString } from './ssr.ts'
import { status as viewerStatus } from '../client/viewer.ts'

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
