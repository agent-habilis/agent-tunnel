/**
 * On a phone or tablet, Open shows the share in a layer over the app: a tab of
 * its own would put this one in the background, where the system stops it, and
 * the share with it. A native modal dialog: the focus goes in and comes back,
 * and Escape closes it. Styles in home.css.
 */
import { component, signal } from 'visage-dom'

import { noteOwnViewer, ownViewers } from '../../connections/index.ts'
import { isLayerStep, leaveStep, makeStep, settle } from '../../utils/layer-step/index.ts'
import { HAND_HELD } from '../../utils/wake-lock/index.ts'

/** A page of the share can not take the whole tab with a link to `_top`: that would end the share. */
const SANDBOX =
  'allow-same-origin allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox'

/** A click on Open: the layer on a phone or tablet, the browser's own new tab elsewhere. */
export function openPreview(event: MouseEvent, link: string): void {
  if (!matchMedia(HAND_HELD).matches || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
  event.preventDefault()
  shown.value = link
}

const shown = signal<string | null>(null)

export const SharePreview = component(function* SharePreview() {
  let dialog: HTMLDialogElement | null = null

  /** The layer goes at once. Its page stays until its steps of the history are behind us. */
  const close = async () => {
    noteOwnViewer()
    dialog?.close()
    await leaveStep()
    shown.value = null
  }
  const onDialog = (element: HTMLDialogElement | null) => {
    dialog = element
    if (!element || element.open) return
    element.showModal()
    makeStep()
  }
  /** The viewer in it says which one it is, and is not counted. */
  const onFrame = (frame: HTMLIFrameElement | null) => {
    ownViewers.source = frame && (() => (frame.contentWindow as { agentTunnelViewer?: string } | null)?.agentTunnelViewer)
  }
  if (!this.server)
    addEventListener(
      'popstate',
      (event: PopStateEvent) => {
        if (!dialog?.open || isLayerStep(event.state)) return
        settle(event.state)
        noteOwnViewer()
        dialog.close()
        shown.value = null
      },
      { signal: this.aborted },
    )

  yield () => {
    const link = shown.value
    if (link === null) return null
    return (
      <dialog
        class="share-preview"
        id="share-preview"
        ref={onDialog}
        oncancel={(event) => {
          event.preventDefault()
          void close()
        }}
        attrs={{ 'aria-labelledby': 'preview-title' }}
      >
        <iframe ref={onFrame} src={link} title="Your share" attrs={{ sandbox: SANDBOX }}></iframe>
        {/* Below the page, where the thumb is. */}
        <div class="preview-bar">
          <h2 id="preview-title">Preview of your share</h2>
          <button type="button" class="btn" id="preview-close" autofocus onclick={() => void close()}>
            Close
          </button>
        </div>
      </dialog>
    )
  }
})
