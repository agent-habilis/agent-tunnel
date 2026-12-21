/**
 * The site bar: visage's glass capsule at the top, with the brand, the
 * landing page's section links (hidden on the dashboard, home.css), and
 * GitHub.
 */
import { component } from 'visage-dom'

import { onScreenLink } from '../../screen.ts'
import { HOME_PATH } from '../../utils/route.ts'

export const SiteBar = component(function* SiteBar() {
  const render = () => (
    <header class="sitebar">
      <nav class="sitebar-box" attrs={{ 'aria-label': 'Main' }}>
        {/* To the landing page, on either screen, with no load: a share runs on. */}
        <a class="sitebar-name" href={HOME_PATH} onclick={onScreenLink(HOME_PATH)}>
          <span class="i-badge brand-badge" attrs={{ 'aria-hidden': 'true' }}>
            <span class="i i-tram"></span>
          </span>
          agent-tunnel
        </a>
        <span class="sitebar-links row row--tight">
          <a class="pill" href="#overview">
            Overview
          </a>
          <a class="pill" href="#install">
            Install
          </a>
          <a class="pill" href="#features">
            Features
          </a>
        </span>
        <a class="btn" href="https://github.com/agent-habilis/agent-tunnel">
          GitHub
        </a>
      </nav>
    </header>
  )
  yield this.client(render)
  yield render
})
