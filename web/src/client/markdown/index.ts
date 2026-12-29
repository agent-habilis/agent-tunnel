/**
 * A Markdown file, rendered. 1 module for both ways of opening a file: the
 * viewer imports it to draw over the page, and a file's own page runs it.
 * Everything is in a shadow root, so the page's styles and ids and ours do
 * not meet.
 */
import { findTarget, isRaw, targetIds } from '../utils/markdown/address/index.ts'
import { drawDiagrams } from './diagrams.ts'
import { drawMaths } from './maths.ts'
import { drawAlerts } from '../utils/markdown/alerts/index.ts'
import { HELD_MS, HOST_TAG, SOURCE_ID } from '../utils/markdown/assets/index.ts'
import { FILE_LAYER_DROPPED, FILE_LAYER_LEFT } from '../utils/file-layers/index.ts'
import { useDarkImages } from '../utils/markdown/color-mode/index.ts'
import { hasShortcodes, replaceEmoji } from '../utils/markdown/emoji/index.ts'
import { fixFootnotes } from '../utils/markdown/footnotes/index.ts'
import { frontMatterTable } from '../utils/markdown/front-matter/index.ts'
import { addHeadingAnchors } from '../utils/markdown/headings/index.ts'
import { highlighted } from '../utils/markdown/highlight/index.ts'
import { shellSign } from '../utils/loading-sign/index.ts'
import { FILE_MOVED, isNamed, lookLeft, moveAtStart, noteShown } from '../utils/reader-look/index.ts'
import { RENDERED_MAX_LENGTH } from '../utils/markdown/kind/index.ts'
import { tooDeep } from '../utils/markdown/too-heavy/index.ts'
import { rewriteLinks } from '../utils/markdown/links/index.ts'
import { PARSE_LIMIT_MS, PARSE_RETRY_MS, parseApart, type Parser } from '../utils/markdown/parse-apart/index.ts'
import type { Parsed } from '../utils/markdown/parse/index.ts'
import { sanitize } from '../utils/markdown/sanitize/index.ts'
import { siteRequest } from '../utils/route/index.ts'
import css from './markdown.css' with { type: 'text' }

/** The custom properties of system.css, from the build. */
declare const MARKDOWN_TOKENS: string
/** The rules of system.css's button group, from the build. */
declare const MARKDOWN_GROUP: string
/** Where the parser and the parts that only some files need are served, from the build. */
declare const MARKDOWN_PARTS: { parser: string; emoji: string; yaml: string; highlight: string; diagrams: string; maths: string }

export type Options = {
  /** An element of the document that shows the file: this window's, or a frame's. */
  host: HTMLElement
  source: string
  /** The file's own address: relative links resolve against it. */
  url: URL
  /** The reader chose a view or a heading: put `hash` in the address, with no new history entry. */
  setHash: (hash: string) => void
  /** What is left of `HELD_MS`, if the file has been waited for already. */
  heldMs?: number
}

/** What a file needs beyond the parser, loaded only for a file that uses it. `null`: it did not load. */
type Extras = {
  emoji?: Record<string, string> | null
  yaml?: typeof import('./parts/yaml.ts') | null
  hljs?: (typeof import('./parts/highlight.ts'))['hljs'] | null
}

const LANGUAGE = 'code[class^="language-"]'

/** Within `HELD_MS`, how long an image with no size is waited for. */
const IMAGE_MS = 1000

const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The images that move what is below them once they are in, or `IMAGE_MS`. */
async function sized(article: HTMLElement): Promise<void> {
  const images = [...article.querySelectorAll('img')].filter(
    (image) =>
      !(image.hasAttribute('width') && image.hasAttribute('height')) && !image.complete && !image.closest('details:not([open])'),
  )
  if (images.length === 0) return
  const each = images.map(
    (image) =>
      new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true })
        image.addEventListener('error', resolve, { once: true })
      }),
  )
  await Promise.race([Promise.all(each), after(IMAGE_MS)])
}

// Each by its full address, at run time: a part that does not load costs only itself.
const load = <T>(part: string): Promise<T | null> =>
  (import(new URL(part, import.meta.url).href) as Promise<T>).catch((error: unknown) => {
    console.error(error)
    return null
  })

