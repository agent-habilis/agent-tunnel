/**
 * The routes of the page at `/` and `/dashboard` (app.tsx): the Home page,
 * which starts a share in place, and the Share page, the sharer dashboard. A
 * move between them is no load: the tab is the server, and a load would end
 * the share.
 *
 * The Share page is a `lazy()` view, so its code is a chunk of its own that
 * the Home page does not load until the dashboard opens. The server loads it
 * first with `loadRoute()`, and in the browser the dashboard keeps the
 * server's HTML until its code arrives.
 */
import { component, lazy } from 'visage-dom'
import { Outlet, route, type RouteEntry } from 'visage-router'

import { SiteBar } from './components/site-bar/index.tsx'
import { SiteFooter } from './components/site-footer/index.tsx'
import { HomePage } from './pages/home/index.tsx'

export const shell = route({ path: '/' })
export const home = route({ parent: shell, path: '' })
export const dashboard = route({ parent: shell, path: 'dashboard' })

/** The site bar and the footer around each screen. */
const Shell = component(function* Shell() {
  yield () => (
    <>
      <SiteBar />
      <Outlet />
      <SiteFooter />
    </>
  )
})

export const ROUTES: readonly RouteEntry[] = [
  { route: shell, component: Shell },
  { route: home, component: HomePage },
  // Most visitors go on to share a folder, so the Share page is in the cache before the move.
  {
    route: dashboard,
    component: lazy(() => import('./pages/share/index.tsx').then((module) => module.SharePage), { preload: true }),
  },
]
