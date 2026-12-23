/**
 * The site bar: visage's glass capsule at the top, with the brand, the
 * landing page's section links (on the Home page only), and GitHub.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { home } from '../../routes.tsx'
import { screenLink } from '../../screen.ts'

export const SiteBar = component(function* SiteBar() {
  const routing = this.inject(Routing)
  yield () => (
    <header class="sitebar">
      <nav class="sitebar-box" attrs={{ 'aria-label': 'Main' }}>
        {/* To the landing page, on either screen, with no load: a share runs on. */}
        <a class="sitebar-name" href={routing.href(home)} onclick={screenLink(routing, home)}>
          <span class="i-badge brand-badge" attrs={{ 'aria-hidden': 'true' }}>
            <span class="i i-tram"></span>
          </span>
          agent-tunnel
        </a>
        {routing.location.value.pathname === routing.href(home) && (
          <span class="sitebar-links row row--tight">
            <a class="pill" href="#overview">
              Overview
            </a>
            <a class="pill" href="#install">
              Install
            </a>
            <a class="pill" href="#pipe">
              Pipe
            </a>
            <a class="pill" href="#features">
              Features
            </a>
          </span>
        )}
        <a class="btn" href="https://github.com/agent-habilis/agent-tunnel">
          GitHub
        </a>
      </nav>
    </header>
  )
})