async function extras({ html, frontMatter }: Parsed, source: string): Promise<Extras> {
  const [emoji, yaml, highlight] = await Promise.all([
    hasShortcodes(source) ? load<typeof import('./parts/emoji.ts')>(MARKDOWN_PARTS.emoji) : undefined,
    frontMatter === null ? undefined : load<typeof import('./parts/yaml.ts')>(MARKDOWN_PARTS.yaml),
    /language-(?!math)/.test(html) ? load<typeof import('./parts/highlight.ts')>(MARKDOWN_PARTS.highlight) : undefined,
  ])
  return { emoji: emoji && emoji.nameToEmoji, yaml, hljs: highlight && highlight.hljs }
}

const RELOAD = 'A part of the page did not load. Reload to try again.'
const TOO_SLOW = 'This file takes too long to render. It shows as text.'
const TRY_LONGER = `${TOO_SLOW} Press Rendered to give it longer.`
const NOT_RENDERED = 'This file could not be rendered. Reload to try again.'

/**
 * The file's text as the file has it, in a list whose role is presentation, which reads as plain
 * text. In Safari, 1 item for each line, which keeps its newline: in 1 element, in several lines
 * to an item, or in blocks or spans of any other kind, a long file is an article to it, and it
 * offers Reader. Elsewhere 1 item: a long file of 1 element for each line holds the page's thread.
 */
function rawText(create: (tag: 'ul' | 'li', className: string) => HTMLElement, source: string): HTMLElement {
  const list = create('ul', 'md-raw')
  list.setAttribute('role', 'presentation')
  // Safari alone has it, and Reader.
  const view = list.ownerDocument.defaultView
  const parts = view && 'GestureEvent' in view ? source.split(/(?<=\n)/) : [source]
  for (const part of parts) list.appendChild(create('li', '')).textContent = part
  return list
}

/** A new worker of the parser, of the realm this module runs in. */
const spawn = () => new Worker(new URL(MARKDOWN_PARTS.parser, import.meta.url), { type: 'module' }) as Parser

function note(before: Element, text: string): HTMLElement {
  const line = before.ownerDocument.createElement('p')
  line.className = 'md-note'
  line.textContent = text
  before.before(line)
  return line
}

/** The front matter as a table above the file; as its source, if it cannot be one. */
function drawFrontMatter(fragment: DocumentFragment, frontMatter: string, { yaml }: Extras): void {
  const doc = fragment.ownerDocument
  let table: HTMLTableElement | null = null
  try {
    // Every value as it is written: no dates, no numbers of the parser's own.
    if (yaml) table = frontMatterTable(yaml.load(frontMatter, { schema: yaml.FAILSAFE_SCHEMA }), doc)
  } catch (error) {
    console.error(error)
  }
  if (table) return fragment.prepend(table)
  const source = doc.createElement('pre')
  source.textContent = frontMatter
  fragment.prepend(source)
  if (yaml === null) note(source, RELOAD)
}

/** Colours in each code block of a language it knows, and a copy button on every block. */
function drawCode(fragment: DocumentFragment, { hljs }: Extras): void {
  const doc = fragment.ownerDocument
  for (const block of fragment.querySelectorAll('pre')) {
    const code = block.querySelector(LANGUAGE)
    const language = code?.className.slice('language-'.length)
    const text = block.textContent ?? ''
    const box = doc.createElement('div')
    box.className = 'md-code'
    block.replaceWith(box)
    const copy = doc.createElement('button')
    copy.type = 'button'
    copy.className = 'md-copy'
    copy.textContent = 'Copy'
    box.append(block, copy)
    if (!code || !language) continue
    if (hljs === null) note(box, RELOAD)
    else if (hljs?.getLanguage(language)) code.replaceChildren(highlighted(hljs.highlight(text, { language }).value, doc))
  }
}

/** `null` if the file's nodes are nested too deep to draw. */
function article(options: Options, parsed: Parsed, loaded: Extras): HTMLElement | null {
  // Sanitized and changed here, where nothing loads, then taken into the page.
  const fragment = sanitize(parsed.html)
  if (tooDeep(fragment)) return null
  useDarkImages(fragment)
  fixFootnotes(fragment)
  drawAlerts(fragment)
  if (loaded.emoji) replaceEmoji(fragment, loaded.emoji)
  // After the emoji: GitHub makes the id from the heading as it shows.
  addHeadingAnchors(fragment)
  rewriteLinks(fragment, options.url)
  drawCode(fragment, loaded)
  if (parsed.frontMatter !== null) drawFrontMatter(fragment, parsed.frontMatter, loaded)
  const element = options.host.ownerDocument.createElement('article')
  element.className = 'md'
  element.append(options.host.ownerDocument.importNode(fragment, true))
  return element
}

