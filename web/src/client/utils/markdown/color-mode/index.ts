const DARK = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi
const LIGHT = /\(\s*prefers-color-scheme\s*:\s*light\s*\)/gi
/** A feature that every view has, and 1 that none has: a `not`, an `and` or a list around them stays right. */
const ALWAYS = '(min-width: 0px)'
const NEVER = '(max-width: 0px)'

/**
 * The view is dark, whatever the reader's system says: an image for light
 * pages goes, and a source's media reads as it would on a dark page.
 */
export function useDarkImages(root: ParentNode): void {
  for (const image of root.querySelectorAll('img[src$="#gh-light-mode-only"]')) image.remove()
  for (const source of root.querySelectorAll('source[media]')) {
    const media = source.getAttribute('media')!
    const read = media.replace(DARK, ALWAYS).replace(LIGHT, NEVER)
    if (read.trim() === NEVER) source.remove()
    else if (read.trim() === ALWAYS) source.removeAttribute('media')
    else if (read !== media) source.setAttribute('media', read)
  }
}
