#!/usr/bin/env bun
/**
 * End to end of hot reload: a provider shares a copy of a small folder, a
 * headless Chrome shows it, and the test edits the files on disk.
 *
 * - A CSS edit swaps the styles in place: the page keeps its state.
 * - An HTML edit reloads the page.
 *
 * Needs the internet: the browser meets the provider on a public iroh relay.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { follow, launchChrome, report, spawn, startWeb, step, until } from './chrome.ts'
import { ROOT, run } from './tools.ts'

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3456)

const dir = mkdtempSync(path.join(tmpdir(), 'agent-tunnel-reload-'))
process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
const html = (title: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="site.css"></head><body><h1>${title}</h1></body></html>`
writeFileSync(path.join(dir, 'index.html'), html('Before'))
writeFileSync(path.join(dir, 'site.css'), 'h1 { color: rgb(10, 20, 30) }')

step('build the provider')
run('cargo', ['build', '-p', 'agent-tunnel'])

step('start the web server')
await startWeb(WEB_PORT)

step('start the provider')
const provider = spawn([
  path.join(ROOT, 'target/debug/agent-tunnel'),
  'folder',
  dir,
  '--web-url',
  `http://localhost:${WEB_PORT}`,
])
const [, link] = await follow(provider.stdout, 'provider').waitFor(/open {2}(\S+)/)

step('start Chrome')
const chrome = await launchChrome('chrome-reload')
const tab = await chrome.page()
await tab.send('Page.navigate', { url: link })

type Frame = { h1: string; color: string; marked: boolean }
const readFrame = () =>
  tab.evaluate<Frame | null>(`(() => {
    const doc = document.querySelector('#site')?.contentDocument
    const h1 = doc?.querySelector('h1')
    if (!h1 || doc.readyState !== 'complete') return null
    return { h1: h1.textContent, color: doc.defaultView.getComputedStyle(h1).color, marked: doc.defaultView.marked === true }
  })()`)

await until('the page renders', async () => (await readFrame())?.color === 'rgb(10, 20, 30)')
// A mark on the page's window: a reload loses it, a style swap does not.
await tab.evaluate(`document.querySelector('#site').contentWindow.marked = true`)

step('edit the CSS')
writeFileSync(path.join(dir, 'site.css'), 'h1 { color: rgb(200, 100, 50) }')
const styled = await until('the new color shows', async () => {
  const frame = await readFrame()
  return frame?.color === 'rgb(200, 100, 50)' && frame
})

step('edit the HTML')
writeFileSync(path.join(dir, 'index.html'), html('After'))
const reloaded = await until('the new heading shows', async () => {
  const frame = await readFrame()
  return frame?.h1 === 'After' && frame
})

const checks: [string, boolean][] = [
  ['a CSS edit shows without a reload', styled.marked],
  ['an HTML edit reloads the page', !reloaded.marked],
  ['the reloaded page keeps the new CSS', reloaded.color === 'rgb(200, 100, 50)'],
]
await tab.close()
report(checks)
