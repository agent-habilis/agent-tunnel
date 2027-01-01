/**
 * A share opened from a page of another share. It leaves that one: the tab opens
 * the link as its own page, so the code of this site runs it, not what the outer
 * share sends. Only a click of the person does that. A page that goes there by
 * itself (a script, a refresh, a redirect) loads the viewer below the outer frame,
 * where no share opens: it shows the link, for that click.
 */
import { otherShare } from '../route/index.ts'

/** Open `path`, the link of a share, in this tab or in one of its own. */
export type OpenShare = (path: string, ownTab: boolean) => void

/** Opens it at the top, not in the frame. A new tab gets no handle of this one. */
export const openShare: OpenShare = (path, ownTab) => {
  if (ownTab) window.open(path, '_blank', 'noopener,noreferrer')
  else location.assign(path)
}

/** Watch the clicks in `view`, a page of a share, for links of another share. Before any other listener of its clicks. */
export function openShares(view: Window, open: OpenShare = openShare, signal?: AbortSignal): void {
  view.document.addEventListener(
    'click',
    (event) => {
      // `isTrusted`: the browser made it, for the person. A script's own click has it false.
      if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return
      const link = (event.composedPath()[0] as Element | undefined)?.closest?.<HTMLAnchorElement>('a[href]')
      if (!link || link.hasAttribute('download')) return
      const path = otherShare(new URL(link.href, view.location.href), view.location.origin)
      if (path === null) return
      event.preventDefault()
      open(path, event.metaKey || event.ctrlKey || event.shiftKey || link.target === '_blank')
    },
    { signal },
  )
}

/**
 * The page in place of the viewer, at `address`, which is below the frame of
 * another share. With no `target`: a script's click on the link stays in the frame.
 */
export function showShareLink(doc: Document, address: URL): void {
  const path = otherShare(address, address.origin)
  const page = doc.createElement('main')
  page.id = 'share-link'
  page.className = 'message'
  const text = doc.createElement('div')
  text.className = 'message-text'
  const icon = doc.createElement('span')
  icon.className = 'message-icon'
  icon.dataset['icon'] = path === null ? 'unlink' : 'external-link'
  icon.ariaHidden = 'true'
  const title = doc.createElement('h1')
  title.textContent = path === null ? 'This address is of no share' : 'This share opens on a page of its own'
  text.append(icon, title)
  page.append(text)
  if (path !== null) {
    const link = doc.createElement('a')
    link.href = path
    link.textContent = 'Open this share'
    page.append(link)
  }
  // The page's style sheets are in its body too, and stay.
  for (const child of [...doc.body.children]) if (child.localName !== 'link') child.remove()
  doc.body.append(page)
}
