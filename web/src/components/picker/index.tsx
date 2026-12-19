/**
 * The 3 ways to share, the reload switch, and a status line: on the landing
 * page and on the idle dashboard. A pick starts the share in place; the
 * screen moves to the dashboard once the provider is up.
 */
import { component, signal } from 'visage-dom'

import { pickFolderFiles, pickLiveFolder } from '../../utils/pick.ts'
import { endProgress, startProgress } from '../toast/index.tsx'
import { liveSource, pickedEntries, snapshotSource, type FileSource } from '../../utils/sources.ts'
import { changeScreen, onScreenLink, toDashboard } from '../../screen.ts'
import { phase, session, share } from '../../state.ts'
import { SHARE_PATH } from '../../utils/route.ts'

type Kind = 'live' | 'snapshot' | 'sample'

const WHAT: Record<Kind, string> = { live: 'a live folder', snapshot: 'a folder snapshot', sample: 'the sample site' }

/** The sample site, from the web server, as a snapshot in this tab. */
async function sampleSource(): Promise<FileSource> {
  const paths: string[] = await (await fetch('/sample/manifest.json')).json()
  const entries = await Promise.all(
    paths.map(async (path) => {
      const blob = await (await fetch(`/sample/${path}`)).blob()
      return { path, file: new File([blob], path.split('/').at(-1)!) }
    }),
  )
  return snapshotSource(entries)
}

/**
 * `landing`: the landing page's picker, with the ids the end-to-end tests click.
 * `hint`: a line under the buttons, or none.
 */
export const Picker = component<{ landing?: boolean; hint?: string }>(function* (props) {
  const status = signal('')
  const reload = signal(true)

  const pick = (kind: Kind) => {
    // Busy from this click, and said so: the page hears nothing between the
    // dialog closing and the files coming, which takes a while for a big
    // folder in Safari. A cancel in the dialog ends both.
    phase.value = 'starting'
    if (kind !== 'sample') startProgress('Waiting for the folder…', 'Waiting…')
    // The picker opens in this click: an await first would spend the activation.
    const picked =
      kind === 'live'
        ? pickLiveFolder().then(liveSource)
        : kind === 'snapshot'
          ? pickFolderFiles().then((files) => snapshotSource(pickedEntries(files)))
          : sampleSource()
    void share(
      picked,
      WHAT[kind],
      { reload: reload.peek(), report: (message) => (status.value = message), progress: { start: startProgress, end: endProgress } },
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
          <p class="strong">{`Sharing ${current.what.charAt(0).toLowerCase()}${current.what.slice(1)} from this tab.`}</p>
          <div class="row row--wrap">
            <a class="btn btn--primary btn--lg" href={SHARE_PATH} onclick={onScreenLink(SHARE_PATH)}>
              Open the dashboard
            </a>
          </div>
          <p class="quiet hint">Keep this tab open: it is the server.</p>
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
          <button type="button" class="btn btn--lg" id={id('share-sample')} disabled={busy} onclick={() => pick('sample')}>
            Try the sample site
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
        {props.hint ? <p class="quiet hint">{props.hint}</p> : null}
        <p class="share-status" id={id('status')} role="status">
          {/* Empty, nothing: a hole the server's HTML holds as is, not an empty text it cannot. */}
          {status.value || null}
        </p>
      </div>
    )
  }
})
