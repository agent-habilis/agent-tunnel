/**
 * The view is dark, whatever the reader's system says: an image for light
 * pages goes, and a source for dark ones applies always.
 */
export function useDarkImages(root: ParentNode): void {
  for (const image of root.querySelectorAll('img[src$="#gh-light-mode-only"]')) image.remove()
  for (const source of root.querySelectorAll('source[media]')) {
    const media = source.getAttribute('media')!
    if (/prefers-color-scheme\s*:\s*light/i.test(media)) source.remove()
    else if (/^\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*$/i.test(media)) source.removeAttribute('media')
  }
}
