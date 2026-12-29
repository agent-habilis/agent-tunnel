import DOMPurify from 'dompurify'

/**
 * What of the file's HTML is kept: GitHub's kind of allow list. No `class`,
 * `style` or `data-*` of the file, but for a code block's language and the
 * marks of footnotes. Ids and names get `user-content-`, so none of them
 * names a thing of ours. The result is a fragment in a document that loads
 * nothing: it is never written out and read again.
 */
const TAGS = [
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span', 'a', 'img', 'picture', 'source', 'br', 'hr', 'blockquote'],
  ...['ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'pre', 'code'],
  ...['em', 'strong', 'b', 'i', 's', 'del', 'ins', 'sub', 'sup', 'kbd', 'samp', 'var', 'q', 'cite', 'abbr', 'details'],
  ...['summary', 'figure', 'figcaption', 'ruby', 'rt', 'rp', 'input', 'section'],
]

const ATTRIBUTES = [
  ...['href', 'src', 'srcset', 'media', 'alt', 'title', 'width', 'height', 'align', 'open', 'colspan', 'rowspan', 'start'],
  ...['reversed', 'checked', 'disabled', 'type', 'id', 'name', 'lang', 'dir', 'class'],
  ...['aria-describedby', 'aria-label'],
]

export function sanitize(html: string): DocumentFragment {
  DOMPurify.removeAllHooks()
  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName !== 'class') return
    const value = data.attrValue
    data.keepAttr =
      (node.localName === 'code' && /^language-[\w+#.-]+$/.test(value)) ||
      (node.localName === 'section' && value === 'footnotes') ||
      // The footnotes' own heading: hidden from the eye, read aloud.
      (node.localName === 'h2' && value === 'sr-only' && /^(user-content-)?footnote-label$/.test(node.id))
  })
  // The one input of GitHub's pages: a task's box, which does nothing.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.localName !== 'input') return
    if (node.getAttribute('type') !== 'checkbox') node.remove()
    else node.setAttribute('disabled', '')
  })
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: ATTRIBUTES,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    SANITIZE_NAMED_PROPS: true,
    RETURN_DOM_FRAGMENT: true,
  })
  if (!fragment) throw new Error('the sanitizer gave no document')
  return fragment
}
