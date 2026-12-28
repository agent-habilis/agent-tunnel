/** The arrows back from the notes, as text: iOS draws a bare `↩` as an emoji. */
export function fixFootnotes(root: ParentNode): void {
  for (const arrow of root.querySelectorAll('section.footnotes a[href^="#fnref-"]')) {
    const first = arrow.firstChild
    if (first?.nodeType === 3 && first.nodeValue === '↩') first.nodeValue = '↩\uFE0E'
  }
}
