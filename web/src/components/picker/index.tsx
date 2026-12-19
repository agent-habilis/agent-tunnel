/**
 * The 3 ways to share (a live folder, a folder, a file), the reload switch, and a status line: on the landing
 * page and on the idle dashboard. A pick starts the share in place; the
 * screen moves to the dashboard once the provider is up.
 */
import { component, signal } from 'visage-dom'

import { pickFile, pickFolderFiles, pickLiveFolder } from '../../utils/pick.ts'
import { endProgress, showError, startProgress } from '../toast/index.tsx'
import { fileSource, liveSource, pickedEntries, snapshotSource } from '../../utils/sources.ts'
import { changeScreen, onScreenLink, toDashboard } from '../../screen.ts'
import { phase, session, share } from '../../state.ts'
import { SHARE_PATH } from '../../utils/route.ts'

type Kind = 'live' | 'snapshot' | 'file'

const WHAT: Record<Kind, string> = { live: 'a live folder', snapshot: 'a folder snapshot', file: 'a file' }

/** `landing`: the landing page's picker, with the ids the end-to-end tests click. */
export const Picker = component<{ landing?: boolean }>(function* (props) {
  const reload = signal(true)

  const pick = (kind: Kind) => {
    // Busy from this click, and said so: the page hears nothing between the
    // dialog closing and the files coming, which takes a while for a big
    // folder in Safari. A cancel in the dialog ends both.
    phase.value = 'starting'
    startProgress(kind === 'file' ? 'Waiting for the file…' : 'Waiting for the folder…', 'Waiting…')
    // The picker opens in this click: an await first would spend the activation.
    const picked =
      kind === 'live'
        ? pickLiveFolder().then(liveSource)
        : kind === 'snapshot'
          ? pickFolderFiles().then((files) => snapshotSource(pickedEntries(files)))
          : pickFile().then(fileSource)
    void share(
      picked,
      WHAT[kind],
      { reload: reload.peek(), report: showError, progress: { start: startProgress, end: endProgress } },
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
          <div class="strong">{`Sharing ${current.what.charAt(0).toLowerCase()}${current.what.slice(1)} from this tab.`}</div>
          <div class="row row--wrap">
            <a class="btn btn--primary btn--lg" href={SHARE_PATH} onclick={onScreenLink(SHARE_PATH)}>
              Open the dashboard
            </a>
          </div>
        </div>
      )
    return (
      <div class="stack picker" id={id('pick')}>
        <div class="row row--wrap">
          {/* On every browser, as the server renders it: CSS hides it where there is no live picker. */}
          <button type="button" class="btn btn--primary btn--lg needs-live" id={id('share-live')} disabled={busy} onclick={() => pick('live')}>
            Share a live folder
          </button>
          <button type="button" class="btn btn--primary btn--lg" id={id('share-snapshot')} disabled={busy} onclick={() => pick('snapshot')}>
            Share a folder
          </button>
          <button type="button" class="btn btn--lg" id={id('share-file')} disabled={busy} onclick={() => pick('file')}>
            Share a file
          </button>
        </div>
        <div class="row reload-row needs-live" id={id('reload-row')}>
          <button
            class="toggle reload"
            id={id('reload')}
            type="button"
            role="switch"
            attrs={{ 'aria-checked': String(reload.value), 'aria-label': "Reload the viewers' pages when a file of a live folder changes" }}
            onclick={() => (reload.value = !reload.peek())}
          ></button>
          <span class="quiet">Reload the viewers' pages when a file of a live folder changes</span>
        </div>
      </div>
    )
  }
})
