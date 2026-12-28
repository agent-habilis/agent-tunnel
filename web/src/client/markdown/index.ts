/**
 * A Markdown file, rendered. 1 module for both ways of opening a file: the
 * viewer imports it to draw over the page, and a file's own page runs it.
 * Everything is in a shadow root, so the page's styles and ids and ours do
 * not meet.
 */
import { isRaw, targetId } from '../utils/markdown/address/index.ts'
import { drawAlerts } from '../utils/markdown/alerts/index.ts'
import { HOST_TAG, SOURCE_ID } from '../utils/markdown/assets/index.ts'
import { useDarkImages } from '../utils/markdown/color-mode/index.ts'
import { hasShortcodes, replaceEmoji } from '../utils/markdown/emoji/index.ts'
import { fixFootnotes } from '../utils/markdown/footnotes/index.ts'
import { frontMatterTable } from '../utils/markdown/front-matter/index.ts'
import { addHeadingAnchors } from '../utils/markdown/headings/index.ts'
import { highlighted } from '../utils/markdown/highlight/index.ts'
import { RENDERED_MAX_BYTES } from '../utils/markdown/kind/index.ts'
import { rewriteLinks } from '../utils/markdown/links/index.ts'
import { parse, type Parsed } from '../utils/markdown/parse/index.ts'
import { sanitize } from '../utils/markdown/sanitize/index.ts'
import css from './markdown.css' with { type: 'text' }

/** The custom properties of system.css, from the build. */
declare const MARKDOWN_TOKENS: string

export type Options = {
  /** An element of the document that shows the file: this window's, or a frame's. */
  host: HTMLElement
  source: string
  /** The file's own address: relative links resolve against it. */
  url: URL
  /** The reader chose a view or a heading: put `hash` in the address, with no new history entry. */
  setHash: (hash: string) => void
}

/** What a file needs beyond the parser, loaded only for a file that uses it. `null`: it did not load. */
type Extras = {
  emoji?: Record<string, string> | null
  yaml?: typeof import('js-yaml') | null
  hljs?: (typeof import('highlight.js/lib/common'))['default'] | null
}

const LANGUAGE = 'code[class^="language-"]'

async function extras({ html, frontMatter }: Parsed, source: string): Promise<Extras> {
  const load = <T>(part: Promise<T>) =>
    part.catch((error: unknown) => {
      console.error(error)
      return null
    })
  const [emoji, yaml, hljs] = await Promise.all([
    hasShortcodes(source) ? load(import('gemoji').then((module) => module.nameToEmoji)) : undefined,
    frontMatter === null ? undefined : load(import('js-yaml')),
    /language-/.test(html) ? load(import('highlight.js/lib/common').then((module) => module.default)) : undefined,
  ])
  return { emoji, yaml, hljs }
}

const RELOAD = 'A part of the page did not load. Reload to try again.'

function note(before: Element, text: string): void {
  const line = before.ownerDocument.createElement('p')
  line.className = 'md-note'
  line.textContent = text
  before.before(line)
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
function drawCode(fragment: DocumentFragment, view: Window, { hljs }: Extras): void {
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
    copy.dataset['code'] = text
    box.append(block, copy)
    if (!code || !language) continue
    if (hljs === null) note(box, RELOAD)
    else if (hljs?.getLanguage(language)) code.replaceChildren(highlighted(hljs.highlight(text, { language }).value, doc))
  }
}

function article(options: Options, parsed: Parsed, loaded: Extras): HTMLElement {
  const view = options.host.ownerDocument.defaultView!
  // Sanitized and changed here, where nothing loads, then taken into the page.
  const fragment = sanitize(parsed.html)
  useDarkImages(fragment)
  fixFootnotes(fragment)
  drawAlerts(fragment)
  if (loaded.emoji) replaceEmoji(fragment, loaded.emoji)
  // After the emoji: GitHub makes the id from the heading as it shows.
  addHeadingAnchors(fragment)
  rewriteLinks(fragment, options.url)
  drawCode(fragment, view, loaded)
  if (parsed.frontMatter !== null) drawFrontMatter(fragment, parsed.frontMatter, loaded)
  const element = options.host.ownerDocument.createElement('article')
  element.className = 'md'
  element.append(options.host.ownerDocument.importNode(fragment, true))
  return element
}

async function copy(button: HTMLButtonElement, view: Window): Promise<void> {
  try {
    await view.navigator.clipboard.writeText(button.dataset['code'] ?? '')
    button.textContent = 'Copied'
  } catch {
    button.textContent = 'Not copied'
  }
  view.setTimeout(() => (button.textContent = 'Copy'), 2000)
}

