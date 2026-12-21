/**
 * The page at `/` and `/dashboard` (app.tsx). The server writes all of it as
 * HTML, for each of the 2 paths. In the browser, only the client components
 * run: the app, the stop dialog and the toast.
 */
import type { ClientBuild } from 'visage-dom/build'
import { renderToString } from 'visage-dom/server'
import { loadRoute } from 'visage-router'

import { basename } from 'node:path'

import { App } from './app.tsx'
import { StopDialog } from './components/stop-dialog/index.tsx'
import { ToastView } from './components/toast/index.tsx'
import { ROUTES } from './routes.tsx'
import { DASHBOARD_PATH, HOME_PATH } from './utils/route/index.ts'

/**
 * The app's HTML at `path`, with the code of its lazy routes loaded first, and
 * a modulepreload link for each chunk those routes need: the browser then loads
 * them with the page script, not after it.
 */
async function app(build: ClientBuild, path: string): Promise<{ html: string; preload: string }> {
  const lazies = await loadRoute(ROUTES, path)
  const links = build.preloads(lazies).map((file) => `<link rel="modulepreload" href="/${basename(file.path)}" />`)
  return { html: renderToString(<App path={path} />), preload: links.join('\n    ') }
}

/**
 * The slots of home.html, by name. APP_HOME and APP_DASHBOARD fill the same
 * place, for each path, and so do PRELOAD_HOME and PRELOAD_DASHBOARD.
 */
export async function homeSlots(build: ClientBuild): Promise<Record<string, string>> {
  const [home, dashboard] = [await app(build, HOME_PATH), await app(build, DASHBOARD_PATH)]
  return {
    APP_HOME: home.html,
    APP_DASHBOARD: dashboard.html,
    PRELOAD_HOME: home.preload,
    PRELOAD_DASHBOARD: dashboard.preload,
    DIALOG: renderToString(<StopDialog />),
    TOAST: renderToString(<ToastView />),
  }
}
