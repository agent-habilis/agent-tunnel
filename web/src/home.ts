/**
 * The page at `/app/` and `/app/share/`, 2 views of 1 document:
 *
 * - `/app/`: the landing page. Its buttons start a share right there, with
 *   the picker, then move to the dashboard with no load: the tab is the
 *   server, and a load would end the share.
 * - `/app/share/`: the sharer dashboard, the app. Idle, it has its own
 *   buttons to share; sharing, it shows the link, the status, the upload and
 *   what the viewers ask for.
 */
import type { Provider } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { mountBar, SAMPLE_MS, viewersText } from './bar.ts'
import { formatBytes, formatRate } from './format.ts'
import { canPickLive, pickFolderFiles, pickLiveFolder } from './pick.ts'
import { startProvider, type Served } from './provide.ts'
import { SHARE_PATH, shellPath } from './route.ts'
import { liveSource, pickedEntries, snapshotSource, type FileSource } from './sources.ts'
import { loadWasm } from './wasm.ts'

// Loaded at once, and awaited only after a pick: an await before a picker
// spends the user activation.
const wasmReady = loadWasm()

const idle = document.querySelector<HTMLElement>('#app-idle')!
const serving = document.querySelector<HTMLElement>('#serving')!
const bar = document.querySelector<HTMLElement>('#bar')!
const pickers = [...document.querySelectorAll<HTMLElement>('.picker')]

/**
 * Show the dashboard (`/app/share/`) or the landing page (`/app/`). The first
 * view is set by a script in the head, before the first paint, so the page
 * never shows the wrong one; this keeps it in step after.
 */
function showView(): void {
  document.documentElement.dataset.view = location.pathname === SHARE_PATH ? 'app' : 'landing'
}

/**
 * Change the screen as an app does: a cross-fade from the old view to the new
 * one where the browser has view transitions, and at once where it has not.
 */
function changeScreen(change: () => void): void {
  const start = (document as Document & { startViewTransition?: (update: () => void) => unknown }).startViewTransition
  if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) start.call(document, change)
  else change()
}

let sharing = false
window.addEventListener('popstate', () => {
  // Back to the landing page while this tab serves: stay on the dashboard.
  if (sharing && location.pathname !== SHARE_PATH) history.pushState(null, '', SHARE_PATH)
  showView()
})

// A picker: the landing page's and the idle dashboard's. Each has the 3 share
// buttons, a switch for the reload, and a status line.
for (const picker of pickers) {
  const buttons = [...picker.querySelectorAll<HTMLButtonElement>('[data-share]')]
  const reload = picker.querySelector<HTMLButtonElement>('.reload')!
  const status = picker.querySelector<HTMLElement>('.share-status')!
  // A switch: `aria-checked` is its state.
  reload.addEventListener('click', () =>
    reload.setAttribute('aria-checked', String(reload.getAttribute('aria-checked') !== 'true')),
  )
  if (!canPickLive()) {
    buttons.find((button) => button.dataset.share === 'live')!.hidden = true
    picker.querySelector<HTMLElement>('.reload-row')!.hidden = true
  }
  for (const button of buttons) {
    button.addEventListener('click', () => {
      // The picker opens in this click: an await first would spend the activation.
      const kind = button.dataset.share
      const picked =
        kind === 'live'
          ? pickLiveFolder().then(liveSource)
          : kind === 'snapshot'
            ? pickFolderFiles().then((files) => snapshotSource(pickedEntries(files)))
            : sampleSource()
      const what = kind === 'live' ? 'a live folder' : kind === 'snapshot' ? 'a folder snapshot' : 'the sample site'
      void share(picked, what, { buttons, status, reload: reload.getAttribute('aria-checked') === 'true' })
    })
    // Off in the markup until here: a click before this script ran would do nothing.
    button.disabled = false
  }
}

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

type From = { buttons: HTMLButtonElement[]; status: HTMLElement; reload: boolean }

