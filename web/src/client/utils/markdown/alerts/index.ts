/** The looks of an alert: the 3 kinds of notice of agent-tunnel's docs. */
const LOOKS = {
  note: 'note',
  tip: 'note',
  important: 'note',
  warning: 'warning',
  caution: 'danger',
  danger: 'danger',
} as const

/** GitHub's alerts, and `[!DANGER]` of the docs: a quote whose first line is `[!KIND]` alone. */
const MARKER = /^\[!(note|tip|important|warning|caution|danger)\][ \t]*(\n|$)/i

export function drawAlerts(root: DocumentFragment): void {
  // At the top level only, as GitHub: a quote inside another is a quote.
  for (const quote of [...root.children].filter((child) => child.localName === 'blockquote')) {
    const paragraph = quote.firstElementChild
    const text = paragraph?.localName === 'p' ? paragraph.firstChild : null
    if (text?.nodeType !== 3) continue
    const marker = MARKER.exec(text.nodeValue ?? '')
    if (!marker) continue
    const after = text.nextSibling as Element | null
    // The marker's line ends here: at a line break in the text, or at a `<br>`.
    if (marker[2] === '' && after && after.localName !== 'br') continue
    const bare = marker[0].length === text.nodeValue!.length && (!after || (after.localName === 'br' && !after.nextSibling))
    // A marker with nothing to say stays the quote it is.
    if (bare && quote.children.length === 1) continue
    if (marker[2] === '' && after) after.remove()
    text.nodeValue = text.nodeValue!.slice(marker[0].length)
    if (bare) paragraph!.remove()

    const kind = marker[1]!.toLowerCase() as keyof typeof LOOKS
    const doc = quote.ownerDocument
    const alert = doc.createElement('div')
    alert.className = `md-alert md-alert-${LOOKS[kind]}`
    const title = doc.createElement('p')
    title.className = 'md-alert-title'
    title.textContent = `${kind[0]!.toUpperCase()}${kind.slice(1)}`
    alert.append(title, ...quote.childNodes)
    quote.replaceWith(alert)
  }
}
