/**
 * The app at `/` and `/dashboard`: the router over the 2 screens (routes.tsx).
 * The server renders the landing page to HTML (render-pages.tsx). In the
 * browser it is the client component that hydrates the whole page, and the
 * Share page's code loads only when the dashboard shows.
 */
// Before the first render: visage-router needs it where the browser has none.
import './utils/disposable-stack/index.ts'

import { component, untrack } from 'visage-dom'
import { Router, browserHistory, memoryHistory } from 'visage-router'

import { ROUTES } from './routes.tsx'
import { prepare } from './state.ts'
import { pageBase } from './utils/route/index.ts'

export const App = component(function* App(props: { path: string }) {
  // The server has no address bar: it renders the path of the request.
  const history = this.server ? memoryHistory([untrack(() => props.path)]) : browserHistory({ base: pageBase(location.pathname) })
  const render = () => <Router routes={ROUTES} history={history} />
  yield this.client(render)
  prepare()
  yield render
})
