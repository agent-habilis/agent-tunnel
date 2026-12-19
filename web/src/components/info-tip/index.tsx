/**
 * An (i) button with a word more about what it sits next to, in visage's
 * tooltip: any text, next to any value or label. `id` names the tip (the
 * button's `aria-describedby`), `label` is what the button says to a screen
 * reader, and the children are the tip. The tip shows while the button is hovered or focused (home.css): a
 * tap focuses it, as Safari does not on its own, and a tap elsewhere or Escape
 * hides it. The text is always in the page, as the button's description.
 */
import { component, type Child } from 'visage-dom'

export const InfoTip = component<{ id: string; label: string; children?: Child | Child[] }>(function* (props) {
  yield () => (
    <span class="info-tip">
      <button
        type="button"
        class="info-btn"
        attrs={{ 'aria-label': props.label, 'aria-describedby': props.id }}
        onclick={(event: MouseEvent) => (event.currentTarget as HTMLButtonElement).focus()}
        onkeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape') (event.currentTarget as HTMLButtonElement).blur()
        }}
      >
        <span class="i i-info"></span>
      </button>
      <span class="tooltip info-tip-text" id={props.id} role="tooltip">
        {props.children}
      </span>
    </span>
  )
})
