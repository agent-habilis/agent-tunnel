/**
 * An (i) button with a word more about what it sits next to, in a tooltip: any text, next to any value or label. `id` names the tip (the
 * button's `aria-describedby`), `label` is what the button says to a screen
 * reader, and the children are the tip. The text is always in the page, as the
 * button's description.
 *
 * A press opens it and a press again closes it, as does a press anywhere
 * else, Escape, or the focus leaving. A mouse also opens it on hover
 * (info-tip.css, only where the device can hover: iOS keeps a tapped element
 * hovered, and the tip would never close).
 */
import { component, signal, type Child } from 'visage-dom'

import { infoIcon } from '../icons/index.ts'

export const InfoTip = component<{ id: string; label: string; children?: Child | Child[] }>(function* InfoTip(props) {
  const open = signal(false)
  let root: HTMLElement | null = null
  // A press outside closes it. `pointerdown`, not `click`: iOS sends no click
  // for a tap on what is not a control.
  // Not on the server, which renders it.
  if (typeof document !== 'undefined')
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (open.value && root && !(event.target instanceof Node && root.contains(event.target))) open.value = false
      },
      { signal: this.aborted },
    )
  yield () => (
    <span class="info-tip" ref={(element) => (root = element)} dataset={{ open: String(open.value) }}>
      <button
        type="button"
        class="info-btn"
        attrs={{ 'aria-label': props.label, 'aria-describedby': props.id, 'aria-expanded': String(open.value) }}
        onclick={() => (open.value = !open.value)}
        onkeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape') open.value = false
        }}
        onblur={() => (open.value = false)}
      >
        {infoIcon()}
      </button>
      <span class="info-tip-text" id={props.id} role="tooltip">
        {props.children}
      </span>
    </span>
  )
})
