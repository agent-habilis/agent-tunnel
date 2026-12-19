/**
 * The app at `/app/` and `/app/share/`: the site bar, and the 2 screens of 1
 * document, the Home page and the Share page. `data-view` on the root shows
 * one of them (screen.ts, home.css). The server renders this to HTML at start
 * (ssr.ts), and the browser renders it again over that HTML.
 */
import { component } from 'visage-dom'

import { SiteBar } from './components/site-bar/index.tsx'
import { HomePage } from './pages/home/index.tsx'
import { SharePage } from './pages/share/index.tsx'

export const App = component(function* () {
  yield () => (
    <>
      <SiteBar />
      <HomePage />
      <SharePage />
    </>
  )
})
