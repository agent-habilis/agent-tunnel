/** A message of the viewer in place of the shared page (utils/message). Styles in shell.css. */
import { component, type ReadonlySignal } from 'visage-dom'

import type { Message } from '../../utils/message/index.ts'

/** `onPress`: the button of a message that has no link. */
export const MessageView = component<{ message: ReadonlySignal<Message | null>; onPress: () => void }>(
  function* MessageView(props) {
    const hidden = { 'aria-hidden': 'true' }
    yield () => {
      const message = props.message.value
      const button = message?.button
      const label = button && (
        <>
          {button.label}
          <span class="message-symbol" dataset={{ icon: button.icon }} attrs={hidden}></span>
        </>
      )
      return (
        <div id="message" dataset={{ message: message?.name ?? 'none' }}>
          {/* Always there: a screen reader reads out what comes into it. */}
          <div role="status">
            {message && (
              <div class="message-text">
                <span class="message-icon" attrs={hidden}>
                  <span class="message-symbol" dataset={{ icon: message.icon }}></span>
                </span>
                <h1>{message.title}</h1>
                <p>{message.text}</p>
              </div>
            )}
          </div>
          {button &&
            (button.href === undefined ? (
              <button type="button" class="message-button" dataset={{ quiet: button.quiet === true }} onclick={props.onPress}>
                {label}
              </button>
            ) : (
              <a class="message-button" href={button.href}>
                {label}
              </a>
            ))}
        </div>
      )
    }
  },
)
