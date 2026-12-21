/**
 * The page at `/` and `/dashboard` (app.tsx). The server writes all of it as
 * HTML, for each of the 2 paths. In the browser, only the client components
 * run: the app, the stop dialog and the toast.
 */
import { renderToString } from 'visage-dom/server'
import { loadRoute } from 'visage-router'

import { App } from './app.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { ROUTES } from './routes.tsx'
import { DASHBOARD_PATH, HOME_PATH } from './utils/route.ts'

/** The app's HTML at `path`, with the code of its lazy routes loaded first. */
async function app(path: string): Promise<string> {
  await loadRoute(ROUTES, path)
  return renderToString(<App path={path} />)
}

/** The slots of home.html, by name. APP_HOME and APP_DASHBOARD fill the same place, for each path. */
export async function homeSlots(): Promise<Record<string, string>> {
  return {
    APP_HOME: await app(HOME_PATH),
    APP_DASHBOARD: await app(DASHBOARD_PATH),
    DIALOG: renderToString(<StopDialog />),
    TOAST: renderToString(<ToastView />),
  }
}
