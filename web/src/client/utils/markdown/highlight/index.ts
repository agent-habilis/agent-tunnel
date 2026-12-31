/**
 * The highlighter's HTML as nodes, with no HTML parser: it holds only its own
 * `<span class="hljs-…">` around text in which `<`, `>`, `&` and quotes are
 * entities.
 */
const TOKEN = /<span class="([\w\s-]+)">|<\/span>|&(amp|lt|gt|quot|#x27);|[^<&]+|[<&]/g
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" }

export function highlighted(html: string, doc: Document): DocumentFragment {
  const root = doc.createDocumentFragment()
  const open: Node[] = [root]
  for (const [token, className, entity] of html.matchAll(TOKEN)) {
    if (className !== undefined) {
      const span = doc.createElement('span')
      span.className = className
      open.at(-1)!.appendChild(span)
      open.push(span)
    } else if (token === '</span>') {
      if (open.length > 1) open.pop()
    } else {
      open.at(-1)!.appendChild(doc.createTextNode(entity === undefined ? token : ENTITIES[entity]!))
    }
  }
  return root
}
