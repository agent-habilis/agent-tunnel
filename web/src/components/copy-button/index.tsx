/** A button that copies `text` and says so in a toast. */
import { component } from 'visage-dom'

import { copy } from '../toast/index.tsx'

export const CopyButton = component<{ text: string; label: string }>(function* CopyButton(props) {
  yield () => (
    <button class="icon-btn" type="button" attrs={{ 'aria-label': props.label }} onclick={() => void copy(props.text)}>
      <span class="i i-copy"></span>
    </button>
  )
})
