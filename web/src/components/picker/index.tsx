/**
 * The 2 ways to share, a folder or a file: on the landing page and on the idle
 * dashboard. Each is live where the browser can (each request reads the file
 * on disk as it is then), else a snapshot of the pick. A pick starts the share
 * in place; the screen moves to the dashboard once the provider is up.
 */
import { component } from 'visage-dom'

import { pickAnyFile, pickFolder } from '../../utils/pick.ts'
import { endProgress, showError, startProgress } from '../toast/index.tsx'
import { fileSource, liveSource, pickedEntries, snapshotSource, type FileSource } from '../../utils/sources.ts'
import { changeScreen, onScreenLink, toDashboard } from '../../screen.ts'
import { phase, session, share } from '../../state.ts'
import { SHARE_PATH } from '../../utils/route.ts'

type Kind = 'folder' | 'file'

/** `landing`: the landing page's picker, with the ids the end-to-end tests click. */
export const Picker = component<{ landing?: boolean }>(function* (props) {
  const pick = (kind: Kind) => {
    // Busy from this click, and said so: the page hears nothing between the
    // dialog closing and the files coming, which takes a while for a big
    // folder in Safari. A cancel in the dialog ends both.
    phase.value = 'starting'
    startProgress(`Waiting for the ${kind}…`, 'Waiting…')
    // The picker opens in this click: an await first would spend the activation.
    const picked: Promise<FileSource> =
      kind === 'folder'
        ? pickFolder().then((folder) => (Array.isArray(folder) ? snapshotSource(pickedEntries(folder)) : liveSource(folder)))
        : pickAnyFile().then(fileSource)
    void share(
      picked,
      `a ${kind}`,
      { report: showError, progress: { start: startProgress, end: endProgress } },
      (apply) =>
        changeScreen(() => {
          toDashboard()
          apply()
        }),
    )
  }

  yield () => {
    const busy = phase.value !== 'idle'
    const id = (name: string) => (props.landing ? name : undefined)
    const current = session.value
    // This tab shares already, and the landing page shows: say so, and lead back.
    if (current && props.landing)
      return (
        <div class="stack picker" id={id('pick')}>
          {/* The button at the left, the dashboard's badge at the card's
              bottom right, so the 2 screens say it the same way. */}
          <div class="row row--wrap fill-row picker-sharing">
            <a class="btn btn--primary btn--lg" href={SHARE_PATH} onclick={onScreenLink(SHARE_PATH)}>
              Open the dashboard
            </a>
            <span class="badge" dataset={{ hue: 'green' }}>
              <span class="dot" dataset={{ hue: 'green' }}></span>Sharing
            </span>
          </div>
        </div>
      )
    return (
      <div class="stack picker" id={id('pick')}>
        <div class="row row--wrap fill-row">
          <button type="button" class="btn btn--primary btn--lg" id={id('share-folder')} disabled={busy} onclick={() => pick('folder')}>
            Share a folder
          </button>
          <button type="button" class="btn btn--lg" id={id('share-file')} disabled={busy} onclick={() => pick('file')}>
            Share a file
          </button>
        </div>
      </div>
    )
  }
})
