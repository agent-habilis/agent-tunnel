#!/usr/bin/env bun
/**
 * End to end: a provider shares `fixtures/site`, the web server runs, and a
 * headless Chrome opens the link. Chrome is driven over the DevTools protocol
 * with Bun's own WebSocket, so no test library is needed.
 *
 * Needs the internet: the browser meets the provider on a public iroh relay.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

import { follow, launchChrome, report, spawn, startWeb, step, until, type Page } from './chrome.ts'
import { formatRate } from '../web/src/format.ts'
import { SAMPLE_MS } from '../web/src/bar.ts'
import { checkBarLayout } from './bar-checks.ts'
import { checkSampleSite } from './site-checks.ts'
import { ROOT, run } from './tools.ts'

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3456)
/** The bar's rate text when no bytes move. */
const IDLE_RATE = formatRate(0)

step('build the provider')
run('cargo', ['build', '-p', 'agent-tunnel'])
if (!existsSync(path.join(ROOT, 'crates/agent-tunnel-wasm/dist/agent_tunnel_wasm_bg.wasm'))) {
  step('build the wasm client')
  run('bun', [path.join(ROOT, 'scripts/build-wasm.ts')])
}

step('start the web server')
await startWeb(WEB_PORT)

step('start the provider')
const provider = spawn([
  path.join(ROOT, 'target/debug/agent-tunnel'),
  'folder',
  path.join(ROOT, 'fixtures/site'),
  '--web-url',
  `http://localhost:${WEB_PORT}`,
])
const [, link] = await follow(provider.stdout, 'provider').waitFor(/open {2}(\S+)/)

step('start Chrome')
const chrome = await launchChrome('chrome')
const page = await chrome.page()
const started = Date.now()
step(`open ${link}`)
await page.send('Page.navigate', { url: link })

type Bar = { state: string; path: string; rate: string }
const readBar = () =>
  page.evaluate<Bar | null>(`(() => {
    const bar = document.querySelector('#bar')
    if (!bar || !bar.querySelector('.detail')) return null
    return { state: bar.dataset.state, path: bar.querySelector('.detail').textContent, rate: bar.querySelector('.rate').textContent }
  })()`)

let sawTraffic = false
const bar = await until('the bar says connected', async () => {
  const bar = await readBar()
  return bar?.state === 'connected' && bar
})
step(`connected in ${Date.now() - started} ms: ${bar.path}`)

type Site = { h1: string; color: string; script: string; imageWidth: number }
const readSite = () =>
  page.evaluate<Site | null>(`(() => {
    const doc = document.querySelector('#site')?.contentDocument
    const h1 = doc?.querySelector('h1')
    if (!h1) return null
    const image = doc.querySelector('#gradient')
    return {
      h1: h1.textContent,
      color: doc.defaultView.getComputedStyle(h1).color,
      script: doc.body.dataset.script ?? '',
      imageWidth: image ? image.naturalWidth : 0,
    }
  })()`)

const site = await until('the site renders with its CSS, JS and image', async () => {
  const bar = await readBar()
  if (bar && bar.rate !== IDLE_RATE) sawTraffic = true
  const site = await readSite()
  return site && site.color === 'rgb(214, 90, 49)' && site.script === 'ran' && site.imageWidth === 256 && site
})
step(`site rendered in ${Date.now() - started} ms: "${site.h1}"`)

await until('the bar shows traffic', async () => {
  const bar = await readBar()
  if (bar && bar.rate !== IDLE_RATE) sawTraffic = true
  return sawTraffic
})

step('follow a link to a folder without its slash')
await page.evaluate(`document.querySelector('#site').contentDocument.querySelector('a[href="docs"]').click()`)
const docs = await until('the docs page renders', async () => {
  const docs = await page.evaluate<{ h1: string; color: string; url: string } | null>(`(() => {
    const doc = document.querySelector('#site')?.contentDocument
    const h1 = doc?.querySelector('h1')
    if (!h1 || h1.textContent !== 'Docs') return null
    return { h1: h1.textContent, color: doc.defaultView.getComputedStyle(h1).color, url: doc.location.pathname }
  })()`)
  return docs && docs.color === 'rgb(214, 90, 49)' && docs
})

