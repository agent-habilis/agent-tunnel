const SHORTCODE = /:([\w+-]+):/g

export function hasShortcodes(source: string): boolean {
  return new RegExp(SHORTCODE.source).test(source)
}

/** `:name:` as its emoji, in the text, never in code. A name that is none stays. */
export function replaceEmoji(root: Node, names: Record<string, string>): void {
  for (const node of [...root.childNodes]) {
    if (node.nodeType === 3) {
      const text = node.nodeValue ?? ''
      const replaced = text.replace(SHORTCODE, (written, name: string) => (Object.hasOwn(names, name) ? names[name]! : written))
      if (replaced !== text) node.nodeValue = replaced
    } else if (node.nodeType === 1 && !['code', 'pre', 'samp', 'kbd'].includes((node as Element).localName)) {
      replaceEmoji(node, names)
    }
  }
}
