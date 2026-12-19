/**
 * Hydration: take over HTML that a server rendered from the same view, with no
 * node replaced.
 *
 * `render()` clears its container and builds every node anew. Over server HTML
 * that is a swap of identical trees, and when the browser painted the HTML
 * first, the swap shows: images and inline SVG are rebuilt, animations restart,
 * focus and selection go. `hydrate()` runs the very same mount against a host
 * that hands back the server's nodes instead of creating new ones, so the
 * reconciler attaches its fibers, event handlers and signal subscriptions to
 * the nodes already on screen.
 *
 * It needs nothing from the reconciler. The mount creates nodes in document
 * order: an element, then its props, then each child, then the insert into its
 * parent. So a cursor over the server's nodes follows it: `createNode` adopts
 * the node at the cursor and steps into its children, and the element's
 * `insert`, which comes after them, steps past it.
 *
 * A mismatch (another tag, other text, a node too many or too few) never throws
 * from the host: the throw would land in whichever component was mounting and
 * read as its own failure. The host notes it and goes on with fresh nodes, and
 * `hydrate()` then drops that tree and renders anew: a mismatch costs what
 * `render()` always cost, never a broken page.
 *
 * The server HTML has to keep what the client mounts: a hole (a `null` child)
 * as an empty comment, `<!---->`, as the reconciler creates it. Adjacent texts
 * may arrive merged, as the HTML parser joins them; the host splits them.
 */

import type { Host, HostEl, HostNode } from '../host/index.ts'
import { renderWith, type Root } from '../reconcile/index.ts'
import type { View } from '../types/index.ts'
import { domHost } from './index.ts'
import { render } from './render.ts'

type Props = Readonly<Record<string, unknown>>

/** Props whose live state the HTML attribute does not hold: always set. */
const LIVE = new Set(['value', 'checked', 'selected'])

/** What `hydrate()` reports: where the server's HTML and the view parted. */
export class HydrationMismatch extends Error {
  override name = 'HydrationMismatch'
}

interface HydratingHost extends Host {
  /** The first mismatch, if any. */
  readonly mismatch: string | null
  /** Hydration is over: from now on every call goes to the DOM. */
  done(): void
}

function describe(node: Node | null): string {
  if (node === null) return 'nothing'
  if (node.nodeType === Node.ELEMENT_NODE) return `<${(node as Element).localName}>`
  if (node.nodeType === Node.TEXT_NODE) return `text ${JSON.stringify((node as Text).data.slice(0, 40))}`
  if (node.nodeType === Node.COMMENT_NODE) return 'a comment'
  return node.nodeName
}

/** Whether the element's attribute already says what `value` would set. */
function holds(el: Element, key: string, value: unknown): boolean {
  if (typeof value === 'string' || typeof value === 'number') return el.getAttribute(key) === String(value)
  // A boolean attribute (`disabled`, `hidden`, `autofocus`): present, or absent.
  if (value === true) return el.getAttribute(key) === ''
  if (value === false || value === null || value === undefined) return !el.hasAttribute(key)
  return false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function hyphenate(key: string): string {
  return key.startsWith('--') ? key : key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
}

/**
 * The entries of a `dataset`, `attrs` or `style` object that the element does
 * not hold already. With no previous value the DOM host only adds, so leaving
 * out an entry leaves it as the server set it.
 */
function differing(el: Element, key: string, value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, v] of Object.entries(value)) {
    const now =
      key === 'dataset'
        ? (el as HTMLElement).dataset[name]
        : key === 'attrs'
          ? el.getAttribute(name)
          : (el as HTMLElement).style.getPropertyValue(hyphenate(name))
    const want =
      key === 'attrs' && (v === true || v === false || v === null || v === undefined)
        ? v === true ? '' : null
        : key === 'style' && typeof v === 'number' ? `${v}px` : String(v)
    if ((now ?? null) !== want) out[name] = v
  }
  return out
}