step('open the same link in a second tab (1 provider, N browsers)')
const tab2 = await chrome.newPage(link!)
const secondSite = await until('the second tab renders the site', async () =>
  tab2.evaluate<string | null>(`document.querySelector('#site')?.contentDocument?.querySelector('h1')?.textContent ?? null`),
)

// Each tab fetches a file in turn. Only the bar of the tab that fetched may
// show traffic: a request that goes over the other tab's tunnel shows there.
const rateOf = (tab: Page) => tab.evaluate<string>(`document.querySelector('#bar .rate')?.textContent ?? ''`)
async function trafficWhile(fetcher: Page): Promise<{ fetcher: boolean; other: boolean }> {
  const other = fetcher === page ? tab2 : page
  // Idle across a full sample: a bar shows the bytes of a burst only at its
  // next sample, so 1 idle read can come just after the bytes moved.
  const bothIdle = async () => (await rateOf(page)) === IDLE_RATE && (await rateOf(tab2)) === IDLE_RATE
  await until('both bars are idle for a full sample', async () => {
    if (!(await bothIdle())) return false
    await Bun.sleep(SAMPLE_MS + 200)
    return bothIdle()
  })
  await fetcher.evaluate(`document.querySelector('#site').contentWindow.fetch('video/test-pattern.mp4').then((r) => r.arrayBuffer())`)
  const seen = { fetcher: false, other: false }
  for (let i = 0; i < 12; i++) {
    if ((await rateOf(fetcher)) !== IDLE_RATE) seen.fetcher = true
    if ((await rateOf(other)) !== IDLE_RATE) seen.other = true
    await Bun.sleep(200)
  }
  return seen
}
const fromFirst = await trafficWhile(page)
const fromSecond = await trafficWhile(tab2)
step(`traffic from tab 1: ${JSON.stringify(fromFirst)}, from tab 2: ${JSON.stringify(fromSecond)}`)
const ownTunnels = fromFirst.fetcher && !fromFirst.other && fromSecond.fetcher && !fromSecond.other
const firstStillUp = (await readBar())?.state === 'connected'
await tab2.close()

step('audio, video, gallery and deep links')
// Chrome does not load media in a background tab.
await page.send('Page.bringToFront')
await page.send('Page.navigate', { url: link })
await until('the home renders again', () =>
  page.evaluate<boolean>(`document.querySelector('#site')?.contentDocument?.querySelector('a[href="audio/"]') != null`),
)
const sampleChecks = await checkSampleSite(page, (url) => chrome.newPage(url))
const barChecks = await checkBarLayout(page, 'viewer')

step('stop the provider')
const stopped = Date.now()
provider.kill('SIGINT')
const down = await until('the bar says disconnected', async () => {
  const bar = await readBar()
  return bar?.state === 'disconnected' && bar
})
const downSeconds = (Date.now() - stopped) / 1000
step(`disconnected ${downSeconds.toFixed(1)} s after the provider stopped`)

const checks: [string, boolean][] = [
  ['the bar says connected', bar.state === 'connected'],
  ['the bar shows the WebRTC path', bar.path.startsWith('WebRTC direct')],
  ['the bar showed traffic', sawTraffic],
  ['the page has its CSS', site.color === 'rgb(214, 90, 49)'],
  ['the page ran its JS', site.script === 'ran'],
  ['the page shows its image', site.imageWidth === 256],
  ['a folder link redirects to its slash', docs.url.endsWith('/docs/')],
  ['a second tab gets the site too', secondSite === 'agent-tunnel fixture'],
  ['each tab gets its requests over its own tunnel', ownTunnels],
  ['the first tab stays connected', firstStillUp],
  ['the bar says disconnected within 5 s of a provider stop', down.state === 'disconnected' && downSeconds <= 5],
  ...sampleChecks,
  ...barChecks,
]
await page.close()
report(checks)
