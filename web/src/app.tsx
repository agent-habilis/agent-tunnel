/**
 * The app at `/` and `/dashboard`: the site bar, the 2 screens of 1
 * document, the Home page and the Share page, and the footer under both. `data-view` on the root shows
 * one of them (screen.ts, home.css). The server renders this to HTML at start
 * (render-pages.tsx), and the browser renders it again over that HTML.
 */
import { component } from 'visage-dom'

import { SiteBar } from './components/site-bar/index.tsx'
import { SiteFooter } from './components/site-footer/index.tsx'
import { HomePage } from './pages/home/index.tsx'
import { SharePage } from './pages/share/index.tsx'

export const App = component(function* App() {
  yield () => (
    <>
      <SiteBar />
      <HomePage />
      <SharePage />
      <SiteFooter />
    </>
  )
})