async function copy(button: HTMLButtonElement, view: Window): Promise<void> {
  try {
    // Read at the click: the block holds the text already.
    await view.navigator.clipboard.writeText(button.closest('.md-code')?.querySelector('pre')?.textContent ?? '')
    button.textContent = 'Copied'
  } catch {
    button.textContent = 'Not copied'
  }
  view.setTimeout(() => (button.textContent = 'Copy'), 2000)
}

type Kept = { open: boolean[]; top: number }

/**
 * Whether the reader is back at a file they were reading: its page was
 * reloaded, or it is the first one of a shell that was. Asked once, as the page
 * starts: a later file of the same frame is not.
 */
function wasReloaded(view: Window): boolean {
  const [load] = view.performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  let shells = false
  try {
    const shell = view.top as (Window & { agentTunnelReloaded?: boolean }) | null
    if (shell && shell !== view && shell.agentTunnelReloaded) {
      shells = true
      shell.agentTunnelReloaded = false
    }
  } catch {
    // Kept apart from its shell: only its own reload counts.
  }
  return load?.type === 'reload' || shells
}

/**
 * A reload, as a change of the file on disk makes, keeps the sections the
 * reader opened or closed, and the scroll. By share and path: the frame of a
 * reload is another one. A reload draws the file's own page, so that alone
 * restores: returns the scroll to go back to. A layer only notes its place.
 */
function keepPlace(root: ShadowRoot, host: HTMLElement, url: URL, reloaded: boolean, signal: AbortSignal): number | null {
  const view = host.ownerDocument.defaultView!
  const site = siteRequest(url)
  const key = `agent-tunnel-md:${site ? `${site.hash}${site.path.split('?', 1)[0]}` : url.pathname}`
  const sections = [...root.querySelectorAll('details')]
  const layer = host.hasAttribute('data-layer')
  const scroller = () => (layer ? host : host.ownerDocument.scrollingElement!)
  try {
    const text = !layer && reloaded ? view.sessionStorage.getItem(key) : null
    const kept = text ? (JSON.parse(text) as Partial<Kept>) : null
    sections.forEach((section, i) => (section.open = kept?.open?.[i] ?? section.open))
    const save = () => {
      // A layer that is covered keeps what it had, and so does a file still being drawn: it is not at its place yet.
      if (host.hasAttribute('data-hidden') || root.querySelector('.md[data-staged]')) return
      const now: Kept = { open: sections.map((each) => each.open), top: scroller().scrollTop }
      view.sessionStorage.setItem(key, JSON.stringify(now))
    }
    // A scroll sends many events: 1 write for each frame.
    let due = false
    const soon = () => {
      if (due) return
      due = true
      view.requestAnimationFrame(() => {
        due = false
        save()
      })
    }
    for (const section of sections) section.addEventListener('toggle', save)
    ;(layer ? host : view).addEventListener('scroll', soon, { passive: true, signal })
    view.addEventListener('pagehide', save, { signal })
    return kept?.top ?? null
  } catch (error) {
    // No storage: the file shows as written.
    console.error(error)
    return null
  }
}

