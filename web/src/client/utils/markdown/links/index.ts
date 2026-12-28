/**
 * The addresses of a sanitized file, resolved against the file itself. Run
 * it before the nodes are in a page, so nothing loads from an address that
 * it has not seen.
 */
import { siteLocation, siteRequest } from '../../route/index.ts'

const LINK_SCHEMES = ['http:', 'https:', 'mailto:']
const IMAGE_SCHEMES = ['http:', 'https:']

type Resolved = { url: string; inside: boolean }

/** `value` as written in the file at `file`, or `null` if it is not to be followed. */
export function resolve(value: string, file: URL, schemes: readonly string[]): Resolved | null {
  const site = siteRequest(file)
  if (!site) return null
  const written = value.trim()
  let url: URL
  try {
    // `/x` is from the root of the share, not of this origin.
    url = new URL(siteLocation(written, site), file)
  } catch {
    return null
  }
  if (!schemes.includes(url.protocol)) return null
  const target = url.origin === file.origin ? siteRequest(url) : null
  if (target && target.hash === site.hash && target.frame === site.frame) return { url: url.href, inside: true }
  // A relative address that climbs out of the share would reach the web app.
  if (url.origin === file.origin && !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(written)) return null
  return { url: url.href, inside: false }
}

function rewriteImage(value: string, file: URL): string | null {
  if (/^data:image\//i.test(value.trim())) return value.trim()
  return resolve(value, file, IMAGE_SCHEMES)?.url ?? null
}

function set(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name)
  else element.setAttribute(name, value)
}

export function rewriteLinks(root: ParentNode, file: URL): void {
  for (const link of root.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')!
    link.removeAttribute('target')
    // A place in this file: the view scrolls there.
    if (href.startsWith('#')) continue
    const to = resolve(href, file, LINK_SCHEMES)
    set(link, 'href', to?.url ?? null)
    if (to && !to.inside) {
      link.setAttribute('target', '_blank')
      link.setAttribute('rel', 'noopener noreferrer')
    }
  }
  for (const image of root.querySelectorAll('img')) {
    // The address of the page holds the share's hash: no image host gets it.
    image.setAttribute('referrerpolicy', 'no-referrer')
    const src = image.getAttribute('src')
    if (src !== null) set(image, 'src', rewriteImage(src, file))
  }
  for (const element of root.querySelectorAll('img[srcset], source[srcset]')) {
    const candidates = element
      .getAttribute('srcset')!
      .split(/,\s+|,(?=\S*(?:\s|$))/)
      .flatMap((candidate) => {
        const [address, ...descriptor] = candidate.trim().split(/\s+/)
        const url = address ? rewriteImage(address, file) : null
        return url === null ? [] : [[url, ...descriptor].join(' ')]
      })
    set(element, 'srcset', candidates.length > 0 ? candidates.join(', ') : null)
  }
}
