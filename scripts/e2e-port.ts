#!/usr/bin/env bun
/**
 * End to end of `agent-tunnel port`: a local app server that uses
 * root-absolute URLs everywhere (`/style.css`, `/api/echo`, `/about`), a
 * provider of its port, and a headless Chrome on the link.
 *
 * Needs the internet: the browser meets the provider on a public iroh relay.
 */
import path from 'node:path'

import { follow, launchChrome, report, spawn, startWeb, step, until, type Page } from './chrome.ts'
import { ROOT, run } from './tools.ts'

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3456)

const page = (title: string, body = '') => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head>
<body><h1>${title}</h1>${body}</body></html>`

const app = Bun.serve({
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    const html = (text: string) => new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    switch (url.pathname) {
      case '/':
        return html(
          page(
            'Port home',
            `<a id="about" href="/about">About</a>
             <form id="login" method="post" action="/login"><input name="user" value="ada"></form>`,
          ),
        )
      case '/about':
        return html(page('About', '<a id="home" href="/">Home</a>'))
      case '/welcome':
        return html(page(`Welcome ${url.searchParams.get('user')}`))
      case '/login': {
        const form = await request.formData()
        // An absolute redirect to itself, as many frameworks send.
        return Response.redirect(`http://localhost:${app.port}/welcome?user=${form.get('user')}`, 303)
      }
      case '/style.css':
        return new Response('h1 { color: rgb(1, 2, 3) }', { headers: { 'content-type': 'text/css' } })
      case '/app.js':
        return new Response('document.body.dataset.script = "ran"', { headers: { 'content-type': 'text/javascript' } })
      case '/api/echo':
        return Response.json({
          method: request.method,
          body: await request.text(),
          origin: request.headers.get('origin'),
        })
    }
    return new Response('not found', { status: 404 })
  },
})

step('build the provider')
run('cargo', ['build', '-p', 'agent-tunnel'])

step('start the web server')
await startWeb(WEB_PORT)

step(`start the provider of port ${app.port}`)
const provider = spawn([
  path.join(ROOT, 'target/debug/agent-tunnel'),
  'port',
  String(app.port),
  '--web-url',
  `http://localhost:${WEB_PORT}`,
])
const [, link] = await follow(provider.stdout, 'provider').waitFor(/open {2}(\S+)/)

step('start Chrome')
const chrome = await launchChrome('chrome-port')
const tab = await chrome.page()
step(`open ${link}`)
await tab.send('Page.navigate', { url: link })

type Frame = { h1: string; color: string; script: string; path: string }
const readFrame = (tab: Page) =>
  tab.evaluate<Frame | null>(`(() => {
    const doc = document.querySelector('#site')?.contentDocument
    const h1 = doc?.querySelector('h1')
    if (!h1 || doc.readyState !== 'complete') return null
    return { h1: h1.textContent, color: doc.defaultView.getComputedStyle(h1).color, script: doc.body.dataset.script ?? '', path: doc.location.pathname }
  })()`)
const frameShows = (title: string) =>
  until(`the frame shows "${title}" with its CSS and JS`, async () => {
    const frame = await readFrame(tab)
    return frame?.h1 === title && frame.color === 'rgb(1, 2, 3)' && frame.script === 'ran' && frame
  })

const home = await frameShows('Port home')
step(`home: ${JSON.stringify(home)}`)

step('fetch a root-absolute API with a body')
const echo = await tab.evaluate<{ method: string; body: string; origin: string | null }>(`
  document.querySelector('#site').contentWindow.fetch('/api/echo', { method: 'POST', body: 'ping' }).then((r) => r.json())
`)
step(`echo: ${JSON.stringify(echo)}`)

step('follow a root-absolute link')
await tab.evaluate(`document.querySelector('#site').contentDocument.querySelector('#about').click()`)
const about = await frameShows('About')
const shellAfterLink = await tab.evaluate<string>('location.pathname')

step('follow a link to /, then post a form that redirects to an absolute URL of the server')
await tab.evaluate(`document.querySelector('#site').contentDocument.querySelector('#home').click()`)
const backHome = await frameShows('Port home')
await tab.evaluate(`document.querySelector('#site').contentDocument.querySelector('#login').submit()`)
const welcome = await frameShows('Welcome ada')

step('stop the local server')
app.stop(true)
const down = await tab.evaluate<{ status: number; text: string }>(`
  document.querySelector('#site').contentWindow.fetch('/api/echo').then(async (r) => ({ status: r.status, text: await r.text() }))
`)

const checks: [string, boolean][] = [
  ['the home renders with root-absolute CSS and JS', home.color === 'rgb(1, 2, 3)' && home.script === 'ran'],
  ['a root-absolute fetch reaches the server with its body', echo.method === 'POST' && echo.body === 'ping'],
  // A worker cannot read the page's Origin header, so none goes out.
  ['the server sees no foreign origin', echo.origin === null || echo.origin === `http://localhost:${app.port}`],
  ['a root-absolute link stays in the frame', about.path.endsWith('/about') && about.path.includes('/app/_site/')],
  ['the address bar follows a root-absolute link', shellAfterLink.endsWith('/about')],
  ['a link to / opens the site root, not the web app', backHome.path.includes('/app/_site/')],
  ['an absolute redirect of the server stays in the frame', welcome.path.endsWith('/welcome')],
  ['a stopped server gets a 502', down.status === 502 && down.text.includes('nothing answers')],
]
await tab.close()
report(checks)
