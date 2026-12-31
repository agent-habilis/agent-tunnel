/**
 * The page at `/` and `/app` (app.tsx). The server writes all of it as
 * HTML: the landing page, and the start of the app. In the browser, only the
 * client components run: the app and the toast.
 */
import type { ClientBuild } from 'visage-dom/build'
import { renderToString } from 'visage-dom/server'
import { loadRoute } from 'visage-router'

import { basename } from 'node:path'

import { App } from './app.tsx'
import { ToastView } from './components/toast/index.tsx'
import { ROUTES } from './routes.tsx'
import { APP_PATH, HOME_PATH } from './utils/route/index.ts'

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

/** The slots of home.html, by name. */
export async function homeSlots(build: ClientBuild): Promise<Record<string, string>> {
  const [home, start] = [await app(build, HOME_PATH), await app(build, APP_PATH)]
  return {
    APP_HOME: home.html,
    PRELOAD_HOME: home.preload,
    APP_START: start.html,
    PRELOAD_START: start.preload,
    TOAST: renderToString(<ToastView />),
  }
}
