/**
 * The app at `/` and `/dashboard`: the site bar, the 2 screens of 1
 * document, the Home page and the Share page, and the footer under both. `data-view` on the root shows
 * one of them (screen.ts, home.css). The server renders this to HTML at start
 * (render-pages.tsx). In the browser, only its client components run.
 */
import { component } from 'visage-dom'

import { ScreenSync } from './components/screen-sync/index.tsx'
import { SiteBar } from './components/site-bar/index.tsx'
import { SiteFooter } from './components/site-footer/index.tsx'
import { HomePage } from './pages/home/index.tsx'
import { SharePage } from './pages/share/index.tsx'

export const App = component(function* App() {
  yield () => (
    <>
      <ScreenSync />
      <SiteBar />
      <HomePage />
      <SharePage />
      <SiteFooter />
    </>
  )
})