/** Draw the file into `options.host`. Returns what scrolls to its place, once the host is in the page. */
export async function mount(options: Options): Promise<() => void> {
  const { host, source } = options
  // With the fragment of the reader's last choice: what is scrolled to again is that.
  const url = new URL(options.url.href)
  if (!host.hasAttribute('data-layer')) moveAtStart(host.ownerDocument.defaultView!, url)
  const setHash = (hash: string) => {
    url.hash = hash
    options.setHash(hash)
  }
  const doc = host.ownerDocument
  const view = doc.defaultView!
  const root = host.attachShadow({ mode: 'open' })
  // A layer keeps no place, and takes no page's turn.
  const reloaded = !host.hasAttribute('data-layer') && wasReloaded(view)

  // A constructed sheet of the page's window: a `style-src` of the page does not stop it.
  const sheet = new view.CSSStyleSheet()
  sheet.replaceSync(`:host{${MARKDOWN_TOKENS}}\n${MARKDOWN_GROUP}\n${css}`)
  root.adoptedStyleSheets = [sheet]

  const create = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
    const element = doc.createElement(tag)
    element.className = className
    return element
  }
  const page = create('div', 'md-page')
  const toggle = create('div', 'md-switch')
  toggle.setAttribute('role', 'group')
  toggle.setAttribute('aria-label', 'View')
  const raw = rawText(create, source)
  const buttons = (['Rendered', 'Raw'] as const).map((label) => {
    const button = create('button', '')
    button.type = 'button'
    button.textContent = label
    toggle.append(button)
    return button
  })
  page.append(toggle, raw)
  root.append(page)

  let rendered: HTMLElement | null = null
  // Parsed, and its parts loaded, when the rendered view is first asked for.
  let ready: { parsed: Parsed; loaded: Extras } | null = null
  let wanted = false
  let keptTop: number | null = null

  /** It stays as text, and `why` says so. */
  const giveUp = (why: string) => {
    wanted = false
    buttons[0]!.disabled = true
    note(raw, why)
  }

  // Leaving the file ends its parser at once.
  let stop = new AbortController()
  const leave = () => {
    // Left while its Raw → Rendered runs: the ring goes with it.
    if (staged && !host.hasAttribute('data-hidden')) shellSign(host.ownerDocument.defaultView!)?.drop()
    stop.abort()
  }
  host.addEventListener(FILE_LAYER_LEFT, leave)
  // What the window holds of this file, gone with its layer: it would keep the layer.
  const mine = new view.AbortController()
  host.addEventListener(FILE_LAYER_DROPPED, () => mine.abort())
  view.addEventListener('pagehide', leave, { signal: mine.signal })

  let limit = PARSE_LIMIT_MS
  let slow: HTMLElement | null = null
  const read = async () => {
    stop = new AbortController()
    slow?.remove()
    try {
      const parsed = await parseApart(source, spawn, stop.signal, limit)
      if (parsed === 'cancelled') return
      if (parsed === 'slow' && limit === PARSE_LIMIT_MS) {
        limit = PARSE_RETRY_MS
        wanted = false
        slow = note(raw, TRY_LONGER)
        return
      }
      if (typeof parsed === 'string') return giveUp(parsed === 'failed' ? NOT_RENDERED : TOO_SLOW)
      ready = { parsed, loaded: await extras(parsed, source) }
    } catch (error) {
      console.error(error)
      giveUp(NOT_RENDERED)
    }
  }
  let reading: Promise<void> | null = null
  const prepare = async () => {
    if (!ready) await (reading ??= read().finally(() => (reading = null)))
  }

  /** Counted once for the file, from when it is first to be seen rendered. */
  let limitReached: Promise<void> | undefined
  const deadline = () => (limitReached ??= after(HELD_MS))
  /** While the article is being drawn, unseen. */
  let staged: Promise<void> | null = null

  /** Resolves once Safari has looked, with the article unseen. A tap on Raw does not wait for it. */
  const looked = async () => {
    for (let left = lookLeft(view); left > 0 && wanted && !mine.signal.aborted; left = lookLeft(view)) {
      await after(Math.min(left, 100))
    }
  }

  /** Ends the wait of a held file that another one's address is over: see `unseen`. */
  let moved = () => {}

  /**
   * A drawn article, unseen again until Safari has looked at the new address. One
   * that was on screen only turns invisible: its height, and so the scroll, stay.
   */
  const hold = async (article: HTMLElement) => {
    // What turns invisible loses the focus: a link that was given it back gets it again.
    const focused = article.hidden ? null : (root.activeElement as HTMLElement | null)
    if (article.hidden) {
      article.setAttribute('data-staged', '')
      article.inert = true
    } else article.setAttribute('data-held', '')
    article.hidden = false
    // A move's other listeners go first: a layer that Back covers drops the ring.
    await after(0)
    // The file being left: what loads in its place has the ring, and covers this one.
    while (!isNamed(view, url) && !covered() && !mine.signal.aborted) {
      await new Promise<void>((resolve) => (moved = resolve))
      // The event's other listeners go first here too.
      await after(0)
    }
    if (!covered()) {
      signSoon()
      await looked()
      await unsign()
    }
    if (mine.signal.aborted) return
    staged = null
    article.removeAttribute('data-staged')
    article.removeAttribute('data-held')
    article.inert = false
    show(!wanted)
    // Not from the layer over this page, which has the focus by now.
    const elsewhere = doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== host
    if (!root.activeElement && !elsewhere && !covered()) focused?.focus({ preventScroll: true })
  }

  /** Draw what the article holds, then let it be seen. */
  const settle = async (article: HTMLElement) => {
    const drawn = Promise.all([
      drawMaths(article, {
        load: () => load<typeof import('./parts/maths.ts')>(MARKDOWN_PARTS.maths),
        signal: mine.signal,
        note,
        grew,
      }),
      drawDiagrams(article, {
        host,
        load: () => load<typeof import('./parts/diagrams.ts')>(MARKDOWN_PARTS.diagrams),
        signal: mine.signal,
        note,
        grew,
      }),
      sized(article),
    ])
      .then(() => {
        // A font is asked for when its text is laid out.
        void article.offsetHeight
        return doc.fonts?.ready
      })
      .catch((error: unknown) => console.error(error))
    await Promise.race([drawn, deadline()])
    await looked()
    await unsign()
    // Dropped while it was drawn: what scrolls may show another file by now.
    if (mine.signal.aborted) return
    staged = null
    article.removeAttribute('data-staged')
    article.inert = false
    show(!wanted)
  }

  /** The shell's loading ring. A covered layer leaves it to the viewer, which shows that layer. */
  const sign = shellSign(view)
  const covered = () => host.hasAttribute('data-hidden')
  const signSoon = () => {
    if (!covered()) sign?.start()
  }
  /** Resolves once the ring is gone: what is drawn shows then, never under it. */
  const unsign = () => (covered() ? undefined : sign?.done())

  const show = (asRaw: boolean) => {
    wanted = !asRaw
    if (!asRaw && !rendered) {
      try {
        rendered = article(options, ready!.parsed, ready!.loaded)
        if (!rendered) {
          giveUp(TOO_SLOW)
          return show(true)
        }
        rendered.setAttribute('data-staged', '')
        rendered.inert = true
        page.append(rendered)
        keptTop = keepPlace(root, host, url, reloaded, mine.signal)
        staged = settle(rendered)
      } catch (error) {
        console.error(error)
        asRaw = true
        buttons[0]!.disabled = true
      }
    }
    // While the article is being drawn, what was on screen stays.
    if (asRaw || !staged) raw.hidden = !asRaw
    if (rendered && !staged) rendered.hidden = asRaw
    buttons[0]!.setAttribute('aria-pressed', String(!asRaw))
    buttons[1]!.setAttribute('aria-pressed', String(asRaw))
  }

  const render = () => {
    wanted = true
    signSoon()
    if (rendered && !staged && rendered.hidden && lookLeft(view) > 0) staged = hold(rendered)
    void prepare()
      .then(() => {
        if (wanted && ready) show(false)
        return staged
      })
      .finally(unsign)
  }
  buttons[0]!.addEventListener('click', () => {
    setHash('')
    render()
  })
  // A drawn file that Safari may look at: the address names another file now, or
  // this one is uncovered, or the whole shell came back from the browser's cache.
  const unseen = () => {
    moved()
    if (host.hasAttribute('data-hidden')) return
    // Covered and back within a hold: its ring went with the cover.
    if (staged) return isNamed(view, url) ? signSoon() : undefined
    if (rendered && !rendered.hidden && lookLeft(view) > 0) staged = hold(rendered)
  }
  const uncovered = new view.MutationObserver(unseen)
  uncovered.observe(host, { attributeFilter: ['data-hidden'] })
  mine.signal.addEventListener('abort', () => uncovered.disconnect())
  view.addEventListener(FILE_MOVED, unseen, { signal: mine.signal })
  // Back from the browser's own cache: leaving the page ended a parser still at work.
  view.addEventListener(
    'pageshow',
    (event) => {
      if (!(event as PageTransitionEvent).persisted) return
      noteShown(view)
      if (wanted && !rendered) render()
      else unseen()
    },
    { signal: mine.signal },
  )
  buttons[1]!.addEventListener('click', () => {
    sign?.drop()
    page.style.visibility = ''
    show(true)
    setHash('#~raw')
  })
  // A link to a place in this file: scroll there, in this entry of the history.
  root.addEventListener('click', (event) => {
    const click = event as MouseEvent
    if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) {
      return
    }
    // A finger has no hover: a tap on a heading shows its link.
    root.querySelector('.md-tapped')?.classList.remove('md-tapped')
    ;(click.target as Element).closest('h1, h2, h3, h4, h5, h6')?.classList.add('md-tapped')
    const button = (click.target as Element).closest<HTMLButtonElement>('.md-copy')
    if (button) return void copy(button, view)
    const link = (click.target as Element).closest('a[href^="#"]')
    if (!link) return
    click.preventDefault()
    const hash = link.getAttribute('href')!
    setHash(hash)
    scrollToPlace(root, hash)
  })

  const scroller = () => (host.hasAttribute('data-layer') ? host : doc.scrollingElement!)
  /** Where the last placing left the scroll. */
  let placed: number | null = null
  /** A diagram came in: back to the place, unless the reader has moved since. */
  function grew(): void {
    if (placed !== null && scroller().scrollTop === placed) place()
  }
  const place = () => {
    jump()
    placed = scroller().scrollTop
  }
  const jump = () => {
    if (keptTop !== null) {
      scroller().scrollTop = keptTop
      return
    }
    scrollToPlace(root, url.hash)
    // Images above the heading move it: again when they are in.
    if (targetIds(url.hash).length === 0) return
    for (const image of root.querySelectorAll('img')) {
      if (!image.complete) image.addEventListener('load', () => scrollToPlace(root, url.hash), { once: true })
    }
  }

  // A file too big to render at once shows raw; the switch still renders it.
  const asRaw = isRaw(url.hash) || source.length > RENDERED_MAX_LENGTH
  show(true)
  if (asRaw) {
    // As a drawn file: no text under a ring that has begun to show, and no ring for text that is soon there.
    page.style.visibility = 'hidden'
    signSoon()
    await unsign()
    page.style.visibility = ''
    return place
  }
  wanted = true
  raw.hidden = true
  // Nothing of the file is seen before it is drawn, or the limit.
  page.style.visibility = 'hidden'
  const first = prepare().then(async () => {
    if (wanted && ready) show(false)
    else raw.hidden = false
    await staged
    if (host.isConnected && !mine.signal.aborted) place()
  })
  // Started after the parser's own limit, which is as long: its note is in first.
  const atLimit = (limitReached ??= after(options.heldMs ?? HELD_MS))
  const shown = Promise.race([first, atLimit.then(() => staged)])
  signSoon()
  try {
    await shown
  } finally {
    // Still at the parser, or the drawing threw: the source, not the switch alone.
    await unsign()
    if (!rendered || staged) raw.hidden = false
    page.style.visibility = ''
  }
  return place
}

