#!/usr/bin/env bun
/**
 * End to end, browser to browser: a tab in 1 Chrome shares a folder from the
 * home page, and a second Chrome, with its own profile, views it.
 *
 * - The sample site: the page renders with its CSS, JS and image.
 * - A live folder: an edit on the provider's disk shows on the next request,
 *   with no reload of the share. Headless Chrome has no folder picker to
 *   click, so `showDirectoryPicker` returns a folder of the origin private
 *   file system: a real `FileSystemDirectoryHandle`, on the real code path.
 */
import { launchChrome, report, startWeb, step, until, type Page } from './chrome.ts'
import { checkBarLayout } from './bar-checks.ts'
import { checkSampleSite } from './site-checks.ts'

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3458)
const HOME = `http://localhost:${WEB_PORT}/app/`
const BIG_BYTES = 5_000_000

const [, providerChrome, viewerChrome] = await Promise.all([
  startWeb(WEB_PORT),
  launchChrome('provider'),
  launchChrome('viewer'),
])
const checks: [string, boolean][] = []

async function shareFrom(page: Page, button: string, setup = ''): Promise<string> {
  await page.navigate(HOME)
  if (setup) await page.evaluate(setup)
  const started = Date.now()
  await page.send('Runtime.evaluate', { expression: `document.querySelector('${button}').click()`, userGesture: true })
  const link = await until('the home page shows a link', () =>
    page.evaluate<string>(`document.querySelector('#link')?.value ?? ''`),
  )
  step(`sharing in ${Date.now() - started} ms: ${link}`)
  return link
}

const readH1 = (page: Page) =>
  page.evaluate<string | null>(`document.querySelector('#site')?.contentDocument?.querySelector('h1')?.textContent ?? null`)

const readProviderBar = (page: Page) => page.evaluate<string>(`document.querySelector('#bar')?.textContent?.replace(/\\s+/g, ' ').trim() ?? ''`)

// --- the sample site ---
const sampleProvider = await providerChrome.page()
const sampleLink = await shareFrom(sampleProvider, '#share-sample')

let started = Date.now()
const sampleViewer = await viewerChrome.page()
await sampleViewer.send('Page.navigate', { url: sampleLink })
const site = await until('the sample renders with its CSS, JS and image', () =>
  sampleViewer.evaluate<{ h1: string; path: string } | null>(`(() => {
    const doc = document.querySelector('#site')?.contentDocument
    const h1 = doc?.querySelector('h1')
    if (!h1) return null
    const ok = doc.defaultView.getComputedStyle(h1).color === 'rgb(214, 90, 49)'
      && doc.body.dataset.script === 'ran'
      && doc.querySelector('#gradient')?.naturalWidth === 256
    return ok && { h1: h1.textContent, path: document.querySelector('#bar .detail')?.textContent ?? '' }
  })()`),
)
step(`sample rendered in ${Date.now() - started} ms over ${site.path}`)
checks.push(['a second Chrome renders the sample with its CSS, JS and image', site.h1 === 'agent-tunnel fixture'])
checks.push(['the viewer is on WebRTC', site.path.startsWith('WebRTC direct')])

const providerBar = await until('the provider bar counts 1 viewer', async () => {
  const text = await readProviderBar(sampleProvider)
  return text.includes('1 viewer') && text
})
step(`provider bar: ${providerBar}`)
checks.push(['the provider bar says sharing with 1 viewer', providerBar.startsWith('sharing')])
checks.push(...(await checkBarLayout(sampleProvider, 'provider')))

checks.push(...(await checkSampleSite(sampleViewer, (url) => viewerChrome.newPage(url))))

// --- a live folder ---
const liveProvider = await providerChrome.newPage('about:blank')
const liveLink = await shareFrom(
  liveProvider,
  '#share-live',
  `(async () => {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle('live-site', { create: true })
  const write = async (name, data) => {
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable()
    await writable.write(data)
    await writable.close()
  }
  await write('index.html', '<h1>version 1</h1>')
  await write('big.bin', new Uint8Array(${BIG_BYTES}))
  window.writeLive = write
  const notes = await dir.getDirectoryHandle('notes', { create: true })
  await (await (await notes.getFileHandle('a.txt', { create: true })).createWritable()).close()
  window.addNote = async (name) => (await (await notes.getFileHandle(name, { create: true })).createWritable()).close()
  window.showDirectoryPicker = async () => dir
})()`,
)
const mode = await liveProvider.evaluate<string>(`document.querySelector('#mode').textContent`)
checks.push(['the home page labels the share live', mode.startsWith('Live')])

started = Date.now()
const liveViewer = await viewerChrome.newPage(liveLink)
const v1 = await until('the live folder renders', async () => (await readH1(liveViewer)) === 'version 1')
step(`live folder rendered in ${Date.now() - started} ms`)
checks.push(['a second Chrome renders the live folder', v1])

await liveProvider.evaluate(`window.writeLive('index.html', '<h1>version 2</h1>')`)
const fetchSite = (path: string) =>
  liveViewer.evaluate<{ status: number; text: string; bytes: number; ms: number }>(`(async () => {
    const started = performance.now()
    const response = await document.querySelector('#site').contentWindow.fetch('${path}', { cache: 'no-store' })
    const bytes = new Uint8Array(await response.clone().arrayBuffer()).length
    return { status: response.status, text: bytes < 100_000 ? await response.text() : '', bytes, ms: performance.now() - started }
  })()`)
const after = await fetchSite('./')
checks.push(['an edit on the provider shows on the next request', after.text === '<h1>version 2</h1>'])

const big = await fetchSite('./big.bin')
step(`5 MB in ${Math.round(big.ms)} ms (${((big.bytes * 8) / big.ms / 1000).toFixed(1)} Mbit/s)`)
checks.push(['the viewer gets all 5 MB of a live file', big.status === 200 && big.bytes === BIG_BYTES])

const missing = await fetchSite('./nope.css')
checks.push(['a missing file is 404', missing.status === 404])

const notesBefore = await fetchSite('./notes/')
await liveProvider.evaluate(`window.addNote('b.txt')`)
const notesAfter = await fetchSite('./notes/')
checks.push([
  'a live listing shows a file added on disk',
  notesBefore.text.includes('a.txt') && !notesBefore.text.includes('b.txt') && notesAfter.text.includes('b.txt'),
])

// --- the provider goes away ---
/** Seconds until the viewer's bar says disconnected. */
async function secondsToDisconnect(viewer: Page): Promise<number> {
  const started = Date.now()
  await until('the viewer bar says disconnected', async () =>
    (await viewer.evaluate<string>(`document.querySelector('#bar')?.dataset.state ?? ''`)) === 'disconnected',
  )
  return (Date.now() - started) / 1000
}

await sampleProvider.evaluate(`document.querySelector('#stop').click()`)
const afterStop = await secondsToDisconnect(sampleViewer)
step(`Stop sharing: the viewer saw it in ${afterStop.toFixed(1)} s`)
checks.push(['the viewer sees Stop sharing within 5 s', afterStop <= 5])

// A crash sends nothing: the viewer must notice the silence.
// A crashed tab never answers the command, so do not wait for a reply.
void liveProvider.send('Page.crash').catch(() => {})
const afterCrash = await secondsToDisconnect(liveViewer)
step(`provider tab crash: the viewer saw it in ${afterCrash.toFixed(1)} s`)
checks.push(['the viewer sees a dead provider tab within 15 s', afterCrash <= 15])

report(checks)
