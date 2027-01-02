/**
 * The page at `/`, `/docs` and `/app` (app.tsx). The server writes all of it as
 * HTML: the landing page, the docs, and the start of the app. In the browser, only the
 * client components run: the app and the toast.
 */
import type { ClientBuild } from 'visage-dom/build'
import { renderToString } from 'visage-dom/server'
import { loadRoute } from 'visage-router'

import { basename } from 'node:path'

import { App } from './app.tsx'
import { ToastView } from './components/toast/index.tsx'
import { PAGES } from './pages/docs/index.tsx'
import { ROUTES } from './routes.tsx'
import { APP_PATH, HOME_PATH, NOT_FOUND } from './utils/route/index.ts'
import { SITE_DESCRIPTION, SITE_TITLE, docTitle } from './utils/title/index.ts'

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

/** A page of home.html, at its path: the words of its head, its HTML, and the links that load its chunks. */
export type HomeDocument = { path: string; title: string; description: string; html: string; preload: string }

/** Every page of home.html. */
export async function homeDocuments(build: ClientBuild): Promise<HomeDocument[]> {
  const site = { title: SITE_TITLE, description: SITE_DESCRIPTION }
  const pages = [
    { path: HOME_PATH, ...site },
    { path: APP_PATH, ...site },
    ...PAGES.map(({ href, title, description }) => ({ path: href, title: docTitle(title), description })),
  ]
  const notFound = { path: NOT_FOUND, title: docTitle('Page not found'), description: 'There is no such page on this site.' }
  return Promise.all([
    ...pages.map(async (page) => ({ ...page, ...(await app(build, page.path)) })),
    { ...notFound, html: (await app(build, `/${NOT_FOUND}`)).html, preload: '' },
  ])
}

/** The slots of home.html that are the same on every page, by name. */
export const homeSlots = (): Record<string, string> => ({ TOAST: renderToString(<ToastView />) })
