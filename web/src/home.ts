/**
 * The home page at `/app/`: pick a folder, or the sample site, and serve it
 * from this tab.
 */
import type { Provider } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { mountBar, SAMPLE_MS, viewersText } from './bar.ts'
import { canPickLive, pickFolderFiles, pickLiveFolder } from './pick.ts'
import { startProvider } from './provide.ts'
import { shellPath } from './route.ts'
import { liveSource, pickedEntries, snapshotSource, type FileSource } from './sources.ts'
import { loadWasm } from './wasm.ts'

// Loaded at once, and awaited only after a pick: an await before a picker
// spends the user activation.
const wasmReady = loadWasm()

const pick = document.querySelector<HTMLElement>('#pick')!
const serving = document.querySelector<HTMLElement>('#serving')!
const bar = document.querySelector<HTMLElement>('#bar')!
const live = document.querySelector<HTMLButtonElement>('#share-live')!
const snapshot = document.querySelector<HTMLButtonElement>('#share-snapshot')!
const sample = document.querySelector<HTMLButtonElement>('#share-sample')!
const status = document.querySelector<HTMLElement>('#status')!
const reload = document.querySelector<HTMLButtonElement>('#reload')!
// A switch: `aria-checked` is its state.
reload.addEventListener('click', () =>
  reload.setAttribute('aria-checked', String(reload.getAttribute('aria-checked') !== 'true')),
)
// The install commands: each Copy button copies its command.
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', () => void copy(button.dataset.copy!))
}

const toastHost = document.querySelector<HTMLElement>('.toast-host')!
let toastTimer: ReturnType<typeof setTimeout> | undefined

/** Copy `text`, and say so in a toast: Copied, or that the copy failed. */
async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(true, 'Copied')
  } catch {
    toast(false, 'Could not copy')
  }
}

function toast(ok: boolean, title: string): void {
  const box = document.createElement('div')
  box.className = 'toast'
  box.dataset.ok = String(ok)
  const icon = document.createElement('span')
  icon.className = `i ${ok ? 'i-check' : 'i-alert'}`
  icon.setAttribute('aria-hidden', 'true')
  const label = document.createElement('span')
  label.textContent = title
  box.append(icon, label)
  toastHost.replaceChildren(box)
  // The next frame, so the slide in plays from the hidden state.
  requestAnimationFrame(() => (toastHost.dataset.shown = 'true'))
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toastHost.dataset.shown = 'false'), 2500)
}

if (!canPickLive()) {
  live.hidden = true
  document.querySelector<HTMLElement>('#reload-row')!.hidden = true
}

live.addEventListener('click', () => void share(pickLiveFolder().then(liveSource), 'a live folder'))
snapshot.addEventListener('click', () =>
  void share(pickFolderFiles().then((files) => snapshotSource(pickedEntries(files))), 'a folder snapshot'),
)
sample.addEventListener('click', () => void share(sampleSource(), 'the sample site'))

async function share(picked: Promise<FileSource>, what: string): Promise<void> {
  let source: FileSource
  try {
    source = await picked
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    status.textContent = `Could not open ${what}: ${String(error)}`
    return
  }
  for (const button of [live, snapshot, sample]) button.disabled = true
  status.textContent = 'Reaching a relay…'
  try {
    await wasmReady
    const provider = await startProvider(source)
    // On by default: the viewers reload as from `agent-tunnel folder`.
    const watching = reload.getAttribute('aria-checked') === 'true' && source.watch !== undefined
    if (watching) source.watch!((paths) => provider.notify(paths))
    showServing(provider, source.live, watching, what)
  } catch (error) {
    status.textContent = `Could not start: ${String(error)}`
    for (const button of [live, snapshot, sample]) button.disabled = false
  }
}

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

function showServing(provider: Provider, isLive: boolean, watching: boolean, what: string): void {
  const link = new URL(shellPath(provider.ticket), location.href).href
  pick.hidden = true
  serving.hidden = false
  bar.hidden = false
  serving.querySelector<HTMLInputElement>('#link')!.value = link
  serving.querySelector<HTMLAnchorElement>('#open')!.href = link
  serving.querySelector<HTMLElement>('#what')!.textContent = `Sharing ${what}.`
  serving.querySelector<HTMLElement>('#mode')!.textContent = isLive
    ? `Live: each request reads the file as it is on disk now.${watching ? ' An edit reloads the open pages.' : ''}`
    : 'Snapshot: the files as they were when you picked them.'
  serving.querySelector<HTMLButtonElement>('#copy')!.addEventListener('click', () => void copy(link))
  serving.querySelector<HTMLButtonElement>('#stop')!.addEventListener('click', async () => {
    window.removeEventListener('beforeunload', keepOpen)
    await provider.stop()
    location.reload()
  })
  window.addEventListener('beforeunload', keepOpen)

  const view = mountBar(bar)
  const update = () =>
    view.update({
      state: 'connected',
      label: 'sharing',
      detail: viewersText(provider.viewers),
      detailName: 'Viewers',
      bytesPerSecond: (provider.takeBytesSent() * 1000) / SAMPLE_MS,
    })
  update()
  setInterval(update, SAMPLE_MS)
}

/** Closing this tab ends the share, so ask first. */
function keepOpen(event: BeforeUnloadEvent): void {
  event.preventDefault()
}