/**
 * A reload, as a change of the file on disk makes, keeps the sections the
 * reader opened or closed, and the scroll of a layer.
 */
function keepPlace(root: ShadowRoot, host: HTMLElement, url: URL): void {
  const view = host.ownerDocument.defaultView!
  const key = `agent-tunnel-md:${url.pathname}`
  const sections = [...root.querySelectorAll('details')]
  try {
    const reloaded = view.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const kept = reloaded?.type === 'reload' ? view.sessionStorage.getItem(key) : null
    if (kept) {
      const open = JSON.parse(kept) as boolean[]
      sections.forEach((section, i) => (section.open = open[i] ?? section.open))
    }
    for (const section of sections) {
      section.addEventListener('toggle', () =>
        view.sessionStorage.setItem(key, JSON.stringify(sections.map((each) => each.open))),
      )
    }
  } catch (error) {
    // No storage: the file shows as written.
    console.error(error)
  }
}

export async function mount(options: Options): Promise<void> {
  const { host, source, url, setHash } = options
  const doc = host.ownerDocument
  const view = doc.defaultView!
  const root = host.attachShadow({ mode: 'open' })

  // A constructed sheet of the page's window: a `style-src` of the page does not stop it.
  const sheet = new view.CSSStyleSheet()
  sheet.replaceSync(`:host{${MARKDOWN_TOKENS}}\n${css}`)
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
  const raw = create('pre', 'md-raw')
  raw.textContent = source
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

  const prepare = async () => {
    if (ready) return
    try {
      const parsed = parse(source)
      ready = { parsed, loaded: await extras(parsed, source) }
    } catch (error) {
      console.error(error)
    }
  }

  const show = (asRaw: boolean) => {
    wanted = !asRaw
    if (!asRaw && !rendered) {
      try {
        rendered = article(options, ready!.parsed, ready!.loaded)
        page.append(rendered)
        keepPlace(root, host, url)
      } catch (error) {
        console.error(error)
        asRaw = true
        buttons[0]!.disabled = true
      }
    }
    raw.hidden = !asRaw
    if (rendered) rendered.hidden = asRaw
    buttons[0]!.setAttribute('aria-pressed', String(!asRaw))
    buttons[1]!.setAttribute('aria-pressed', String(asRaw))
  }

  buttons[0]!.addEventListener('click', () => {
    setHash('')
    wanted = true
    void prepare().then(() => wanted && show(false))
  })
  buttons[1]!.addEventListener('click', () => {
    show(true)
    setHash('#~raw')
  })
  // A link to a place in this file: scroll there, in this entry of the history.
  root.addEventListener('click', (event) => {
    const click = event as MouseEvent
    if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey) return
    const button = (click.target as Element).closest<HTMLButtonElement>('.md-copy')
    if (button) return void copy(button, view)
    const link = (click.target as Element).closest('a[href^="#"]')
    if (!link) return
    click.preventDefault()
    const hash = link.getAttribute('href')!
    setHash(hash)
    scrollToPlace(root, hash)
  })

  // A file too big to render at once shows raw; the switch still renders it.
  const asRaw = isRaw(url.hash) || source.length > RENDERED_MAX_BYTES
  // The source shows while the parts of the rendered view load.
  show(true)
  if (asRaw) return
  wanted = true
  raw.hidden = true
  await prepare()
  if (!wanted) return
  show(false)

  scrollToPlace(root, url.hash)
  // Images above the heading move it: again when they are in.
  if (targetId(url.hash) !== null) {
    for (const image of root.querySelectorAll('img')) {
      if (!image.complete) image.addEventListener('load', () => scrollToPlace(root, url.hash), { once: true })
    }
  }
}

/** Show the place a fragment names, opening the sections around it. */
function scrollToPlace(root: ShadowRoot, hash: string): void {
  const id = targetId(hash)
  const target = id === null ? null : root.getElementById(id)
  if (!target) return
  for (let section = target.closest('details'); section; section = section.parentElement?.closest('details') ?? null) {
    section.open = true
  }
  target.scrollIntoView()
}

/** A file's own page holds the source as text: show it rendered in its place. */
async function mountOwnPage(): Promise<void> {
  const source = document.getElementById(SOURCE_ID)
  if (!source) return
  const host = document.createElement(HOST_TAG)
  await mount({
    host,
    source: source.textContent ?? '',
    url: new URL(location.href),
    setHash: (hash) => history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`),
  })
  source.replaceWith(host)
  // The place a fragment names exists in the page from now.
  scrollToPlace(host.shadowRoot!, location.hash)
}

if (typeof document !== 'undefined') void mountOwnPage()
