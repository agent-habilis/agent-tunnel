/**
 * The message of the viewer when nobody answers (utils/wait-sign), in place of
 * the loading ring. Styles in shell.css.
 */
import { component, type ReadonlySignal } from 'visage-dom'

import type { Sign } from '../../utils/wait-sign/index.ts'

/** The sharer may be closed, in the background or without a network: the viewer can not tell which. */
const TEXTS = {
  waiting: {
    icon: 'unplug',
    title: 'Waiting for the sharer',
    text: 'The tab or the command that shares this may be closed or in the background. Keep this page open: it goes on trying.',
  },
  offline: { icon: 'wifi-off', title: 'You are offline', text: 'This page opens once you have a connection again.' },
}

export const WaitSignView = component<{ sign: ReadonlySignal<Sign>; onAgain: () => void }>(function* WaitSignView(props) {
  yield () => {
    const sign = props.sign.value
    const texts = sign === 'none' ? null : TEXTS[sign]
    return (
      <div id="wait-sign" class="message" dataset={{ sign }}>
        {/* Always there: a screen reader reads out what comes into it. */}
        <div role="status">
          {texts && (
            <div class="message-text">
              <span class="message-icon" dataset={{ icon: texts.icon }} attrs={{ 'aria-hidden': 'true' }}></span>
              <h1>{texts.title}</h1>
              <p>{texts.text}</p>
            </div>
          )}
        </div>
        {texts && (
          <button type="button" onclick={props.onAgain}>
            Try now
          </button>
        )}
      </div>
    )
  }
})
