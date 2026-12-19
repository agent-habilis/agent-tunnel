/**
 * The Home page, the landing page at `/app/`. Its content is static HTML
 * (home.html), shown at the first paint with no script. The parts that act
 * are mounted over their static copies, which they render the same, so the
 * swap shows nothing: the picker, and the Copy buttons of the install steps.
 */
import { render } from 'visage-dom'

import { Picker } from '../../components/picker/index.tsx'
import { copy } from '../../components/toast/index.tsx'

const HINT =
  'A live folder reads each file when a viewer asks for it, so your edits show on their next request. A folder is a snapshot of the files when you pick them.'

export function mountHome(): void {
  render(<Picker landing hint={HINT} />, document.querySelector('#pick-root')!)
  // The install commands: each Copy button copies its command.
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
    button.onclick = () => void copy(button.dataset.copy!)
  }
}