async function share(picked: Promise<FileSource>, what: string, from: From): Promise<void> {
  let source: FileSource
  try {
    source = await picked
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    from.status.textContent = `Could not open ${what}: ${String(error)}`
    return
  }
  for (const button of from.buttons) button.disabled = true
  from.status.textContent = 'Reaching a relay…'
  try {
    await wasmReady
    const activity = new Activity(document.querySelector<HTMLElement>('#activity')!)
    const provider = await startProvider(source, (served) => activity.add(served))
    // On by default: the viewers reload as from `agent-tunnel folder`.
    const watching = from.reload && source.watch !== undefined
    const unwatch = watching ? source.watch!((paths) => provider.notify(paths)) : () => {}
    from.status.textContent = ''
    showServing(provider, source.live, watching, what, unwatch)
  } catch (error) {
    from.status.textContent = `Could not start: ${String(error)}`
    for (const button of from.buttons) button.disabled = false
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

/** The bars of the upload graph: 1 per 2 s, the last minute. */
const BARS = 30
const SECONDS_PER_BAR = 2

function showServing(provider: Provider, isLive: boolean, watching: boolean, what: string, unwatch: () => void): void {
  sharing = true
  changeScreen(() => {
    // To the dashboard, with no load: this tab is the server.
    if (location.pathname !== SHARE_PATH) history.pushState(null, '', SHARE_PATH)
    showView()
    idle.hidden = true
    serving.hidden = false
    bar.hidden = false
    window.scrollTo({ top: 0 })
  })

  const link = new URL(shellPath(provider.ticket), location.href).href
  const pick = <T extends HTMLElement>(selector: string) => serving.querySelector<T>(selector)!
  pick<HTMLInputElement>('#link').value = link
  pick<HTMLAnchorElement>('#open').href = link
  pick('#what').textContent = what.replace(/^a /, 'A ').replace(/^the /, 'The ')
  const mode = isLive
    ? `Live: each request reads the file as it is on disk now.${watching ? ' An edit reloads the open pages.' : ''}`
    : 'Snapshot: the files as they were when you picked them.'
  pick('#mode').textContent = mode
  pick('#st-mode').textContent = isLive ? (watching ? 'live, reloads' : 'live') : 'snapshot'
  // `onclick`, not a listener: each share sets its own, and a 2nd share must not copy the 1st link.
  pick<HTMLButtonElement>('#copy').onclick = () => void copy(link)
  const stop = pick<HTMLButtonElement>('#stop')
  stop.onclick = async () => {
    if (!(await confirmStop())) return
    // Stop in place, back to the idle dashboard: no load, no blink.
    stop.disabled = true
    stop.textContent = 'Stopping…'
    clearInterval(sampler)
    unwatch()
    window.removeEventListener('beforeunload', keepOpen)
    await provider.stop()
    sharing = false
    changeScreen(() => {
      serving.hidden = true
      idle.hidden = false
      bar.hidden = true
      stop.disabled = false
      stop.textContent = 'Stop sharing'
      for (const button of pickers.flatMap((picker) => [...picker.querySelectorAll<HTMLButtonElement>('[data-share]')])) {
        button.disabled = false
      }
      window.scrollTo({ top: 0 })
    })
  }
  window.addEventListener('beforeunload', keepOpen)

  // 1 sampler for the floating status and the dashboard: takeBytesSent empties the counter.
  const view = barView()
  const bars = pick('#up-bars')
  bars.replaceChildren(...Array.from({ length: BARS }, () => Object.assign(document.createElement('i'), { className: 'bar' })))
  const samples: number[] = Array(BARS).fill(0)
  const started = Date.now()
  let sent = 0
  let bucket = 0
  let tick = 0
  const update = () => {
    const bytes = provider.takeBytesSent()
    const rate = (bytes * 1000) / SAMPLE_MS
    sent += bytes
    bucket += bytes
    view.update({
      state: 'connected',
      detail: viewersText(provider.viewers),
      detailName: 'Viewers',
      bytesPerSecond: rate,
    })
    pick('#st-viewers').textContent = String(provider.viewers)
    pick('#st-rate').textContent = formatRate(rate)
    pick('#up-rate').textContent = formatRate(rate)
    pick('#st-sent').textContent = formatBytes(sent)
    pick('#up-sent').textContent = `${formatBytes(sent)} sent`
    pick('#st-uptime').textContent = uptimeText(Date.now() - started)
    if (++tick % SECONDS_PER_BAR === 0) {
      samples.shift()
      samples.push(bucket / SECONDS_PER_BAR)
      bucket = 0
      const top = Math.max(...samples, 1)
      samples.forEach((value, index) => {
        const element = bars.children[index] as HTMLElement
        element.style.setProperty('--v', `${(value / top) * 100}%`)
        element.title = formatRate(value)
      })
    }
  }
  update()
  const sampler = setInterval(update, SAMPLE_MS)
}

const stopDialog = document.querySelector<HTMLDialogElement>('#stop-dialog')!

/**
 * Ask before a share stops, in visage's dialog. Resolves true for Stop
 * sharing, false for Cancel, Escape or a click on the dimmed page. It fades
 * out before it closes, as it faded in.
 */
function confirmStop(): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (stop: boolean) => {
      stopDialog.removeEventListener('click', onClick)
      stopDialog.removeEventListener('cancel', onCancel)
      stopDialog.dataset.closing = 'true'
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        delete stopDialog.dataset.closing
        stopDialog.close()
        resolve(stop)
      }
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return close()
      stopDialog.addEventListener('animationend', close, { once: true })
      // A background tab runs no animation, so no animationend: close anyway.
      setTimeout(close, 250)
    }
    const onClick = (event: MouseEvent) => {
      const button = (event.target as HTMLElement).closest('button')
      if (button) finish(button.value === 'stop')
      // A click on the backdrop lands on the dialog itself, outside its box.
      else if (event.target === stopDialog) {
        const box = stopDialog.getBoundingClientRect()
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
        if (!inside) finish(false)
      }
    }
    const onCancel = (event: Event) => {
      event.preventDefault()
      finish(false)
    }
    stopDialog.addEventListener('click', onClick)
    stopDialog.addEventListener('cancel', onCancel)
    stopDialog.showModal()
  })
}

