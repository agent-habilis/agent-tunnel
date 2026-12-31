/**
 * Join a share: a field for the link that somebody shares, or its hash. It
 * opens the share on this site, whatever host the link has.
 */
import { component, signal } from 'visage-dom'

import { joinTarget, pageBase } from '../../utils/route/index.ts'
import { phase } from '../../state.ts'

const REASONS = {
  empty: 'Paste a share link or its hash.',
  pipe: 'This is a ticket of agent-tunnel pipe, not a share. Use it in a terminal.',
  unknown: 'This is not a share link, or a part of it is missing.',
}

export const Join = component(function* Join() {
  const error = signal('')
  let field: HTMLInputElement | null = null
  const join = (event: Event) => {
    event.preventDefault()
    const target = joinTarget(field?.value ?? '')
    error.value = 'error' in target ? REASONS[target.error] : ''
    if ('error' in target) {
      field?.focus()
      return
    }
    // This tab is the server of its share, which a load would end: also of one
    // that starts or stops now. And a page in the frame of a share stays there.
    if (phase.value !== 'idle' || pageBase(location.pathname) !== '') window.open(target.path, '_blank', 'noopener')
    else location.assign(target.path)
  }
  yield () => (
    <form class="join" id="join" onsubmit={join} attrs={{ novalidate: '' }}>
      <label class="visually-hidden" attrs={{ for: 'join-link' }}>
        Share link or hash
      </label>
      <input
        id="join-link"
        class="input"
        type="text"
        ref={(element: HTMLInputElement | null) => (field = element)}
        oninput={() => (error.value = '')}
        attrs={{
          placeholder: 'Link or hash',
          'aria-describedby': 'join-error',
          'aria-invalid': String(error.value !== ''),
          autocomplete: 'off',
          autocapitalize: 'off',
          autocorrect: 'off',
          spellcheck: 'false',
          inputmode: 'url',
          enterkeyhint: 'go',
        }}
      />
      <div class="error-inline" id="join-error" attrs={{ role: 'alert' }}>
        {error.value}
      </div>
      <button type="submit" class="btn btn--lg" id="join-open">
        Join
      </button>
    </form>
  )
})
