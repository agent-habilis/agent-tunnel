/**
 * Server rendering: a visage view to an HTML string, with no DOM. The server
 * renders the pages at start (server.ts) and sends the HTML, painted before a
 * script runs; the browser then renders the same components over it, the
 * same, so the swap shows nothing.
 *
 * A reconciler host (visage-dom's `Host`) whose nodes are plain objects, and a
 * serializer. Props map to attributes as the DOM host maps them to
 * properties: events and refs do nothing here, a `false` boolean is no
 * attribute.
 */
import type { Host, HostEl, HostNode } from 'visage-dom/host'
import { renderWith } from 'visage-dom/reconcile'
import type { View } from 'visage-dom'

type Element = { kind: 'element'; tag: string; attrs: Map<string, string>; children: Node[]; parent: Element | null }
type Text = { kind: 'text'; value: string; parent: Element | null }
type Hole = { kind: 'hole'; parent: Element | null }
type Node = Element | Text | Hole

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/** DOM property names that are not their attribute's name. */
const ATTRIBUTE: Record<string, string> = { className: 'class', htmlFor: 'for', readOnly: 'readonly', tabIndex: 'tabindex' }

function element(tag: string): Element {
  return { kind: 'element', tag, attrs: new Map(), children: [], parent: null }
}

function hyphenate(key: string): string {
  return key.startsWith('--') ? key : key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
}

function styleText(value: unknown): string {
  if (typeof value === 'string') return value
  return Object.entries((value ?? {}) as Record<string, string | number>)
    .map(([key, v]) => `${hyphenate(key)}: ${typeof v === 'number' ? `${v}px` : v}`)
    .join('; ')
}

function setProp(node: Element, key: string, value: unknown): void {
  if (key === 'key' || key === 'ref' || key === 'children') return
  // An event handler: the browser's render attaches it.
  if (key.startsWith('on') && typeof value === 'function') return
  if (key === 'style') {
    const text = styleText(value)
    if (text) node.attrs.set('style', text)
    return
  }
  if (key === 'dataset') {
    for (const [name, v] of Object.entries((value ?? {}) as Record<string, unknown>)) {
      if (v !== undefined && v !== null) node.attrs.set(`data-${hyphenate(name)}`, String(v))
    }
    return
  }
  if (key === 'attrs') {
    for (const [name, v] of Object.entries((value ?? {}) as Record<string, unknown>)) {
      if (v !== undefined && v !== null && v !== false) node.attrs.set(name, v === true ? '' : String(v))
    }
    return
  }
  const name = ATTRIBUTE[key] ?? key.toLowerCase()
  if (value === undefined || value === null || value === false) node.attrs.delete(name)
  else node.attrs.set(name, value === true ? '' : String(value))
}

function detach(node: Node): void {
  const parent = node.parent
  if (!parent) return
  const at = parent.children.indexOf(node)
  if (at >= 0) parent.children.splice(at, 1)
  node.parent = null
}

const host: Host = {
  createNode: (tag) => element(tag),
  createText: (value): Text => ({ kind: 'text', value, parent: null }),
  createHole: (): Hole => ({ kind: 'hole', parent: null }),
  setText(node, value) {
    ;(node as Text).value = value
  },
  applyProps(node, next) {
    for (const key in next) setProp(node as Element, key, next[key])
  },
  runRef() {},
  insert(parent, node, before) {
    const into = parent as Element
    const child = node as Node
    // A fragment's children move in, as a DOM fragment's do.
    const moving = child.kind === 'element' && child.tag === '#fragment' ? [...child.children] : [child]
    for (const one of moving) {
      detach(one)
      one.parent = into
      const at = before ? into.children.indexOf(before as Node) : -1
      if (at >= 0) into.children.splice(at, 0, one)
      else into.children.push(one)
    }
  },
  remove: (node) => detach(node as Node),
  append(parent, node) {
    host.insert(parent, node, null)
  },
  nextSibling(node) {
    const child = node as Node
    const siblings = child.parent?.children ?? []
    return (siblings[siblings.indexOf(child) + 1] as HostNode | undefined) ?? null
  },
  childCount: (parent) => (parent as Element).children.length,
  clear(parent) {
    for (const child of (parent as Element).children) child.parent = null
    ;(parent as Element).children = []
  },
  createFragment: (): HostEl => element('#fragment'),
  supportsPortals: false,
}

function escape(text: string, quote = false): string {
  const html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return quote ? html.replace(/"/g, '&quot;') : html
}

function serialize(node: Node): string {
  if (node.kind === 'text') return escape(node.value)
  if (node.kind === 'hole') return '<!---->'
  const attrs = [...node.attrs].map(([name, value]) => (value === '' ? ` ${name}` : ` ${name}="${escape(value, true)}"`)).join('')
  if (VOID.has(node.tag)) return `<${node.tag}${attrs}>`
  return `<${node.tag}${attrs}>${node.children.map(serialize).join('')}</${node.tag}>`
}

/** The HTML of `view`. */
export function renderToString(view: View): string {
  const root = element('#root')
  const rendered = renderWith(view, root, host)
  const html = root.children.map(serialize).join('')
  rendered.unmount()
  return html
}