let mountedBar: ReturnType<typeof mountBar> | undefined

/** The floating status, mounted once: each mount would add its listeners again. */
function barView(): ReturnType<typeof mountBar> {
  mountedBar ??= mountBar(bar)
  return mountedBar
}

/** `42 s`, `3 min 4 s`, `1 h 2 min`. */
function uptimeText(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** The last requests the viewers made, newest first. */
class Activity {
  private static readonly SHOWN = 10

  constructor(private readonly list: HTMLElement) {
    // A new share starts with an empty list.
    const empty = document.createElement('li')
    empty.className = 'quiet activity-empty'
    empty.textContent = 'No requests yet. Open the link to see them here.'
    list.replaceChildren(empty)
  }

  add({ method, path, status, at }: Served): void {
    this.list.querySelector('.activity-empty')?.remove()
    const row = document.createElement('li')
    row.className = 'activity-row'
    const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    for (const [className, text] of [
      ['mono quiet', method],
      ['mono activity-path', path],
      [`activity-status${status >= 400 ? ' activity-error' : ''}`, String(status)],
      ['quiet', time],
    ] as const) {
      const cell = document.createElement('span')
      cell.className = className
      cell.textContent = text
      row.append(cell)
    }
    this.list.prepend(row)
    while (this.list.children.length > Activity.SHOWN) this.list.lastElementChild!.remove()
  }
}

/** Closing this tab ends the share, so ask first. */
function keepOpen(event: BeforeUnloadEvent): void {
  event.preventDefault()
}
