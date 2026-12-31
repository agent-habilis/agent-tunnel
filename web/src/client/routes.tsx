/**
 * The routes of the page at `/` and `/app` (app.tsx): the Home page,
 * which leads to the app, and the Share page, which is the app. A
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

import { SiteFooter } from './components/site-footer/index.tsx'
import { HomePage } from './pages/home/index.tsx'

export const shell = route({ path: '/' })
export const home = route({ parent: shell, path: '' })
export const app = route({ parent: shell, path: 'app' })

/** The footer under each screen. The site bar is in the screens: the Home page has it under its hero. */
const Shell = component(function* Shell() {
  yield () => (
    <>
      <Outlet />
      <SiteFooter />
    </>
  )
})

export const ROUTES: readonly RouteEntry[] = [
  { route: shell, component: Shell },
  { route: home, component: HomePage },
  // Most visitors go on to the app, so the Share page is in the cache before the move.
  {
    route: app,
    component: lazy(() => import('./pages/share/index.tsx').then((module) => module.SharePage), { preload: true }),
  },
]
