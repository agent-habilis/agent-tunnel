/**
 * The page for an address that the site does not have: the server answers with
 * it. No script runs on it: its links are plain ones.
 */
import { component } from 'visage-dom'

import { HOME_PATH } from '../../utils/route/index.ts'
import { SiteBar } from '../site-bar/index.tsx'

export const NotFoundPage = component(function* NotFoundPage() {
  const hidden = { 'aria-hidden': 'true' }
  yield () => (
    <>
      <SiteBar />
      <main class="alone" id="main" attrs={{ tabindex: '-1' }}>
        <div class="empty">
          <span class="i-badge" attrs={hidden}>
            <span class="i i-circle-question"></span>
          </span>
          <h1 class="h3">Page not found</h1>
          <p>There is no such page on this site.</p>
        </div>
        <a class="btn btn--primary btn--lg" href={HOME_PATH}>
          Go to Home
          <span class="i i-arrow-right" attrs={hidden}></span>
        </a>
      </main>
    </>
  )
})
