/**
 * Checks of the sample site in a viewer: audio and video over byte ranges,
 * the gallery, and deep links. Shared by the e2e of the native provider and
 * of the browser provider, so both range implementations are covered.
 *
 * `page` is a viewer shell that shows the sample site's home.
 */
import { step, until, type Page } from './chrome.ts'

type Check = [string, boolean]

/** Evaluate `expression` with `doc` and `win` bound to the frame's document and window. */
function inFrame<T>(page: Page, expression: string): Promise<T> {
  return page.evaluate<T>(`(async () => {
    const doc = document.querySelector('#site')?.contentDocument
    const win = doc?.defaultView
    if (!doc || !win) return null
    return (${expression})
  })()`)
}

async function h1Is(page: Page, text: string): Promise<void> {
  try {
    await until(`the frame shows "${text}"`, () =>
      inFrame<boolean>(page, `doc.querySelector('h1')?.textContent === ${JSON.stringify(text)} && doc.readyState === 'complete'`),
    )
  } catch (error) {
    const seen = await inFrame<string>(page, `doc.location.pathname + ' | ' + doc.readyState + ' | ' + (doc.body?.innerText ?? '').slice(0, 120)`)
    throw new Error(`${(error as Error).message}; the frame shows ${seen}`)
  }
}

const click = (page: Page, selector: string) => inFrame(page, `doc.querySelector(${JSON.stringify(selector)}).click()`)

const shellPath = (page: Page) => page.evaluate<string>('location.pathname')

export async function checkSampleSite(page: Page, open: (url: string) => Promise<Page>): Promise<Check[]> {
  const checks: Check[] = []
  const origin = await page.evaluate<string>('location.origin')
  const root = await shellPath(page)

  step('audio: metadata, a seek, and an explicit range')
  await click(page, 'a[href="audio/"]')
  await h1Is(page, 'Audio')
  const duration = await until('the audio has its duration', () =>
    inFrame<number>(page, `doc.querySelector('#audio').readyState >= 1 && doc.querySelector('#audio').duration`),
  )
  const seeked = await inFrame<number>(page, `new Promise((resolve) => {
    const audio = doc.querySelector('#audio')
    audio.addEventListener('seeked', () => resolve(audio.currentTime), { once: true })
    audio.currentTime = 25
  })`)
  const range = await inFrame<{ status: number; bytes: number; contentRange: string }>(page, `(async () => {
    const response = await win.fetch('arpeggio.mp3', { headers: { range: 'bytes=1000-1999' } })
    return { status: response.status, bytes: (await response.arrayBuffer()).byteLength, contentRange: response.headers.get('content-range') }
  })()`)
  step(`audio: ${duration.toFixed(1)} s, seeked to ${seeked.toFixed(1)} s, range ${range.status} ${range.contentRange}`)
  checks.push(['the audio loads its 30 s of metadata', Math.abs(duration - 30) < 0.5])
  checks.push(['the audio seeks to 25 s', Math.abs(seeked - 25) < 0.5])
  checks.push(['a range request gets 206 and just those bytes', range.status === 206 && range.bytes === 1000 && /^bytes 1000-1999\/\d+$/.test(range.contentRange)])

  step('video: plays')
  await click(page, 'a[href="../"]')
  await h1Is(page, 'agent-tunnel fixture')
  await click(page, 'a[href="video/"]')
  await h1Is(page, 'Video')
  const played = await until('the video plays past 1 s', () =>
    inFrame<{ width: number; time: number } | null>(page, `(() => {
      const video = doc.querySelector('#video')
      video.muted = true
      if (video.paused) void video.play().catch(() => {})
      return video.currentTime > 1 && { width: video.videoWidth, time: video.currentTime }
    })()`),
  )
  checks.push(['the video plays at 640 px wide', played.width === 640])

  step('gallery: the list, then a detail page')
  await click(page, 'a[href="../"]')
  await h1Is(page, 'agent-tunnel fixture')
  await click(page, 'a[href="gallery/"]')
  await h1Is(page, 'Gallery')
  const thumbnails = await until('the 6 thumbnails load', () =>
    inFrame<number>(page, `[...doc.querySelectorAll('.grid img')].filter((img) => img.complete && img.naturalWidth === 800).length === 6 && 6`),
  )
  checks.push(['the gallery shows its 6 images', thumbnails === 6])
  await click(page, 'a[href="cellular.html"]')
  await h1Is(page, 'Cellular automaton')
  const photo = await until('the detail image loads', () => inFrame<number>(page, `doc.querySelector('#photo').naturalWidth`))
  checks.push(['a click opens the detail page with its image', photo === 800])

  step('deep links')
  const detailPath = await until('the address bar follows the frame', async () => {
    const path = await shellPath(page)
    return path.endsWith('/gallery/cellular.html') && path
  })
  checks.push(['the address bar follows the frame', detailPath === `${root}gallery/cellular.html`])
  checks.push(['the tab title follows the page', (await page.evaluate<string>('document.title')).startsWith('Cellular automaton')])

  await page.reload()
  await h1Is(page, 'Cellular automaton')
  checks.push(['a refresh lands on the same page', (await shellPath(page)) === detailPath])

  await page.evaluate('history.back()')
  await h1Is(page, 'Gallery')
  const back = await until('the address bar follows Back', async () => {
    const path = await shellPath(page)
    return path.endsWith('/gallery/') && path
  })
  checks.push(['Back returns to the gallery, and the address bar follows', back === `${root}gallery/`])

  const shared = await open(`${origin}${root}gallery/mandelbrot.html`)
  await shared.send('Page.bringToFront')
  await h1Is(shared, 'Mandelbrot')
  checks.push(['a deep link opens on its page in a new tab', (await shellPath(shared)) === `${root}gallery/mandelbrot.html`])
  await shared.close()

  step('files: a folder with no index.html is listed')
  await page.send('Page.bringToFront')
  await click(page, 'a[href="../"]')
  await h1Is(page, 'agent-tunnel fixture')
  await click(page, 'a[href="files/"]')
  await h1Is(page, 'Index of /files/')
  const names = await inFrame<string[]>(page, `[...doc.querySelectorAll('td a')].map((a) => a.textContent)`)
  step(`files/ lists: ${names.join(', ')}`)
  checks.push([
    'the listing shows folders first, then files, without hidden names',
    names.join('|') ===
      'Parent Directory|docs/|empty/|café.txt|data.json|name with spaces.txt|photo.jpg|readme.txt|table.csv',
  ])
  await click(page, 'a[href="docs/"]')
  await h1Is(page, 'Index of /files/docs/')
  await click(page, 'a[href="deep/"]')
  await h1Is(page, 'Index of /files/docs/deep/')
  await click(page, 'a[href="../"]')
  await h1Is(page, 'Index of /files/docs/')
  checks.push(['Parent Directory goes 1 folder up', (await shellPath(page)) === `${root}files/docs/`])
  await click(page, 'a[href="guide.md"]')
  const guide = await until('the file opens from the listing', () =>
    inFrame<string | null>(page, `doc.body?.innerText.includes('# Guide') ? doc.body.innerText : null`),
  )
  checks.push(['a file opens from the listing', guide.startsWith('# Guide')])
  checks.push(['the address bar follows into the listing', (await shellPath(page)) === `${root}files/docs/guide.md`])

  return checks
}
