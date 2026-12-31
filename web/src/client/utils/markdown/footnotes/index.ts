/** The arrows back from the notes, as text: iOS draws a bare `↩` as an emoji. */
export function fixFootnotes(root: ParentNode): void {
  // The heading they name has the sanitizer's prefix.
  for (const call of root.querySelectorAll('a[aria-describedby="footnote-label"]')) {
    call.setAttribute('aria-describedby', 'user-content-footnote-label')
  }
  for (const arrow of root.querySelectorAll('section.footnotes a[href^="#fnref-"]')) {
    const first = arrow.firstChild
    if (first?.nodeType === 3 && first.nodeValue === '↩') first.nodeValue = '↩\uFE0E'
  }
}
