/**
 * The 2 ways to share, a folder or files, at the start of the app. Each is
 * live where the browser can (each request reads the file on disk as it is
 * then), else a snapshot of the pick. A pick starts the share in place; the
 * screen is the dashboard once the provider is up.
 */
import { component } from 'visage-dom'
import { Routing } from 'visage-router'

import { pickFiles, pickFolder } from '../../utils/pick.ts'
import { endProgress, showError, startProgress } from '../toast/index.tsx'
import { filesSource, liveSource, pickedEntries, snapshotSource, type FileSource } from '../../utils/sources.ts'
import { app } from '../../routes.tsx'
import { moveTo } from '../../screen.ts'
import { cancelStart, phase, share } from '../../state.ts'

type Kind = 'folder' | 'files'

/** The ids are those the end-to-end tests click. */
export const Picker = component(function* Picker() {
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
      (apply) => moveTo(routing, app, apply),
    )
  }

  yield () => {
    const busy = phase.value !== 'idle'
    return (
      <div class="row row--wrap fill-row" id="pick">
        <button type="button" class="btn btn--primary btn--lg" id="share-folder" disabled={busy} onclick={() => pick('folder')}>
          Share folder
        </button>
        <button type="button" class="btn btn--lg" id="share-file" disabled={busy} onclick={() => pick('files')}>
          Share files
        </button>
      </div>
    )
  }
})