function hydratingHost(container: Element): HydratingHost {
  let hydrating = true
  let mismatch: string | null = null
  /** The server node the next created node should be. */
  let cursor: Node | null = null
  /** Nodes created fresh during hydration: their insert is a real one. */
  const fresh = new WeakSet<Node>()

  const fail = (what: string) => {
    mismatch ??= what
  }
  const make = (node: Node): Node => {
    fresh.add(node)
    return node
  }

  return {
    get mismatch() {
      return mismatch
    },
    done() {
      if (hydrating && mismatch === null && cursor !== null) fail(`the view ended before the server's ${describe(cursor)}`)
      hydrating = false
    },

    createNode(tag: string): HostEl {
      if (!hydrating) return domHost.createNode(tag)
      const node = cursor
      if (mismatch === null && node?.nodeType === Node.ELEMENT_NODE && (node as Element).localName === tag) {
        cursor = node.firstChild
        return node
      }
      fail(`expected <${tag}>, the server has ${describe(node)}`)
      return make(domHost.createNode(tag) as Node)
    },

    createText(value: string): HostNode {
      if (!hydrating) return domHost.createText(value)
      // An empty text is no node in HTML: make it, before the cursor.
      if (value === '' || mismatch !== null) return make(domHost.createText(value) as Node)
      const node = cursor
      if (node?.nodeType === Node.TEXT_NODE) {
        const text = node as Text
        if (text.data === value) return text
        // The parser merged it with the texts after it: split them apart.
        if (text.data.startsWith(value)) {
          text.splitText(value.length)
          return text
        }
      }
      fail(`expected text ${JSON.stringify(value.slice(0, 40))}, the server has ${describe(node)}`)
      return make(domHost.createText(value) as Node)
    },

    createHole(): HostNode {
      if (!hydrating) return domHost.createHole()
      const node = cursor
      if (mismatch === null && node?.nodeType === Node.COMMENT_NODE && (node as Comment).data === '') return node
      fail(`expected a hole (<!---->), the server has ${describe(node)}`)
      return make(domHost.createHole() as Node)
    },

    applyProps(node: HostEl, next: Props, prev?: Props): void {
      if (!hydrating || prev !== undefined || fresh.has(node as Node)) {
        domHost.applyProps(node, next, prev)
        return
      }
      // An adopted element has its attributes already: set only what differs,
      // so no `src` reloads and no style recomputes for nothing. Handlers and
      // properties (`value`, `checked`) are not in the HTML, and always go on.
      const el = node as Element
      const kept: Record<string, unknown> = {}
      for (const key in next) {
        const value = next[key]
        if (LIVE.has(key)) kept[key] = value
        else if (key === 'dataset' || key === 'attrs' || (key === 'style' && isRecord(value))) {
          const differs = isRecord(value) ? differing(el, key, value) : null
          if (differs === null || Object.keys(differs).length > 0) kept[key] = differs ?? value
        } else if (!holds(el, key, value)) {
          kept[key] = value
        }
      }
      domHost.applyProps(node, kept)
    },

    runRef: domHost.runRef,
    setText: domHost.setText,

    insert(parent: HostEl, node: HostNode, before: HostNode | null): void {
      if (!hydrating) return domHost.insert(parent, node, before)
      const dom = node as Node
      if (fresh.has(dom)) {
        // Where the server's next node is: the place this one takes.
        const at = cursor !== null && cursor.parentNode === parent ? cursor : before
        domHost.insert(parent, node, at)
        return
      }
      if (dom.parentNode !== parent) {
        fail(`${describe(dom)} sits in another parent on the server`)
        domHost.insert(parent, node, before)
        return
      }
      // Its children are mounted: the server should have none left.
      if (mismatch === null && dom.nodeType === Node.ELEMENT_NODE && cursor !== null && cursor.parentNode === dom) {
        fail(`the view ended before the server's ${describe(cursor)}, in ${describe(dom)}`)
      }
      cursor = dom.nextSibling
    },

    remove: domHost.remove,

    append(parent: HostEl, node: HostNode): void {
      // Only a portal appends while mounting, into a target outside the
      // container that the server never rendered into.
      if (hydrating) fail('a portal, which hydration does not take over')
      domHost.append(parent, node)
    },

    nextSibling: domHost.nextSibling,
    childCount: domHost.childCount,

    clear(parent: HostEl): void {
      // The mount starts by clearing its container: here, it starts at its first node.
      if (hydrating && parent === container) {
        cursor = container.firstChild
        return
      }
      domHost.clear(parent)
    },

    createFragment(): HostEl | null {
      // Staging would detach the server's nodes: insert each in place instead.
      return hydrating ? null : (domHost.createFragment?.() ?? null)
    },

    supportsPortals: true,
  }
}

/**
 * Take over `container`'s server-rendered HTML with `view`, keeping its nodes.
 *
 * The HTML must be what the same view renders. When it is not, the view is
 * rendered anew, as `render()` does, and `onMismatch` (by default a console
 * warning) says where the two parted, as a {@link HydrationMismatch}.
 */
export function hydrate(
  view: View,
  container: Element,
  onMismatch: (error: HydrationMismatch) => void = (error) => console.warn(error.message),
): Root {
  const host = hydratingHost(container)
  let root: Root
  try {
    root = renderWith(view, container, host)
  } finally {
    host.done()
  }
  if (host.mismatch === null) return root
  onMismatch(new HydrationMismatch(`hydrate: rendered anew, as ${host.mismatch}`))
  root.unmount()
  return render(view, container)
}
