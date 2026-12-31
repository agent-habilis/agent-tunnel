/**
 * The site bar: visage's glass capsule at the top, with the brand and the 3
 * parts of the site: Home, Docs and App. They fit beside the brand on a phone;
 * the docs, which have pages of their own, give a `menu` that takes their place
 * there (docs.css).
 */
import { type Child, component } from 'visage-dom'
import { Routing } from 'visage-router'

import { tunnelMark } from '../tunnels/index.ts'
import { app, docs, home } from '../../routes.tsx'
import { screenLink } from '../../screen.ts'

export const SiteBar = component<{ menu?: Child }>(function* SiteBar(props) {
  const routing = this.inject(Routing)
  /** The open part of the site: `page`, or `true` on a page below it. */
  const current = (pattern: string) => {
    const { pathname } = routing.location.value
    if (pathname === pattern) return { 'aria-current': 'page' }
    return pattern !== '/' && pathname.startsWith(`${pattern}/`) ? { 'aria-current': 'true' } : {}
  }
  /** A link to a page. With no load, on every screen: a share runs on. */
  const page = (name: string, to: typeof home) => (
    <a class="pill" href={routing.href(to)} attrs={current(to.pattern)} onclick={screenLink(routing, to)}>
      {name}
    </a>
  )
  yield () => (
    <header class="sitebar">
      <nav class="sitebar-box" attrs={{ 'aria-label': 'Main' }}>
        <a class="sitebar-name" href={routing.href(home)} onclick={screenLink(routing, home)}>
          {tunnelMark()}
          agent-tunnel
        </a>
        {page('Home', home)}
        {page('Docs', docs)}
        {page('App', app)}
        {props.menu ?? null}
      </nav>
    </header>
  )
})
