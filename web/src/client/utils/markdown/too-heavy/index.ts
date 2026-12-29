/**
 * HTML that the page itself takes long to sanitize, change and lay out, though
 * the parser finished it in time: very long, or nested very deep.
 */
export const HTML_MAX_LENGTH = 2 * 1024 * 1024
export const HTML_MAX_DEPTH = 100

const TAG = /<(\/?)([a-zA-Z][^\s/>]*)[^>]*?(\/?)>/g

/** Elements with no content, and those the next one of the kind closes: neither nests. */
const FLAT = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr|p|li|dt|dd|tr|td|th|thead|tbody|tfoot|option)$/i

export function tooHeavy(html: string): boolean {
  if (html.length > HTML_MAX_LENGTH) return true
  let depth = 0
  for (const [, closing, name, selfClosing] of html.matchAll(TAG)) {
    if (FLAT.test(name!) || selfClosing) continue
    depth = closing ? Math.max(0, depth - 1) : depth + 1
    if (depth > HTML_MAX_DEPTH) return true
  }
  return false
}