/** Show the place a fragment names, opening the sections around it. */
function scrollToPlace(root: ShadowRoot, hash: string): void {
  const target = findTarget(root, hash)
  if (!target) return
  for (let section = target.closest('details'); section; section = section.parentElement?.closest('details') ?? null) {
    section.open = true
  }
  target.scrollIntoView()
}

/** A file's own page holds the source as text: show it rendered in its place. */
export async function mountOwnPage(document: Document): Promise<void> {
  const view = document.defaultView!
  const source = document.getElementById(SOURCE_ID)
  if (!source) return
  const host = document.createElement(HOST_TAG)
  // In the page from the start: what is drawn in it is measured.
  source.replaceWith(host)
  try {
    const place = await mount({
      // From the start of the load: the wait for this module counts.
      heldMs: Math.max(0, HELD_MS - view.performance.now()),
      host,
      source: source.textContent ?? '',
      url: new URL(view.location.href),
      setHash: (hash) =>
        view.history.replaceState(view.history.state, '', `${view.location.pathname}${view.location.search}${hash}`),
    })
    place()
  } catch (error) {
    // As if the renderer had not loaded: the text, not a blank page.
    console.error(error)
    host.replaceWith(source)
    shellSign(view)?.drop()
    document.documentElement.classList.add('unrendered')
  }
}

if (typeof document !== 'undefined') void mountOwnPage(document)
