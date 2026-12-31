/**
 * The site bar: visage's glass capsule at the top, with the brand and the 2
 * pages of the site, Home and App. Both fit beside the brand on a phone.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { tunnelMark } from '../tunnels/index.ts'
import { app, home } from '../../routes.tsx'
import { screenLink } from '../../screen.ts'

export const SiteBar = component(function* SiteBar() {
  const routing = this.inject(Routing)
  /** A link to a page. With no load, on either screen: a share runs on. */
  const page = (name: string, to: typeof home) => (
    <a
      class="pill"
      href={routing.href(to)}
      attrs={routing.location.value.pathname === to.pattern ? { 'aria-current': 'page' } : {}}
      onclick={screenLink(routing, to)}
    >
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
        {page('App', app)}
      </nav>
    </header>
  )
})
