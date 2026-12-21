/**
 * Keeps the screen in step with the address: Back and Forward move between the
 * Home page and the Share page with no load, so a share runs on. The server
 * sets the first screen in the HTML. It renders nothing.
 */
import { component, listen } from 'visage-dom'

import { showView } from '../../screen.ts'
import { prepare } from '../../state.ts'

export const ScreenSync = component(function* ScreenSync() {
  const render = () => null
  yield this.client(render)
  prepare()
  using _popstate = listen(window, 'popstate', () => showView())
  yield render
})
