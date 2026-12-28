/**
 * A Markdown file, rendered. 1 module for both ways of opening a file: the
 * viewer imports it to draw over the page, and a file's own page runs it.
 * Everything is in a shadow root, so the page's styles and ids and ours do
 * not meet.
 */
import { isRaw, targetId } from '../utils/markdown/address/index.ts'
import { HOST_TAG, SOURCE_ID } from '../utils/markdown/assets/index.ts'
import { RENDERED_MAX_BYTES } from '../utils/markdown/kind/index.ts'
import { rewriteLinks } from '../utils/markdown/links/index.ts'
import { parse } from '../utils/markdown/parse/index.ts'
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

function article(options: Options): HTMLElement {
  // Sanitized and rewritten here, where nothing loads, then taken into the page.
  const fragment = sanitize(parse(options.source))
  rewriteLinks(fragment, options.url)
  const element = options.host.ownerDocument.createElement('article')
  element.className = 'md'
  element.append(options.host.ownerDocument.importNode(fragment, true))
  return element
}

export function mount(options: Options): void {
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

  const show = (asRaw: boolean) => {
    if (!asRaw && !rendered) {
      try {
        rendered = article(options)
        page.append(rendered)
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

  const scrollTo = (hash: string) => {
    const id = targetId(hash)
    if (id !== null) root.getElementById(id)?.scrollIntoView()
  }

  buttons[0]!.addEventListener('click', () => {
    show(false)
    setHash('')
  })
  buttons[1]!.addEventListener('click', () => {
    show(true)
    setHash('#~raw')
  })
  // A link to a place in this file: scroll there, in this entry of the history.
  root.addEventListener('click', (event) => {
    const click = event as MouseEvent
    if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey) return
    const link = (click.target as Element).closest('a[href^="#"]')
    if (!link) return
    click.preventDefault()
    const hash = link.getAttribute('href')!
    setHash(hash)
    scrollTo(hash)
  })

  // A file too big to render at once shows raw; the switch still renders it.
  show(isRaw(url.hash) || source.length > RENDERED_MAX_BYTES)

  scrollTo(url.hash)
  // Images above the heading move it: again when they are in.
  if (targetId(url.hash) !== null && rendered) {
    for (const image of root.querySelectorAll('img')) {
      if (!image.complete) image.addEventListener('load', () => scrollTo(url.hash), { once: true })
    }
  }
}

/** A file's own page holds the source as text: show it rendered in its place. */
function mountOwnPage(): void {
  const source = document.getElementById(SOURCE_ID)
  if (!source) return
  const host = document.createElement(HOST_TAG)
  mount({
    host,
    source: source.textContent ?? '',
    url: new URL(location.href),
    setHash: (hash) => history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`),
  })
  source.replaceWith(host)
  // The place a fragment names exists from now.
  const id = targetId(location.hash)
  if (id !== null) host.shadowRoot!.getElementById(id)?.scrollIntoView()
}

if (typeof document !== 'undefined') mountOwnPage()
