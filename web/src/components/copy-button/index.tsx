/**
 * A button that copies `text` and says so in a toast. A client component: the
 * rest of the install card is HTML from the server.
 */
import { component } from 'visage-dom'

import { copy } from '../toast/index.tsx'

export const CopyButton = component<{ text: string; label: string }>(function* CopyButton(props) {
  const render = () => (
    <button class="icon-btn" type="button" attrs={{ 'aria-label': props.label }} onclick={() => void copy(props.text)}>
      <span class="i i-copy"></span>
    </button>
  )
  yield this.client(render)
  yield render
})
