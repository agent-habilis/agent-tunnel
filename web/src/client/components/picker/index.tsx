/**
 * The 2 ways to share, a folder or files: on the landing page and on the idle
 * dashboard. Each is live where the browser can (each request reads the file
 * on disk as it is then), else a snapshot of the pick. A pick starts the share
 * in place; the screen moves to the dashboard once the provider is up.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { pickFiles, pickFolder } from '../../utils/pick.ts'
import { endProgress, showError, startProgress } from '../toast/index.tsx'
import { filesSource, liveSource, pickedEntries, snapshotSource, type FileSource } from '../../utils/sources.ts'
import { dashboard } from '../../routes.tsx'
import { moveTo, screenLink } from '../../screen.ts'
import { cancelStart, phase, ready, session, share } from '../../state.ts'

type Kind = 'folder' | 'files'

/** `landing`: the landing page's picker, with the ids the end-to-end tests click. */
export const Picker = component<{ landing?: boolean }>(function* Picker(props) {
  const routing = this.inject(Routing)
  const pick = (kind: Kind) => {
    // Busy from this click, and said so: the page hears nothing between the
    // dialog closing and the files coming, which takes a while for a big
    // folder in Safari. A cancel in the dialog ends both.
    phase.value = 'starting'
    startProgress(`Waiting for the ${kind}…`, 'Waiting…', cancelStart)
    // The picker opens in this click: an await first would spend the activation.
    const picked: Promise<FileSource> =
      kind === 'folder'
        ? pickFolder().then((folder) => (Array.isArray(folder) ? snapshotSource(pickedEntries(folder)) : liveSource(folder)))
        : pickFiles().then(filesSource)
    void share(
      picked,
      kind === 'folder' ? 'a folder' : 'the files',
      { report: showError, progress: { start: (title, short) => startProgress(title, short, cancelStart), end: endProgress } },
      (apply) => moveTo(routing, dashboard, apply),
    )
  }

  const render = () => {
    const busy = phase.value !== 'idle' || !ready.value
    const id = (name: string) => (props.landing ? name : undefined)
    const current = session.value
    // This tab shares already, on the landing page: lead back to the dashboard. The
    // Sharing badge is over the lead (pages/home).
    if (current && props.landing)
      return (
        <div class="stack picker" id={id('pick')}>
          <div class="row row--wrap fill-row">
            <a class="btn btn--primary btn--lg" href={routing.href(dashboard)} onclick={screenLink(routing, dashboard)}>
              Open the dashboard
            </a>
          </div>
        </div>
      )
    return (
      <div class="stack picker" id={id('pick')}>
        <div class="row row--wrap fill-row">
          <button
            type="button"
            class="btn btn--primary btn--lg"
            id={id('share-folder')}
            disabled={busy}
            onclick={() => pick('folder')}
          >
            Share folder
          </button>
          <button type="button" class="btn btn--lg" id={id('share-file')} disabled={busy} onclick={() => pick('files')}>
            Share files
          </button>
        </div>
      </div>
    )
  }
  yield render
})
