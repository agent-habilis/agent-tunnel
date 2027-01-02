/**
 * The routes of the page at `/`, `/docs` and `/app` (app.tsx): the Home page,
 * which leads to the app, the docs, and the Share page, which is the app. A
 * move between them is no load: the tab is the server, and a load would end
 * the share.
 *
 * The Share page is a `lazy()` view, so its code is a chunk of its own that
 * the Home page does not wait for. The server loads it
 * first with `loadRoute()`, and in the browser the dashboard keeps the
 * server's HTML until its code arrives.
 */
import { component, lazy } from 'visage-dom'
import { Outlet, route, type RouteEntry } from 'visage-router'
import { SiteFooter } from 'visage/site-footer'

import { NotFoundPage } from './components/not-found/index.tsx'
import { HomePage } from './pages/home/index.tsx'

export const shell = route({ path: '/' })
export const home = route({ parent: shell, path: '' })
/** Outside the shell: the app has no footer. */
export const app = route({ path: '/app' })
export const docs = route({ parent: shell, path: 'docs' })
export const docsPage = route({ parent: shell, path: 'docs/:name' })
/** Any other address. */
const notFound = route({ parent: shell, path: '*' })

/** The footer under the Home page and the docs. The site bar is in the screens: the Home page has it under its hero. */
const Shell = component(function* Shell() {
  yield () => (
    <>
      <Outlet />
      <SiteFooter site="agent-tunnel" />
    </>
  )
})

/** 1 view for every page of the docs: their HTML is in its chunk. */
const docsView = lazy(() => import('./pages/docs/index.tsx').then((module) => module.DocsPage))

export const ROUTES: readonly RouteEntry[] = [
  { route: shell, component: Shell },
  { route: home, component: HomePage },
  { route: docs, component: docsView },
  { route: docsPage, component: docsView },
  { route: notFound, component: NotFoundPage },
  // Most visitors go on to the app, so the Share page is in the cache before the move.
  {
    route: app,
    component: lazy(() => import('./pages/share/index.tsx').then((module) => module.SharePage), { preload: true }),
  },
]
