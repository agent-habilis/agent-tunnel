/**
 * The app at `/`, `/docs` and `/app`: the router over the screens (routes.tsx).
 * The server renders each to HTML (render-pages.tsx). In the
 * browser it is the client component that hydrates the whole page, and the
 * Share page's code loads apart from the rest.
 */
// Before the first render: visage-router needs it where the browser has none.
import './utils/disposable-stack/index.ts'

import { component, untrack } from 'visage-dom'
import { Router, browserHistory, loadRoute, memoryHistory } from 'visage-router'

import { ROUTES } from './routes.tsx'
import { changeScreen } from './screen.ts'
import { fadingHistory } from './utils/fading-history/index.ts'
import { passClicksInFade } from './utils/page-fade/index.ts'
import { pageBase } from './utils/route/index.ts'

export const App = component(function* App(props: { path: string }) {
  // The server has no address bar: it renders the path of the request.
  const history = this.server
    ? memoryHistory([untrack(() => props.path)])
    : fadingHistory(browserHistory({ base: pageBase(location.pathname) }), (path) => loadRoute(ROUTES, path), changeScreen)
  const render = () => <Router routes={ROUTES} history={history} />
  yield this.client(render)
  passClicksInFade(this.aborted)
  yield render
})
